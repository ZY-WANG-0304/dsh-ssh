// 0.6.0 W8-A3: the regression lock for the virtual test harness.
//
// Two bases were written and smoke-tested by hand; this file makes that smoke
// repeatable so the "test inside a fully virtual environment" workflow cannot
// silently rot:
//
//   scripts/sandbox-env.mjs   env isolation: DSH_HOME/HOME/USERPROFILE + homedir()
//                             point into <tmp>/dsh-ssh-sandbox-*; assertIsolated()
//                             is fail-closed; the real ~/.dsh is only read for a
//                             before/after snapshot (group A).
//   scripts/sandbox-host.mjs  a fake DSH host: real loopback http carrier,
//                             in-process connection carrier, ctx.get/inject/
//                             effect/on, 404/405/500, reverse dispose (group B).
//
// Group C is the point of the whole exercise: the *real* plugin apply() runs
// inside a sandbox env, on the fake host, with every route served over
// 127.0.0.1 and no machine, no real DSH install, no real ~/.dsh write. Group D
// locks the degradation paths (missing carrier services, a throwing handler, an
// unresolved injection) so "only degrades, never throws" is enforced.
//
// Red lines this file itself observes: every test creates and disposes its own
// sandbox (no sharing across tests) and restores the env in a finally; nothing
// here reads/writes the real ~/.dsh except the read-only snapshot comparison;
// no outbound connection other than loopback; no real ssh/DSH binary.
//
// Run: node --test --test-reporter=tap test/0.6.0-sandbox-harness.test.mjs

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  TMP_ROOT_PREFIX,
  assertIsolated,
  createSandbox,
  installEnv,
  snapshotRealState,
  verifyRealStateUnchanged
} from '../scripts/sandbox-env.mjs'
import {
  MEMSOAK_ABS,
  MEMSOAK_REL,
  canonicalJson,
  createChaosRandom,
  evaluateWriteRoundTrip,
  memSampleCycles,
  memoryVerdict,
  resolveMemEvery,
  statusDrift
} from '../scripts/sandbox.mjs'
import { createFakeHost } from '../scripts/sandbox-host.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const ENV_KEYS = ['DSH_HOME', 'HOME', 'USERPROFILE']

// ---------------------------------------------------------------------------
// 工具：路径形态 / env 快照 / 控制台捕获 / 沙箱与宿主生命周期
// ---------------------------------------------------------------------------

/** 同一路径的字面形态与 realpath 形态（Windows 临时目录是 8.3 短名）。 */
function pathForms(target) {
  const forms = new Set([resolve(target)])
  try {
    forms.add(resolve(realpathSync.native(target)))
  } catch {
    // 不存在的路径只比字面形态：判据因此更严格，不会更松。
  }
  return [...forms]
}

function insideAny(parent, child) {
  const base = resolve(parent)
  for (const form of pathForms(child)) {
    for (const parentForm of pathForms(base)) {
      if (form === parentForm) return true
      if (form.startsWith(parentForm.endsWith(sep) ? parentForm : parentForm + sep)) return true
    }
  }
  return false
}

/** 逐字符快照三个环境变量，含「原本是否存在」这个事实。 */
function envSnapshot() {
  const snapshot = {}
  for (const key of ENV_KEYS) {
    snapshot[key] = { present: key in process.env, value: process.env[key] }
  }
  return snapshot
}

function assertEnvRestored(snapshot) {
  for (const key of ENV_KEYS) {
    const saved = snapshot[key]
    if (saved.present) {
      assert.equal(process.env[key], saved.value, `${key} 未逐字符恢复为原值`)
    } else {
      assert.equal(key in process.env, false, `${key} 原为 undefined，restore 后必须不存在（不能是字符串 "undefined"）`)
    }
  }
}

/** 真 apply() 会打日志；测试里捕获，避免刷屏，同时保留给失败诊断。 */
function captureConsole() {
  const saved = { log: console.log, warn: console.warn, error: console.error }
  const lines = []
  const sink = (...args) => {
    lines.push(args.map((value) => (typeof value === 'string' ? value : JSON.stringify(value))).join(' '))
  }
  console.log = sink
  console.warn = sink
  console.error = sink
  return {
    lines,
    restore() {
      console.log = saved.log
      console.warn = saved.warn
      console.error = saved.error
    }
  }
}

/**
 * 每个用例自己的沙箱：create → installEnv → body → finally restore + dispose。
 * restore/dispose 都是幂等的，所以 body 里再调一次也不会错。
 */
async function inSandbox(body) {
  const sandbox = createSandbox()
  const restore = installEnv(sandbox)
  try {
    return await body(sandbox, restore)
  } finally {
    try {
      restore()
    } finally {
      sandbox.dispose()
    }
  }
}

/** 只跑假宿主，不装 env、不 import 插件。 */
async function withHost(options, body) {
  const host = await createFakeHost(options)
  try {
    return await body(host)
  } finally {
    await host.close()
  }
}

/** `%TEMP%` 里当前所有假沙箱根目录名——用于「本次新建残骸」的差集断言。 */
function sandboxDirs() {
  return new Set(readdirSync(tmpdir()).filter((name) => name.startsWith(TMP_ROOT_PREFIX)))
}

/** 差集：`before` 之后新建、此刻仍存在的沙箱目录名（空数组 = 没留残骸）。 */
function freshSandboxDirs(before) {
  return [...sandboxDirs()].filter((name) => !before.has(name)).sort()
}

/**
 * 真插件集成助手：沙箱 env + 真 apply() + 假宿主，finally 里全部收回。
 * `await host.close()` 自带 settle（默认 100ms），在停 server 之前给 apply() 之后
 * 插件 detached 的 store.load() 落盘窗口，所以这里不需要测试侧硬等（见
 * scripts/sandbox-host.mjs 文件头「已知边界」）。
 */
let pluginModule = null
async function loadPlugin() {
  // 首次 import 发生在已经装好沙箱 env 之后，与驱动脚本的用法一致。
  if (!pluginModule) pluginModule = await import('../lib/index.js')
  return pluginModule
}

async function inPluginSandbox(body, options = {}) {
  const sandbox = createSandbox()
  const restore = installEnv(sandbox)
  const realStateBefore = snapshotRealState(sandbox.realHome)
  let host = null
  let capture = null
  try {
    sandbox.assertIsolated()
    const plugin = await loadPlugin()
    host = await createFakeHost(options)
    // 控制台捕获必须覆盖到 close() 之后：插件 detached 的 ready.then(...) 日志在
    // settle 窗口里才出现，若在此之前 restore，裸日志会插进 TAP 子进程的 stdout，
    // 偶尔把 TAP 流打断（本文件偶发假红的真实原因）。
    capture = captureConsole()
    assert.doesNotThrow(() => plugin.apply(host.ctx), '真 apply(ctx) 不应抛错')
    return await body({ sandbox, host, plugin, realStateBefore, logs: capture.lines })
  } finally {
    try {
      if (host) await host.close() // 默认 settleMs:100：先等 detached 落盘，再拆载体
      if (capture) capture.restore()
    } finally {
      try {
        restore()
      } finally {
        sandbox.dispose()
      }
    }
  }
}

// ---------------------------------------------------------------------------
// A. sandbox-env：环境隔离层
// ---------------------------------------------------------------------------

test('A1 createSandbox 建出 root/dshHome/home/.ssh/work，且都在系统临时目录之下', async () => {
  const sandbox = createSandbox()
  try {
    assert.ok(basename(sandbox.root).startsWith(TMP_ROOT_PREFIX), `临时根应以 ${TMP_ROOT_PREFIX} 开头: ${sandbox.root}`)
    for (const [label, dir] of [
      ['root', sandbox.root],
      ['dshHome', sandbox.dshHome],
      ['home', sandbox.home],
      ['.ssh', join(sandbox.home, '.ssh')],
      ['work', sandbox.work]
    ]) {
      assert.equal(existsSync(dir), true, `${label} 目录不存在: ${dir}`)
      assert.equal(insideAny(tmpdir(), dir), true, `${label} 不在 os.tmpdir() 之下: ${dir}`)
    }
    assert.equal(isAbsolute(sandbox.realHome), true, 'realHome 应是绝对路径')
    assert.equal(sandbox.realHomeSource, 'import', '默认真家目录来自模块 import 时的 homedir()')
    assert.equal(sandbox.realDshHome, join(sandbox.realHome, '.dsh'))
  } finally {
    sandbox.dispose()
  }
  assert.equal(existsSync(sandbox.root), false, 'dispose 后临时根必须删除')
})

test('A2 installEnv 把 homedir()/DSH_HOME 指向沙箱，restore 后逐字符回到原值', async () => {
  const before = envSnapshot()
  const realHomedir = homedir()
  const sandbox = createSandbox()
  const restore = installEnv(sandbox)
  try {
    assert.equal(homedir(), sandbox.home, 'homedir() 应解析到沙箱家目录')
    assert.equal(process.env.DSH_HOME, sandbox.dshHome)
    assert.equal(process.env.HOME, sandbox.home)
    assert.equal(process.env.USERPROFILE, sandbox.home)
  } finally {
    restore()
  }
  assertEnvRestored(before)
  assert.equal(homedir(), realHomedir, 'restore 后 homedir() 应回到真家目录')
  try {
    sandbox.assertIsolated()
    assert.fail('restore 之后不应再通过 assertIsolated')
  } catch (error) {
    assert.notEqual(error.code, undefined, 'restore 后 assertIsolated 必须以带 code 的错误失败')
  } finally {
    sandbox.dispose()
  }
})

test('A3 沙箱内 assertIsolated 通过（三条判据全部满足）', async () => {
  await inSandbox(async (sandbox) => {
    assert.doesNotThrow(() => assertIsolated(sandbox))
    assert.doesNotThrow(() => sandbox.assertIsolated())
  })
})

test('A4 fail-closed：把 DSH_HOME 改回真值后 assertIsolated throw，并指出判据', async () => {
  await inSandbox(async (sandbox) => {
    const realDshHome = join(sandbox.realHome, '.dsh')
    process.env.DSH_HOME = realDshHome
    try {
      assert.throws(
        () => assertIsolated(sandbox),
        (error) => {
          assert.equal(error.code, 'SANDBOX_ENV_DSH_HOME', '错误码应指出 DSH_HOME 判据')
          assert.match(error.message, /DSH_HOME/u)
          assert.ok(error.message.includes(realDshHome), '报错信息应带上当前（真）DSH_HOME 值')
          return true
        }
      )
    } finally {
      process.env.DSH_HOME = sandbox.dshHome
    }
    assert.doesNotThrow(() => assertIsolated(sandbox), '把 env 拨回沙箱后应重新通过')
  })
})

// ---------------------------------------------------------------------------
// C. 真插件集成：沙箱 env 里跑真 apply()，两条载体都走真 http/Response
// ---------------------------------------------------------------------------

const HEALTH_PATH = '/ssh-remote/health'

test('C1 真 apply(ctx) 不抛，且 webServer/connection 两个载体都注入成功', async () => {
  await inPluginSandbox(async ({ host }) => {
    const injected = new Map(host.injections.map((entry) => [entry.names.join(','), entry]))
    assert.equal(injected.get('webServer')?.resolved, true, 'injections 应记录 webServer resolved:true')
    assert.equal(injected.get('connection')?.resolved, true, 'injections 应记录 connection resolved:true')
    assert.ok(host.routes.length > 0, '真 apply() 之后 web 载体应登记了路由')
    assert.deepEqual(host.fatal, [], `apply() 不应产生 fatal: ${JSON.stringify(host.fatal)}`)
  })
})

test('C2 GET /ssh-remote/health 走真 http 返回 200 + ok:true + plugin', async () => {
  await inPluginSandbox(async ({ host }) => {
    const response = await fetch(`http://127.0.0.1:${host.port}${HEALTH_PATH}`)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.ok, true)
    assert.equal(body.plugin, '@looooong/dsh-ssh')
    assert.ok(host.requests.length >= 1, '假宿主应记录到这条请求')
    assert.deepEqual(host.fatal, [])
  })
})

// ---------------------------------------------------------------------------
// A（续）。sandbox-env：其余 fail-closed 判据、真环境只读比对、dispose 幂等
// ---------------------------------------------------------------------------

test('A5 fail-closed：root 指向真家目录的伪对象 throw', () => {
  const sandbox = createSandbox()
  try {
    const fake = {
      root: sandbox.realHome,
      dshHome: sandbox.dshHome,
      home: sandbox.home,
      work: sandbox.work,
      realHome: sandbox.realHome
    }
    assert.throws(
      () => assertIsolated(fake),
      (error) => {
        assert.equal(error.code, 'SANDBOX_ROOT_NOT_TMP', '沙箱根在真家目录上必须被拒')
        assert.match(error.message, /临时目录/u)
        return true
      }
    )
  } finally {
    sandbox.dispose()
  }
})

test('A6 fail-closed：root 指向 os.tmpdir() 之外（仓库根）throw', () => {
  const sandbox = createSandbox()
  try {
    const fake = {
      root: REPO_ROOT,
      dshHome: join(REPO_ROOT, 'dsh-home'),
      home: join(REPO_ROOT, 'home'),
      work: join(REPO_ROOT, 'work'),
      realHome: sandbox.realHome
    }
    assert.throws(
      () => assertIsolated(fake),
      (error) => {
        assert.equal(error.code, 'SANDBOX_ROOT_NOT_TMP', '仓库根不在临时目录之下，必须被拒')
        assert.match(error.message, /临时目录/u)
        return true
      }
    )
  } finally {
    sandbox.dispose()
  }
})

test('A7 沙箱内写一批文件后 verifyRealStateUnchanged().ok === true（真环境零改动）', () => {
  const sandbox = createSandbox()
  try {
    const before = snapshotRealState(sandbox.realHome)
    assert.equal(before.realHome, sandbox.realHome)
    assert.equal(before.target, join(sandbox.realHome, '.dsh', 'ssh-remote'))

    // 全部写在沙箱里：一旦隔离失效，这里会落到真 ~/.dsh，比对就会红。
    mkdirSync(join(sandbox.dshHome, 'ssh-remote'), { recursive: true })
    writeFileSync(join(sandbox.dshHome, 'ssh-remote', 'state.json'), '{"version":3}\n')
    writeFileSync(join(sandbox.home, '.ssh', 'known_hosts'), 'sandbox-only\n')
    writeFileSync(join(sandbox.work, 'note.txt'), 'x\n')

    // 真 DSH 实例每 ~5s 重写真 ~/.dsh/ssh-remote/state.json：允许它抖动，但其余文件仍严格
    // 比对；只有 jitter:true（且 ignored 恰好是 state.json）才是那个例外，且必须看得见。
    const check = verifyRealStateUnchanged(before, { jittery: ['state.json'] })
    assert.equal(check.ok, true, `真环境被改动: ${check.diffs.join(', ')}`)
    assert.equal(check.target, before.target)
    if (check.jitter) {
      assert.deepEqual(check.ignored, ['state.json'], '抖动例外生效时 ignored 必须恰好是 state.json')
    } else {
      assert.deepEqual(check.diffs, [], '严格通过时不允许有任何 diff')
      assert.deepEqual(check.ignored, [], '严格通过时不允许有任何排除项')
    }
  } finally {
    sandbox.dispose()
  }
})

test('A8 dispose 幂等：目录消失、env 收回、二次调用不抛', () => {
  const before = envSnapshot()
  const sandbox = createSandbox()
  const restore = installEnv(sandbox)
  try {
    assert.equal(existsSync(sandbox.root), true)
    assert.doesNotThrow(() => sandbox.dispose())
    assert.equal(sandbox.disposed, true)
    assert.equal(existsSync(sandbox.root), false, 'dispose 应删掉整个临时根')
    assertEnvRestored(before)
    assert.notEqual(process.env.DSH_HOME, sandbox.dshHome, 'dispose 后 DSH_HOME 必须收回')
    assert.doesNotThrow(() => sandbox.dispose(), '二次 dispose 必须是不抛的 no-op')
    assert.doesNotThrow(() => restore(), 'restore 本身也幂等')
  } finally {
    try {
      restore()
    } finally {
      sandbox.dispose()
    }
  }
  assertEnvRestored(before)
})

test('A9 快照遍历确定性处理条目消失，保留后续清单，其它错误仍 fail-closed', () => {
  // mock 只活在独立子进程；同步 Node 的 ESM 内建导出后，测试的是真正的文件系统调用点。
  // 每次注入都有命中计数，不依赖并发调度或等待时间，也不改产品模块的测试接口。
  const probe = `
    import assert from 'node:assert/strict'
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    import { join, relative, sep } from 'node:path'
    import { tmpdir } from 'node:os'
    import { mock } from 'node:test'
    import { snapshotRealState, verifyRealStateUnchanged } from './scripts/sandbox-env.mjs'
    const root = fs.mkdtempSync(join(tmpdir(), 'dsh-ssh-snapshot-probe-'))
    const home = join(root, 'home')
    const target = join(home, '.dsh', 'ssh-remote')
    fs.mkdirSync(join(target, 'b-parent', 'b-gone-dir'), { recursive: true })
    for (const path of ['a-gone-file', 'b-parent/a-kept', 'b-parent/b-gone-dir/child', 'b-parent/z-kept', 'z-kept']) {
      fs.writeFileSync(join(target, path), 'stable')
    }
    const originalStat = fs.lstatSync
    const originalRead = fs.readdirSync
    const rel = (path) => relative(target, path).split(sep).join('/')
    let mode = null
    const hits = []
    const inject = (operation, path) => {
      const name = rel(path)
      if (mode && mode.operation === operation && mode.path === name) {
        hits.push(operation + ':' + name)
        if (mode.remove) fs.rmSync(path, { recursive: true, force: true })
        throw Object.assign(new Error('injected ' + mode.code + ' at ' + name), { code: mode.code })
      }
    }
    mock.method(fs, 'lstatSync', (path, ...args) => {
      inject('lstat', path)
      return originalStat(path, ...args)
    })
    mock.method(fs, 'readdirSync', (path, ...args) => {
      inject('readdir', path)
      // 顺序固定，确保消失点之前和之后都真的有已检查/待检查的条目。
      return originalRead(path, ...args).sort((a, b) => a.name.localeCompare(b.name))
    })
    syncBuiltinESMExports()
    try {
      const before = snapshotRealState(home)
      assert.equal(before.error, undefined)
      for (const scenario of [
        { operation: 'lstat', path: 'a-gone-file', code: 'ENOENT', remove: true },
        { operation: 'readdir', path: 'b-parent/b-gone-dir', code: 'ENOENT', remove: true }
      ]) {
        mode = scenario
        const start = hits.length
        const snapshot = snapshotRealState(home)
        assert.equal(hits.length, start + 1, '必须精确命中一次消失调用')
        assert.equal(snapshot.error, undefined, snapshot.error)
        assert.deepEqual(snapshot.skipped, [scenario.path])
        const paths = snapshot.entries.map((entry) => entry.path)
        for (const kept of ['b-parent', 'b-parent/a-kept', 'b-parent/z-kept', 'z-kept']) {
          assert.ok(paths.includes(kept), '后续/已收集的稳定条目不能丢: ' + kept)
        }
        assert.equal(paths.some((path) => path === scenario.path || path.startsWith(scenario.path + '/')), false,
          '消失目录及其后代不能留下半截条目')
      }
      mode = null
      const changed = verifyRealStateUnchanged(before)
      assert.equal(changed.ok, false, '真实删除必须仍然被前后快照比对发现')
      for (const path of ['a-gone-file', 'b-parent/b-gone-dir', 'b-parent/b-gone-dir/child']) {
        assert.ok(changed.diffs.includes('- ' + path), '真实删除差异必须完整: ' + path)
      }
      const cleanBefore = snapshotRealState(home)
      for (const operation of ['lstat', 'readdir']) {
        for (const code of ['EACCES', 'EIO', 'ENOTDIR']) {
          mode = { operation, path: operation === 'lstat' ? 'b-parent/a-kept' : 'b-parent', code }
          const start = hits.length
          const snapshot = snapshotRealState(home)
          assert.equal(hits.length, start + 1, '错误分支必须命中')
          assert.ok(snapshot.error.startsWith(code + ':'), '非 ENOENT 错误不能被吞: ' + snapshot.error)
          assert.deepEqual(snapshot.skipped, [])
          const checked = verifyRealStateUnchanged(cleanBefore, { jittery: ['state.json'], atomicWrites: ['state.json'] })
          assert.equal(checked.ok, false, '快照读取错误必须导致验证失败')
          assert.ok(checked.diffs.some((diff) => diff.startsWith('! 跑后快照读取失败: ' + code)))
        }
      }
      mode = null
    } finally {
      mock.restoreAll()
      syncBuiltinESMExports()
      fs.rmSync(root, { recursive: true, force: true })
    }
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 10000
  })
  assert.equal(result.error, undefined, `确定性快照子进程未完成: ${result.error}`)
  assert.equal(result.status, 0, `确定性快照回归失败:\n${result.stderr}\n${result.stdout}`)
})

// ---------------------------------------------------------------------------
// B. sandbox-host：假宿主 + 真 loopback 载体
// ---------------------------------------------------------------------------

test('B1 createFakeHost 拿到正整数 port，未知路径走真 http 返回 404', async () => {
  await withHost(undefined, async (host) => {
    assert.equal(Number.isInteger(host.port), true, 'port 应是整数')
    assert.ok(host.port > 0, `port 应 > 0，实际 ${host.port}`)
    const response = await fetch(`http://127.0.0.1:${host.port}/nope`)
    assert.equal(response.status, 404)
    assert.equal(host.requests.length, 1)
    assert.equal(host.requests[0].path, '/nope')
    assert.equal(host.requests[0].status, 404)
  })
})

test('B2 webServer.register 后同路径 200，routes 镜像同步出现该 path', async () => {
  await withHost(undefined, async (host) => {
    const webServer = host.ctx.get('webServer')
    assert.ok(webServer && typeof webServer.register === 'function')
    const dispose = webServer.register({
      kind: 'exact',
      path: '/x',
      handler: (req, res) => {
        res.statusCode = 200
        res.setHeader('content-type', 'text/plain')
        res.end('x-ok')
      }
    })
    try {
      assert.ok(host.routes.some((item) => item.path === '/x'), 'routes 镜像应出现 /x')
      const response = await fetch(`http://127.0.0.1:${host.port}/x`)
      assert.equal(response.status, 200)
      assert.equal(await response.text(), 'x-ok')
    } finally {
      dispose()
    }
  })
})

test('B3 调用 disposer 后同路径回到 404，routes 镜像里的 path 也消失', async () => {
  await withHost(undefined, async (host) => {
    const dispose = host.ctx.get('webServer').register({
      path: '/gone',
      handler: (req, res) => {
        res.statusCode = 200
        res.end('alive')
      }
    })
    const url = `http://127.0.0.1:${host.port}/gone`
    assert.equal((await fetch(url)).status, 200)
    dispose()
    assert.equal(host.routes.some((item) => item.path === '/gone'), false)
    assert.equal((await fetch(url)).status, 404)
  })
})

test('B4 声明 methods:[\'GET\'] 的路由用 POST 命中返回 405', async () => {
  await withHost(undefined, async (host) => {
    const dispose = host.ctx.get('webServer').register({
      path: '/only-get',
      methods: ['GET'],
      handler: (req, res) => {
        res.statusCode = 200
        res.end('get-ok')
      }
    })
    try {
      const url = `http://127.0.0.1:${host.port}/only-get`
      assert.equal((await fetch(url)).status, 200)
      assert.equal((await fetch(url, { method: 'POST' })).status, 405)
    } finally {
      dispose()
    }
  })
})

test('B5 connectionFetch 返回真 Response 实例，缺路由时也是 Response(404)', async () => {
  await withHost(undefined, async (host) => {
    const dispose = host.ctx.get('connection').fetch.register({
      path: '/api/x',
      methods: ['GET'],
      fetch: async () => new Response('c-ok', { status: 200 })
    })
    try {
      const hit = await host.connectionFetch('/api/x')
      assert.equal(hit instanceof Response, true, 'connectionFetch 应返回真 Response')
      assert.equal(hit.status, 200)
      assert.equal(await hit.text(), 'c-ok')
      const miss = await host.connectionFetch('/api/missing')
      assert.equal(miss instanceof Response, true)
      assert.equal(miss.status, 404)
    } finally {
      dispose()
    }
  })
})

test('B6 close() 时 effect/inject 的 dispose 逆序执行（LIFO）', async () => {
  const host = await createFakeHost()
  const order = []
  try {
    host.ctx.effect(() => () => order.push('effect-a'), 'a')
    host.ctx.inject(['webServer'], () => () => order.push('inject-b'))
    host.ctx.effect(() => () => order.push('effect-c'), 'c')
    assert.equal(host.effects.length, 2)
    await host.close()
    assert.deepEqual(order, ['effect-c', 'inject-b', 'effect-a'], 'dispose 顺序必须与登记顺序相反')
    assert.deepEqual(host.effects.map((record) => record.disposed), [true, true])
  } finally {
    await host.close()
  }
})

test('B7 close() 后 unhandledRejection/uncaughtException 监听数回到基线', async () => {
  const rejectionBaseline = process.listenerCount('unhandledRejection')
  const exceptionBaseline = process.listenerCount('uncaughtException')
  const host = await createFakeHost()
  try {
    assert.equal(process.listenerCount('unhandledRejection'), rejectionBaseline + 1)
    assert.equal(process.listenerCount('uncaughtException'), exceptionBaseline + 1)
  } finally {
    await host.close()
  }
  assert.equal(process.listenerCount('unhandledRejection'), rejectionBaseline)
  assert.equal(process.listenerCount('uncaughtException'), exceptionBaseline)
})

test('B8 close() 幂等：重复调用不抛，server 停止监听', async () => {
  const host = await createFakeHost()
  await host.close()
  assert.equal(host.server.listening, false)
  await assert.doesNotReject(async () => {
    await host.close()
    await host.close()
  })
})

// ---------------------------------------------------------------------------
// C（续）。真插件集成：双载体一致、路由镜像回收、fatal、真环境零改动
// ---------------------------------------------------------------------------

test('C3 双载体一致：同一 health 路由 web 与 connectionFetch 状态码相同', async () => {
  await inPluginSandbox(async ({ host }) => {
    const web = await fetch(`http://127.0.0.1:${host.port}${HEALTH_PATH}`)
    const connection = await host.connectionFetch(HEALTH_PATH)
    assert.equal(connection instanceof Response, true, '桌面载体也要返回真 Response')
    assert.equal(connection.status, web.status, '双载体对同一路由必须给同一状态码')
    const webBody = await web.json()
    const connectionBody = await connection.json()
    assert.equal(webBody.ok, connectionBody.ok)
    assert.equal(webBody.plugin, connectionBody.plugin)
    assert.deepEqual(host.fatal, [])
  })
})

test('C4 真 apply() 后 routes 镜像非空，close() 后归零', async () => {
  await inPluginSandbox(async ({ host }) => {
    const before = host.routes.length
    assert.ok(before > 0, `apply() 后 web 载体路由数应 > 0，实际 ${before}`)
    assert.ok(
      host.routes.some((item) => item.path === HEALTH_PATH),
      'routes 镜像里应有 /ssh-remote/health'
    )
    await host.close()
    assert.equal(host.routes.length, 0, 'close() 释放载体后 routes 镜像必须归零')
    assert.equal(host.server.listening, false)
  })
})

test('C5 真 apply() 全流程 host.fatal 为空（进程级异常一条都没有）', async () => {
  await inPluginSandbox(async ({ host }) => {
    await fetch(`http://127.0.0.1:${host.port}${HEALTH_PATH}`)
    await host.connectionFetch(HEALTH_PATH)
    await fetch(`http://127.0.0.1:${host.port}/ssh-remote/does-not-exist`)
    assert.deepEqual(host.fatal, [], `不应有进程级 fatal: ${JSON.stringify(host.fatal)}`)
  })
})

test('C6 真 apply() 全流程后真 ~/.dsh 快照零改动（仅 state.json 抖动例外，显式可见）', async () => {
  await inPluginSandbox(async ({ host, realStateBefore }) => {
    const health = await fetch(`http://127.0.0.1:${host.port}${HEALTH_PATH}`)
    assert.equal(health.status, 200)
    await health.json()
    await host.connectionFetch(HEALTH_PATH)
    await host.close()
    // 真 DSH 实例（跑着这个 GUI 的进程）每 ~5s 原子写 ~/.dsh/ssh-remote/state.json：那是共享
    // 环境抖动，不是沙箱泄漏。写盘先落 `state.json.<pid>.<ts>.tmp` 再 rename；系统 I/O 被压满时
    // （全量套件并发、Windows 扫描/索引短锁 rename）这个临时文件会从「几乎瞬时」变成可见上百
    // 毫秒，逐项快照恰好撞进窗口就会看到 jittery 名单覆盖不到的 `+`/`- state.json.<pid>.<ts>.tmp`。
    // 所以除 jittery 之外再显式声明 atomicWrites：只豁免**已列文件**的严格 `<pid>.<ts>.tmp` 形状。
    // 严格比对仍优先，只有差异**全部**属于 state.json 家族时才排除重比；其余文件/路径变化仍红
    // （反证见 C6b/C6c）。
    const check = verifyRealStateUnchanged(realStateBefore, {
      jittery: ['state.json'],
      atomicWrites: ['state.json']
    })
    assert.equal(check.ok, true, `真 ~/.dsh 被改动: ${check.diffs.join(', ')}`)
    assert.equal(check.target, realStateBefore.target)
    if (check.jitter) {
      assert.deepEqual(
        check.ignored,
        ['state.json', 'state.json.<pid>.<ts>.tmp'],
        '抖动例外生效时必须显式报出 ignored（含原子写临时文件形状）'
      )
      assert.ok(
        check.diffs.every((diff) => /state\.json/u.test(diff)),
        `抖动例外只允许覆盖 state.json 家族，实际被忽略的条目: ${check.diffs.join(', ')}`
      )
      // 每条被豁免的差异必须是两种已知形状之一：state.json 的 stat 抖动，或严格数字形状的
      // 原子写临时文件；别的形状即使名字里带 state.json 也不许混进来。
      const STAT_JITTER = /^~ state\.json \((?:mtime|size \d+ → \d+)\)$/u
      const ATOMIC_TEMP = /^[-+~] state\.json\.\d+\.\d+\.tmp(?: \((?:mtime|size \d+ → \d+)\))?$/u
      for (const diff of check.diffs) {
        assert.ok(STAT_JITTER.test(diff) || ATOMIC_TEMP.test(diff), `被豁免的差异不在已知抖动形状内: ${diff}`)
      }
      for (const path of check.atomicTemps) {
        assert.match(path, /^state\.json\.\d+\.\d+\.tmp$/u, `atomicTemps 必须报实际被豁免的路径: ${path}`)
      }
    } else {
      assert.deepEqual(check.ignored, [], '严格通过时不允许有任何排除项')
      assert.deepEqual(check.atomicTemps, [], '严格通过时不允许覆盖任何原子写临时文件')
    }
  })
})

test('C6b 反证：jittery 例外不会掩盖真实改动（沙箱内写入仍 ok，合成 before 必红）', (t) => {
  const sandbox = createSandbox()
  try {
    const before = snapshotRealState(sandbox.realHome)
    if (before.missing || before.error) {
      t.skip(`真 ~/.dsh/ssh-remote 不可读（missing=${before.missing} error=${before.error}），合成快照反证无从下手`)
      return
    }

    // 1) 全部写在沙箱里（不该影响真环境）→ 带 jittery 参数也仍然通过。这条证明
    //    「例外」没有把整条比对变成绿灯开关。
    mkdirSync(join(sandbox.dshHome, 'ssh-remote'), { recursive: true })
    writeFileSync(join(sandbox.dshHome, 'ssh-remote', 'state.json'), '{"version":3}\n')
    writeFileSync(join(sandbox.home, '.ssh', 'known_hosts'), 'sandbox-only\n')
    const clean = verifyRealStateUnchanged(before, { jittery: ['state.json'] })
    assert.equal(clean.ok, true, `沙箱写入不该影响真环境: ${clean.diffs.join(', ')}`)
    if (clean.jitter) assert.deepEqual(clean.ignored, ['state.json'])
    else assert.deepEqual(clean.diffs, [])

    // 2) 合成 before：同时制造「抖动形状」与「名单外的真实改动」。名单外的任何差异都
    //    必须立即失败，且原始差异一条都不许被吞。
    const synthetic = { ...before, entries: (before.entries ?? []).map((entry) => ({ ...entry })) }
    const stateEntry = synthetic.entries.find((entry) => entry.path === 'state.json' && !entry.dir)
    const otherEntry = synthetic.entries.find((entry) => entry.path !== 'state.json' && !entry.dir)
    if (stateEntry) {
      stateEntry.mtimeMs += 1234 // → `~ state.json (mtime)`，抖动形状
    } else {
      synthetic.entries.push({ path: 'state.json', dir: false, size: 0, mtimeMs: 1 }) // → `- state.json`
    }
    const otherPath = otherEntry ? otherEntry.path : 'synthetic-proof.json'
    if (otherEntry) {
      otherEntry.mtimeMs += 1234 // → `~ <其它文件> (mtime)`
    } else {
      synthetic.entries.push({ path: otherPath, dir: false, size: 0, mtimeMs: 1 }) // → `- <其它文件>`
    }

    const poisoned = verifyRealStateUnchanged(synthetic, { jittery: ['state.json'] })
    assert.equal(
      poisoned.ok,
      false,
      `名单外的真实改动必须判红，实际 ok=${poisoned.ok} diffs=${poisoned.diffs.join(', ')}`
    )
    assert.equal(poisoned.jitter, false, '存在名单外差异时不许把结果标成抖动例外')
    assert.ok(
      poisoned.diffs.some((diff) => diff.includes(otherPath)),
      `diffs 必须保留名单外那条真实改动（${otherPath}），实际: ${poisoned.diffs.join(', ')}`
    )
    assert.ok(
      poisoned.diffs.some((diff) => diff.includes('state.json')),
      `即便同时抖了 state.json，原始差异也不许被吞，实际: ${poisoned.diffs.join(', ')}`
    )
    // 抖动参数不是「放行开关」：不带 jittery 的严格口径同样红。
    assert.equal(verifyRealStateUnchanged(synthetic).ok, false, '严格口径必须同样判红')
  } finally {
    sandbox.dispose()
  }
})

test('C6c 原子写临时文件例外只在显式 atomicWrites + 严格 pid.ts.tmp 形状下生效（反证）', (t) => {
  const sandbox = createSandbox()
  try {
    const before = snapshotRealState(sandbox.realHome)
    if (before.missing || before.error) {
      t.skip(`真 ~/.dsh/ssh-remote 不可读（missing=${before.missing} error=${before.error}），合成快照反证无从下手`)
      return
    }
    const baseEntries = (before.entries ?? []).map((entry) => ({ ...entry }))
    const syntheticWith = (extra) => ({
      ...before,
      entries: [...baseEntries.map((entry) => ({ ...entry })), { dir: false, size: 0, mtimeMs: 1, ...extra }]
    })
    const FAKE_TEMP = 'state.json.17128.1700000000000.tmp'
    const SNEAKY_TEMP = 'state.json.17128.evil.tmp'
    const OTHER_FILE_TEMP = 'bridge.json.17128.1700000000000.tmp'
    const NOT_REAL = 'w7c-synthetic-proof-not-a-real-file.json'

    // 1) 默认口径（只给 jittery，不给 atomicWrites）：合法形状的原子写临时文件不在豁免内 → 必红。
    const strict = verifyRealStateUnchanged(syntheticWith({ path: FAKE_TEMP }), { jittery: ['state.json'] })
    assert.equal(strict.ok, false, `未声明 atomicWrites 时原子写临时文件必须判红: ${strict.diffs.join(', ')}`)
    assert.ok(strict.diffs.some((diff) => diff.includes(FAKE_TEMP)), `原始差异不许被吞: ${strict.diffs.join(', ')}`)
    assert.equal(strict.jitter, false, '名单外差异存在时不许标成抖动例外')

    // 2) 显式 atomicWrites：同一合成 before → 绿，且 ignored/atomicTemps 显式可见。
    const excused = verifyRealStateUnchanged(syntheticWith({ path: FAKE_TEMP }), {
      jittery: ['state.json'],
      atomicWrites: ['state.json']
    })
    assert.equal(excused.ok, true, `显式 atomicWrites 应豁免合法形状的临时文件: ${excused.diffs.join(', ')}`)
    assert.equal(excused.jitter, true, '豁免生效时必须标成抖动例外')
    assert.deepEqual(excused.ignored, ['state.json', 'state.json.<pid>.<ts>.tmp'])
    assert.deepEqual(excused.atomicTemps, [FAKE_TEMP], 'atomicTemps 必须报出实际被豁免的临时文件路径')
    assert.ok(
      excused.diffs.some((diff) => diff.includes(FAKE_TEMP)),
      `被豁免的原始 diff 仍要可见（不许静默）: ${excused.diffs.join(', ')}`
    )

    // 3) 形状不严格 / 文件不在名单 → 仍红（例外不是前缀白名单）。
    const sneaky = verifyRealStateUnchanged(syntheticWith({ path: SNEAKY_TEMP }), {
      jittery: ['state.json'],
      atomicWrites: ['state.json']
    })
    assert.equal(sneaky.ok, false, '非 <pid>.<ts> 数字形状的 tmp 文件名必须判红，不许被前缀放过')
    assert.ok(sneaky.diffs.some((diff) => diff.includes(SNEAKY_TEMP)), `sneaky 差异必须保留: ${sneaky.diffs.join(', ')}`)
    assert.equal(sneaky.jitter, false)

    const otherFile = verifyRealStateUnchanged(syntheticWith({ path: OTHER_FILE_TEMP }), {
      jittery: ['state.json'],
      atomicWrites: ['state.json']
    })
    assert.equal(otherFile.ok, false, 'atomicWrites 只豁免显式列出的文件，其它文件的临时文件必须判红')
    assert.ok(
      otherFile.diffs.some((diff) => diff.includes(OTHER_FILE_TEMP)),
      `其它文件的差异必须保留: ${otherFile.diffs.join(', ')}`
    )

    // 4) 同时出现合法原子写临时文件与真正的名单外新增文件：整体仍必须红，且原始差异一条不吞。
    const mixedBefore = syntheticWith({ path: FAKE_TEMP })
    mixedBefore.entries.push({ path: NOT_REAL, dir: false, size: 0, mtimeMs: 1 })
    const mixed = verifyRealStateUnchanged(mixedBefore, { jittery: ['state.json'], atomicWrites: ['state.json'] })
    assert.equal(mixed.ok, false, '有名单外持久文件时，合法原子写临时文件不能把整条比对变成绿灯')
    assert.equal(mixed.jitter, false, '存在名单外差异时不许标成抖动例外')
    assert.ok(mixed.diffs.some((diff) => diff.includes(NOT_REAL)), `名单外持久文件必须保留: ${mixed.diffs.join(', ')}`)
    assert.ok(mixed.diffs.some((diff) => diff.includes(FAKE_TEMP)), `被判红时全部原始差异都要保留: ${mixed.diffs.join(', ')}`)
  } finally {
    sandbox.dispose()
  }
})

test('C6d 真驱动仅放行 state/bridge 数字原子写形状，未知路径与读取失败仍红', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-ssh-driver-proof-'))
  const cases = [
    ...['state', 'bridge'].flatMap((name) => ['add', 'remove', 'size', 'mtime'].map((action) => ({
      path: `${name}.json.123.456.tmp`, action, ok: true
    }))),
    ...['unknown.json.123.456.tmp', 'nested/state.json.123.456.tmp', 'state.json.pid.456.tmp',
      'bridge.json.123.ts.tmp', 'state.json.123.456.tmp.extra', 'state.json.evil.tmp',
      'state.json', 'bridge.json'].map((path) => ({ path, action: 'remove', ok: false })),
    { path: 'state.json.123.456.tmp', action: 'add', extra: 'unexpected.json', ok: false },
    { path: 'state.json.123.456.tmp', action: 'add', extra: 'late.json', late: 3, ok: false },
    { path: 'state.json.123.456.tmp', action: 'add', extra: 'later.json', late: 4, ok: false },
    { path: 'state.json.123.456.tmp', action: 'add', readError: true, ok: false }
  ]
  // 子进程在真实驱动第二次列合成 home 时才改文件，精确落在跑前/跑后快照之间。
  // 第三/四次列目录的反证锁住“重比期间也不能忽略新出现的未知文件”。
  const probe = `
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    import { join, resolve } from 'node:path'
    import { pathToFileURL } from 'node:url'
    import { mock } from 'node:test'
    const scenario = JSON.parse(process.env.SNAPSHOT_SCENARIO)
    const target = join(process.env.HOME, '.dsh', 'ssh-remote')
    const original = fs.readdirSync
    let reads = 0
    mock.method(fs, 'readdirSync', (path, ...args) => {
      if (resolve(path) === resolve(target)) {
        reads += 1
        if (reads === 2) {
          const file = join(target, scenario.path)
          if (scenario.action === 'remove') fs.rmSync(file)
          else if (scenario.action === 'mtime') fs.utimesSync(file, 100, 100)
          else fs.writeFileSync(file, 'new content')
          if (scenario.extra && !scenario.late) fs.writeFileSync(join(target, scenario.extra), 'unexpected')
        }
        if (reads === scenario.late) fs.writeFileSync(join(target, scenario.extra), 'unexpected')
        if (reads >= 2 && scenario.readError) throw Object.assign(new Error('injected read failure'), { code: 'EACCES' })
      }
      return original(path, ...args)
    })
    syncBuiltinESMExports()
    const driver = resolve('scripts/sandbox.mjs')
    process.argv = [process.execPath, driver, '--only=env', '--json']
    await import(pathToFileURL(driver).href)
  `
  try {
    for (const [index, scenario] of cases.entries()) {
      const home = join(root, String(index))
      const target = join(home, '.dsh', 'ssh-remote')
      mkdirSync(join(target, 'nested'), { recursive: true })
      for (const path of new Set(['state.json', 'bridge.json', 'stable.json', ...(scenario.action !== 'add' ? [scenario.path] : [])])) {
        writeFileSync(join(target, path), 'x')
      }
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
        cwd: REPO_ROOT,
        env: { ...process.env, HOME: home, USERPROFILE: home, SNAPSHOT_SCENARIO: JSON.stringify(scenario) },
        encoding: 'utf8',
        timeout: 10000
      })
      const label = JSON.stringify(scenario)
      assert.equal(result.error, undefined, `${label}: ${result.error}`)
      assert.equal(result.status, scenario.ok ? 0 : 1, `${label}: ${result.stderr}`)
      const report = JSON.parse(result.stdout.trim())
      assert.equal(report.ok, scenario.ok, label)
      assert.equal(report.phases.find((phase) => phase.name === 'env').status, 'pass', label)
      assert.equal(report.phases.find((phase) => phase.name === 'teardown').status, scenario.ok ? 'pass' : 'fail', label)
      assert.equal(report.realState.ok, scenario.ok, label)
      if (scenario.ok) {
        assert.equal(report.realState.jitter, true, label)
        assert.equal(report.realState.attempts, 2, label)
        assert.deepEqual(report.realState.atomicTemps, [scenario.path], label)
        assert.ok(report.realState.firstAttemptDiffs.some((diff) => diff.includes(scenario.path)), label)
        assert.ok(report.realState.ignored.includes('state.json.<pid>.<ts>.tmp'), label)
        assert.ok(report.realState.ignored.includes('bridge.json.<pid>.<ts>.tmp'), label)
      } else {
        const rejected = scenario.readError ? '! 跑后快照读取失败: EACCES' : scenario.extra ?? scenario.path
        assert.ok(report.realState.diffs.some((diff) => diff.includes(rejected)), `${label}: 原始失败差异不能丢失`)
        if (scenario.extra && !scenario.late) {
          assert.ok(report.realState.diffs.some((diff) => diff.includes(scenario.path)), '混合失败保留全部差异')
        }
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('C7 默认 close() 的 settle 生效：apply → close → dispose 后 %TEMP% 无本次新建残骸', async () => {
  const before = sandboxDirs()
  const sandbox = createSandbox()
  const restore = installEnv(sandbox)
  // 捕获要一直盖到 dispose：插件 detached 的 ready.then(...) 日志在 settle 窗口后才
  // 出现，提前 restore 会让裸日志插进 TAP 子进程 stdout，偶发打断 TAP 流。
  const capture = captureConsole()
  try {
    sandbox.assertIsolated()
    const plugin = await loadPlugin()
    const host = await createFakeHost()
    try {
      assert.doesNotThrow(() => plugin.apply(host.ctx), '真 apply(ctx) 不应抛错')
      // 真钩子：默认 close 先 settle 100ms，给插件 detached 的 store.load() 落盘，
      // 然后才停 server、释放载体——不再需要测试侧硬等。
      const closed = await host.close()
      assert.equal(closed.settled, true, '默认 close() 必须真的等过 settle 窗口')
      assert.equal(closed.settleMs, 100, '默认 settleMs 应为 100')
      assert.equal(host.settled, true, 'host.settled 应反映 settle 已跑过')
    } finally {
      await host.close() // 幂等：复用同一个 close promise，不叠加等待
    }
    restore()
    sandbox.dispose()
  } finally {
    try {
      restore()
    } finally {
      try {
        sandbox.dispose()
      } finally {
        capture.restore()
      }
    }
  }
  const fresh = freshSandboxDirs(before)
  // `%TEMP%` 是共享的：本仓库别的测试进程（并行跑测试的 agent）会同时建自己的
  // dsh-ssh-sandbox-*，把它们算进差集会制造假红。判据收窄到「本用例自己的沙箱根
  // 有没有被 settle 之后晚到的写重建」——这正是要证明的那条残骸。
  assert.equal(
    fresh.includes(basename(sandbox.root)),
    false,
    `settle 之后本用例的沙箱根被重建（残骸）: ${basename(sandbox.root)}；本次差集=${fresh.join(', ') || '∅'}`
  )
  assert.equal(existsSync(sandbox.root), false, '本用例的沙箱根必须已删除')
})

test('C8 快速关闭允许遗留（已记录的边界）：close({settleMs:0}) 不 hang、不抛，残骸由本用例清理', async () => {
  const before = sandboxDirs()
  const sandbox = createSandbox()
  const restore = installEnv(sandbox)
  // 同 C7：捕获盖住 close 之后的 detached 日志（本用例还会刻意等它露出残骸）。
  const capture = captureConsole()
  try {
    sandbox.assertIsolated()
    const plugin = await loadPlugin()
    const host = await createFakeHost()
    const startedAt = Date.now()
    let closed = null
    try {
      assert.doesNotThrow(() => plugin.apply(host.ctx), '真 apply(ctx) 不应抛错')
      closed = await host.close({ settleMs: 0 }) // 显式不等：detached 落盘可能晚到
    } finally {
      await host.close() // 幂等：复用同一个 promise，也不会补 settle
    }
    const elapsedMs = Date.now() - startedAt
    assert.equal(closed.settled, false, 'settleMs:0 是跳过，不应被记成「等过」')
    assert.equal(closed.settleMs, 0, '调用方请求的窗口长度应原样返回')
    assert.ok(elapsedMs < 2000, `快速关闭不应 hang：实际 ${elapsedMs}ms`)
    restore()
    sandbox.dispose()
    // 边界说明：这里**不**断言「没有残骸」——settleMs:0 之后 detached 的 state.json
    // 写在 dispose 之后才落盘，是已记录、已接受的边界（见 sandbox-host.mjs 文件头
    // 「已知边界」；因果等待要插件 drain 钩子，0.6.x 才做、记入 docs/BACKLOG.md）。
    // 本用例只等它露头，把本次自己的残骸清掉并断言清干净，不把一条已知缺陷伪装成绿灯。
    await new Promise((done) => setTimeout(done, 250))
    const observed = freshSandboxDirs(before)
    for (const name of observed) {
      // 只删本用例自己的沙箱根（同名复建），绝不清别的进程的沙箱。
      if (name === basename(sandbox.root)) {
        rmSync(join(tmpdir(), name), { recursive: true, force: true })
      }
    }
    const leftover = freshSandboxDirs(before)
    // 同 C7：只看本用例自己的沙箱根，别把并行测试进程的沙箱算成自己的残骸。
    assert.equal(
      leftover.includes(basename(sandbox.root)),
      false,
      `快速关闭的残骸未清干净: ${basename(sandbox.root)}；本次差集=${leftover.join(', ') || '∅'}`
    )
    assert.equal(existsSync(sandbox.root), false, '本用例的沙箱根必须已删除')
  } finally {
    try {
      restore()
    } finally {
      try {
        sandbox.dispose()
      } finally {
        capture.restore()
      }
    }
  }
})

// ---------------------------------------------------------------------------
// D. 反例/降级：服务缺失、handler 抛错、注入不满足
// ---------------------------------------------------------------------------

test('D1 两个载体服务都缺失时真 apply() 只降级：不抛、0 路由、请求 404、fatal 空', async () => {
  await inPluginSandbox(
    async ({ host }) => {
      assert.equal(host.routes.length, 0, '没有 webServer 载体就不该登记任何路由')
      const injected = new Map(host.injections.map((entry) => [entry.names.join(','), entry]))
      assert.equal(injected.get('webServer')?.resolved, false, 'missing service must be resolved:false')
      assert.equal(injected.get('connection')?.resolved, false)
      const response = await fetch(`http://127.0.0.1:${host.port}${HEALTH_PATH}`)
      assert.equal(response.status, 404)
      assert.deepEqual(host.fatal, [])
    },
    { services: { webServer: null, connection: null } }
  )
})

test('D2 handler 抛错 → 500 且 transportErrors 记一条，宿主仍能应答下一个请求', async () => {
  await withHost(undefined, async (host) => {
    const dispose = host.ctx.get('webServer').register({
      path: '/boom',
      handler: () => {
        throw new Error('boom')
      }
    })
    try {
      const boom = await fetch(`http://127.0.0.1:${host.port}/boom`)
      assert.equal(boom.status, 500)
      assert.equal(host.transportErrors.length, 1)
      assert.match(host.transportErrors[0].message, /boom/u)
      // 宿主没被 handler 炸掉：下一条请求照常分派。
      const next = await fetch(`http://127.0.0.1:${host.port}/nope`)
      assert.equal(next.status, 404)
      assert.deepEqual(host.fatal, [])
    } finally {
      dispose()
    }
  })
})

test('D3 ctx.inject 拿不到服务时不回调，记录下来 resolved:false', async () => {
  await withHost(undefined, async (host) => {
    let calls = 0
    const dispose = host.ctx.inject(['llm'], () => {
      calls += 1
      return () => {}
    })
    try {
      assert.equal(calls, 0, '服务缺失时 callback 不应执行')
      const last = host.injections.at(-1)
      assert.deepEqual(last.names, ['llm'])
      assert.equal(last.resolved, false)
      assert.doesNotThrow(() => dispose())
    } finally {
      dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// E. soak 内存基线（W8-E）：慢漏检测。判定/采样点是 scripts/sandbox.mjs 导出的纯函数，
//    这里直接 import 真实现，不复制逻辑；E3 起真 driver 验证 --json 形状与单行输出。
// ---------------------------------------------------------------------------

const MiB = 1024 * 1024

/**
 * 合成采样序列：入参是每个点期望的 heapUsed（MiB），rss 取 heap 的 3 倍 + 40 MiB 常数。
 * 形状与 runSoak 里 push 的 `{cycle, heapUsed, rss}` 一致（只有数字，没有 memoryUsage 对象）。
 */
function syntheticSamples(heapMiB) {
  return heapMiB.map((value, index) => ({
    cycle: (index + 1) * 2,
    heapUsed: Math.round(value * MiB),
    rss: Math.round(value * MiB * 3 + 40 * MiB)
  }))
}

test('E1 memoryVerdict：前 1/4 vs 后 1/4 中位数，双阈值同时满足才判泄漏', () => {
  // ① 持平：12 个点都在 ~20 MiB 附近小幅波动 → 不泄漏。
  const flatVerdict = memoryVerdict(syntheticSamples([20, 21, 19, 20, 22, 20, 19, 21, 20, 20, 21, 19]))
  assert.equal(flatVerdict.samples, 12)
  assert.equal(flatVerdict.leak, false, `持平时不该判泄漏: ${JSON.stringify(flatVerdict)}`)

  // ② 抖动大但尾部中位数没长：中间有 90/88/85 MiB 的尖峰，前 1/4 与后 1/4 的中位数仍相近。
  //    这条是「不许因为 Windows/GC 抖动就红」的直接锁。
  const jitteryVerdict = memoryVerdict(syntheticSamples([20, 90, 21, 85, 70, 25, 22, 88, 20, 23, 21, 24]))
  assert.equal(jitteryVerdict.leak, false, `单点尖峰不该判泄漏: ${JSON.stringify(jitteryVerdict)}`)
  assert.ok(
    jitteryVerdict.growthBytes < MEMSOAK_ABS,
    `尾部中位数没长，growthBytes 应远小于绝对阈值: ${jitteryVerdict.growthBytes}`
  )

  // ③ 尾部大涨：50 MiB → 100 MiB（增长 50 MiB = 1.0 倍），两条阈值都超 → 泄漏。
  const risingVerdict = memoryVerdict(syntheticSamples([50, 50, 51, 50, 60, 70, 80, 90, 99, 100, 100, 100]))
  assert.equal(risingVerdict.leak, true, `尾部 1.0 倍 / 50 MiB 增长必须判泄漏: ${JSON.stringify(risingVerdict)}`)
  assert.equal(risingVerdict.base, 50 * MiB)
  assert.equal(risingVerdict.tail, 100 * MiB)
  assert.equal(risingVerdict.growthBytes, 50 * MiB)
  assert.equal(risingVerdict.growthRatio, 1)

  // ④ 只满足绝对阈值：涨 40 MiB，但基线 200 MiB → 比例 0.2 < 0.5 → 不泄漏。
  const absoluteOnly = memoryVerdict(syntheticSamples([200, 200, 201, 200, 210, 220, 230, 235, 239, 240, 240, 240]))
  assert.ok(absoluteOnly.growthBytes > MEMSOAK_ABS, `本例绝对量应超阈值: ${absoluteOnly.growthBytes}`)
  assert.ok(absoluteOnly.growthRatio < MEMSOAK_REL)
  assert.equal(absoluteOnly.leak, false, '只超绝对阈值、比例不够 → 不泄漏（两条同时满足才算）')

  // ⑤ 只满足相对阈值：10 MiB → 30 MiB（2.0 倍）但只涨 20 MiB < 24 MiB → 不泄漏。
  const relativeOnly = memoryVerdict(syntheticSamples([10, 10, 10, 11, 15, 20, 25, 28, 29, 30, 30, 30]))
  assert.ok(relativeOnly.growthRatio > MEMSOAK_REL, `本例比例应超阈值: ${relativeOnly.growthRatio}`)
  assert.ok(relativeOnly.growthBytes < MEMSOAK_ABS)
  assert.equal(relativeOnly.leak, false, '只超相对阈值、绝对量不够 → 不泄漏（两条同时满足才算）')

  // ⑥ 边界：没有采样 / 只有 1 个采样点时没有趋势可言，一律不判泄漏，且 growthBytes 是数字 0。
  const emptyVerdict = memoryVerdict([])
  assert.deepEqual(
    { samples: emptyVerdict.samples, leak: emptyVerdict.leak, growthBytes: emptyVerdict.growthBytes },
    { samples: 0, leak: false, growthBytes: 0 }
  )
  const singleVerdict = memoryVerdict(syntheticSamples([20]))
  assert.equal(singleVerdict.samples, 1)
  assert.equal(singleVerdict.leak, false, '只有 1 个采样点不许判泄漏')
  assert.equal(singleVerdict.growthBytes, 0)

  // RSS 与 heap 各自取中位数（只做记录，不参与泄漏判定）。
  assert.equal(flatVerdict.rssBase, 20 * MiB * 3 + 40 * MiB)
  assert.ok(Number.isFinite(flatVerdict.rssTail))
})

test('E2 采样点：--soak=8 --mem-every=4 → 2 个点；默认间隔 = max(1, floor(cycles/20))', () => {
  // 显式 --mem-every 原样生效。
  assert.equal(resolveMemEvery(8, 4), 4)
  assert.deepEqual(memSampleCycles(8, 4), [4, 8], '--soak=8 --mem-every=4 应在第 4、8 轮各采一次')
  assert.ok(memSampleCycles(8, 4).length >= 2, '判定至少要 2 个采样点')

  // 默认值：10 轮 → 每轮（10 个点）；200 轮 → 每 10 轮（20 个点）。
  assert.equal(resolveMemEvery(10, null), 1)
  assert.equal(memSampleCycles(10, null).length, 10)
  assert.equal(resolveMemEvery(200, null), 10)
  assert.equal(memSampleCycles(200, null).length, 20)
  assert.equal(memSampleCycles(200, 10).at(-1), 200, '最后一个采样点应落在末轮')

  // 非法/缺失的显式间隔回退到默认公式，不抛错、不产生 0 或 NaN 个点。
  assert.equal(resolveMemEvery(40, undefined), 2)
  assert.equal(resolveMemEvery(40, 0), 2)
  assert.equal(resolveMemEvery(40, -3), 2)
  assert.deepEqual(memSampleCycles(0, 5), [])
})

test('E3 真 driver --soak=8 --mem-every=4 --json：stdout 单行、soak.memory 全是数字、samples=2', () => {
  const run = spawnSync(
    process.execPath,
    ['scripts/sandbox.mjs', '--only=soak', '--soak=8', '--mem-every=4', '--json'],
    { cwd: REPO_ROOT, encoding: 'utf8', timeout: 120000 }
  )
  assert.equal(
    run.status,
    0,
    `driver 应 exit 0，实际 ${run.status}；stderr 末尾: ${String(run.stderr ?? '').slice(-2000)}`
  )
  const lines = String(run.stdout ?? '').trim().split('\n')
  assert.equal(lines.length, 1, `--json 时 stdout 必须恰好一行，实际 ${lines.length} 行`)
  const report = JSON.parse(lines[0])
  assert.equal(report.ok, true)

  const memory = report.soak?.memory
  assert.ok(memory && typeof memory === 'object', `--json 必须有 soak.memory: ${JSON.stringify(report.soak)}`)
  for (const key of ['base', 'tail', 'growthBytes', 'growthRatio', 'rssBase', 'rssTail', 'samples']) {
    assert.equal(typeof memory[key], 'number', `soak.memory.${key} 必须是数字，实际 ${JSON.stringify(memory[key])}`)
    assert.equal(Number.isFinite(memory[key]), true, `soak.memory.${key} 必须是有限数字`)
  }
  assert.equal(memory.samples, 2, '--soak=8 --mem-every=4 应采到 2 个点')
  assert.equal(report.soak.memSamples.length, 2, '原始采样点也应进 --json（诊断用）')
  assert.equal(report.soak.memEvery, 4)

  const soakPhase = report.phases.find((phase) => phase.name === 'soak')
  assert.equal(soakPhase?.status, 'pass', `soak phase 应 pass: ${JSON.stringify(soakPhase)}`)
  assert.match(soakPhase.detail, /mem=\{/u, 'detail 里必须始终打印 mem= 绝对值（无论 pass/fail）')
  assert.match(soakPhase.detail, /samples/u)
})

// ---------------------------------------------------------------------------
// Group F (0.6.0 W8-F): the chaos phase — deterministic fault injection + recovery.
//
// The point is NOT "the route sometimes 500s": it is "when a route throws / the
// transport is cut / the response is truncated / half the concurrent traffic
// fails, the host process does not crash, no process-level exception escapes,
// and the route is back to its baseline status the moment injection is removed".
// Everything is driven by a fixed-seed PRNG (createChaosRandom) so these tests
// assert exact numbers instead of "at least something happened".
// ---------------------------------------------------------------------------

/** Run `node scripts/sandbox.mjs` with `--only=chaos --json` and parse the single JSON line. */
function runChaosOnly(extraArgs = []) {
  const result = spawnSync(process.execPath, ['scripts/sandbox.mjs', '--only=chaos', '--json', ...extraArgs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120000
  })
  assert.equal(result.signal, null, `chaos driver 不应被信号杀死: ${result.signal}`)
  const stdout = String(result.stdout ?? '')
  const lines = stdout.split(/\r?\n/u).filter((line) => line.length > 0)
  assert.equal(lines.length, 1, `--json 的 stdout 必须恰好一行 JSON，实际 ${lines.length} 行:\n${stdout}`)
  const report = JSON.parse(lines[0])
  return { result, report }
}

test('F1 chaos PRNG：同一 seed 序列逐位一致、不同 seed 不同，洗牌确定且不改入参', () => {
  const sequence = (seed, count) => {
    const random = createChaosRandom(seed)
    return Array.from({ length: count }, () => random.int(1000))
  }
  const first = sequence(0x5eed, 64)
  const second = sequence(0x5eed, 64)
  assert.deepEqual(second, first, '同一 seed 两次的 PRNG 序列必须逐位相同（确定性门禁的基础）')
  assert.notDeepEqual(sequence(0x5eee, 64), first, '不同 seed 的序列必须不同，否则 seed 形同虚设')
  assert.equal(first.length, 64)
  assert.ok(
    first.every((value) => Number.isInteger(value) && value >= 0 && value < 1000),
    'PRNG 输出必须落在 [0,maxExclusive) 内'
  )

  // 注入目标用 shuffle 选：同一 seed 必须打乱出同一顺序，且是原列表的排列、不修改入参。
  const source = Array.from({ length: 12 }, (_, index) => `route-${index}`)
  const shuffledA = createChaosRandom(7).shuffle(source)
  const shuffledB = createChaosRandom(7).shuffle(source)
  assert.deepEqual(shuffledA, shuffledB, '同一 seed 的 shuffle 必须确定')
  assert.deepEqual([...shuffledA].sort(), [...source].sort(), 'shuffle 必须只是重新排列，不增删元素')
  assert.deepEqual(source, Array.from({ length: 12 }, (_, index) => `route-${index}`), 'shuffle 不许改动入参')
})

test('F2 真 driver --only=chaos --chaos-rounds=4 --json：exit 0、单行、rounds=4、escapes=[]', () => {
  const { result, report } = runChaosOnly(['--chaos-rounds=4'])
  assert.equal(result.status, 0, `chaos 快速跑应 exit 0，stderr:\n${result.stderr}`)
  assert.equal(report.ok, true)
  assert.equal(report.exitCode, 0)
  assert.equal(report.chaos.rounds, 4)
  assert.equal(report.chaos.seed, 0x5eed, '默认种子必须是 0x5EED(24301)，不许随运行变化')
  assert.deepEqual(report.chaos.escapes, [], '不许有 unhandledRejection/uncaughtException 逃逸')
  assert.deepEqual(report.chaos.timeouts, [], '半截响应/断连都必须在硬超时内 settle（不许 hang）')
  assert.deepEqual(report.chaos.mismatched, [], '每类注入的契约与解除后的恢复都必须成立')
  assert.equal(report.chaos.processAlive, true)
  assert.equal(report.chaos.recovery, 'ok')

  const chaosPhase = report.phases.find((phase) => phase.name === 'chaos')
  assert.equal(chaosPhase?.status, 'pass', `chaos phase 应 pass: ${JSON.stringify(chaosPhase)}`)
  assert.match(chaosPhase.detail, /rounds=4\b/u)
  assert.match(chaosPhase.detail, /seed=24301\b/u)
  assert.match(chaosPhase.detail, /processAlive=true/u)
  assert.match(chaosPhase.detail, /recovery=ok/u)
  assert.match(chaosPhase.detail, /escapes=\[\]/u)
  assert.match(chaosPhase.detail, /timeouts=\[\]/u)

  // rounds=4 的确定性预算：单点注入按 throw/abort/half 轮换（2 throw / 1 abort / 1 half），
  // 并发混合 6 任务里 3 个失败（throw,abort,throw）→ throw=4, abort=2, half=1。
  assert.deepEqual(
    report.chaos.injected,
    { throw: 4, abort: 2, half: 1 },
    '固定种子 + 固定 rounds 下注入计数必须逐位可复现（不是「跑到什么算什么」）'
  )
  // 顺序必须更新成十个 phase（0.6.0 W8-G 在 parity 与 load 之间插入 write），
  // 且 chaos 在 load 之后、soak 之前。
  const names = report.phases.map((phase) => phase.name)
  assert.deepEqual(names, ['env', 'boot', 'sweep', 'parity', 'write', 'load', 'chaos', 'soak', 'dwell', 'teardown'])
})

test('F3 chaos 注入不是空跑：三类都真的发生、processAlive=true、recovery=ok、路由未被污染', () => {
  // rounds=3 → throw/abort/half 各一轮；--chaos-concurrency=2 → 并发混合 1 正常 + 1 失败(throw)。
  // 所以 throw=2（单点 1 + 混合 1）能证明「混合并发里确实注入了」，而不是只在单点上跑过。
  const { result, report } = runChaosOnly(['--chaos-rounds=3', '--chaos-concurrency=2'])
  assert.equal(result.status, 0, `chaos 快速跑应 exit 0，stderr:\n${result.stderr}`)
  const injected = report.chaos.injected
  assert.ok(injected.throw > 0, 'throw 注入必须真的发生（500 + JSON 错误体一类）')
  assert.ok(injected.abort > 0, 'abort 注入必须真的发生（传输被掐断一类）')
  assert.ok(injected.half > 0, 'half 注入必须真的发生（半截响应一类）')
  assert.equal(injected.throw + injected.abort + injected.half, 4, `注入总数应为 4（rounds=3 + 混合 1 失败）: ${JSON.stringify(injected)}`)
  assert.equal(report.chaos.processAlive, true, '注入期间进程/宿主必须存活')
  assert.equal(report.chaos.recovery, 'ok', '解除注入后必须恢复基线状态码（否则 recovery=failed）')

  const chaosPhase = report.phases.find((phase) => phase.name === 'chaos')
  assert.equal(chaosPhase?.status, 'pass')
  // 恢复证据在 detail 里；chaos 宿主已在 finally 里 close，活动句柄必须回到基线 ±1。
  assert.match(chaosPhase.detail, /injected=\{throw:2,abort:1,half:1\}/u)
  assert.equal(report.chaos.escapes.length, 0)
  assert.equal(report.chaos.timeouts.length, 0)
  // 注入只允许命中被 arm 的路由：宿主侧除注入自身记账外的 transportErrors 一律失败
  // （mismatched 为空即证明没有意外 5xx / 解析错误被吞掉）。
  assert.deepEqual(report.chaos.mismatched, [])
})

// ---------------------------------------------------------------------------
// Group G (0.6.0 W8-G): the write phase — reversible write round-trips whose
// pass/fail hinges on the GET read-back, not on a 200. The point of G2 in
// particular is to prove the *judge* rejects an implementation that only looks
// at the write status (a write that was silently dropped would otherwise pass).
// ---------------------------------------------------------------------------

/** Run `node scripts/sandbox.mjs --only=write --json` and parse the single JSON line. */
function runWriteOnly(extraArgs = []) {
  const result = spawnSync(process.execPath, ['scripts/sandbox.mjs', '--only=write', '--json', ...extraArgs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120000
  })
  assert.equal(result.signal, null, `write driver 不应被信号杀死: ${result.signal}`)
  const stdout = String(result.stdout ?? '')
  const lines = stdout.split(/\r?\n/u).filter((line) => line.length > 0)
  assert.equal(lines.length, 1, `--json 的 stdout 必须恰好一行 JSON，实际 ${lines.length} 行:\n${stdout}`)
  const report = JSON.parse(lines[0])
  return { result, report }
}

test('G1 真 driver --only=write --json：exit 0、单行、roundTrips=ok、residue=none、created>=1', () => {
  const { result, report } = runWriteOnly()
  assert.equal(result.status, 0, `write 快速跑应 exit 0，stderr 末尾:\n${String(result.stderr ?? '').slice(-2000)}`)
  assert.equal(report.ok, true)
  assert.equal(report.exitCode, 0)

  const write = report.write
  assert.ok(write && typeof write === 'object', `--json 必须有 write 段: ${JSON.stringify(report.write)}`)
  assert.equal(write.roundTrips, 'ok', `roundTrips 必须是 'ok'，实际 ${JSON.stringify(write.roundTrips)}`)
  assert.equal(write.residue, 'none', `residue 必须是 'none'，实际 ${JSON.stringify(write.residue)}`)
  assert.ok(Number.isInteger(write.created) && write.created >= 1, `created 必须是 >=1 的整数: ${JSON.stringify(write.created)}`)
  assert.ok(Number.isInteger(write.updated) && write.updated >= 1, `updated 必须是 >=1 的整数: ${JSON.stringify(write.updated)}`)
  assert.ok(Number.isInteger(write.deleted) && write.deleted >= 1, `deleted 必须是 >=1 的整数: ${JSON.stringify(write.deleted)}`)
  // 每个可逆往返都要有一个反操作：删掉的必须和建出来的一样多（否则 residue=none 是假的）。
  assert.equal(write.deleted, write.created, `created/deleted 必须配平: ${JSON.stringify({ created: write.created, deleted: write.deleted })}`)

  // 做不了闭环的写路由必须被显式列出来（不能静默忽略）；POST-only 的终端 4 条必须在里面。
  assert.ok(Array.isArray(write.skippedWrites) && write.skippedWrites.length > 0, 'skippedWrites 不许为空')
  for (const row of write.skippedWrites) {
    assert.equal(typeof row.path, 'string', `skippedWrites 每项必须有 path: ${JSON.stringify(row)}`)
    assert.ok(String(row.reason ?? '').length > 0, `skippedWrites 每项必须有 reason: ${JSON.stringify(row)}`)
  }
  const skippedPaths = write.skippedWrites.map((row) => row.path)
  for (const path of ['/ssh-remote/terminal/open', '/ssh-remote/terminal/input', '/ssh-remote/terminal/resize', '/ssh-remote/terminal/close']) {
    assert.ok(skippedPaths.includes(path), `POST-only 的 ${path} 必须出现在 skippedWrites 里: ${JSON.stringify(skippedPaths)}`)
  }
  // 已闭环的写路由不允许同时还在 skipped 里（自相矛盾）。
  for (const path of ['/ssh-remote/hosts/save', '/ssh-remote/hosts/delete', '/ssh-remote/settings', '/ssh-remote/forwards/action', '/ssh-remote/hosts/routes']) {
    assert.equal(skippedPaths.includes(path), false, `已闭环的 ${path} 不许出现在 skippedWrites`)
  }

  const writePhase = report.phases.find((phase) => phase.name === 'write')
  assert.equal(writePhase?.status, 'pass', `write phase 应 pass: ${JSON.stringify(writePhase)}`)
  assert.match(writePhase.detail, /created=\d+/u)
  assert.match(writePhase.detail, /updated=\d+/u)
  assert.match(writePhase.detail, /deleted=\d+/u)
  assert.match(writePhase.detail, /roundTrips=ok/u)
  assert.match(writePhase.detail, /residue=none/u)
  assert.match(writePhase.detail, /skippedWrites=\[/u)

  // --only=write 通过 requires 自动带前置，但必须只跑这四条；其余标 skip 而不是假 pass。
  const statuses = Object.fromEntries(report.phases.map((phase) => [phase.name, phase.status]))
  assert.equal(statuses.env, 'pass')
  assert.equal(statuses.boot, 'pass')
  assert.equal(statuses.sweep, 'pass')
  assert.equal(statuses.write, 'pass')
  assert.equal(statuses.teardown, 'pass')
  for (const name of ['parity', 'load', 'chaos', 'soak', 'dwell']) {
    assert.equal(statuses[name], 'skip', `${name} 未选中必须是 skip，不能算 pass`)
  }
})

test('G2 判定器只认回读：写 200 但 GET 无变化判失败、还原不回基线判失败、200 才通过', () => {
  const baseline = { pollIntervalMs: 5000, hideProjectDeviceNames: false }
  // 关键反例：写请求 200，但回读与基线一模一样 —— 说明写被丢弃/没生效，必须判失败。
  const dropped = evaluateWriteRoundTrip({
    route: 'POST /ssh-remote/settings',
    writeStatus: 200,
    expectedWriteStatus: 200,
    baseline,
    afterWrite: { ...baseline },
    afterRestore: { ...baseline }
  })
  assert.equal(dropped.ok, false, '「只验 200、不验回读」的实现在这里必须被判失败')
  assert.match(dropped.reason, /假绿|副作用不可见/u, `失败原因必须点明回读没变化: ${dropped.reason}`)

  // 写后回读变了、但反操作没回到基线 → 写脏了，也必须判失败。
  const dirty = evaluateWriteRoundTrip({
    route: 'POST /ssh-remote/settings',
    writeStatus: 200,
    expectedWriteStatus: 200,
    baseline,
    afterWrite: { ...baseline, pollIntervalMs: 7777 },
    afterRestore: { ...baseline, pollIntervalMs: 7777 }
  })
  assert.equal(dirty.ok, false, '还原后与基线不一致必须判失败')
  assert.match(dirty.reason, /写脏|未回到基线/u)

  // 状态码不符合契约也不行（404/500 不算成功）。
  const wrongStatus = evaluateWriteRoundTrip({
    route: 'POST /ssh-remote/settings',
    writeStatus: 500,
    expectedWriteStatus: 200,
    baseline,
    afterWrite: { ...baseline, pollIntervalMs: 7777 },
    afterRestore: { ...baseline }
  })
  assert.equal(wrongStatus.ok, false)
  assert.match(wrongStatus.reason, /状态码/u)

  // 唯一通过形状：200 + 回读可见副作用 + 反操作后深比较回到基线。
  const good = evaluateWriteRoundTrip({
    route: 'POST /ssh-remote/settings',
    writeStatus: 200,
    expectedWriteStatus: 200,
    baseline,
    afterWrite: { ...baseline, pollIntervalMs: 7777 },
    afterRestore: { ...baseline }
  })
  assert.equal(good.ok, true, `合规往返必须通过: ${good.reason}`)

  // 字段顺序不影响深比较（GET 投影由 JSON.parse 而来，键顺序不是契约）。
  assert.equal(
    canonicalJson({ a: 1, b: { c: 2, d: [{ e: 3, f: 4 }] } }),
    canonicalJson({ b: { d: [{ f: 4, e: 3 }], c: 2 }, a: 1 }),
    'canonicalJson 必须与键顺序无关'
  )
  assert.notEqual(canonicalJson({ a: 1 }), canonicalJson({ a: 2 }), 'canonicalJson 必须能分辨不同值')
})

test('G3 残留判定：全量 GET 状态分布真跑一致、比较器能抓出单条漂移', () => {
  // 真跑一遍：phase 内部会重打全量 GET 并逐条比较，residue=none 就是「后 == 前」的证据。
  const first = runWriteOnly()
  assert.equal(first.result.status, 0, `write 应 exit 0，stderr 末尾:\n${String(first.result.stderr ?? '').slice(-2000)}`)
  const beforeMap = new Map(
    first.report.sweep.results
      .filter((row) => Number.isInteger(row.status) && row.status > 0)
      .map((row) => [row.path, row.status])
  )
  assert.ok(beforeMap.size > 0, 'sweep 必须给出非空的 GET 状态基线')
  assert.equal(first.report.write.residue, 'none', 'phase 自己必须报 residue=none')

  // 比较器本身：同一份分布零漂移；只改一条必须精确抓到那条（不是「整体看起来差不多」）。
  assert.deepEqual(statusDrift(beforeMap, beforeMap), [], '同一份状态分布必须零漂移')
  const flippedPath = [...beforeMap.keys()].find((path) => beforeMap.get(path) === 200) ?? [...beforeMap.keys()][0]
  const flippedStatus = beforeMap.get(flippedPath) === 500 ? 503 : 500
  const tampered = new Map(beforeMap)
  tampered.set(flippedPath, flippedStatus)
  const drift = statusDrift(beforeMap, tampered)
  assert.equal(drift.length, 1, `只改一条必须只报一条漂移: ${JSON.stringify(drift)}`)
  assert.deepEqual(drift[0], { path: flippedPath, expected: beforeMap.get(flippedPath), actual: flippedStatus })
  assert.equal(statusDrift(beforeMap, new Map([...beforeMap].filter(([path]) => path !== flippedPath))).length, 1, '少了路由也算漂移')

  // 再真跑一遍：两次全量 GET 分布必须逐位相同（residue 判定不能靠一次运气）。
  const second = runWriteOnly()
  assert.equal(second.result.status, 0, `write 第二次应 exit 0，stderr 末尾:\n${String(second.result.stderr ?? '').slice(-2000)}`)
  const secondMap = new Map(
    second.report.sweep.results
      .filter((row) => Number.isInteger(row.status) && row.status > 0)
      .map((row) => [row.path, row.status])
  )
  assert.deepEqual(statusDrift(beforeMap, secondMap), [], '两次真跑的 GET 状态分布必须一致')
  assert.equal(second.report.write.residue, 'none')
})

// ---------------------------------------------------------------------------
// G4–G8: 有界等待回基线（write flake 的正面回归锁）
//
// write phase 结尾的残留判定曾经是「sleep 后单次采样」：负载下 OS 释放 socket/计时器是
// 异步的，单次采样会把「还在关」误判成「泄漏」（见 docs/sandbox-testing.md §5.3）。
// 现在改成 `waitForBaseline` 有界轮询（最长 2s、每 25ms 一次）。下面用注入的 now/sleep
// 把「第一次就干净 / 第三次才干净 / 一直不干净 / 零差形状」钉死，**不真等**；另一条静态
// 断言防止实现被改回单次采样。
//
// 导入写在追加块里，是为了不动文件顶部既有的 import 块（本文件对既有 37 例是纯追加）。
// ---------------------------------------------------------------------------

import { readFileSync } from 'node:fs'

import { numericDelta, waitForBaseline } from '../scripts/sandbox.mjs'

test('G4 waitForBaseline：第一次采样就干净 → clean:true / attempts:1，且 firstCleanAtMs 有值', async () => {
  const clock = { ms: 0 }
  const sleeps = []
  const result = await waitForBaseline({
    baseline: { TCPSocketWrap: 1, Timeout: 2 },
    sample: () => ({ TCPSocketWrap: 1, Timeout: 2 }),
    now: () => clock.ms,
    sleep: async (ms) => {
      sleeps.push(ms)
    }
  })
  assert.equal(result.clean, true)
  assert.equal(result.attempts, 1, '第一次就干净不该多采')
  assert.notEqual(result.firstCleanAtMs, null, 'firstCleanAtMs 必须是有值的数字，不是 null')
  assert.equal(result.firstCleanAtMs, 0, '第一次采样即刻干净，相对开始时刻应为 0ms')
  assert.deepEqual(result.lastDelta, {}, '干净时 delta 必须为空对象')
  assert.deepEqual(sleeps, [], '第一次就干净不该 sleep —— 不允许靠「放慢」变绿')
})

test('G5 waitForBaseline：第 3 次采样才干净 → clean:true / attempts:3（证明不是单次采样）', async () => {
  const clock = { ms: 0 }
  let calls = 0
  const result = await waitForBaseline({
    baseline: { TCPSocketWrap: 1 },
    timeoutMs: 2000,
    everyMs: 25,
    sample: () => {
      calls += 1
      return calls < 3 ? { TCPSocketWrap: 2 } : { TCPSocketWrap: 1 }
    },
    now: () => clock.ms,
    sleep: async (ms) => {
      clock.ms += ms
    }
  })
  assert.equal(result.clean, true)
  assert.equal(result.attempts, 3, '第 3 次才干净就必须采 3 次；attempts:1 说明退回了单次采样')
  assert.equal(calls, 3)
  assert.equal(result.firstCleanAtMs, 50, '前两次各等 25ms，第一次采到干净应记在 50ms')
})

test('G6 waitForBaseline：一直不干净 → clean:false、lastDelta 非空、firstCleanAtMs===null（判定没放宽）', async () => {
  const clock = { ms: 0 }
  const result = await waitForBaseline({
    baseline: { TCPSocketWrap: 1, Timeout: 0 },
    timeoutMs: 100,
    everyMs: 25,
    sample: () => ({ TCPSocketWrap: 2, Timeout: 0 }),
    now: () => clock.ms,
    sleep: async (ms) => {
      clock.ms += ms
    }
  })
  assert.equal(result.clean, false, '超时仍有差必须判失败，绝不能 clean:true')
  assert.deepEqual(result.lastDelta, { TCPSocketWrap: 1 }, 'lastDelta 必须留下「最后还差什么」，供失败诊断')
  assert.equal(result.firstCleanAtMs, null, '从未干净时 firstCleanAtMs 必须是 null')
  assert.ok(result.attempts >= 2, `必须有界轮询多次再下结论: attempts=${result.attempts}`)
  assert.ok(result.elapsedMs >= 100, `必须真的等满超时窗口: elapsedMs=${result.elapsedMs}`)
})

test('G7 numericDelta：多增/多减/两者为零时的 delta 形状（零项不出现）', () => {
  assert.deepEqual(numericDelta({ A: 1, B: 2 }, { A: 4, B: 2 }), { A: 3 }, '只报变化项，零变化不出现')
  assert.deepEqual(numericDelta({ A: 4 }, { A: 1 }), { A: -3 }, '减少要报负数')
  assert.deepEqual(numericDelta({ A: 1, B: 2 }, { A: 1, B: 2 }), {}, '两边一致必须空对象 —— 这就是 clean 的判据')
  assert.deepEqual(numericDelta({ A: 1, B: 2, C: 3 }, { A: 1, B: 5, C: 3 }), { B: 3 }, '多项时只留变动项')
  assert.deepEqual(numericDelta({}, { A: 2 }), { A: 2 }, '新增 key 按 0 起算')
  assert.deepEqual(numericDelta({ A: 2 }, {}), { A: -2 }, '消失 key 按 0 起算')
  assert.deepEqual(numericDelta(null, undefined), {}, '空入参按空对象处理，不抛')
})

test('G8 静态断言：runWrite 残留判定必须用 waitForBaseline 且超时>=1000ms，且不允许 WF_DEBUG 脚手架回来', () => {
  const source = readFileSync(resolve(REPO_ROOT, 'scripts', 'sandbox.mjs'), 'utf8')
  const start = source.indexOf('async function runWrite(')
  assert.ok(start >= 0, 'scripts/sandbox.mjs 必须仍有 async function runWrite(')
  const end = source.indexOf('\n}\n', start)
  assert.ok(end > start, 'runWrite 函数体必须能被定位（顶格 } 收尾）')
  const runWriteBody = source.slice(start, end)
  assert.match(
    runWriteBody,
    /waitForBaseline\(/u,
    'runWrite 的残留判定必须调用 waitForBaseline，不许改回「sleep 后单次采样」'
  )
  const timeout = runWriteBody.match(/WRITE_BASELINE_TIMEOUT_MS\s*=\s*(\d+)/u) ?? source.match(/const WRITE_BASELINE_TIMEOUT_MS\s*=\s*(\d+)/u)
  assert.ok(timeout, 'WRITE_BASELINE_TIMEOUT_MS 必须仍被定义（有界等待的窗口是契约的一部分）')
  assert.ok(Number(timeout[1]) >= 1000, `有界等待窗口必须 >=1000ms，实际 ${timeout[1]}ms`)
  assert.equal(source.includes('WF_DEBUG'), false, '调试脚手架 WF_DEBUG 不许回到 scripts/sandbox.mjs')
  assert.equal(source.includes('[wfdbg]'), false, '调试脚手架 [wfdbg] 不许回到 scripts/sandbox.mjs')
  assert.equal(source.includes('[wfhandles]'), false, '调试脚手架 [wfhandles] 不许回到 scripts/sandbox.mjs')
})

// ---------------------------------------------------------------------------
// G9: close-wait 竞态的确定性回归（red-first）
//
// `destroy()` 会**同步**把 destroyed/closed 置 true，但 `close` 事件（以及句柄从
// getActiveResourcesInfo 里消失）是之后异步补上的。旧逻辑在 response `end` 看到
// `socket.destroyed === true` 就直接 resolve，把「已置标志、close 还没发」的 socket 当成
// 已关 —— 负载下 write 残留就会抓到这一个 TCPSocketWrap。下面用可控 stub 把这一帧钉死：
// destroyed/closed 已是 true 时 `awaitSocketClose` 必须仍挂 close 监听、只在 emit('close')
// 之后 resolve。实现若退回「认标志直接 resolve」，本例必红。
//
// 同一例还静态锁 `runWrite` 的探针设备：必须带 truthy 的 `disconnectedAt`、在
// `hosts/save` 之前定义、并作为 body 真正发出——否则插件的可见性轮询会在写窗口里
// 真的去连 `127.0.0.1:2222`（开发机上常有无关服务在听），把半开 socket / 1.8s
// 重试 sleep 混进 write 的残留判定。去掉这行（修复前的 HEAD）必须变红。
// ---------------------------------------------------------------------------

import { awaitSocketClose } from '../scripts/sandbox.mjs'

/** 让测试完全控制 `close` 何时发出：destroyed/closed 可以提前是 true。 */
function closeControlledSocket({ destroyed = true, closed = true } = {}) {
  const listeners = new Map()
  return {
    destroyed,
    closed,
    once(event, callback) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(callback)
      return this
    },
    emit(event) {
      const list = listeners.get(event) ?? []
      listeners.delete(event)
      for (const callback of list) callback()
    },
    hasListener(event) {
      return (listeners.get(event) ?? []).length > 0
    }
  }
}

/** 从 `start` 之后第一个 `{` 起按花括号配对切出对象字面量文本（跳过字符串里的括号）。 */
function sliceObjectLiteral(source, start) {
  const open = source.indexOf('{', start)
  if (open < 0) return ''
  let depth = 0
  let quote = ''
  for (let index = open; index < source.length; index += 1) {
    const ch = source[index]
    if (quote) {
      if (ch === '\\') index += 1
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open, index + 1)
    }
  }
  return ''
}

/**
 * 静态锁：`runWrite` 的探针设备必须保存为「已断开」，插件的可见性轮询才会跳过它。
 *
 * 返回 `null` 表示通过；返回字符串是具体原因（失败信息可诊断，而不是只报 false）。
 */
function probeNotPolledProblem(source) {
  const marker = 'const devicePayload ='
  const at = source.indexOf(marker)
  if (at < 0) return 'runWrite 里找不到 const devicePayload ='
  const literal = sliceObjectLiteral(source, at)
  if (!literal) return 'devicePayload 不是可解析的对象字面量'
  const code = literal.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\n]*/gu, '')
  if (!/\bkind\s*:\s*['"]ssh['"]/u.test(code)) {
    return '探针必须仍是 ssh 设备（锁的是保存状态，不是换 kind 绕过）'
  }
  if (!/\bport\s*:\s*2222\b/u.test(code)) {
    return '探针端口必须保持 2222（锁的是轮询跳过，不是换端口绕过）'
  }
  const field = code.match(/\bdisconnectedAt\s*:\s*([^,\n}]+)/u)
  if (!field) return 'devicePayload 缺少 disconnectedAt：可见性轮询会真连 127.0.0.1:2222'
  const value = field[1].trim()
  if (/^(?:''|""|null|undefined|false|0)$/u.test(value)) {
    return `disconnectedAt 必须是 truthy，实际是 ${value}`
  }
  const saveAt = source.indexOf("'/ssh-remote/hosts/save'")
  if (saveAt < 0) return '找不到 hosts/save 的写请求'
  if (at > saveAt) return 'devicePayload 必须在 hosts/save 之前定义'
  const saveCall = source.slice(saveAt, saveAt + 400)
  if (!/\bbody\s*:\s*devicePayload\b/u.test(saveCall)) {
    return 'hosts/save 必须把 devicePayload 作为 body 发出（锁的是真正保存的探针）'
  }
  return null
}

/**
 * 静态链锁（可见性轮询侧）：`lib/index.js` 的 poll 选设备时必须排除 `host.disconnectedAt`。
 * 探针设备即使保存了 `disconnectedAt`，轮询选择器不排除它，后台仍会去连 2222。
 *
 * 返回 `null` 表示通过；返回字符串是具体原因。
 */
function pollSkipsDisconnectedProblem(indexSource) {
  const pollAt = indexSource.indexOf('const poll = async () =>')
  if (pollAt < 0) return 'lib/index.js 里找不到 const poll = async () =>（可见性轮询）'
  const selection = indexSource
    .slice(pollAt)
    .match(/store\.hosts\.filter\(\(host\)\s*=>\s*([^\n]+?)\)/u)
  if (!selection) return 'poll 里找不到 store.hosts.filter((host) => …) 的设备选择器'
  const predicate = selection[1]
  if (!/!\s*host\.disconnectedAt\b/u.test(predicate)) {
    return 'poll 选择器必须排除 host.disconnectedAt（否则已断开的探针仍会被轮询）'
  }
  if (!/host\.serviceState\s*!==\s*'stopped'/u.test(predicate)) {
    return 'poll 选择器必须仍排除 serviceState === stopped（不要用改这里来换锁）'
  }
  return null
}

/**
 * 静态链锁（保存侧）：`hosts/save` 必须把 `body.host` 原样交给 `store.upsertHost`，
 * 且 `upsertHost` 必须保留 `disconnectedAt`。任一处丢字段，探针就重新可被轮询。
 *
 * 返回 `null` 表示通过；返回字符串是具体原因。
 */
function saveKeepsDisconnectedProblem(saveSource, storeSource) {
  const saveAt = saveSource.indexOf("route('/ssh-remote/hosts/save'")
  if (saveAt < 0) return 'lib/routes/hosts.js 里找不到 /ssh-remote/hosts/save 路由'
  const saveSlice = saveSource.slice(saveAt, saveAt + 1200)
  if (!/store\.upsertHost\(\s*body\.host\s*\|\|\s*\{\}\s*\)/u.test(saveSlice)) {
    return 'hosts/save 必须把 body.host 原样交给 store.upsertHost（重建对象会丢字段）'
  }
  const upsertAt = storeSource.indexOf('async upsertHost(')
  if (upsertAt < 0) return 'lib/store.js 里找不到 async upsertHost('
  const upsertSlice = storeSource.slice(upsertAt, upsertAt + 4000)
  if (
    !/disconnectedAt\s*:\s*String\(\s*input\.disconnectedAt\s*\?\?\s*existing\?\.disconnectedAt\s*\?\?\s*''\s*\)/u.test(
      upsertSlice
    )
  ) {
    return 'store.upsertHost 必须保留 input.disconnectedAt（否则保存时字段被丢掉，轮询就跳过不了）'
  }
  return null
}

test('G9 awaitSocketClose：destroyed/closed 已为 true 但 close 未发时必须继续等（关掉 write 误红的 close 竞态）', async () => {
  const socket = closeControlledSocket()
  let resolved = false
  const waited = awaitSocketClose(socket).then(() => {
    resolved = true
  })
  assert.equal(socket.destroyed, true, 'stub 模拟 destroy() 已同步置 destroyed')
  assert.equal(socket.closed, true, 'stub 模拟 closed 也已是 true')
  assert.equal(
    socket.hasListener('close'),
    true,
    'destroyed/closed 已为 true 也必须挂 close 监听；认标志直接 resolve 就漏了这一句（旧 bug）'
  )
  assert.equal(resolved, false, 'close 未发出前绝不许 resolve：那会把还没释放的句柄当成已关')
  socket.emit('close')
  await waited
  assert.equal(resolved, true, 'close 发出后才允许 resolve')

  // 无连接（socket 为空）直接 resolve，不挂监听、不抛。
  await awaitSocketClose(null)
  await awaitSocketClose(undefined)

  // 静态锁：writeRequest 必须把 socket 交给 awaitSocketClose，且不许回到 destroyed 短路。
  const source = readFileSync(resolve(REPO_ROOT, 'scripts', 'sandbox.mjs'), 'utf8')
  const start = source.indexOf('async function writeRequest(')
  assert.ok(start >= 0, 'scripts/sandbox.mjs 必须仍有 async function writeRequest(')
  const end = source.indexOf('\n}\n', start)
  assert.ok(end > start, 'writeRequest 函数体必须能被定位（顶格 } 收尾）')
  const body = source.slice(start, end)
  assert.match(body, /awaitSocketClose\(socket\)/u, 'writeRequest 必须等 socket 的 close 事件，而不是认 destroyed 标志')
  assert.equal(
    /if\s*\(\s*!socket\s*\|\|\s*socket\.destroyed\s*\)/u.test(body),
    false,
    'writeRequest 不许保留「!socket || socket.destroyed 就直接 resolve」的旧短路（close 竞态的根因）'
  )

  // 静态锁：探针设备必须保存为「已断开」，插件可见性轮询才会跳过它，绝不落到真实 2222。
  const probeProblem = probeNotPolledProblem(source)
  assert.equal(probeProblem, null, probeProblem ?? '')

  // 反向自检（red-first 的可重复版）：删掉 disconnectedAt 等价于修复前的 HEAD，
  // 锁必须报「缺少 disconnectedAt」；否则会退化成「文件里出现过这几个字就算过」。
  const payload = sliceObjectLiteral(source, source.indexOf('const devicePayload ='))
  const mutated = payload.replace(/\n[^\S\n]*\bdisconnectedAt\s*:\s*[^,\n}]+(?:,\s*)?/u, '')
  assert.notEqual(mutated, payload, '自检前提：devicePayload 里确实有可移除的 disconnectedAt')
  assert.equal(
    probeNotPolledProblem(source.replace(payload, () => mutated)),
    'devicePayload 缺少 disconnectedAt：可见性轮询会真连 127.0.0.1:2222',
    '去掉 disconnectedAt 后锁必须变红，证明这条断言真的在锁修复而不是空转'
  )

  // 静态链锁：生产轮询排除 + hosts/save 原样转发 + store 保留字段，三环缺一，探针修复就失效。
  const indexSource = readFileSync(resolve(REPO_ROOT, 'lib', 'index.js'), 'utf8')
  const saveSource = readFileSync(resolve(REPO_ROOT, 'lib', 'routes', 'hosts.js'), 'utf8')
  const storeSource = readFileSync(resolve(REPO_ROOT, 'lib', 'store.js'), 'utf8')
  const pollProblem = pollSkipsDisconnectedProblem(indexSource)
  assert.equal(pollProblem, null, pollProblem ?? '')
  const saveProblem = saveKeepsDisconnectedProblem(saveSource, storeSource)
  assert.equal(saveProblem, null, saveProblem ?? '')

  // 反向自检：分别拿掉过滤条件、把原样转发换成重建对象、让 store 只读 existing，
  // 三个锁必须各自变红——保证锁的是链，而不是「文件里出现过这几个字」。
  const unfiltered = indexSource.replace(' !host.disconnectedAt &&', '')
  assert.notEqual(unfiltered, indexSource, '自检前提：poll 选择器里确有可移除的 !host.disconnectedAt')
  assert.equal(
    pollSkipsDisconnectedProblem(unfiltered),
    'poll 选择器必须排除 host.disconnectedAt（否则已断开的探针仍会被轮询）',
    '删掉轮询过滤后锁必须变红'
  )
  const rebuilt = saveSource.replace(
    'store.upsertHost(body.host || {})',
    "store.upsertHost({ ...body.host, disconnectedAt: '' })"
  )
  assert.notEqual(rebuilt, saveSource, '自检前提：save 里确有可替换的 upsertHost(body.host || {})')
  assert.equal(
    saveKeepsDisconnectedProblem(rebuilt, storeSource),
    'hosts/save 必须把 body.host 原样交给 store.upsertHost（重建对象会丢字段）',
    '把原样转发换成重建对象后锁必须变红'
  )
  const dropped = storeSource.replace(
    "disconnectedAt: String(input.disconnectedAt ?? existing?.disconnectedAt ?? '')",
    "disconnectedAt: String(existing?.disconnectedAt ?? '')"
  )
  assert.notEqual(dropped, storeSource, '自检前提：store 里确有可替换的 disconnectedAt 归一化')
  assert.equal(
    saveKeepsDisconnectedProblem(saveSource, dropped),
    'store.upsertHost 必须保留 input.disconnectedAt（否则保存时字段被丢掉，轮询就跳过不了）',
    'store 不再读 input.disconnectedAt 后锁必须变红'
  )
})
