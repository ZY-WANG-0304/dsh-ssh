// 0.6.0 Wave 3（安全收尾）：输入/失败边界上还漏着本机路径的几处。
//
// 覆盖：
//   1. SEC-06：`/local/list`、`/local/mkdir`、`/local/pick` 的失败/兜底文案
//      不再回显本机绝对路径，但 errno/原因保留；`/local/list` 成功体字段不变
//      （path/home/parent/entries，不夹带 hint/code）。`/remote/list` 的失败
//      同样走脱敏契约（SEC-03 收尾）。
//   2. SEC-02 尾巴：`windowsCdCommand` 拒绝换行/控制字符（Windows shell 把
//      CR/LF 当命令分隔符，引号挡不住），合法路径（空格/中文/单引号）不变。
//   3. 设备保存边界：名称、默认远端目录、私钥路径里的换行/控制字符在写库前
//      拒绝；保存成功与删除成功后 `manager.invalidateHostHome` 都被调用，
//      改用户名后缓存的远端 $HOME 真的失效。
//   4. 工作区创建/改名边界：名称与远端目录的控制字符在写库/开任务前拒绝。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { RemoteManager } from '../lib/remote.js'
import { registerFileRoutes } from '../lib/routes/files.js'
import { registerHostRoutes } from '../lib/routes/hosts.js'
import { registerWorkspaceRoutes } from '../lib/routes/workspaces.js'
import { windowsCdCommand } from '../lib/ssh.js'
import { REDACTED_PATH } from '../lib/util.js'

// A spelling that can only be this machine's layout, whichever OS runs the test.
const WINDOWS_PATH = 'C:\\Users\\alice\\.ssh\\id_ed25519'
const POSIX_PATH = '/home/alice/.ssh/id_ed25519'

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    setHeader(key, value) {
      this.headers[String(key).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

function fakeRequest({ method = 'GET', url = '/', body = null, headers = {} } = {}) {
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      if (body !== null) yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
}

async function run(handler, request) {
  const res = fakeResponse()
  await handler(request, res)
  return { status: res.statusCode, headers: res.headers, json: JSON.parse(res.body) }
}

async function tempRoot(t, prefix) {
  const root = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

function assertNoPaths(text, label = 'text') {
  assert.equal(String(text).includes(WINDOWS_PATH), false, `${label} must not carry ${WINDOWS_PATH}: ${text}`)
  assert.equal(String(text).includes(POSIX_PATH), false, `${label} must not carry ${POSIX_PATH}: ${text}`)
}

// ---------------------------------------------------------------------------
// 1. SEC-06：本机文件接口的失败体
// ---------------------------------------------------------------------------

function fileRoutes({ store, ctx = { get: () => null }, manager = {} } = {}) {
  const routes = new Map()
  registerFileRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx,
    store,
    pool: {},
    manager,
    jobs: {},
    bridge: null,
    log: () => {}
  })
  return routes
}

function makeStore(root) {
  return { root, hosts: [], workspaces: [], settings: {} }
}

test('SEC-06 /local/list: a failure keeps the errno, drops the absolute folder', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-sec06-list-')
  const store = makeStore(root)
  const routes = fileRoutes({ store })
  const missing = join(root, 'does-not-exist')
  const answer = await run(routes.get('/ssh-remote/local/list'), fakeRequest({
    url: `/ssh-remote/local/list?path=${encodeURIComponent(missing)}`
  }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.equal(typeof answer.json.error, 'string')
  assertNoPaths(answer.json.error, 'error')
  assertNoPaths(JSON.stringify(answer.json))
  assert.match(answer.json.error, /ENOENT/u, 'the errno is the diagnosis and must survive')
  assert.equal(answer.json.error.includes(REDACTED_PATH), true, 'the path was masked, not just omitted')
  // The failure body is the error contract, not a listing: no success fields.
  for (const key of ['path', 'home', 'parent', 'entries']) {
    assert.equal(key in answer.json, false, `failure body must not carry the success field ${key}`)
  }
})

test('SEC-06 /local/list: success keeps exactly the documented fields', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-sec06-list-ok-')
  await mkdir(join(root, 'alpha'))
  await mkdir(join(root, 'beta'))
  const routes = fileRoutes({ store: makeStore(root) })
  const answer = await run(routes.get('/ssh-remote/local/list'), fakeRequest({
    url: `/ssh-remote/local/list?path=${encodeURIComponent(root)}`
  }))
  assert.equal(answer.status, 200)
  assert.equal(answer.json.ok, true)
  assert.deepEqual(Object.keys(answer.json).sort(), ['entries', 'home', 'ok', 'parent', 'path'].sort())
  assert.equal(answer.json.path, root)
  assert.equal(typeof answer.json.home, 'string')
  assert.equal(answer.json.parent, join(root, '..') === root ? null : answer.json.parent)
  assert.deepEqual(answer.json.entries.map((row) => row.name), ['alpha', 'beta'])
  for (const row of answer.json.entries) {
    assert.deepEqual(Object.keys(row).sort(), ['dir', 'hidden', 'name', 'path'].sort())
  }
})

test('SEC-06 /local/mkdir: EEXIST names the errno, not the target folder', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-sec06-mkdir-')
  await mkdir(join(root, 'taken'))
  const routes = fileRoutes({ store: makeStore(root) })
  const answer = await run(routes.get('/ssh-remote/local/mkdir'), fakeRequest({
    method: 'POST',
    url: '/ssh-remote/local/mkdir',
    body: { path: root, name: 'taken' }
  }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assertNoPaths(answer.json.error, 'error')
  assertNoPaths(JSON.stringify(answer.json))
  assert.match(answer.json.error, /EEXIST/u)
  assert.equal(answer.json.error.includes(REDACTED_PATH), true)
})

test('SEC-06 /local/pick: the browser-fallback reason never names a local path', async () => {
  const ctx = {
    get: (name) => (name === 'directoryPicker'
      ? {
          capability: async () => ({
            kind: 'native',
            pick: async () => {
              throw Object.assign(
                new Error(`EACCES: permission denied, open '${WINDOWS_PATH}' (also '${POSIX_PATH}')`),
                { code: 'EACCES' }
              )
            }
          })
        }
      : null)
  }
  const routes = fileRoutes({ store: makeStore('/home/alice'), ctx })
  const answer = await run(routes.get('/ssh-remote/local/pick'), fakeRequest({ method: 'POST' }))
  assert.equal(answer.status, 200, 'browse fallback is a successful answer')
  assert.equal(answer.json.ok, true)
  assert.equal(answer.json.kind, 'browse')
  assertNoPaths(answer.json.reason, 'reason')
  assert.match(answer.json.reason, /EACCES/u)
  assert.equal(answer.json.reason.includes(REDACTED_PATH), true)
  // The success shape is unchanged: no error-contract fields smuggled in.
  assert.equal('code' in answer.json, false)
})

test('SEC-06 /remote/list: a producer failure is redacted at the route boundary', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-sec06-remote-')
  const store = { ...makeStore(root), host: (id) => (id === 'h1' ? { id: 'h1', host: '192.0.2.10' } : null) }
  const manager = {
    async listRemoteDirs() {
      throw Object.assign(new Error(`EACCES: permission denied, scandir '${root}'`), { code: 'EACCES' })
    }
  }
  const routes = fileRoutes({ store, manager })
  const answer = await run(routes.get('/ssh-remote/remote/list'), fakeRequest({ url: '/ssh-remote/remote/list?hostId=h1' }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.equal(answer.json.error.includes(root), false)
  assert.match(answer.json.error, /EACCES/u)
})

// ---------------------------------------------------------------------------
// 2. SEC-02 尾巴：Windows 终端 cwd 的控制字符
// ---------------------------------------------------------------------------

test('SEC-02 windowsCdCommand: legal Windows paths keep their exact command', () => {
  assert.equal(windowsCdCommand('', { shell: 'powershell' }), '')
  assert.equal(windowsCdCommand('C:\\Users\\alice\\my project', { shell: 'powershell' }), "Set-Location -LiteralPath 'C:\\Users\\alice\\my project'")
  assert.equal(windowsCdCommand('C:\\Users\\alice\\it\'s here', { shell: 'pwsh' }), "Set-Location -LiteralPath 'C:\\Users\\alice\\it''s here'")
  assert.equal(windowsCdCommand('C:\\Users\\alice\\my project', { shell: 'cmd' }), 'cd /d "C:\\Users\\alice\\my project"')
  assert.equal(windowsCdCommand('D:\\工作\\项目', {}), 'cd /d "D:\\工作\\项目"')
})

test('SEC-02 windowsCdCommand: newline and control characters are refused before any command', () => {
  const bad = [
    'C:\\Users\\alice\ncd C:\\Windows',
    'C:\\Users\\alice\r\nwhoami',
    'C:\\Users\\alice\tx',
    'C:\\Users\\alice\x00x',
    'C:\\Users\\alice\x1bx'
  ]
  for (const cwd of bad) {
    assert.throws(
      () => windowsCdCommand(cwd, { shell: 'cmd' }),
      (error) => {
        assert.match(error.message, /控制字符/u)
        return true
      },
      `cwd must be refused: ${JSON.stringify(cwd)}`
    )
  }
})

// ---------------------------------------------------------------------------
// 3. 设备保存边界 + PERF-12 hostHome 失效
// ---------------------------------------------------------------------------

function hostStore(initial, root) {
  const hosts = initial.map((host) => ({ ...host }))
  const calls = { upsert: 0, remove: 0 }
  const store = {
    root,
    hosts,
    workspaces: [],
    settings: {},
    calls,
    host: (id) => hosts.find((host) => host.id === String(id)) || null,
    async upsertHost(input) {
      calls.upsert += 1
      const index = hosts.findIndex((host) => host.id === String(input.id || ''))
      const previous = index >= 0 ? hosts[index] : { kind: 'ssh', port: 22 }
      const saved = { ...previous, ...input, id: String(input.id || previous.id || 'h-new') }
      if (index >= 0) hosts[index] = saved
      else hosts.push(saved)
      return saved
    },
    async removeHost(id) {
      calls.remove += 1
      const index = hosts.findIndex((host) => host.id === String(id))
      if (index >= 0) hosts.splice(index, 1)
      return []
    },
    async save() {}
  }
  return store
}

function hostDeps({ store, manager, pool = { closeHost: () => {} }, log = () => {} }) {
  const routes = new Map()
  registerHostRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null },
    store,
    pool,
    manager,
    jobs: {},
    bridge: null,
    log
  })
  return routes
}

const BASE_HOST = {
  id: 'h-boundary',
  kind: 'ssh',
  name: 'dev-1',
  host: '192.0.2.10',
  port: 22,
  username: 'alice',
  auth: { kind: 'password' }
}

test('设备保存边界：名称/默认目录/私钥路径里的控制字符在写库前被拒绝', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-sec02-save-')
  const store = hostStore([BASE_HOST], root)
  const invalidated = []
  const manager = { installing: new Map(), invalidateHostHome: (id) => invalidated.push(id) }
  const routes = hostDeps({ store, manager })
  const save = routes.get('/ssh-remote/hosts/save')

  for (const payload of [
    { ...BASE_HOST, name: 'dev\n2' },
    { ...BASE_HOST, name: 'dev\r2' },
    { ...BASE_HOST, defaultPath: '~/proj\nrm -rf' },
    { ...BASE_HOST, auth: { kind: 'key', privateKeyPath: 'C:\\keys\\id\r\nid_ed25519' } }
  ]) {
    const answer = await run(save, fakeRequest({ method: 'POST', body: { host: payload } }))
    assert.equal(answer.status, 400, `must reject: ${JSON.stringify(payload)}`)
    assert.equal(answer.json.ok, false)
    assert.match(answer.json.error, /控制字符/u)
    assert.equal(store.calls.upsert, 0, 'the record must not be written before validation')
  }

  const ok = await run(save, fakeRequest({ method: 'POST', body: { host: BASE_HOST } }))
  assert.equal(ok.status, 200)
  assert.equal(ok.json.ok, true)
  assert.equal(store.calls.upsert, 1)
  assert.deepEqual(invalidated, ['h-boundary'], 'save must drop the cached remote home')
})

test('设备删除边界：删除成功同样让缓存的远端 home 失效', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-perf12-delete-')
  const store = hostStore([BASE_HOST], root)
  const invalidated = []
  const manager = { installing: new Map(), invalidateHostHome: (id) => invalidated.push(id) }
  const routes = hostDeps({ store, manager })
  const answer = await run(routes.get('/ssh-remote/hosts/delete'), fakeRequest({ method: 'POST', body: { id: 'h-boundary' } }))
  assert.equal(answer.status, 200)
  assert.equal(answer.json.ok, true)
  assert.deepEqual(invalidated, ['h-boundary'])
  assert.equal(store.calls.remove, 1)
})

test('PERF-12：改用户名后 hostHome 不再返回旧账号的 $HOME（真实 RemoteManager 缓存）', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-perf12-cache-')
  const store = hostStore([BASE_HOST], root)
  let calls = 0
  const pool = {
    closeHost: () => {},
    async run(host) {
      calls += 1
      return { stdout: `/home/${host.username}` }
    }
  }
  const manager = new RemoteManager({ dshHome: root, pool, store, log: () => {} })
  const routes = hostDeps({ store, manager, pool })

  assert.equal(await manager.hostHome(BASE_HOST), '/home/alice')
  assert.equal(calls, 1, 'the first resolution probes the device once')

  const renamed = { ...BASE_HOST, username: 'deploy' }
  const saved = await run(routes.get('/ssh-remote/hosts/save'), fakeRequest({ method: 'POST', body: { host: renamed } }))
  assert.equal(saved.status, 200)

  // The cache key includes host:port:username; the save must have dropped it.
  assert.equal([...manager.homeCache.keys()].some((key) => key.startsWith('h-boundary|')), false)
  assert.equal(await manager.hostHome(renamed), '/home/deploy')
  assert.equal(calls, 2, 'the new identity is resolved with a fresh probe')

  await run(routes.get('/ssh-remote/hosts/delete'), fakeRequest({ method: 'POST', body: { id: 'h-boundary' } }))
  assert.equal([...manager.homeCache.keys()].some((key) => key.startsWith('h-boundary|')), false)
})

// ---------------------------------------------------------------------------
// 4. 工作区创建/改名边界
// ---------------------------------------------------------------------------

function workspaceDeps({ store, started = [] }) {
  const routes = new Map()
  registerWorkspaceRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null },
    store,
    pool: {},
    manager: {},
    jobs: { start: (...args) => started.push(args) },
    bridge: null,
    log: () => {}
  })
  return routes
}

function workspaceStore(host) {
  const workspace = { id: 'ws-boundary', hostId: host.id, name: 'proj', remotePath: '/srv/proj' }
  const calls = { patch: 0 }
  return {
    root: '/home/alice',
    hosts: [host],
    workspaces: [workspace],
    settings: {},
    calls,
    host: (id) => (id === host.id ? host : null),
    workspace: (id) => (id === workspace.id ? workspace : null),
    async patchWorkspace() {
      calls.patch += 1
    }
  }
}

test('工作区创建/改名边界：名称与远端目录的控制字符在写库/开任务前被拒绝', async () => {
  const started = []
  const host = { ...BASE_HOST, defaultPath: '~/work' }
  const store = workspaceStore(host)
  const routes = workspaceDeps({ store, started })

  for (const body of [
    { hostId: host.id, name: 'a\nb', remotePath: '/srv/x' },
    { hostId: host.id, name: 'proj', remotePath: '/srv/a\nb' },
    { hostId: host.id, name: 'proj', remotePath: '~/a\rb' }
  ]) {
    const answer = await run(routes.get('/ssh-remote/workspaces/create'), fakeRequest({ method: 'POST', body }))
    assert.equal(answer.status, 400, `must reject: ${JSON.stringify(body)}`)
    assert.equal(answer.json.ok, false)
    assert.match(answer.json.error, /控制字符/u)
  }
  assert.equal(started.length, 0, 'no remote job may start for rejected input')

  for (const name of ['a\nb', 'a\rb', 'a\x00b']) {
    const answer = await run(routes.get('/ssh-remote/workspaces/rename'), fakeRequest({
      method: 'POST',
      body: { id: 'ws-boundary', name }
    }))
    assert.equal(answer.status, 400, `rename must reject: ${JSON.stringify(name)}`)
    assert.match(answer.json.error, /控制字符/u)
  }
  assert.equal(store.calls.patch, 0, 'nothing is written for rejected input')
})
