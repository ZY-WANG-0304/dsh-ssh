// Static contract test for the files package's client half (S3 base).
//
// It reads the checked-in artifacts only: `packages/files/client.js` (the built
// classic-script bundle), the `client/*.js` source parts and `package.json`.
// No DOM, no network, no build step: `node --test test/files-client-static.test.mjs`.
//
// The interesting assertion is §3.6 of the task: every atom block in
// `15-atoms.js` must be a VERBATIM copy of a definition in the aggregate parts
// (`lib/client/35-ui-primitives.js` / `lib/client/62-remote-browser.js`). A hand
// edit inside a copied block would silently change the files UI visual language,
// so the block text is compared with `includes` against the aggregate sources.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PKG_DIR = join(ROOT, 'packages/files')
const CLIENT_DIR = join(PKG_DIR, 'client')

const readPkg = (rel) => readFileSync(join(PKG_DIR, rel), 'utf8')
const readRepo = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const splitBlocks = (text) => text.split(/\n\n+/u).map((block) => block.replace(/\n+$/u, ''))
const NAME = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/u
const DECL = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/u
const ASSIGN = /^([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/u

function blockName(block) {
  const head = block.split('\n')[0].trim()
  const fn = NAME.exec(head)
  if (fn) return fn[1]
  const decl = DECL.exec(head)
  if (decl) return decl[1]
  const assign = ASSIGN.exec(head)
  if (assign) return assign[2]
  return null
}

const PARTS = [
  '00-header.js',
  '10-locale.js',
  '15-atoms.js',
  '20-api.js',
  '25-formatters.js',
  '30-styles.js',
  '31-styles-atoms.js',
  '32-styles-system.js',
  '35-styles-files.js',
  '36-styles-transfers.js',
  '40-path-input.js',
  '45-browser-paths.js',
  '50-poll-failure.js',
  '80-local-browser.js',
  '83-transfers.js',
  '84-remote-files.js',
  '90-apply.js',
  '99-footer.js'
]
const ATOM_SOURCES = [readRepo('lib/client/35-ui-primitives.js'), readRepo('lib/client/62-remote-browser.js')]
const manifest = JSON.parse(readPkg('package.json'))
const bundle = readPkg('client.js')

/** 15-atoms.js: header comment + the 26 copied blocks, in file order. */
const ATOM_EXPECTED = [
  'joinClasses', 'BTN_VARIANTS', 'Btn', 'IconBtn', 'Field', 'Input', 'Check',
  'ModalFallback', 'Modal', 'Tag', 'STATE_BY_TONE', 'StateDot', 'PathLabel',
  'segmentedUid', 'SegmentedControl', 'EmptyState', 'ErrorRow', 'copyText',
  'ICONS', 'Icon', 'Spinner', 'drawIcon', 'DSH_ICON_NAMES', 'Icon', 'legacySpinner', 'Spinner'
]
const atomText = readPkg('client/15-atoms.js')
const atomBlocks = splitBlocks(atomText).slice(1)

test('client.js 存在、非空，且能作为 classic script 编译', () => {
  assert.ok(bundle.length > 10_000, `client.js 太小（${bundle.length} B），构建产物可疑`)
  assert.doesNotThrow(() => new vm.Script(bundle, { filename: 'packages/files/client.js' }))
})

test('bundle 是唯一的 files Loader 模块，id 为 @looooong/dsh-ssh-files', () => {
  assert.ok(bundle.includes("id: '@looooong/dsh-ssh-files'"), 'bundle 缺 files 的 loader id')
  assert.equal((bundle.match(/window\.__ModuleLoader__\.load\(/gu) || []).length, 1)
})

test('bundle 在裸 vm 里能注册、导出 apply/t，并在卸载时清掉重试 timer', () => {
  const timers = new Map()
  let seq = 0
  let loaded = null
  const storage = new Map()
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useMemo: (factory) => factory(),
    useRef: (initial) => ({ current: initial }),
    useCallback: (fn) => fn
  }
  const context = vm.createContext({
    window: {
      __ModuleLoader__: { load: (mod) => { loaded = mod } },
      localStorage: { getItem: (key) => (storage.has(key) ? storage.get(key) : null) },
      location: { protocol: 'http:' }
    },
    navigator: { language: 'zh-CN' },
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, ms }); return id },
    clearTimeout: (id) => { timers.delete(id) },
    console
  })
  new vm.Script(bundle, { filename: 'packages/files/client.js' }).runInContext(context)
  assert.ok(loaded, 'bundle 没有调用 window.__ModuleLoader__.load')
  assert.equal(loaded.id, '@looooong/dsh-ssh-files')
  const exports = loaded.factory((id) => (id === 'react' ? React : null))
  assert.equal(exports.name, '@looooong/dsh-ssh-files')
  assert.equal(exports.inject.length, 1)
  assert.equal(exports.inject[0], 'slots')
  assert.equal(typeof exports.apply, 'function')
  assert.equal(exports.t('files.title'), '文件')
  assert.equal(exports.t('common.minutesAgo', { count: 3 }), '3 分钟前')
  // 宿主没注册 sidebarRightTabs 时只排一个 250ms 重试；卸载必须把 timer 清干净。
  const undo = exports.apply({ effect: (fn) => fn(), get: () => null })
  assert.equal(timers.size, 1, 'apply 后应有 1 个 tab 重试 timer')
  assert.equal([...timers.values()][0].ms, 250)
  undo()
  assert.equal(timers.size, 0, '卸载后还留着 timer（AGENTS §11）')
  // 没有 ctx.effect 的宿主走 fallback 路径，同样不泄漏 timer。
  const undo2 = exports.apply({ get: () => null })
  assert.equal(timers.size, 1)
  undo2()
  undo2()
  assert.equal(timers.size, 0)
})

test('18 个分片首行都是 // part:，且按文件名顺序进入 bundle', () => {
  const files = readdirSync(CLIENT_DIR).filter((name) => name.endsWith('.js')).sort()
  assert.deepEqual(files, PARTS)
  let cursor = -1
  for (const name of files) {
    const text = readFileSync(join(CLIENT_DIR, name), 'utf8')
    const lines = text.split('\n')
    assert.match(lines[0], /^\/\/ part: \S+ -- \S/u, `${name}: 首行不是 // part: 头`)
    const code = lines.slice(1).map((line) => line.trim()).find((line) => line && !line.startsWith('//') && !line.startsWith('/*'))
    assert.ok(code, `${name}: 没有可定位的代码行`)
    // The first code line is a marker, not a unique key: several parts share a
    // generic first line (83 starts with `Object.assign(DICT.zh, {`, which 45 also
    // has), so the search must continue past the previous part's position.
    const at = bundle.indexOf(code, cursor + 1)
    assert.ok(at > cursor, `${name}: 首个代码行未按顺序出现在 bundle（at=${at}, cursor=${cursor}）`)
    cursor = at
  }
})

test('bundle 不引用聚合客户端路径（split 包必须自包含）', () => {
  for (const needle of ['../lib/', '../../lib/', 'lib/client/']) {
    assert.equal(bundle.includes(needle), false, `bundle 出现聚合路径字样：${needle}`)
  }
})

test('package.json 发布客户端半：exports/files/dsh.client/scripts 齐全', () => {
  assert.equal(manifest.exports['./client'], './client.js')
  for (const entry of ['client.js', 'client', 'scripts/build-client.mjs', 'vendor']) {
    assert.ok(manifest.files.includes(entry), `files[] 缺 ${entry}（发布包会漏文件）`)
  }
  assert.equal(manifest.scripts['build:client'], 'node scripts/build-client.mjs')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  assert.deepEqual(manifest.dsh.client.inject, [
    '@deepseek-ai/dsh-client-ui-renderer',
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-primitives'
  ])
})

test('files[] 的每一项都真实存在于磁盘（glob 项要求目录里有匹配文件）', () => {
  const escape = (part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  for (const entry of manifest.files) {
    if (entry.includes('*')) {
      const slash = entry.lastIndexOf('/')
      const dir = join(PKG_DIR, entry.slice(0, slash))
      const pattern = entry.slice(slash + 1)
      assert.ok(existsSync(dir), `files[] 的 ${entry}: 目录不存在（${dir}）`)
      const re = new RegExp(`^${pattern.split('*').map(escape).join('.*')}$`, 'u')
      assert.ok(readdirSync(dir).some((name) => re.test(name)), `files[] 的 ${entry}: 目录里没有匹配文件`)
      continue
    }
    assert.ok(existsSync(join(PKG_DIR, entry)), `files[] 的 ${entry}: 不存在`)
  }
})

test('15-atoms.js 每个块都与聚合 35/62 源文件逐字相同（拒绝手改导致视觉漂移）', () => {
  assert.match(splitBlocks(atomText)[0], /^\/\/ part: 15-atoms -- /u, '15-atoms.js 缺 part 头')
  assert.equal(atomBlocks.length, ATOM_EXPECTED.length, '抽取块数量与清单不符')
  assert.deepEqual(atomBlocks.map(blockName), ATOM_EXPECTED)
  for (const [index, block] of atomBlocks.entries()) {
    const name = ATOM_EXPECTED[index]
    assert.ok(
      ATOM_SOURCES.some((source) => source.includes(block)),
      `15-atoms.js 的 ${name} 块在 lib/client/35-ui-primitives.js / 62-remote-browser.js 里找不到逐字原文：手改过（或换了版本），请回聚合源同步`
    )
  }
})

test('Icon / Spinner 各只有一份手绘声明 + 一份 35 桥接赋值（不允许第三份定义）', () => {
  assert.equal((atomText.match(/^ {4}function Icon\(/gmu) || []).length, 1)
  assert.equal((atomText.match(/^ {4}function Spinner\(/gmu) || []).length, 1)
  assert.equal((atomText.match(/^ {4}Icon = function Icon\(/gmu) || []).length, 1)
  assert.equal((atomText.match(/^ {4}Spinner = function Spinner\(/gmu) || []).length, 1)
  // 5 段桥接按 35 的原文顺序：drawIcon -> DSH_ICON_NAMES -> Icon 赋值 -> legacySpinner -> Spinner 赋值
  assert.match(atomText, /const drawIcon[\s\S]*const DSH_ICON_NAMES[\s\S]*Icon = function Icon[\s\S]*const legacySpinner[\s\S]*Spinner = function Spinner/u)
})

test('25-formatters.js 四个函数逐字来自 35，且与 15-atoms 不重名', () => {
  const text = readPkg('client/25-formatters.js')
  const blocks = splitBlocks(text).slice(1)
  assert.deepEqual(blocks.map(blockName), ['fmtBytes', 'fmtRelative', 'useVisibility', 'errorMessage'])
  const aggregate35 = readRepo('lib/client/35-ui-primitives.js')
  for (const block of blocks) {
    assert.ok(aggregate35.includes(block), `25-formatters.js 的块不是 35 的逐字原文：${block.split('\n')[0].trim()}`)
  }
  const atomNames = new Set(atomBlocks.map(blockName))
  for (const block of blocks) assert.equal(atomNames.has(blockName(block)), false, `15-atoms 与 25-formatters 重复定义 ${blockName(block)}`)
})

test('分片之间没有重复的顶层 const/function 定义（重复 const = SyntaxError）', () => {
  const seen = new Map()
  for (const name of PARTS) {
    const text = readFileSync(join(CLIENT_DIR, name), 'utf8')
    const pattern = /^ {4}(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^ {4}(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gmu
    for (const match of text.matchAll(pattern)) {
      const id = match[1] || match[2]
      const owner = seen.get(id)
      assert.equal(owner, undefined, `顶层 ${id} 在 ${owner} 与 ${name} 重复定义（同一 factory 内重复 const = SyntaxError）`)
      seen.set(id, name)
    }
  }
})

test('S4 接缝常量：语言 key、DICT、runtimeCtx / remoteFilesTabReady 只声明一次', () => {
  const locale = readPkg('client/10-locale.js')
  assert.ok(locale.includes("const LANG_KEY = 'dsh-ssh-remote.lang'"), '语言 key 必须与终端/聚合一致')
  assert.ok(locale.includes('const DICT = {'), '字典变量必须叫 DICT（S4 的 83/84 会 Object.assign(DICT.zh/en, …)）')
  const header = readPkg('client/00-header.js')
  assert.ok(header.includes('let runtimeCtx = null'), '00-header 必须声明 let runtimeCtx = null（84 会读它）')
  assert.ok(header.includes('let remoteFilesTabReady = false'), '00-header 必须声明 let remoteFilesTabReady = false（84 会读写它）')
  for (const name of PARTS.filter((part) => part !== '00-header.js')) {
    const text = readFileSync(join(CLIENT_DIR, name), 'utf8')
    assert.equal(/^ {4}let remoteFilesTabReady\b/mu.test(text), false, `${name} 又声明了 remoteFilesTabReady（重复 let = SyntaxError）`)
  }
})

test('S4 真接线：90-apply 无占位残留，30-styles 的 installFilesStyles 只在 apply 时拼 CSS', () => {
  const apply = readPkg('client/90-apply.js')
  // S4 removed the whole S3 placeholder surface.
  assert.doesNotMatch(apply, /PLACEHOLDER_/u, '90-apply 还留着 S3 占位常量')
  assert.doesNotMatch(apply, /TODO\(S4\)/u, '90-apply 还留着 TODO(S4) 接缝标记')
  assert.doesNotMatch(apply, /FilesTabPlaceholder|filesTabTitle/u, '90-apply 还留着占位组件')
  // The real wiring: one registration function, one service provider, one install.
  assert.match(apply, /^ {4}function registerFilesTabs\(ctx\)/mu)
  assert.match(apply, /^ {4}function provideFilesService\(ctx\)/mu)
  assert.match(apply, /^ {4}function installFilesClient\(ctx\)/mu)
  assert.match(apply, /ctx\.provide\('sshRemoteFiles'/u)
  assert.match(apply, /ensureFilesCloseHandler\(\)/u, '90-apply 必须用 84 现成的关闭处理器接线')
  assert.match(apply, /installFilesStyles\(\)/u)
  // 84 自带这些顶层名字（const/function），90-apply 再声明一次会让整包 SyntaxError。
  for (const name of ['REMOTE_FILES_KIND', 'REMOTE_FILES_ID', 'REMOTE_FILE_KIND', 'REMOTE_FILE_ID', 'REMOTE_FILES_PREFIX', 'REMOTE_FILE_PREFIX', 'parseRemoteAddress', 'remoteFilesAddress', 'remoteFileAddress', 'tabAddress', 'remotePathBase', 'remoteParentDir', 'activeFileEdits', 'RemoteFilesBody', 'RemoteFilePreviewBody', 'RemoteFilesTitle', 'RemoteFileTitle', 'openWorkspaceFiles']) {
    assert.equal(new RegExp(`^ {4}(?:const|let|var|function)\\s+${name}\\b`, 'mu').test(apply), false, `90-apply 定义了 ${name}，会与 84 撞名`)
  }

  // 样式四块在分片顶层只是 const；30 在它们之前执行，所以拼接只能发生在
  // installFilesStyles() 调用时（顶层拼会 TDZ 白屏）。
  const styles = readPkg('client/30-styles.js')
  assert.match(styles, /^ {4}function installFilesStyles\(\)/mu)
  assert.match(styles, /\[CSS_SYSTEM, CSS_ATOMS, CSS_FILES, CSS_TRANSFERS\]/u)
  assert.doesNotMatch(styles, /^ {4}const FILES_CSS = \[/mu, '30-styles 不许在顶层拼 CSS（TDZ）')
  for (const [file, symbol] of [
    ['31-styles-atoms.js', 'CSS_ATOMS'],
    ['32-styles-system.js', 'CSS_SYSTEM'],
    ['35-styles-files.js', 'CSS_FILES'],
    ['36-styles-transfers.js', 'CSS_TRANSFERS']
  ]) {
    const text = readPkg(`client/${file}`)
    assert.match(text, new RegExp(`^ {4}const ${symbol} = \``, 'mu'), `${file} 缺 ${symbol} 声明`)
    assert.ok(bundle.includes(`${symbol} = \``), `${file} 的 ${symbol} 没有进入 bundle`)
  }
  // 20-api 的别名：83/84 的 api(method, path, body) 调用点因此保持逐字。
  assert.match(readPkg('client/20-api.js'), /^ {4}const api = filesFetchJson$/mu)
})

test('语言包成对：DICT.zh 与 DICT.en 的 key 集合相等', () => {
  const code = readPkg('client/10-locale.js').split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n')
  const enAt = code.indexOf('en: {')
  assert.ok(enAt > 0, '找不到 DICT.en')
  // 只认「行首缩进 + 引号 key + 冒号」的字典项，避免把 t() 的三元表达式
  // （`? 'zh' : 'en'`）误当成 key。
  const keysOf = (text) => new Set([...text.matchAll(/^\s*'([^']+)':/gmu)].map((match) => match[1]))
  const zh = keysOf(code.slice(0, enAt))
  const en = keysOf(code.slice(enAt))
  assert.deepEqual([...zh].sort(), [...en].sort(), '中文/英文 key 不成对（i18n parity）')
  assert.ok(zh.has('files.title') && zh.has('files.loading'), 'S3 至少要有 files.title / files.loading')
})
