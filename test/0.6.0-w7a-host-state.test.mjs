// 0.6.0 W7B 回归（H-1）：state.json 写失败时，内存不得先于磁盘提交。
//
// 失败注入用 RemoteStore 的 `writeJson` 测试缝：`save()` 真的 reject 一个
// `EPERM: operation not permitted, open '<state.json 绝对路径>'`，路由真的返回
// 400。断言只看外部可观察行为：
//   - 失败响应的设备列表 / 存储内数组 / id 索引都还是请求前的样子；
//   - 重新 load() 出来的状态与内存里的持久化投影逐字段相等（内存 == 磁盘）；
//   - /hosts/info 的 identity 写回失败时，探测字段与时间戳一起回滚；
//   - 失败响应仍然脱敏（EPERM 保留，本机路径变成 [local path]）。
//
// 修复前这些断言先红：路由返回 400 时内存已经新增/改名/删除，重启后消失或复活。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerHostRoutes } from '../lib/routes/hosts.js'
import { registerWorkspaceRoutes } from '../lib/routes/workspaces.js'
import { RemoteStore } from '../lib/store.js'
import { REDACTED_PATH } from '../lib/util.js'

// ---------------------------------------------------------------------------
// Fixtures: state.json v3 in a throwaway DSH home
// ---------------------------------------------------------------------------

function hostRecord(overrides = {}) {
  return {
    id: 'host-a',
    kind: 'ssh',
    name: 'alpha',
    host: '192.0.2.10',
    port: 22,
    username: 'root',
    auth: { kind: 'password', password: '', passphrase: '' },
    hostKeyMode: 'accept-new',
    assetInstallMode: 'local-download-upload',
    defaultPath: '~',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deviceId: 'machine-alpha',
    hostname: 'alpha',
    osUser: 'root',
    runtimeVersion: '0.6.0',
    infoCheckedAt: '2026-01-01T00:00:00.000Z',
    serviceState: 'running',
    serviceLogs: [],
    stoppedAt: '',
    disconnectedAt: '',
    lastOnlineAt: '',
    routes: [{
      id: 'r1',
      name: '默认',
      host: '192.0.2.10',
      port: 22,
      username: 'root',
      priority: 0,
      lastOkAt: '',
      lastErrorAt: '',
      failCount: 0,
      source: 'manual',
      sourceAlias: ''
    }],
    activeRouteId: 'r1',
    forwards: [],
    ...overrides
  }
}

function workspaceRecord(overrides = {}) {
  return {
    id: 'ws-1',
    hostId: 'host-a',
    name: 'proj',
    remotePath: '/srv/proj',
    deviceName: 'alpha',
    displayName: 'alpha · proj',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

/**
 * A clean v3 file: `zcodeImportDone` avoids the one-time legacy import, and the
 * workspace already carries its display identity -- so `load()` has nothing to
 * migrate or rewrite (a clean file must not cost a write, ST-05). That keeps the
 * injected failure attacking only the request under test.
 */
function v3State({ hosts = [], workspaces = [], settings = {} } = {}) {
  return {
    version: 3,
    settings: { zcodeImportDone: true, ...settings },
    hosts,
    workspaces
  }
}

const clone = (value) => JSON.parse(JSON.stringify(value))

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-w7b-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

function statePathOf(home) {
  return join(home, 'ssh-remote', 'state.json')
}

async function seedState(home, value) {
  await mkdir(join(home, 'ssh-remote'), { recursive: true })
  await writeFile(statePathOf(home), JSON.stringify(value), 'utf8')
}

/** Load a fresh store over the same DSH home, as a restart would. */
async function reload(home) {
  const fresh = new RemoteStore({ dshHome: home, secrets: false, log: () => {} })
  await fresh.load()
  return fresh
}

/**
 * A real store whose state.json write fails with the same shape a locked /
 * read-only state file produces on Windows (EPERM with the absolute path).
 * Every attempted write is recorded: a test can assert the 400 really came from
 * the persistence step instead of from validation.
 */
async function failingStore(t, state) {
  const home = await makeHome(t)
  await seedState(home, state)
  const statePath = statePathOf(home)
  const cause = Object.assign(
    new Error(`EPERM: operation not permitted, open '${statePath}'`),
    { code: 'EPERM' }
  )
  const writes = []
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    writeJson: async (path, text) => {
      writes.push({ path, text })
      throw cause
    }
  })
  await store.load()
  assert.equal(writes.length, 0, 'the seeded v3 file must load without a rewrite; only the tested write fails')
  return { home, statePath, store, cause, writes }
}

/** The store's persistence projection must equal what a restart would read. */
async function assertMemoryMatchesDisk(store, home, label = '') {
  const fresh = await reload(home)
  const persisted = store.stateForDisk()
  assert.deepEqual(
    fresh.hosts,
    clone(persisted.hosts),
    `${label}in-memory hosts must equal the state.json a restart reads`
  )
  assert.deepEqual(
    fresh.workspaces,
    clone(persisted.workspaces),
    `${label}in-memory workspaces must equal the state.json a restart reads`
  )
  assert.deepEqual(fresh.settings, clone(persisted.settings), `${label}settings must match the file`)
}

function assertIndexes(store) {
  assert.equal(store.hostIndex.size, store.hosts.length, 'host id index follows the array size')
  assert.equal(store.workspaceIndex.size, store.workspaces.length, 'workspace id index follows the array size')
  for (const host of store.hosts) assert.equal(store.host(host.id), host, `host(${host.id}) resolves the stored record`)
  for (const workspace of store.workspaces) {
    assert.equal(store.workspace(workspace.id), workspace, `workspace(${workspace.id}) resolves the stored record`)
  }
}

// ---------------------------------------------------------------------------
// Route harness: the real route modules over the harness store
// ---------------------------------------------------------------------------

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

function fakeRequest({ method = 'GET', url = '/', body = null } = {}) {
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (body !== null) yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
}

async function run(handler, request) {
  const res = fakeResponse()
  await handler(request, res)
  return { status: res.statusCode, json: JSON.parse(res.body), raw: res.body }
}

function hostDeps(store, overrides = {}) {
  const routes = new Map()
  registerHostRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null },
    store,
    pool: {
      closeHost() {},
      async exec() {
        return {
          stdout: ['hostname=probe-1', 'osUser=root', 'deviceId=machine-alpha'].join('\n')
        }
      },
      async probe() {
        return { ok: true }
      }
    },
    manager: { installing: new Map() },
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: {},
    log: () => {},
    ...overrides
  })
  return routes
}

function workspaceDeps(store) {
  const routes = new Map()
  registerWorkspaceRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null },
    store,
    pool: {},
    manager: {},
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: {},
    log: () => {}
  })
  return routes
}

function assertRedactedAnswer(answer, statePath, home) {
  assert.equal(answer.raw.includes(statePath), false, 'the failure body must not name state.json')
  assert.equal(answer.raw.includes(home.replaceAll('\\', '\\\\')), false, 'the failure body must not name the DSH home')
  assert.equal(answer.raw.includes(REDACTED_PATH), true, 'the masked path marker replaces the local layout')
}

// ---------------------------------------------------------------------------
// 1. Store write methods: snapshot -> save() fails -> restore, then rethrow
// ---------------------------------------------------------------------------

test('H-1 store.upsertHost edits: a failed save restores the existing record in place', async (t) => {
  const seeded = hostRecord()
  const { home, store, writes } = await failingStore(t, v3State({ hosts: [seeded] }))

  await assert.rejects(
    () => store.upsertHost({
      id: seeded.id,
      name: 'renamed-device',
      host: '192.0.2.99',
      port: 2222,
      username: 'deploy',
      auth: { kind: 'password', password: '' }
    }),
    (error) => error?.code === 'EPERM',
    'the fs failure must reach the caller unchanged'
  )

  assert.equal(writes.length, 1, 'the 400 came from exactly one refused state write')
  assert.equal(store.host(seeded.id).name, 'alpha', 'the edit is rolled back')
  assert.equal(store.host(seeded.id).host, '192.0.2.10')
  assert.equal(store.host(seeded.id).port, 22)
  assert.equal(store.host(seeded.id).updatedAt, seeded.updatedAt, 'updatedAt rolls back too')
  assert.equal(store.host(seeded.id).routes[0].host, '192.0.2.10', 'the in-place route migration is rolled back')
  assert.deepEqual(store.hosts, [seeded], 'the whole record (not only the edited fields) is restored')
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)
})

test('H-1 store.upsertHost new device: a failed save does not add it to memory', async (t) => {
  const seeded = hostRecord()
  const { home, store, writes } = await failingStore(t, v3State({ hosts: [seeded] }))

  await assert.rejects(
    () => store.upsertHost({
      id: 'host-new',
      name: 'new-device',
      host: '192.0.2.50',
      port: 22,
      username: 'root',
      auth: { kind: 'password', password: '' }
    }),
    (error) => error?.code === 'EPERM'
  )

  assert.equal(writes.length, 1)
  assert.equal(store.hosts.length, 1, 'the in-memory list keeps its pre-request size')
  assert.equal(store.host('host-new'), null)
  assert.equal(store.hostIndex.has('host-new'), false)
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)
})

test('H-1 store.removeHost: a failed save keeps the host, its workspaces, jump refs and default', async (t) => {
  const hostA = hostRecord({
    id: 'host-a',
    routes: [{
      ...hostRecord().routes[0],
      via: { deviceId: 'host-b', routeId: 'r1' }
    }]
  })
  const hostB = hostRecord({ id: 'host-b', name: 'beta', host: '192.0.2.20', deviceId: 'machine-beta' })
  const workspace = workspaceRecord({ hostId: 'host-b', deviceName: 'beta', displayName: 'beta · proj' })
  const settings = { defaultHostId: 'host-b' }
  const { home, store, writes } = await failingStore(t, v3State({
    hosts: [hostA, hostB],
    workspaces: [workspace],
    settings
  }))

  await assert.rejects(
    () => store.removeHost('host-b', { cascade: true }),
    (error) => error?.code === 'EPERM'
  )

  assert.equal(writes.length, 1)
  assert.notEqual(store.host('host-b'), null, 'a failed delete must not disappear from memory')
  assert.equal(store.host('host-b').name, 'beta')
  assert.deepEqual(store.workspaces, [workspace], 'the cascade-deleted project record comes back')
  assert.deepEqual(store.host('host-a').routes[0].via, { deviceId: 'host-b', routeId: 'r1' }, 'a cleared jump ref comes back')
  assert.equal(store.settings.defaultHostId, 'host-b', 'the default-device setting comes back')
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)
})

test('H-1 store.patchHost / patchWorkspace: a failed save restores fields and updatedAt', async (t) => {
  const host = hostRecord()
  const workspace = workspaceRecord()
  const { home, store, writes } = await failingStore(t, v3State({ hosts: [host], workspaces: [workspace] }))

  await assert.rejects(() => store.patchHost(host.id, { name: 'patched' }), (error) => error?.code === 'EPERM')
  assert.equal(store.host(host.id).name, 'alpha')
  assert.equal(store.host(host.id).updatedAt, host.updatedAt)

  await assert.rejects(() => store.patchWorkspace(workspace.id, { name: 'renamed' }), (error) => error?.code === 'EPERM')
  assert.equal(store.workspace(workspace.id).name, 'proj')
  assert.equal(store.workspace(workspace.id).updatedAt, workspace.updatedAt)

  assert.equal(writes.length, 2)
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)
})

// ---------------------------------------------------------------------------
// 2. /hosts/save: 400 must not commit the new / edited device
// ---------------------------------------------------------------------------

test('H-1 POST /hosts/save: 400 restores the edited device and its routes', async (t) => {
  const seeded = hostRecord()
  const { home, store, statePath, writes } = await failingStore(t, v3State({ hosts: [seeded] }))
  const routes = hostDeps(store)
  const payload = {
    ...seeded,
    name: 'renamed-device',
    host: '192.0.2.99',
    port: 2222,
    username: 'deploy',
    auth: { kind: 'password', password: '' }
  }

  const answer = await run(routes.get('/ssh-remote/hosts/save'), fakeRequest({ method: 'POST', body: { host: payload } }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.match(answer.json.error, /EPERM/u, 'the errno stays readable')
  assertRedactedAnswer(answer, statePath, home)
  assert.equal(writes.length, 1, 'the 400 came from the refused state write')

  assert.equal(store.host(seeded.id).name, 'alpha')
  assert.equal(store.host(seeded.id).host, '192.0.2.10')
  assert.equal(store.host(seeded.id).routes[0].host, '192.0.2.10')
  assert.deepEqual(store.hosts, [seeded])
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)
})

test('H-1 POST /hosts/save: a 400 leaves the device invisible to /hosts (no fake save)', async (t) => {
  const seeded = hostRecord()
  const { home, store, writes } = await failingStore(t, v3State({ hosts: [seeded] }))
  const routes = hostDeps(store)
  const payload = {
    id: 'host-new',
    kind: 'ssh',
    name: 'new-device',
    host: '192.0.2.50',
    port: 22,
    username: 'root',
    auth: { kind: 'password', password: '' },
    hostKeyMode: 'accept-new',
    assetInstallMode: 'local-download-upload',
    defaultPath: '~'
  }

  const answer = await run(routes.get('/ssh-remote/hosts/save'), fakeRequest({ method: 'POST', body: { host: payload } }))
  assert.equal(answer.status, 400)
  assert.equal(writes.length, 1)

  const list = await run(routes.get('/ssh-remote/hosts'), fakeRequest({ url: '/ssh-remote/hosts' }))
  assert.equal(list.status, 200)
  assert.deepEqual(list.json.hosts.map((row) => row.id), [seeded.id], 'the failed save must not appear in the list')
  assert.equal(store.hosts.length, 1)
  await assertMemoryMatchesDisk(store, home)
})

// ---------------------------------------------------------------------------
// 3. /hosts/delete: 400 must keep the host and its index entry
// ---------------------------------------------------------------------------

test('H-1 POST /hosts/delete: a failed save keeps the device, workspaces and indexes', async (t) => {
  const host = hostRecord({ name: 'beta', deviceId: 'machine-beta' })
  const workspace = workspaceRecord({ deviceName: 'beta', displayName: 'beta · proj' })
  const settings = { defaultHostId: host.id }
  const { home, store, statePath, writes } = await failingStore(t, v3State({ hosts: [host], workspaces: [workspace], settings }))
  const routes = hostDeps(store)

  const answer = await run(routes.get('/ssh-remote/hosts/delete'), fakeRequest({ method: 'POST', body: { id: host.id } }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.match(answer.json.error, /EPERM/u)
  assertRedactedAnswer(answer, statePath, home)
  assert.equal(writes.length, 1)

  assert.equal(store.host(host.id), store.hosts[0], 'the deleted device is still resolvable by id')
  assert.equal(store.host(host.id).name, 'beta')
  assert.deepEqual(store.workspaces, [workspace], 'the cascade-deleted project record is still there')
  assert.equal(store.settings.defaultHostId, host.id)
  assertIndexes(store)

  const list = await run(routes.get('/ssh-remote/hosts'), fakeRequest({ url: '/ssh-remote/hosts' }))
  assert.deepEqual(list.json.hosts.map((row) => row.id), [host.id])
  await assertMemoryMatchesDisk(store, home)
})

// ---------------------------------------------------------------------------
// 4. GET /hosts/info: the identity write-back rolls back with the failed save
// ---------------------------------------------------------------------------

test('H-1 GET /hosts/info: an identity write failure rolls the probed fields back', async (t) => {
  const seeded = hostRecord({ hostname: 'old-name', osUser: 'old-user' })
  const { home, store, statePath, writes } = await failingStore(t, v3State({ hosts: [seeded] }))
  const routes = hostDeps(store)

  const answer = await run(
    routes.get('/ssh-remote/hosts/info'),
    fakeRequest({ url: `/ssh-remote/hosts/info?id=${seeded.id}` })
  )
  assert.equal(answer.status, 200, 'a failed identity cache still answers with the cached values')
  assert.equal(answer.json.ok, true)
  assert.ok(answer.json.error, 'the write failure is reported in the body')
  assert.match(answer.json.error, /EPERM/u)
  assertRedactedAnswer(answer, statePath, home)
  assert.equal(writes.length, 1, 'only the changed identity is worth a write')

  assert.equal(store.host(seeded.id).hostname, 'old-name', 'the probed identity is not committed')
  assert.equal(store.host(seeded.id).osUser, 'old-user')
  assert.equal(store.host(seeded.id).infoCheckedAt, seeded.infoCheckedAt, 'the probe timestamp rolls back too')
  assert.equal(store.host(seeded.id).lastSuccessAt, undefined, 'lastSuccessAt was absent before the probe')
  assert.equal(store.host(seeded.id).lastOnlineAt, '', 'lastOnlineAt rolls back')
  assert.equal(answer.json.host.hostname, 'old-name', 'the response advertises the rolled-back identity')
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)
})

// ---------------------------------------------------------------------------
// 5. Other host routes that write through a bare save()
// ---------------------------------------------------------------------------

test('H-1 POST /hosts/default: a failed settings save keeps the previous default device', async (t) => {
  const seeded = hostRecord()
  const other = hostRecord({ id: 'host-b', name: 'beta', host: '192.0.2.20' })
  const { home, store, writes } = await failingStore(t, v3State({ hosts: [seeded, other] }))
  const routes = hostDeps(store)

  const answer = await run(routes.get('/ssh-remote/hosts/default'), fakeRequest({ method: 'POST', body: { id: other.id } }))
  assert.equal(answer.status, 400)
  assert.equal(writes.length, 1)
  assert.equal(store.settings.defaultHostId, '', 'the default-device setting is not committed in memory either')
  await assertMemoryMatchesDisk(store, home)
})

test('H-1 POST /hosts/test: a failed success-cache save rolls the probe state back', async (t) => {
  const seeded = hostRecord({ lastOnlineAt: '' })
  const { home, store, writes } = await failingStore(t, v3State({ hosts: [seeded] }))
  const routes = hostDeps(store)

  const answer = await run(
    routes.get('/ssh-remote/hosts/test'),
    fakeRequest({ method: 'POST', body: { host: { id: seeded.id, host: seeded.host } } })
  )
  assert.equal(answer.status, 400)
  assert.equal(writes.length, 1)
  assert.equal(store.host(seeded.id).lastOnlineAt, '', 'the cached success time rolls back')
  assert.equal(store.host(seeded.id).connState, undefined, 'the process-local probe state is removed again')
  assert.equal(store.host(seeded.id).connError, undefined)
  assert.equal(store.host(seeded.id).connCheckedAt, undefined)
  assert.equal(store.host(seeded.id).lastSuccessAt, undefined)
  await assertMemoryMatchesDisk(store, home)
})

test('H-1 POST /hosts/action disconnect: a failed save rolls the persisted fields back', async (t) => {
  const seeded = hostRecord({ disconnectedAt: '', serviceLogs: [] })
  const { home, store, writes } = await failingStore(t, v3State({ hosts: [seeded] }))
  const routes = hostDeps(store)

  const answer = await run(routes.get('/ssh-remote/hosts/action'), fakeRequest({ method: 'POST', body: { id: seeded.id, op: 'disconnect' } }))
  assert.equal(answer.status, 400)
  assert.equal(writes.length, 1)
  assert.equal(store.host(seeded.id).disconnectedAt, '', 'the disconnect marker is only committed after the write')
  assert.deepEqual(store.host(seeded.id).serviceLogs, [], 'the log line written for the attempt is rolled back')
  await assertMemoryMatchesDisk(store, home)
})

// ---------------------------------------------------------------------------
// 6. Workspaces: patchWorkspace rollback through the rename route
// ---------------------------------------------------------------------------

test('H-1 POST /workspaces/rename: a failed save keeps the old workspace name and title', async (t) => {
  const host = hostRecord()
  const workspace = workspaceRecord()
  const { home, store, statePath, writes } = await failingStore(t, v3State({ hosts: [host], workspaces: [workspace] }))
  const routes = workspaceDeps(store)

  const answer = await run(
    routes.get('/ssh-remote/workspaces/rename'),
    fakeRequest({ method: 'POST', body: { id: workspace.id, name: 'renamed-project' } })
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.match(answer.json.error, /EPERM/u)
  assertRedactedAnswer(answer, statePath, home)
  assert.equal(writes.length, 1)

  assert.equal(store.workspace(workspace.id).name, 'proj')
  assert.equal(store.workspace(workspace.id).updatedAt, workspace.updatedAt)
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)
})
