// 一次性临时沙箱的环境隔离层：把插件跑进一个「虚拟 dsh home + 虚拟家目录」。
//
// 这个模块**证明什么**
//   1. 插件进程看到的是沙箱里的 `dshHome`（`<root>/dsh-home`）与沙箱里的家目录
//      （`<root>/home`），不是开发机上的真 `~/.dsh` 与真家目录。判据是
//      `assertIsolated()`：沙箱根在系统临时目录之下、`DSH_HOME`/`HOME`/`USERPROFILE`
//      三个环境变量都指向沙箱、`os.homedir()` 解析出来就是沙箱家目录；任何一条不满足
//      就 throw（fail closed，不降级、不 warn 后继续）。
//   2. 跑完一次沙箱测试，开发机上的真 `~/.dsh/ssh-remote` 一个字节都没有被碰。
//      证据是 `snapshotRealState()`（跑前，只读）与 `verifyRealStateUnchanged()`
//      （跑后）的路径/大小/mtime 逐项比对；快照读的是**创建沙箱时就存下的真家目录**，
//      所以即使 `HOME`/`USERPROFILE` 已经被改掉，它也不会看错目录。
//
// 这个模块**不证明什么**（别拿它当安全边界）
//   * 不隔离网络：沙箱里的代码照样能连真机、能访问 loopback 上的真 DSH。
//   * 不隔离进程：同一个 OS 用户下的其它进程、已跑着的 DSH 实例仍可能写同一个
//     `~/.dsh`（本机实测真 `state.json` 每约 5 秒被在跑的插件自己重写一次，与沙箱动作
//     无关；比对时**先严格比**，只有差异全部落在 `jittery` 名单内才排除重比，且结果里
//     必定带 `jitter:true` + `ignored`，见 `verifyRealStateUnchanged`）。
//   * 不是 OS 级沙箱（不是容器/VM/ACL 隔离）：子进程、文件系统权限、注册表都和
//     普通进程一样；`ssh`/`git` 一类外部命令看到的就是真文件系统。
//   * 不保证插件代码不去读环境变量以外的全局配置（例如 DSH 之外的绝对路径）。
//
// 用法（同步创建，不需要 await；一个进程内只应有一个活动沙箱）：
//   const sandbox = createSandbox()          // 改 env 前已存下真家目录
//   const restore = installEnv(sandbox)      // 之后一律用 sandbox.assertIsolated()
//   const before = snapshotRealState(sandbox.realHome)
//   ... 跑插件 / 假宿主 / loopback 环路 ...
//   const check = verifyRealStateUnchanged(before, {
//     jittery: ['state.json'],        // 已知会被活实例重写的文件（stat 抖动）
//     atomicWrites: ['state.json']    // 同上文件的原子写临时文件 state.json.<pid>.<ts>.tmp
//   })
//   // ok:true 时若 jitter:true，报告里必须带上 ignored/atomicTemps —— 抖动例外不许静默
//   if (!check.ok) throw new Error(`真环境被改动: ${check.diffs.join(', ')}`)
//   restore()                                // 或 sandbox.dispose() 代劳
//   sandbox.dispose()                        // 删临时根；幂等
//
// 真家目录怎么来：`createSandbox()` 在改 env **之前**存下（`sandbox.realHome`）。
// 在已经装了沙箱 env 的子进程里 `homedir()` 已经是沙箱家目录，那种情况下必须显式给出
// 真家目录（`createSandbox({ realHome })` 或环境变量 `DSH_SANDBOX_REAL_HOME`）；
// 拿不到就 throw（`SANDBOX_REAL_HOME_UNKNOWN`），不猜。
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** 临时沙箱目录的前缀，便于识别与按前缀清理残留。 */
export const TMP_ROOT_PREFIX = 'dsh-ssh-sandbox-'

/**
 * 真家目录必须在**改 env 之前**拿：本模块一被 import 就记下来。
 * 之后 `installEnv()` 会把 `HOME`/`USERPROFILE` 指到沙箱，`homedir()` 就读不回来了。
 *
 * 有一种情况这个值本身就不可信：模块是在**已经装了沙箱 env 的子进程**里被 import 的
 * （例如假宿主进程）。那时 `homedir()` 返回的是沙箱家目录，拿它当真家目录会让
 * 「沙箱根不得包含真家目录」判据自相矛盾地失败。所以这里只记候选值，真正的判定走
 * `resolveRealHome()`：显式 `createSandbox({ realHome })` > 环境变量
 * `DSH_SANDBOX_REAL_HOME` > import 时的 `homedir()`；最后一种若看着像沙箱路径就标成
 * `suspect`，`assertIsolated()` 会**拒绝**（fail closed）并要求显式传入。
 */
const ORIGINAL_HOME = homedir()

const ENV_KEYS = ['DSH_HOME', 'HOME', 'USERPROFILE']

/** 路径里带沙箱前缀 = 这个「家目录」其实是沙箱，不是真家目录。 */
const SANDBOX_PATH = new RegExp(`(?:^|[\\\\/])${TMP_ROOT_PREFIX}[^\\\\/]+(?:[\\\\/]|$)`, 'u')

const SUSPECT_HINT =
  '真家目录不可信（当前进程像是在沙箱 env 里启动的子进程，homedir() 已经是沙箱）。' +
  '请显式传入真家目录：createSandbox({ realHome }) 或环境变量 DSH_SANDBOX_REAL_HOME。'

/**
 * 解析「真家目录」以及它的来源，来源会回在 `sandbox.realHomeSource` 上供驱动检查。
 * @returns {{ realHome: string, realHomeSource: 'option'|'env'|'import'|'suspect' }}
 */
function resolveRealHome(explicit) {
  if (typeof explicit === 'string' && explicit.trim() !== '') {
    if (!isAbsolute(explicit)) fail(`真家目录不是绝对路径: ${explicit}`, 'SANDBOX_MALFORMED')
    return { realHome: explicit, realHomeSource: 'option' }
  }
  const fromEnv = process.env.DSH_SANDBOX_REAL_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') {
    if (!isAbsolute(fromEnv)) fail(`DSH_SANDBOX_REAL_HOME 不是绝对路径: ${fromEnv}`, 'SANDBOX_MALFORMED')
    // 沙箱 env 已经被装过：INHERITED 就是真家目录，这份记录比 homedir() 可信。
    return { realHome: fromEnv, realHomeSource: 'env' }
  }
  return { realHome: ORIGINAL_HOME, realHomeSource: SANDBOX_PATH.test(ORIGINAL_HOME) ? 'suspect' : 'import' }
}

/** 当前握着进程环境变量的沙箱（见 installEnv 的单例判据）。 */
let ENV_OWNER = null

function fail(message, code = 'SANDBOX_NOT_ISOLATED') {
  const error = new Error(message)
  error.code = code
  throw error
}

/** `child` 是否等于 `parent` 或在 `parent` 之下（按解析后的绝对路径比较）。 */
function isInside(parent, child) {
  const base = resolve(parent)
  const target = resolve(child)
  return target === base || target.startsWith(base.endsWith(sep) ? base : base + sep)
}

/**
 * 同一路径的**两种真实形态**：字面 `resolve()` 与遍历链接后的 `realpathSync.native()`。
 * Windows 上临时目录是 `C:\Users\ADMINI~1\AppData\Local\Temp`（8.3 短名），而家目录是
 * `C:\Users\Administrator`——字面比较会误判「临时目录不在家目录里」，所以两条形态都要比。
 */
function pathForms(target) {
  const forms = new Set([resolve(target)])
  try {
    forms.add(resolve(realpathSync.native(target)))
  } catch {
    // 路径还不存在（沙箱根被删过）就用字面形态，判据本身会因此更严格而不是更松。
  }
  return [...forms]
}

/** `child` 的任一形态是否落在 `parent` 的任一形态之内（含相等）。 */
function insideAnyForm(parent, child) {
  for (const base of pathForms(parent)) {
    for (const target of pathForms(child)) {
      if (isInside(base, target)) return true
    }
  }
  return false
}

function requireString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`沙箱对象不完整: ${label} 不是非空字符串（拿不到判据就没法 fail closed）`, 'SANDBOX_MALFORMED')
  }
}

/**
 * 一次性沙箱（同步）。创建 `<tmp>/dsh-ssh-sandbox-XXXX/` 以及其下的
 * `dsh-home/`、`home/.ssh/`、`work/`；同时把**创建时的**真家目录记进 `realHome`。
 *
 * 同步而不是 async 是刻意的：驱动脚本要在同一个同步块里装 env → 断言隔离 → 取真环境
 * 快照，不该被迫 `await`。所以这里导出的是 `createSandbox`（同步），没有单独的
 * `createSandboxSync`。
 *
 * @param {{ keep?: boolean, realHome?: string }} [options]
 *   `keep: true` → `dispose()` 不删目录，只在 `root` 上打印并置 `sandbox.kept = true`。
 *   `realHome` → 覆盖真家目录（默认是模块 import 时的 `homedir()`，测试用）。
 * @returns {{ root: string, dshHome: string, home: string, work: string, realHome: string,
 *   realDshHome: string, keep: boolean, envInstalled: boolean, envRestored: boolean,
 *   disposed: boolean, dispose(): void, assertIsolated(): void }}
 */
export function createSandbox(options = {}) {
  const { realHome, realHomeSource } = resolveRealHome(options.realHome)
  // 真家目录都定不下来，就别造沙箱了：后面每条「不许碰真环境」的判据都会含糊。
  // 这里 before mkdtemp 失败，所以不会留下没人管的临时目录。
  if (realHomeSource === 'suspect') fail(SUSPECT_HINT, 'SANDBOX_REAL_HOME_UNKNOWN')

  let root
  try {
    root = mkdtempSync(join(tmpdir(), TMP_ROOT_PREFIX))
  } catch (error) {
    fail(`无法创建临时沙箱目录: ${error.message}`, 'SANDBOX_MKDIR_FAILED')
  }

  const dshHome = join(root, 'dsh-home')
  const home = join(root, 'home')
  const work = join(root, 'work')
  try {
    for (const dir of [dshHome, join(home, '.ssh'), work]) mkdirSync(dir, { recursive: true })
  } catch (error) {
    // 别把半成品临时目录留给下一个人猜：擦掉再抛。
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {
      // 擦不掉也只能记住原始错误，清理失败不该盖住它。
    }
    fail(`无法初始化沙箱目录: ${error.message}`, 'SANDBOX_MKDIR_FAILED')
  }

  const sandbox = {
    root,
    dshHome,
    home,
    work,
    realHome,
    realHomeSource,
    realDshHome: join(realHome, '.dsh'),
    keep: options.keep === true,
    disposed: false,
    envInstalled: false,
    envRestored: false,
    assertIsolated: () => assertIsolated(sandbox),
    dispose: () => disposeSandbox(sandbox)
  }
  return sandbox
}

/**
 * 把 `DSH_HOME`/`HOME`/`USERPROFILE` 指向沙箱，返回 `restore()`。
 * 只动这三个变量；`USER`/`LOGNAME` 保持原样（它们不是目录，改了只会让外部命令行为怪异）。
 * 返回的 `restore()` 幂等，且原来 undefined 的变量会被 `delete` 而不是写成字符串 "undefined"。
 */
export function installEnv(sandbox) {
  if (!sandbox || typeof sandbox !== 'object') fail('installEnv: 缺少沙箱对象', 'SANDBOX_MALFORMED')
  if (sandbox.envInstalled && !sandbox.envRestored) {
    fail('installEnv: 该沙箱已经装过 env，重复装会让 restore() 恢复错值', 'SANDBOX_ENV_TWICE')
  }
  if (ENV_OWNER && ENV_OWNER !== sandbox && ENV_OWNER.envInstalled && !ENV_OWNER.envRestored) {
    // 另一个沙箱还握着 env：再装一次会把它的原值盖掉，它的 restore() 恢复的就不再是
    // 真正的原值——隔离判定从这一刻起已经不可信，所以直接失败。
    fail(
      `installEnv: 沙箱 ${ENV_OWNER.root} 的 env 还没恢复（先调用它的 restore() 或 dispose()）`,
      'SANDBOX_ALREADY_ACTIVE'
    )
  }
  requireString(sandbox.dshHome, 'dshHome')
  requireString(sandbox.home, 'home')
  for (const dir of [sandbox.dshHome, sandbox.home]) {
    if (!existsSync(dir)) fail(`沙箱目录不存在: ${dir}（先 createSandbox）`, 'SANDBOX_MALFORMED')
  }

  const saved = {}
  for (const key of ENV_KEYS) saved[key] = process.env[key]
  sandbox.envSaved = saved
  sandbox.envInstalled = true
  sandbox.envRestored = false
  ENV_OWNER = sandbox
  for (const key of ENV_KEYS) process.env[key] = key === 'DSH_HOME' ? sandbox.dshHome : sandbox.home

  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    sandbox.envRestored = true
    if (ENV_OWNER === sandbox) ENV_OWNER = null
  }
  sandbox.restoreEnv = restore
  return restore
}

/**
 * 隔离判据，任何一条不满足就 throw（fail closed：不降级、不 warn 后继续）。
 * 判据全是「证明不了在沙箱里就算失败」，而不是「看起来像沙箱就放行」。
 *
 *   1. 沙箱根必须在系统临时目录之下。
 *   2. 沙箱根不得是真家目录、真 `~/.dsh` 或其子目录，也不得包含真家目录。
 *      Windows 上 `tmpdir()` 本身就在用户目录里（`%LOCALAPPDATA%\Temp`），所以对
 *      「根在临时目录之下」这一种情况单独让步；真 `~/.dsh` 的禁令不松动。
 *   3. `DSH_HOME` = 沙箱 dshHome，`HOME` = `USERPROFILE` = 沙箱家目录。
 *   4. `homedir()` 就是沙箱家目录（字符串相等且解析后相等）。
 *
 * 所有路径比较都同时看**字面形态**与**realpath 形态**：Windows 临时目录是 8.3 短名
 * （`C:\Users\ADMINI~1\...`），只比字面会把「临时目录在家目录里」判成不在。
 */
export function assertIsolated(sandbox) {
  if (!sandbox || typeof sandbox !== 'object') fail('assertIsolated: 缺少沙箱对象', 'SANDBOX_MALFORMED')
  requireString(sandbox.root, 'root')
  // 真家目录不能瞎猜：猜错了「不得是真家目录」这条判据会以错误的方向成立。
  const resolved = typeof sandbox.realHome === 'string' && isAbsolute(sandbox.realHome)
    ? { realHome: sandbox.realHome, realHomeSource: sandbox.realHomeSource ?? 'option' }
    : resolveRealHome(undefined)
  if (resolved.realHomeSource === 'suspect') fail(SUSPECT_HINT, 'SANDBOX_REAL_HOME_UNKNOWN')
  const realHome = resolved.realHome
  const realDshHome = join(realHome, '.dsh')
  const rootInTmp = insideAnyForm(tmpdir(), sandbox.root)
  const rootInRealHome = insideAnyForm(realHome, sandbox.root)
  const rootInRealDsh = insideAnyForm(realDshHome, sandbox.root)

  // 判据 1：根必须在临时目录之下。
  if (!rootInTmp) {
    fail(`沙箱根不在临时目录之下: ${sandbox.root}`, 'SANDBOX_ROOT_NOT_TMP')
  }
  // 判据 2：真 ~/.dsh 一刀切禁止；真家目录只对「系统临时目录本身就在家目录里」让步
  // （Windows 的 %LOCALAPPDATA%\Temp 就是这种情况：沙箱根在家目录里是系统的强制事实，
  // 不是我们选的；此时仍要求它在临时目录之下，且不得碰真 ~/.dsh）。
  if (rootInRealDsh) {
    fail(`沙箱根不得是真 DSH 目录或其子目录: ${sandbox.root}`, 'SANDBOX_ROOT_IN_REAL_DSH')
  }
  if (rootInRealHome && !insideAnyForm(realHome, tmpdir())) {
    fail(`沙箱根不得是真家目录或其子目录: ${sandbox.root}`, 'SANDBOX_ROOT_IN_REAL_HOME')
  }
  if (insideAnyForm(sandbox.root, realHome)) {
    fail(`沙箱根不得包含真家目录: ${sandbox.root}`, 'SANDBOX_ROOT_CONTAINS_REAL_HOME')
  }

  // 判据 3：三个沙箱子目录都在根里面，且 dshHome 绝不是真 ~/.dsh。
  requireString(sandbox.dshHome, 'dshHome')
  requireString(sandbox.home, 'home')
  requireString(sandbox.work, 'work')
  for (const [label, dir] of [['dshHome', sandbox.dshHome], ['home', sandbox.home], ['work', sandbox.work]]) {
    if (!insideAnyForm(sandbox.root, dir)) fail(`沙箱 ${label} 不在沙箱根之下: ${dir}`, 'SANDBOX_PATH_ESCAPED')
  }
  if (insideAnyForm(realDshHome, sandbox.dshHome) || insideAnyForm(sandbox.dshHome, realDshHome)) {
    fail(`沙箱 DSH_HOME 与真 DSH 目录相交: ${sandbox.dshHome}`, 'SANDBOX_DSH_HOME_REAL')
  }

  // 判据 4：环境变量。
  if (process.env.DSH_HOME !== sandbox.dshHome) {
    fail(
      `DSH_HOME 未指向沙箱: 当前=${process.env.DSH_HOME ?? '(未设置)'} 期望=${sandbox.dshHome}`,
      'SANDBOX_ENV_DSH_HOME'
    )
  }
  if (process.env.HOME !== sandbox.home) {
    fail(`HOME 未指向沙箱家目录: 当前=${process.env.HOME ?? '(未设置)'} 期望=${sandbox.home}`, 'SANDBOX_ENV_HOME')
  }
  if (process.env.USERPROFILE !== sandbox.home) {
    fail(
      `USERPROFILE 未指向沙箱家目录: 当前=${process.env.USERPROFILE ?? '(未设置)'} 期望=${sandbox.home}`,
      'SANDBOX_ENV_USERPROFILE'
    )
  }

  // 判据 5：实际解析出来的 homedir（Windows 优先 USERPROFILE，POSIX 看 HOME）。
  const resolvedHome = homedir()
  if (resolvedHome !== sandbox.home || resolve(resolvedHome) !== resolve(sandbox.home)) {
    fail(`homedir() 未指向沙箱家目录: 当前=${resolvedHome} 期望=${sandbox.home}`, 'SANDBOX_HOMEDIR')
  }
}

/**
 * 递归遍历 `dir`，把每个条目的相对路径/目录标记/size/mtime 记进 `entries`。
 *
 * 单个条目在 `readdirSync()` 与 `lstatSync()` 之间**消失**不算快照失败：活着的 DSH 实例
 * 每约 5s 用「`state.json.<pid>.<ts>.tmp` 写完再 rename」原子重写自己的 state.json，
 * 系统 I/O 被压满时（全量套件并发、Windows 扫描/索引短锁 rename）这个临时文件的可见
 * 窗口会拉长，快照恰好把它列进 readdir、再 stat 时它已经被 rename 掉了。它此刻**确实
 * 不存在**，按「不存在」记录才是对的（不进 `entries`，记进 `skipped` 供诊断）；旧实现
 * 让这一条 ENOENT 中止整个遍历，已收集的 entries 变成半截清单，比对时会把半截清单之后
 * 的每个文件都误报成「消失」，驱动 teardown 因此偶发把共享环境抖动判成「真环境被改动」。
 *
 * 只容忍「条目自己消失了」这一种（ENOENT）：权限、坏链接等真正的读取错误仍原样抛出，
 * 由 `snapshotRealState` 变成 `{ error }`，fail-closed 语义不变。
 */
function walkState(dir, base, entries, skipped) {
  let children
  try {
    children = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    skipped.push(relative(base, dir).split(sep).join('/'))
    return false
  }
  for (const entry of children) {
    const abs = join(dir, entry.name)
    const path = relative(base, abs).split(sep).join('/')
    let stat
    try {
      stat = lstatSync(abs)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      skipped.push(path)
      continue
    }
    entries.push({
      path,
      dir: entry.isDirectory(),
      size: stat.size,
      mtimeMs: stat.mtimeMs
    })
    if (entry.isDirectory()) {
      const index = entries.length - 1
      // false 只表示这一次 readdir 的 ENOENT，尚未添加任何后代；不捕获整段递归异常。
      if (!walkState(abs, base, entries, skipped)) entries.splice(index, 1)
    }
  }
  return true
}

/**
 * 对真 `~/.dsh/ssh-remote` 做**只读**递归快照：`[{ path(相对), dir, size, mtimeMs }]`，按路径排序。
 * 目录不存在 → `{ missing: true }`；其它读不到（权限、坏链接）→ `{ error }`，**不抛**：
 * 调用方要能在跑测试前就拿到「读不到」这个事实，而不是把环境问题当成测试失败。
 *
 * 遍历期间被别的进程删掉/rename 掉的条目（典型：活实例原子写的 `state.json.<pid>.<ts>.tmp`）
 * 按「不存在」处理：不进 `entries`，记进 `skipped`（相对路径，只供诊断，不参与比对判定）。
 * 这不是放宽：真被留下的持久文件在下一次快照里仍然存在，会照常产生 `+`/`-` 差异；这里
 * 只是拒绝把「同一瞬间读目录与 stat 之间的正常竞态」当成快照读取失败（那是半截清单，
 * 会把后面的每个文件误报成消失）。
 *
 * @param {string} [realHome] 真家目录；不传就用 `createSandbox()` 存下的那个规则解析。
 *   传入的值会原样记进快照，`verifyRealStateUnchanged()` 之后就用它回来重取，
 *   所以**必须**是真家目录，不能是此刻的 `homedir()`（那可能已经是沙箱）。
 */
export function snapshotRealState(realHome) {
  const resolved = typeof realHome === 'string' && realHome.trim() !== ''
    ? { realHome, realHomeSource: 'option' }
    : resolveRealHome(undefined)
  if (resolved.realHomeSource === 'suspect') fail(SUSPECT_HINT, 'SANDBOX_REAL_HOME_UNKNOWN')
  const home = resolved.realHome
  const target = join(home, '.dsh', 'ssh-remote')
  const snapshot = {
    realHome: home,
    realHomeSource: resolved.realHomeSource,
    target,
    missing: false,
    entries: [],
    skipped: []
  }
  let stat
  try {
    stat = lstatSync(target)
  } catch (error) {
    if (error.code === 'ENOENT') return { ...snapshot, missing: true }
    return { ...snapshot, error: `${error.code ?? 'EUNKNOWN'}: ${error.message}` }
  }
  if (!stat.isDirectory()) return { ...snapshot, error: `不是目录: ${target}` }
  const entries = []
  const skipped = []
  try {
    if (!walkState(target, target, entries, skipped)) return { ...snapshot, missing: true, skipped }
  } catch (error) {
    return {
      ...snapshot,
      entries: entries.sort(byPath),
      skipped: skipped.sort(),
      error: `${error.code ?? 'EUNKNOWN'}: ${error.message}`
    }
  }
  entries.sort(byPath)
  skipped.sort()
  return { ...snapshot, entries, skipped }
}

function byPath(a, b) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
}

function normalizeIgnore(ignore) {
  if (ignore === undefined || ignore === null) return []
  const list = Array.isArray(ignore) ? ignore : [ignore]
  return list.filter((item) => typeof item === 'string' && item !== '')
}

function isIgnored(path, ignore) {
  for (const item of ignore) {
    const token = item.split(sep).join('/')
    if (path === token || path.startsWith(token.endsWith('/') ? token : token + '/')) return true
  }
  return false
}

/** 快照里的相对路径统一用 `/`；把调用方给的路径规整成同一形态。 */
function normalizeRelPath(value) {
  return value.split('\\').join('/').split(sep).join('/')
}

/** 路径列表选项（可见日志用）：非字符串、空串都丢掉，其余规整成 POSIX 相对路径。 */
function normalizePaths(value) {
  if (value === undefined || value === null) return []
  const list = Array.isArray(value) ? value : [value]
  return list.filter((item) => typeof item === 'string' && item.trim() !== '').map(normalizeRelPath)
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * 原子写临时文件的**精确形状**：`<name>.<pid>.<ts>.tmp`，`<name>` 只接受调用方显式
 * 列进 `atomicWrites` 的相对路径。pid/时间戳必须是数字：`state.json.evil.tmp` 这类
 * 名字匹配不上，仍按持久文件判红。
 */
function atomicTempMatchers(names) {
  return names.map((name) => new RegExp(`^${escapeRegExp(name)}\\.\\d+\\.\\d+\\.tmp$`, 'u'))
}

function isAtomicTemp(path, matchers) {
  for (const matcher of matchers) if (matcher.test(path)) return true
  return false
}

/**
 * 从一条 diff 里取出它涉及的**相对路径**（`+ path` / `- path` / `~ path (…)`）。
 * 取不出路径的（`!` 快照读取失败、整个目录消失/被创建那类整体性 diff）→ `null`，
 * 一律算「名单外」：抖动例外**永远不会**覆盖这类差异。diff 文本是本文件自己拼的，
 * 格式固定（见 `compareRealState`）。
 */
function diffPath(diff) {
  if (typeof diff !== 'string') return null
  const mark = diff.slice(0, 2)
  if (mark !== '+ ' && mark !== '- ' && mark !== '~ ') return null
  return diff.slice(2).replace(/ \((?:size \d+ → \d+|mtime)\)$/u, '')
}

/**
 * 取一次新快照并**严格**比对。`skip(path)` 是「本次比对里不看的相对路径」判据
 * （永久 `ignore`、抖动名单、原子写临时文件形状都通过它传入；是否允许进入抖动
 * 流程由调用方那层决定，这里绝不偷偷放宽）。
 * 返回 `{ diffs, target }`；`diffs` 为空 = 通过。语义与旧版 `verifyRealStateUnchanged`
 * 完全一致，抖动策略在调用方那层，绝不在这里偷偷放宽。
 */
function compareRealState(before, skip) {
  const now = snapshotRealState(before.realHome)
  const diffs = []

  if (before.error) diffs.push(`! 跑前快照读取失败: ${before.error}`)
  if (now.error) diffs.push(`! 跑后快照读取失败: ${now.error}`)

  if (before.missing && now.missing) {
    return { diffs, target: now.target }
  }
  if (before.missing) {
    for (const entry of now.entries ?? []) {
      if (!skip(entry.path)) diffs.push(`+ ${entry.path}`)
    }
    // 原来整个目录不存在、现在出现了：这本身就是改动，哪怕里面的路径都被 ignore 掉了。
    // 不能因为 diffs 恰好为空就报 ok —— 那会悄悄吞掉「沙箱测试顺手建了真目录」这种事故。
    if (diffs.length === 0) diffs.push(`+ ${now.target}（原来不存在，现在被创建了）`)
    return { diffs, target: now.target }
  }
  if (now.missing) {
    for (const entry of before.entries ?? []) {
      if (!skip(entry.path)) diffs.push(`- ${entry.path}`)
    }
    if (diffs.length === 0 && !before.error) diffs.push('- 整个 .dsh/ssh-remote 目录消失了')
    return { diffs, target: now.target }
  }

  const beforeMap = new Map((before.entries ?? []).map((entry) => [entry.path, entry]))
  const nowMap = new Map((now.entries ?? []).map((entry) => [entry.path, entry]))
  for (const [path, entry] of nowMap) {
    if (skip(path)) continue
    const old = beforeMap.get(path)
    if (!old) {
      diffs.push(`+ ${path}`)
      continue
    }
    // 目录只看存在性：mtime 会因子文件增删而变，那已经由路径增删覆盖了。
    if (entry.dir || old.dir) continue
    if (entry.size !== old.size) {
      diffs.push(`~ ${path} (size ${old.size} → ${entry.size})`)
      continue
    }
    if (entry.mtimeMs !== old.mtimeMs) diffs.push(`~ ${path} (mtime)`)
  }
  for (const path of beforeMap.keys()) {
    if (skip(path)) continue
    if (!nowMap.has(path)) diffs.push(`- ${path}`)
  }

  return { diffs, target: now.target }
}

/**
 * 用当前真家目录重取快照并比对（`before` 里带着创建沙箱时的 `realHome`，
 * 所以改过 `HOME`/`USERPROFILE` 之后依然读的是真家目录）。
 *
 * ## 严格优先 + 已知抖动的**显式例外**（不是通用白名单）
 *
 * 1. 先按最严口径比对：任何新增/消失/大小/mtime 差异都是 diff（只应用 `ignore` 的永久排除）。
 * 2. `ok:true` 就立刻返回（`jitter:false`；`ignored` 只含调用方显式给的 `ignore`）。
 * 3. 严格失败且给了 `jittery`/`atomicWrites` 时，把 diff **逐条**归属到路径：只要还有
 *    **任何一条**落在名单外的 diff（新增、消失、其它文件变化、快照读取失败、整体性 diff），
 *    立即 `ok:false`，并且 `diffs` 保留**全部**原始差异 —— 不许只报一部分。
 * 4. 只有当**全部** diff 都落在名单内时，才重新取一次快照，并在排除这些文件的前提下
 *    **重新严格比对**（路径集合与其余每个文件的 size/mtime 都要对）。这次通过才
 *    `ok:true`，且结果里**必定**带 `jitter:true` + `ignored`（实际生效的排除名单）+
 *    `atomicTemps`（按原子写临时文件形状被排除的实际路径）+ 被忽略的原始 diff（`diffs`）
 *    与首次差异（`firstAttemptDiffs`）。第二次仍不过 → `ok:false`（`diffs` 是排除后的
 *    真实剩余差异，`jitter:true` 仍可见）。
 *
 * 为什么要有 3/4：这台开发机上有一个**活的 DSH 实例**每约 5 秒重写真
 * `~/.dsh/ssh-remote/state.json`（内容是连接健康计数），它和沙箱动作无关，物理上没
 * 办法让本进程看不见这次重写。写盘是「`state.json.<pid>.<ts>.tmp` → rename」的原子写，
 * 系统 I/O 负载高时（全量套件并发、Windows 扫描/索引短暂锁住 rename）临时文件会从
 * 「几乎瞬时」变成可见上百毫秒；逐项快照恰好撞进这个窗口就会看到名单外的 `+`/`-` 临时
 * 文件。这就是 `atomicWrites` 存在的唯一理由：它只豁免**显式列出文件**的
 * `<file>.<数字 pid>.<数字时间戳>.tmp` 形状，`state.json.evil.tmp` 这种非该形状的名字
 * 仍按持久文件判红。但「共享环境抖动」是**唯一**允许的例外，而且每次生效都必须在结果里
 * 显式出现 —— 调用方**必须**把 `jitter`/`ignored`/`atomicTemps` 打进报告，不许吞掉。
 * 名单外的任何变化都是真失败（沙箱泄漏的第一现场），立即红。
 *
 * @param {object} before `snapshotRealState()` 的返回值
 * @param {{ ignore?: string|string[], jittery?: string|string[], atomicWrites?: string|string[] }} [options]
 *   `ignore`：**永久**排除的**相对路径**（前缀匹配），沿用旧语义（与本测试无关的环境性
 *   写入），不参与下面的抖动流程。
 *   `jittery`：**已知会抖**的**相对路径**（前缀匹配）。不会一上来就忽略：只有「差异
 *   全部落在名单内」才排除重比。名字刻意不叫 `ignore`，避免和「永久忽略」混淆。
 *   `atomicWrites`：**已知由活实例原子写**的**相对路径**列表；只额外豁免这些文件的
 *   `<file>.<pid>.<ts>.tmp` 临时兄弟文件（pid 与时间戳都必须是数字）。与 `jittery`
 *   一样只在「全部差异都属于已知抖动」时生效，不参与永久 ignore。
 * @returns {{ ok: boolean, diffs: string[], realHome: string, target: string,
 *   ignored: string[], jitter: boolean, atomicTemps: string[],
 *   firstAttemptDiffs?: string[], jitterDiffs?: string[], atomicTempDiffs?: string[] }}
 *   diffs 前缀：`+` 新增、`-` 消失、`~` 变化（大小或 mtime）、`!` 快照读取失败。
 *   `jitter:true` 且 `ok:true` 时 `diffs` 是**被忽略的原始条目**（供诊断，不是失败原因）；
 *   `jitter:false` 且 `ok:false` 时 `diffs` 就是失败原因。
 */
export function verifyRealStateUnchanged(before, options = {}) {
  if (!before || typeof before !== 'object') {
    fail('缺少真环境快照：先调用 snapshotRealState(realHome)', 'SANDBOX_SNAPSHOT_MISSING')
  }
  const ignore = normalizeIgnore(options.ignore)
  const jittery = normalizeIgnore(options.jittery)
  const atomicWrites = normalizePaths(options.atomicWrites)
  const atomicMatchers = atomicTempMatchers(atomicWrites)
  const atomicTokens = atomicWrites.map((name) => `${name}.<pid>.<ts>.tmp`)
  const skipPermanent = (path) => isIgnored(path, ignore)
  const skipKnownJitter = (path) => isIgnored(path, jittery) || isAtomicTemp(path, atomicMatchers)

  // 1) 严格优先：一律先按最严口径比（永久 ignore 除外）。过了就是过了，连 jittery 都不看。
  const first = compareRealState(before, skipPermanent)
  if (first.diffs.length === 0) {
    return {
      ok: true,
      diffs: [],
      realHome: before.realHome,
      target: first.target,
      ignored: ignore,
      jitter: false,
      atomicTemps: []
    }
  }
  const failed = {
    ok: false,
    diffs: first.diffs,
    realHome: before.realHome,
    target: first.target,
    ignored: ignore,
    jitter: false,
    atomicTemps: []
  }
  if (jittery.length === 0 && atomicWrites.length === 0) return failed

  // 3) 逐条归属。名单外只要有一条，就保留**全部**原始 diff 失败。
  const jitterDiffs = []
  const atomicTempDiffs = []
  const otherDiffs = []
  for (const diff of first.diffs) {
    const path = diffPath(diff)
    if (path !== null && isIgnored(path, jittery)) jitterDiffs.push(diff)
    else if (path !== null && isAtomicTemp(path, atomicMatchers)) atomicTempDiffs.push(diff)
    else otherDiffs.push(diff)
  }
  const atomicTemps = atomicTempDiffs.map(diffPath).filter((path) => path !== null)
  if (otherDiffs.length > 0) return { ...failed, jitterDiffs, atomicTempDiffs, atomicTemps }

  // 4) 差异全部落在名单内：排除它们，重新取快照，其余全部严格重比。
  const effective = [...new Set([...ignore, ...jittery, ...atomicTokens])]
  const second = compareRealState(before, (path) => skipPermanent(path) || skipKnownJitter(path))
  if (second.diffs.length === 0) {
    return {
      ok: true,
      diffs: [...jitterDiffs, ...atomicTempDiffs],
      realHome: before.realHome,
      target: second.target,
      ignored: effective,
      jitter: true,
      atomicTemps,
      firstAttemptDiffs: first.diffs
    }
  }
  return {
    ok: false,
    diffs: second.diffs,
    realHome: before.realHome,
    target: second.target,
    ignored: effective,
    jitter: true,
    atomicTemps,
    firstAttemptDiffs: first.diffs
  }
}

/**
 * `sandbox.dispose()` 的实现：恢复 env（调用方没显式 restore 时）+ 删掉整个临时根。
 * 幂等：第二次调用是 no-op，不抛。
 * `createSandbox({ keep: true })` 时不删，打印保留路径，并把 `sandbox.kept = true`。
 */
function disposeSandbox(sandbox) {
  if (sandbox.disposed) return
  sandbox.disposed = true
  if (sandbox.envInstalled && !sandbox.envRestored && typeof sandbox.restoreEnv === 'function') {
    sandbox.restoreEnv()
  }
  if (sandbox.keep) {
    sandbox.kept = true
    console.log(`沙箱保留（keep: true）: ${sandbox.root}`)
    return
  }
  rmSync(sandbox.root, { recursive: true, force: true })
  sandbox.removed = true
}