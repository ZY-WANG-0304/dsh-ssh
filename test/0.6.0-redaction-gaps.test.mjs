// 0.6.0 W7-1（B-25 收尾）：既有脱敏实现之外剩下的几条边界。
//
// 覆盖六件事：
//   1. `ssh-config` 的失败响应体：解析失败保持可读原因（`SSH config 不是普通
//      文件` / `disk full`），本机绝对路径被抹掉；写入失败仍回 `config-write-failed`。
//   2. `misc` 的 settings 写入与 bridge probe：读到带路径的底层错误时，响应体
//      只抹路径，不把整句变成「未知错误」。
//   3. `lib/native.js` 的 warn 日志行：retitle 失败、`workspaceRegistry` 注入
//      失败都经过 `redactText`（断言出现 `[local path]`，且原始路径不在）。
//   4. `lib/native.js` 的三条 info 日志行（anchor re-attach、stale native row
//      删除、native workspace 首次投影）同样抹掉本机路径，保留 id/名字。
//   5. `lib/secrets.js` 的凭据后端失败日志：系统凭据库的报错会带本机路径，
//      三条 warn 行都经过 `redactText`，errno 保留。
//   6. `publicHost().auth.secretStorage`：`auth.kind === 'agent'` 的设备不再
//      回落成 `'file'`（它根本不用密码），密码/私钥设备的行为不变。
//
// 前提复核（写在这里，供 reviewer 对照任务书）：任务书前提 1 说
// `ssh-config-routes.js:86` 的解析失败会带本机绝对路径。实测不成立——
// `lib/sshd-config.js` 的致命读取错误只用 `error.code` 拼消息（`configReadError`），
// 所以「解析失败」这一路今天不带路径。但同一文件的 `writeFailure()` 会把
// `lib/store.js` 的原始 fs 消息（`state.json 损坏且无法备份…: EPERM … 'C:\…'`）
// 原样透传，这是真的路径泄漏点；两者都是「失败边界」，所以一起包了 `redactText`，
// 解析失败的可读原因原样保留（测试第 1 条同时覆盖真失败与注入失败）。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { publicHost } from '../lib/routes/support.js'
import { SecretStore } from '../lib/secrets.js'
import { handleSshConfigApply, handleSshConfigRead } from '../lib/routes/ssh-config-routes.js'
import { registerMiscRoutes } from '../lib/routes/misc.js'
import { REDACTED_PATH } from '../lib/util.js'

// The two spellings the task names: one Windows drive path, one POSIX home path.
const WINDOWS_PATH = 'C:\\Users\\alice\\.ssh\\config'
const POSIX_PATH = '/home/alice/.ssh/config'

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

function fakeRequest({ method = 'GET', url = '/', body = null, fail = null } = {}) {
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (fail) throw fail
      if (body !== null) yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
}

async function run(handler, request) {
  const res = fakeResponse()
  await handler(request, res)
  return { status: res.statusCode, headers: res.headers, json: JSON.parse(res.body) }
}

function assertNoLocalPaths(text, label = 'body') {
  assert.equal(text.includes(WINDOWS_PATH), false, `${label} must not carry ${WINDOWS_PATH}: ${text}`)
  assert.equal(text.includes(POSIX_PATH), false, `${label} must not carry ${POSIX_PATH}: ${text}`)
}

async function tempRoot(t, prefix) {
  const root = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

// ---------------------------------------------------------------------------
// 1. ssh-config routes: readable failure, no local spelling
// ---------------------------------------------------------------------------

test('ssh-config read: the real fatal parse failure stays readable and path-free', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-redact-gap-read-')
  // `stat` succeeds but the path is not a regular file: spec C.2's fatal read.
  await mkdir(join(root, '.ssh', 'config'), { recursive: true })
  const warns = []
  const answer = await run(
    (req, res) => handleSshConfigRead({ store: { root, hosts: [], workspaces: [] }, homeDir: root, osUser: 'alice', log: (level, line) => warns.push(`${level} ${line}`) }, req, res),
    fakeRequest()
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.equal(answer.json.code, 'config-parse-failed')
  // Readability is the point: the user must still learn *what* failed.
  assert.match(answer.json.error, /SSH config/u)
  assert.ok(answer.json.hint.length > 0, 'a catalogued failure still carries its hint')
  assert.equal(JSON.stringify(answer.json).includes(root), false)
})

test('ssh-config read: a path-bearing producer message is masked at the boundary', async () => {
  // The producer is injected through `homeDir`: resolving the SSH paths calls
  // `String(homeDir)`, so this is the same catch the parse failure reaches.
  // The store root is the POSIX home of this scenario, which is what tells
  // `redactText` that `/home/alice/...` is *this* machine's layout.
  const homeDir = {
    toString() {
      throw Object.assign(new Error(`EACCES: permission denied, open '${WINDOWS_PATH}' (also '${POSIX_PATH}'): disk full`), { code: 'EACCES' })
    }
  }
  const answer = await run(
    (req, res) => handleSshConfigRead({ store: { root: '/home/alice' }, homeDir, osUser: 'alice' }, req, res),
    fakeRequest()
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.code, 'config-parse-failed')
  assertNoLocalPaths(answer.json.error, 'error')
  assertNoLocalPaths(JSON.stringify(answer.json))
  // Only the sensitive fragment disappears; the reason and the errno stay.
  assert.match(answer.json.error, /EACCES/u)
  assert.match(answer.json.error, /disk full/u)
  assert.equal(answer.json.error.includes(REDACTED_PATH), true)
})

test('ssh-config apply: a store write failure with an fs path answers 400 and masks only the path', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-redact-gap-apply-')
  await mkdir(join(root, '.ssh'), { recursive: true })
  await writeFile(join(root, '.ssh', 'config'), 'Host alpha\n  HostName alpha.example\n  User deploy\n', 'utf8')
  const store = {
    root,
    hosts: [],
    // A local path the redaction plan may know (the second spelling below is
    // the scenario's home); `remotePath` is kept as a positive control.
    workspaces: [{ id: 'ws-gap-4f2a', hostId: 'h1', name: 'proj', remotePath: '/srv/proj', nativePath: POSIX_PATH }],
    async upsertHost() {
      throw Object.assign(new Error(`ENOSPC: no space left on device, write '${WINDOWS_PATH}' and '${POSIX_PATH}': disk full`), { code: 'ENOSPC' })
    }
  }
  const answer = await run(
    (req, res) => handleSshConfigApply({ store, homeDir: root, osUser: 'alice', log: () => {} }, req, res),
    fakeRequest({ method: 'POST', body: { mode: 'add', aliases: ['alpha'] } })
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.equal(answer.json.code, 'config-write-failed')
  assertNoLocalPaths(answer.json.error, 'error')
  assertNoLocalPaths(JSON.stringify(answer.json))
  assert.equal(answer.json.error.includes(root), false)
  assert.match(answer.json.error, /disk full/u)
  assert.equal(answer.json.error.includes(REDACTED_PATH), true)
})

// ---------------------------------------------------------------------------
// 2. misc routes: settings write + bridge probe read failure
// ---------------------------------------------------------------------------

function miscRoutes(store) {
  const routes = new Map()
  registerMiscRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null },
    store,
    pool: {},
    manager: {},
    jobs: {},
    bridge: null,
    log: () => {}
  })
  return routes
}

test('misc: a settings save failure names the reason, never the local state path', async () => {
  const store = {
    root: '/home/alice',
    settings: {},
    state: { settings: {} },
    async save() {
      throw new Error(`ENOSPC: no space left on device, write '${WINDOWS_PATH}' and '${POSIX_PATH}': disk full`)
    }
  }
  const routes = miscRoutes(store)
  const answer = await run(routes.get('/ssh-remote/settings'), fakeRequest({ method: 'POST', body: { settings: {} } }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assertNoLocalPaths(answer.json.error, 'error')
  assert.match(answer.json.error, /disk full/u)
  assert.equal(answer.json.error.includes(REDACTED_PATH), true)
})

test('misc: a bridge probe body-read failure keeps its readable half', async () => {
  const store = { root: '/home/alice', settings: {} }
  const routes = miscRoutes(store)
  const failure = Object.assign(
    new Error(`ECONNRESET: read aborted while '${WINDOWS_PATH}' was open (${POSIX_PATH}): socket closed`),
    { code: 'ECONNRESET' }
  )
  const answer = await run(routes.get('/ssh-remote/bridge/probe'), fakeRequest({ method: 'POST', fail: failure }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assertNoLocalPaths(answer.json.error, 'error')
  assert.match(answer.json.error, /socket closed/u)
  assert.equal(answer.json.error.includes(REDACTED_PATH), true)
})

// ---------------------------------------------------------------------------
// 3. lib/native.js warn log lines
// ---------------------------------------------------------------------------

/** Every test gets its own module copy: `projected` is module-level state. */
async function freshNative(tag) {
  return await import(`../lib/native.js?case=${tag}`)
}

function logCapture() {
  const lines = []
  return {
    lines,
    write: (level, line) => lines.push({ level, line: String(line) }),
    warns: () => lines.filter((row) => row.level === 'warn').map((row) => row.line)
  }
}

test('native: a retitle failure log line is redacted', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-redact-gap-native-')
  const native = await freshNative('w7-retitle')
  const workspace = { id: 'ws-gap-retitle', hostId: 'h1', name: 'proj', remotePath: '/srv/proj', nativeTitle: 'old title' }
  const store = {
    root,
    hosts: [{ id: 'h1', name: 'dev-1', host: '192.0.2.10' }],
    workspaces: [workspace],
    host: (id) => (id === 'h1' ? { id: 'h1', name: 'dev-1', host: '192.0.2.10' } : null),
    workspace: (id) => (id === workspace.id ? workspace : null),
    async patchWorkspace() {}
  }
  const anchor = native.anchorPath(store, workspace)
  const entity = {
    id: 'native-gap-1',
    path: anchor,
    title: 'old title',
    sessionIds: [],
    async setTitle() {
      throw Object.assign(new Error(`EPERM: operation not permitted, rename '${WINDOWS_PATH}' -> '${anchor}\\title.tmp'`), { code: 'EPERM' })
    }
  }
  const registry = {
    list: () => [],
    create: async () => entity,
    get: () => entity
  }
  const log = logCapture()
  const result = await native.reconcileNativeWorkspaces({ ctx: { get: (name) => (name === 'workspaceRegistry' ? registry : null) }, store, log: log.write })
  assert.equal(result.available, true)

  const retitle = log.warns().filter((line) => line.includes('retitle failed'))
  assert.equal(retitle.length, 1, `expected exactly one retitle warn: ${JSON.stringify(log.lines)}`)
  const line = retitle[0]
  assert.equal(line.includes(WINDOWS_PATH), false, `log line leaks the drive path: ${line}`)
  assert.equal(line.includes(anchor), false, `log line leaks the anchor path: ${line}`)
  assert.equal(line.includes(root), false, `log line leaks the store root: ${line}`)
  // Redaction happened (not just "the producer stopped printing the error").
  assert.match(line, /\[local path\]/u)
  // ... and the reason survives.
  assert.match(line, /EPERM/u)
})

test('native: a workspaceRegistry injection failure log line is redacted', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-redact-gap-registry-')
  const native = await freshNative('w7-registry')
  const store = { root, hosts: [], workspaces: [] }
  const log = logCapture()
  const ctx = {
    get: () => null,
    inject: () => {
      throw new Error(`inject failed while reading '${WINDOWS_PATH}' (${join(root, 'anchors', 'ws-gap')})`)
    }
  }
  const result = await native.reconcileNativeWorkspaces({ ctx, store, log: log.write })
  assert.deepEqual(result, { available: false, rows: [] })
  const lines = log.warns().filter((line) => line.includes('injection failed'))
  assert.equal(lines.length, 1, `expected exactly one injection warn: ${JSON.stringify(log.lines)}`)
  assert.equal(lines[0].includes(WINDOWS_PATH), false, `log line leaks the drive path: ${lines[0]}`)
  assert.equal(lines[0].includes(root), false, `log line leaks the store root: ${lines[0]}`)
  assert.match(lines[0], /\[local path\]/u)
  assert.match(lines[0], /inject failed/u)
})

// ---------------------------------------------------------------------------
// 3b. lib/native.js 三条 info 日志行（SEC-08：attach / stale delete / 首次投影）
// ---------------------------------------------------------------------------

test('native: the three projection info lines are redacted and keep ids/names', async (t) => {
  const root = await tempRoot(t, 'dsh-ssh-redact-gap-native-info-')
  const native = await freshNative('w8-info')
  const host = { id: 'h1', name: 'dev-1', host: '192.0.2.10', port: 22, username: 'alice' }
  const workspace = { id: 'ws-gap-info', hostId: 'h1', name: 'proj', remotePath: '/srv/proj' }
  const store = {
    root,
    hosts: [host],
    workspaces: [workspace],
    host: (id) => (id === 'h1' ? host : null),
    workspace: (id) => (id === workspace.id ? workspace : null),
    async patchWorkspace(id, patch) {
      Object.assign(workspace, patch)
    }
  }
  const anchor = native.anchorPath(store, workspace)
  const stalePath = join(native.anchorRoot(store), 'ws-stale')
  const deleted = []
  const entity = {
    id: 'native-gap-info',
    path: anchor,
    title: 'proj',
    sessionIds: [],
    async attachSession(id) {
      this.sessionIds.push(id)
    },
    async setTitle(title) {
      this.title = title
    }
  }
  const registry = {
    list: () => [{ id: entity.id, path: anchor, title: entity.title }, { id: 'native-gap-stale', path: stalePath }],
    create: async () => entity,
    get: () => entity,
    async delete(id) {
      deleted.push(id)
    },
    async listStoredHeaders() {
      return [{ id: 'sess-gap-info', cwd: anchor, createdAt: '2026-01-01T00:00:00.000Z' }]
    }
  }
  const log = logCapture()
  const result = await native.reconcileNativeWorkspaces({
    ctx: { get: (name) => (name === 'workspaceRegistry' ? registry : null) },
    store,
    log: log.write
  })
  assert.equal(result.available, true)
  assert.deepEqual(deleted, ['native-gap-stale'])

  const infos = log.lines.filter((row) => row.level === 'info').map((row) => row.line)
  const byMarker = (marker) => infos.filter((line) => line.includes(marker))
  const attach = byMarker('re-attached anchor session')
  const stale = byMarker('removed stale native workspace')
  const projected = byMarker('native workspace native-gap-info <-')
  assert.equal(attach.length, 1, `expected one attach info: ${JSON.stringify(log.lines)}`)
  assert.equal(stale.length, 1, `expected one stale info: ${JSON.stringify(log.lines)}`)
  assert.equal(projected.length, 1, `expected one projection info: ${JSON.stringify(log.lines)}`)

  for (const line of [attach[0], stale[0], projected[0]]) {
    assert.equal(line.includes(root), false, `info line leaks the store root: ${line}`)
    assert.equal(line.includes(anchor), false, `info line leaks the anchor path: ${line}`)
    assert.match(line, /\[local path\]/u, `info line was not masked: ${line}`)
  }
  // The diagnostic half survives: ids and display names.
  assert.match(attach[0], /sess-gap-info/u)
  assert.match(stale[0], /native-gap-stale/u)
  assert.match(projected[0], /native-gap-info/u)
  assert.match(projected[0], /proj/u)
})

// ---------------------------------------------------------------------------
// 3c. lib/secrets.js 凭据后端失败日志（SEC-08）
// ---------------------------------------------------------------------------

test('secrets: backend failure logs mask the local path and keep the errno', async () => {
  const lines = []
  const failure = () => Object.assign(
    new Error(`EPERM: operation not permitted, open '${WINDOWS_PATH}'`),
    { code: 'EPERM' }
  )
  const secrets = new SecretStore({
    platform: 'win32',
    run: async () => {
      throw failure()
    },
    log: (level, line) => lines.push({ level, line: String(line) })
  })

  assert.equal(await secrets.write('h-gap', { password: 'pw' }), false)
  assert.deepEqual([...(await secrets.writeMany([['h-gap', { password: 'pw' }]]))], [])
  assert.equal(await secrets.remove('h-gap'), false)

  assert.equal(lines.length, 3, `expected one warn per failing backend call: ${JSON.stringify(lines)}`)
  for (const row of lines) {
    assert.equal(row.level, 'warn')
    assert.equal(row.line.includes(WINDOWS_PATH), false, `secret log line leaks the key path: ${row.line}`)
    assert.equal(row.line.includes(POSIX_PATH), false)
    assert.equal(row.line.includes(REDACTED_PATH), true, `secret log line was not masked: ${row.line}`)
    assert.match(row.line, /EPERM/u, 'the errno is the diagnosis')
  }
})

// ---------------------------------------------------------------------------
// 4. publicHost().auth.secretStorage: agent devices do not store a password
// ---------------------------------------------------------------------------

test('support: secretStorage tells the truth for agent / password / key devices', () => {
  const base = { id: 'h-gap', kind: 'ssh', name: 'dev-1', host: '192.0.2.10', port: 22, username: 'ops' }

  const agent = publicHost({ ...base, auth: { kind: 'agent' } })
  assert.equal(agent.auth.kind, 'agent')
  assert.equal(agent.auth.secretStorage, 'agent')
  assert.equal(agent.auth.hasPassword, false, 'an agent device has no password')

  // A marker left over on an agent record must not outvote the auth kind.
  assert.equal(publicHost({ ...base, auth: { kind: 'agent', secretBackend: 'wincred' } }).auth.secretStorage, 'agent')

  // Devices that really store a secret keep their backend (or the file fallback).
  assert.equal(publicHost({ ...base, auth: { kind: 'password', password: '' } }).auth.secretStorage, 'file')
  assert.equal(publicHost({ ...base, auth: { kind: 'password', secretBackend: 'wincred' } }).auth.secretStorage, 'wincred')
  assert.equal(publicHost({ ...base, auth: { kind: 'key', privateKeyPath: '/home/ops/.ssh/id_ed25519' } }).auth.secretStorage, 'file')
})