// 0.6.0 W7B H-4：SEC-09 豁免表的「动态失败」回归。
//
// 背景（analysis/optimize/reports/w7a-host-audit.md H-4）：SEC-09 静态门禁
// （test/0.6.0-security-static-gate.test.mjs）曾把 25 个原始错误出口 pin 成
// 「已知可接受」。静态 pin 只证明「这几行还是原始写法」，不证明「触发时真的
// 不泄漏」；而它们的触发条件都是失败路径，会把本机绝对路径带进 HTTP 响应体：
//
//   * known-hosts：forget/confirm 会 await persistKnownHosts()，写盘失败时
//     `<store.root>/known_hosts.json` 会进 400 体；
//   * route-routes：store.patchHost() 写 state.json 失败时，fs 报错带
//     `<store.root>/state.json`；
//   * metrics：采样失败保留原始 message（连不上时含本机私钥路径）；
//   * forwards：端口扫描失败的 200 降级行 `error: errorText(error)`；
//   * terminal：打开失败透传（连接阶段错误可含本机密钥路径）；
//   * files-extra：file-is-directory 直回 error.message、editor-unavailable
//     的启动失败带本机可执行文件路径。
//
// 本文件用 fake store/pool/manager 真实驱动这些失败路径，断言响应体（以及
// 同一出口写出的控制台日志）里没有 store.root / state.json / known_hosts.json /
// `C:\Users\...` / 私钥路径，且被抹处留下共享占位 `[local path]`（lib/util.js
// 的 REDACTED_PATH）。这些用例在修复前必须是红的；配套的静态门禁 EXEMPT 表
// 同步清零，两边一起 ratchet。
import assert from 'node:assert/strict'
import test from 'node:test'

import { MetricsCache } from '../lib/host-metrics.js'
import { registerFileExtraRoutes } from '../lib/routes/files-extra.js'
import { createForwardsRoutes } from '../lib/routes/forwards.js'
import { handleKnownHostsConfirm, handleKnownHostsForget } from '../lib/routes/known-hosts.js'
import { createMetricsRoutes } from '../lib/routes/metrics.js'
import { createRouteRoutes } from '../lib/routes/route-routes.js'
import { createTerminalRoutes } from '../lib/routes/terminal.js'

// 这些是本机布局的真实形状：Windows 盘符路径（脱敏规则与平台无关，CI 在
// Linux 上也一样识别）；store.root 同时被 store 规则与盘符规则覆盖。
const STORE_ROOT = String.raw`C:\Users\alice\.dsh\ssh-remote`
const STATE_PATH = `${STORE_ROOT}\\state.json`
const KNOWN_HOSTS_PATH = `${STORE_ROOT}\\known_hosts.json`
const KEY_PATH = String.raw`C:\Users\alice\.ssh\id_rsa`
const LOCAL_PLACEHOLDER = '[local path]'

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

function getRequest(url) {
  return { method: 'GET', url }
}

function postRequest(url, body) {
  return {
    method: 'POST',
    url,
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body ?? {}), 'utf8')
    }
  }
}

async function call(handler, request) {
  const res = fakeResponse()
  await handler(request, res)
  return { status: res.statusCode, body: res.body, json: res.body ? JSON.parse(res.body) : null }
}

function routeOf(routes, path) {
  const route = routes.find((row) => row.path === path)
  assert.ok(route, `missing route ${path}`)
  return route
}

/** The body (serialized) must not spell any of these local-layout fragments. */
function assertNoLeak(answer, fragments, label) {
  const text = String(answer.body)
  for (const fragment of fragments) {
    assert.equal(text.includes(fragment), false, `${label} leaked ${JSON.stringify(fragment)}: ${text}`)
  }
  assert.equal(text.includes(LOCAL_PLACEHOLDER), true, `${label} kept the shared [local path] placeholder: ${text}`)
}

function knownHostStore() {
  return {
    root: STORE_ROOT,
    hosts: [{
      id: 'h1',
      name: '构建机',
      host: 'git.example.com',
      port: 22,
      username: 'deploy',
      hostKeyMode: 'accept-new',
      routes: [{ host: 'git.example.com', port: 22, username: 'deploy' }]
    }],
    workspaces: []
  }
}

function knownHostPool(error) {
  return {
    knownHosts: { 'git.example.com:22': { algorithm: 'ssh-ed25519', fingerprint: 'SHA256:abc' } },
    async forgetHostKey() {
      throw error
    },
    closeHost() {},
    hostKeyMismatches: () => []
  }
}

function routeHost() {
  return {
    id: 'h1',
    name: 'dev-1',
    host: '10.0.0.5',
    port: 22,
    username: 'deploy',
    activeRouteId: 'r1',
    routes: [
      { id: 'r1', name: '默认', host: '10.0.0.5', port: 22, username: 'deploy', priority: 0 },
      { id: 'r2', name: '备用', host: '10.0.0.6', port: 2222, username: 'ops', priority: 10 }
    ]
  }
}

// ── known-hosts：forget / confirm 的 known_hosts.json 写盘失败 ──────────────

test('H-4 known-hosts: a failed host-key write never returns the known_hosts path', async () => {
  const error = Object.assign(
    new Error(`EPERM: operation not permitted, open '${KNOWN_HOSTS_PATH}'`),
    { code: 'EPERM' }
  )
  const store = knownHostStore()
  const pool = knownHostPool(error)
  const logs = []
  const log = (level, line) => logs.push(`${level} ${line}`)

  const forgotten = await call(
    (req, res) => handleKnownHostsForget({ store, pool, log }, req, res),
    postRequest('/ssh-remote/known-hosts/forget', { hostKey: 'git.example.com:22' })
  )
  assert.equal(forgotten.status, 400)
  assertNoLeak(forgotten, [STORE_ROOT, KNOWN_HOSTS_PATH, 'known_hosts.json', String.raw`C:\Users\alice`], 'forget body')

  const confirmed = await call(
    (req, res) => handleKnownHostsConfirm({ store, pool, log }, req, res),
    postRequest('/ssh-remote/known-hosts/confirm', { hostKey: 'git.example.com:22' })
  )
  assert.equal(confirmed.status, 400)
  assertNoLeak(confirmed, [STORE_ROOT, KNOWN_HOSTS_PATH, 'known_hosts.json', String.raw`C:\Users\alice`], 'confirm body')

  // 控制台通道同样会进截图/issue：失败日志也必须是脱敏后的。
  assert.equal(logs.length > 0, true, 'a failed host-key write must still log')
  for (const line of logs) {
    assert.equal(line.includes(STORE_ROOT), false, `log line leaked store.root: ${line}`)
    assert.equal(line.includes('known_hosts.json'), false, `log line leaked the state file name: ${line}`)
    assert.equal(line.includes(LOCAL_PLACEHOLDER), true, `log line kept the placeholder: ${line}`)
  }
})

// ── route-routes：state.json 写失败 ────────────────────────────────────────

test('H-4 route-routes: a failed state write answers a redacted config-write-failed', async () => {
  const host = routeHost()
  const store = {
    root: STORE_ROOT,
    host: (id) => (id === host.id ? host : null),
    async patchHost() {
      throw Object.assign(new Error(`EACCES: permission denied, open '${STATE_PATH}'`), { code: 'EACCES' })
    }
  }
  const routes = createRouteRoutes({ store, pool: { closeHost() {} } })
  const answer = await call(routeOf(routes, '/ssh-remote/hosts/routes').handler, postRequest('/ssh-remote/hosts/routes', {
    hostId: 'h1',
    op: 'update',
    route: { id: 'r2', name: '写盘失败' }
  }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.code, 'config-write-failed')
  assert.match(answer.json.error, /写入失败/u)
  assertNoLeak(answer, [STORE_ROOT, STATE_PATH, 'state.json', String.raw`C:\Users\alice`], 'routes body')
  // 回滚语义不变：失败后内存里的线路没有被改写。
  assert.equal(host.routes[1].name, '备用')
})

// ── metrics：采样失败 message 里的本机私钥路径 ────────────────────────────

test('H-4 metrics: an offline sample failure answers a redacted terminal-offline', async () => {
  const host = routeHost()
  const store = { root: STORE_ROOT, host: (id) => (id === host.id ? host : null) }
  const metrics = new MetricsCache({
    pool: {
      async exec() {
        throw Object.assign(new Error(`私钥文件不存在: ${KEY_PATH}`), { code: 'ENOENT' })
      }
    }
  })
  const routes = createMetricsRoutes({ store, metrics })
  const answer = await call(
    routeOf(routes, '/ssh-remote/hosts/metrics').handler,
    getRequest('/ssh-remote/hosts/metrics?id=h1&fresh=1')
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.equal(answer.json.code, 'terminal-offline')
  assertNoLeak(answer, [KEY_PATH, String.raw`C:\Users\alice`, 'id_rsa'], 'metrics body')
})

// ── forwards：200 降级行、守卫失败体与 start 失败的附加行 ─────────────────

function forwardsStore(host, overrides = {}) {
  return {
    root: STORE_ROOT,
    host: (id) => (id === host.id ? host : null),
    async patchHost() {},
    ...overrides
  }
}

function forwardsManager(overrides = {}) {
  return {
    list: () => [],
    start: async () => ({ id: 'fw1', state: 'listening' }),
    stop: async () => {},
    isRunning: () => false,
    describe: () => ({}),
    ...overrides
  }
}

test('H-4 forwards: a scan failure is a redacted 200 degradation line', async () => {
  const host = routeHost()
  const forwards = forwardsManager({
    async discover() {
      throw Object.assign(new Error(`扫描端口失败：读不到 ${KEY_PATH}`), { code: 'ENOENT' })
    }
  })
  const routes = createForwardsRoutes({ forwards, store: forwardsStore(host), log: () => {} })
  const answer = await call(
    routeOf(routes, '/ssh-remote/forwards/ports').handler,
    getRequest('/ssh-remote/forwards/ports?hostId=h1')
  )
  assert.equal(answer.status, 200)
  assert.equal(answer.json.ok, true)
  assert.equal(typeof answer.json.error, 'string')
  assertNoLeak(answer, [KEY_PATH, String.raw`C:\Users\alice`, 'id_rsa'], 'ports body')
})

test('H-4 forwards: a state write failure in the guarded handler is redacted', async () => {
  const host = routeHost()
  const store = forwardsStore(host, {
    async patchHost() {
      throw Object.assign(new Error(`EACCES: permission denied, open '${STATE_PATH}'`), { code: 'EACCES' })
    }
  })
  const forwards = forwardsManager()
  const routes = createForwardsRoutes({ forwards, store, log: () => {} })
  const answer = await call(routeOf(routes, '/ssh-remote/forwards/action').handler, postRequest('/ssh-remote/forwards/action', {
    op: 'add',
    hostId: 'h1',
    patch: { direction: 'local', localPort: 0, remoteHost: '127.0.0.1', remotePort: 5432 }
  }))
  assert.equal(answer.status, 400)
  assertNoLeak(answer, [STORE_ROOT, STATE_PATH, 'state.json', String.raw`C:\Users\alice`], 'forwards action body')
})

test('H-4 forwards: a failed start keeps its row extras and masks the reason', async () => {
  const host = routeHost()
  host.forwards = [{ id: 'fw1', direction: 'local', localPort: 0, remoteHost: '127.0.0.1', remotePort: 5432, autoStart: false }]
  const forwards = forwardsManager({
    list: () => [{ id: 'fw1', state: 'error', errorCode: 'forward-bind-failed' }],
    async start() {
      throw Object.assign(new Error(`无法监听本机端口：${KEY_PATH}`), { code: 'forward-bind-failed' })
    }
  })
  const routes = createForwardsRoutes({ forwards, store: forwardsStore(host), log: () => {} })
  const answer = await call(routeOf(routes, '/ssh-remote/forwards/action').handler, postRequest('/ssh-remote/forwards/action', {
    op: 'start',
    hostId: 'h1',
    id: 'fw1'
  }))
  assert.equal(answer.status, 400)
  assertNoLeak(answer, [KEY_PATH, String.raw`C:\Users\alice`, 'id_rsa'], 'forwards start body')
  // 附带的行快照是既有线上形状，脱敏不能把它们弄丢。
  assert.equal(answer.json.forward.id, 'fw1')
  assert.deepEqual(answer.json.forwards, [{ id: 'fw1', state: 'error', errorCode: 'forward-bind-failed' }])
  assert.equal(String(answer.json.hint || '').length > 0, true, 'the catalog hint must still ride along')
})

// ── terminal：打开失败的透传 ──────────────────────────────────────────────

test('H-4 terminal: an open failure answers a redacted 400', async () => {
  const host = routeHost()
  const store = { root: STORE_ROOT, host: (id) => (id === host.id ? host : null) }
  const terminal = {
    async open() {
      throw Object.assign(new Error(`连接失败：私钥文件不存在: ${KEY_PATH}`), { code: 'terminal-offline' })
    },
    async read() {}
  }
  const routes = createTerminalRoutes({ terminal, store })
  const answer = await call(routeOf(routes, '/ssh-remote/terminal/open').handler, postRequest('/ssh-remote/terminal/open', {
    hostId: 'h1'
  }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assertNoLeak(answer, [KEY_PATH, String.raw`C:\Users\alice`, 'id_rsa'], 'terminal body')
})

// ── files-extra：file-is-directory 的 message 与 editor-unavailable 的本机路径 ─

function filesExtraRoutes({ store, editor, pool = {} }) {
  const routes = new Map()
  registerFileExtraRoutes({
    route: (path, handler) => routes.set(path, handler),
    store,
    pool,
    editor,
    log: () => {}
  })
  return routes
}

function filesStore() {
  return {
    root: STORE_ROOT,
    host: (id) => (id === 'h1' ? { id: 'h1', kind: 'ssh' } : null)
  }
}

test('H-4 files-extra: editor spawn and directory failures never echo this machine\'s paths', async () => {
  const spawnMessage = String.raw`spawn C:\Users\alice\AppData\Local\Programs\Microsoft VS Code\Code.exe ENOENT`
  const editor = {
    async openLocal() {
      throw Object.assign(new Error(`打开本机编辑器失败：${spawnMessage}`), { code: 'editor-unavailable' })
    }
  }
  const routes = filesExtraRoutes({ store: filesStore(), editor })
  const launchFailed = await call(routes.get('/ssh-remote/files/open-local'), postRequest('/ssh-remote/files/open-local', {
    hostId: 'h1',
    path: '/r/a.txt'
  }))
  assert.equal(launchFailed.status, 400)
  assert.equal(launchFailed.json.code, 'editor-unavailable')
  assertNoLeak(
    launchFailed,
    [String.raw`C:\Users\alice`, 'AppData', 'alice'],
    'editor-unavailable body'
  )
  // 既有附加字段仍在：客户端用它区分「没执行」与「可能写入了」。
  assert.equal(launchFailed.json.outcome, '')

  const directoryEditor = {
    async openLocal() {
      throw Object.assign(
        new Error(`该路径是目录，不能当作文件打开：${String.raw`C:\Users\alice\projects\demo`}`),
        { code: 'file-is-directory' }
      )
    }
  }
  const directoryRoutes = filesExtraRoutes({ store: filesStore(), editor: directoryEditor })
  const directoryFailed = await call(directoryRoutes.get('/ssh-remote/files/open-local'), postRequest('/ssh-remote/files/open-local', {
    hostId: 'h1',
    path: '/r/demo'
  }))
  assert.equal(directoryFailed.status, 400)
  assert.equal(directoryFailed.json.code, 'file-is-directory')
  assertNoLeak(directoryFailed, [String.raw`C:\Users\alice`, 'projects', 'alice'], 'file-is-directory body')
})
