// 0.6.0 W2 回归：读路由不再写盘（ST-09）、/overview 日志按需（PERF-07）、
// 跨进程 state.json 检测与按记录合并（ST-10）。
//
// 只断言外部可观察行为：
//   - GET /hosts/info 是读：身份字段没变时 0 次 store.save()，变了才 1 次；
//   - /hosts/info 顶层返回最近 20 条已脱敏日志，host 对象里没有 logs；
//   - /hosts 与 /overview 默认不带 hosts[].logs，?logs=1 才恢复；响应明显变小；
//   - 同一 DSH_HOME 上两个 RemoteStore 各加一条记录后，磁盘上两条都在；
//   - 一台删掉的设备不会被另一台旧快照复活；更高版本的 state.json 拒绝降级覆盖。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { RemoteStore } from '../lib/store.js'
import { registerHostRoutes } from '../lib/routes/hosts.js'
import { REDACTED_PATH } from '../lib/util.js'

const WINDOWS_KEY_PATH = 'C:\\Users\\alice\\.ssh\\id_ed25519'

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-store2-opt-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

function rootOf(home) {
  return join(home, 'ssh-remote')
}

function statePathOf(home) {
  return join(rootOf(home), 'state.json')
}

async function seedState(home, value) {
  await mkdir(rootOf(home), { recursive: true })
  await writeFile(statePathOf(home), JSON.stringify(value), 'utf8')
}

async function readState(home) {
  return JSON.parse(await readFile(statePathOf(home), 'utf8'))
}

async function makeStore(home) {
  const warns = []
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: (level, message) => {
      if (level === 'warn') warns.push(message)
    }
  })
  await store.load()
  return { store, warns }
}

function hostRecord(overrides = {}) {
  const now = new Date().toISOString()
  return {
    id: 'host-a',
    kind: 'ssh',
    name: 'device-a',
    host: '10.0.0.9',
    port: 22,
    username: 'root',
    auth: { kind: 'password', password: '', passphrase: '', secretBackend: 'windows' },
    hostKeyMode: 'accept-new',
    assetInstallMode: 'local-download-upload',
    defaultPath: '~',
    createdAt: now,
    updatedAt: now,
    ...overrides
  }
}

// -- route harness ----------------------------------------------------------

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

function registerRoutes(register, common) {
  const routes = new Map()
  register({ route: (path, handler) => routes.set(path, handler), ...common })
  return routes
}

function routeStore({ host, workspaces = [] }) {
  return {
    settings: {},
    hosts: [host],
    workspaces,
    host: (id) => (id && id === host.id ? host : null),
    workspace: (id) => workspaces.find((row) => row.id === id) || null,
    saveCount: 0,
    async save() {
      this.saveCount += 1
    },
    async upsertHost() {
      return host
    },
    async removeHost() {
      return []
    },
    async ensureSecrets(target) {
      return target
    }
  }
}

function probePool(values) {
  return {
    async exec() {
      return {
        stdout: Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n')
      }
    },
    closeHost() {}
  }
}

function probeRoutes(store, values) {
  return registerRoutes(registerHostRoutes, {
    ctx: {},
    store,
    pool: probePool(values),
    manager: { installing: new Map() },
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: {},
    log: () => {}
  })
}

// ---------------------------------------------------------------------------
// ST-09: GET /hosts/info 只在身份字段变化时写盘
// ---------------------------------------------------------------------------

test('ST-09: /hosts/info is a read; only a changed cached identity writes state.json', async () => {
  const host = hostRecord({
    hostname: 'dev-1',
    osUser: 'root',
    deviceId: 'machine-1',
    runtimeVersion: '0.6.0'
  })
  const store = routeStore({ host })
  const routes = probeRoutes(store, { hostname: 'dev-1', osUser: 'root', deviceId: 'machine-1' })

  const first = await run(routes.get('/ssh-remote/hosts/info'), fakeRequest({ url: `/ssh-remote/hosts/info?id=${host.id}` }))
  assert.equal(first.status, 200)
  assert.equal(store.saveCount, 0, 'an unchanged device identity must not rewrite the whole state file')
  assert.ok(host.infoCheckedAt, 'the probe timestamp is still refreshed in memory')
  assert.ok(host.lastSuccessAt, 'lastSuccessAt is still refreshed in memory')

  // The probe discovers a different identity: that is worth one write.
  const changedStore = routeStore({ host: hostRecord({ hostname: 'old-name' }) })
  const changedRoutes = probeRoutes(changedStore, { hostname: 'new-name', osUser: 'root', deviceId: 'machine-2' })
  const second = await run(changedRoutes.get('/ssh-remote/hosts/info'), fakeRequest({ url: `/ssh-remote/hosts/info?id=${changedStore.hosts[0].id}` }))
  assert.equal(second.status, 200)
  assert.equal(changedStore.saveCount, 1, 'a newly discovered identity is persisted once')
  assert.equal(changedStore.hosts[0].hostname, 'new-name')

  // A second identical probe writes nothing more.
  await run(changedRoutes.get('/ssh-remote/hosts/info'), fakeRequest({ url: `/ssh-remote/hosts/info?id=${changedStore.hosts[0].id}` }))
  assert.equal(changedStore.saveCount, 1, 'the cached identity is stable, so the next probe is a pure read')
})

// ---------------------------------------------------------------------------
// PERF-07: 日志从轮询载荷移到按需字段
// ---------------------------------------------------------------------------

test('PERF-07: /hosts/info returns the recent redacted logs at the top level', async () => {
  const serviceLogs = Array.from({ length: 25 }, (_, index) => ({
    at: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`,
    level: index === 24 ? 'error' : 'info',
    message: index === 24 ? `restart failed: ${WINDOWS_KEY_PATH}` : `line ${index}`
  }))
  const host = hostRecord({ serviceLogs })
  const store = routeStore({ host })
  const routes = probeRoutes(store, { hostname: 'dev-1' })
  const answer = await run(routes.get('/ssh-remote/hosts/info'), fakeRequest({ url: `/ssh-remote/hosts/info?id=${host.id}` }))

  assert.equal(answer.status, 200)
  assert.ok(Array.isArray(answer.json.logs), 'the device page reads data.logs')
  assert.equal(answer.json.logs.length, 20, 'only the newest 20 rows are sent')
  assert.equal(answer.json.logs[19].message.includes(WINDOWS_KEY_PATH), false, 'free text is redacted')
  assert.ok(answer.json.logs[19].message.includes(REDACTED_PATH), 'the redaction marker is visible')
  assert.equal(Object.hasOwn(answer.json.host, 'logs'), false, 'host.logs is not duplicated')
  assert.equal(answer.raw.includes(WINDOWS_KEY_PATH), false)
})

test('PERF-07: /hosts and /overview omit the log ring unless ?logs=1 is asked for', async () => {
  const logs = Array.from({ length: 20 }, (_, index) => ({
    at: '2026-01-01T00:00:00.000Z',
    level: 'info',
    message: `service line ${index} ${'x'.repeat(80)}`
  }))
  const first = hostRecord({ id: 'host-a', serviceLogs: logs })
  const second = hostRecord({ id: 'host-b', name: 'device-b', host: '10.0.0.10', serviceLogs: logs })
  const store = {
    settings: {},
    hosts: [first, second],
    workspaces: [],
    host: (id) => [first, second].find((row) => row.id === id) || null,
    workspace: () => null,
    async save() {},
    async ensureSecrets(target) {
      return target
    }
  }
  const routes = registerRoutes(registerHostRoutes, {
    ctx: {},
    store,
    pool: {},
    manager: { installing: new Map() },
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: {},
    log: () => {}
  })

  const hosts = await run(routes.get('/ssh-remote/hosts'), fakeRequest({ url: '/ssh-remote/hosts' }))
  assert.equal(hosts.status, 200)
  assert.equal(Object.hasOwn(hosts.json.hosts[0], 'logs'), false, 'the polled list no longer inlines 20 rows per device')

  const hostsWithLogs = await run(routes.get('/ssh-remote/hosts'), fakeRequest({ url: '/ssh-remote/hosts?logs=1' }))
  assert.equal(hostsWithLogs.json.hosts[0].logs.length, 20, '?logs=1 is the compatibility escape')
  assert.ok(hostsWithLogs.raw.length > hosts.raw.length + 2000, 'inline logs are the byte cost this removes')

  const overview = await run(routes.get('/ssh-remote/overview'), fakeRequest({ url: '/ssh-remote/overview' }))
  const overviewWithLogs = await run(routes.get('/ssh-remote/overview'), fakeRequest({ url: '/ssh-remote/overview?logs=1' }))
  assert.equal(overview.status, 200)
  assert.equal(Object.hasOwn(overview.json.hosts[0], 'logs'), false)
  assert.equal(overviewWithLogs.json.hosts[0].logs.length, 20)
  assert.ok(overviewWithLogs.raw.length > overview.raw.length + 2000)
})

// ---------------------------------------------------------------------------
// ST-10: 同机两个实例共享 state.json 时按记录合并，而不是互相覆盖
// ---------------------------------------------------------------------------

test('ST-10: two store instances on one DSH_HOME keep both devices', async (t) => {
  const home = await makeHome(t)
  await seedState(home, { version: 3, settings: {}, hosts: [], workspaces: [] })
  const a = await makeStore(home)
  const b = await makeStore(home)

  await a.store.upsertHost(hostRecord({ id: 'host-a', name: 'a', host: '10.0.0.1' }))
  await b.store.upsertHost(hostRecord({ id: 'host-b', name: 'b', host: '10.0.0.2' }))

  const disk = await readState(home)
  assert.deepEqual(disk.hosts.map((row) => row.id).sort(), ['host-a', 'host-b'], 'the second save merged instead of overwriting')
  assert.ok(disk.hosts.every((row) => row.name), 'merged records keep their payload')
  assert.equal(b.store.conflictStatus().count, 1, 'the merge is reported to the caller')
  assert.match(b.warns.join('\n'), /另一个 DSH 实例/u, 'the merge leaves a diagnostic line')

  // The first instance learns about the second device on its next save too.
  await a.store.patchHost('host-a', { name: 'a2' })
  const after = await readState(home)
  assert.deepEqual(after.hosts.map((row) => row.id).sort(), ['host-a', 'host-b'])
  assert.equal(after.hosts.find((row) => row.id === 'host-a').name, 'a2')
})

test('ST-10: a device deleted in one window is not resurrected by the other', async (t) => {
  const home = await makeHome(t)
  await seedState(home, { version: 3, settings: {}, hosts: [], workspaces: [] })
  const a = await makeStore(home)
  await a.store.upsertHost(hostRecord({ id: 'host-x', name: 'x', host: '10.0.0.1' }))
  await a.store.upsertHost(hostRecord({ id: 'host-y', name: 'y', host: '10.0.0.2' }))

  const b = await makeStore(home) // fresh snapshot: both devices exist on disk
  await a.store.removeHost('host-x')
  await b.store.upsertHost(hostRecord({ id: 'host-z', name: 'z', host: '10.0.0.3' }))

  const disk = await readState(home)
  assert.deepEqual(disk.hosts.map((row) => row.id).sort(), ['host-y', 'host-z'], 'the deletion wins over the stale copy')
  assert.equal(b.store.hosts.some((row) => row.id === 'host-x'), false, 'in-memory state follows the merge')
})

test('ST-10: a state.json from a newer plugin version is never downgraded', async (t) => {
  const home = await makeHome(t)
  await seedState(home, { version: 3, settings: {}, hosts: [], workspaces: [] })
  const { store } = await makeStore(home)
  await store.upsertHost(hostRecord({ id: 'host-a' }))

  const newer = { version: 99, settings: {}, hosts: [{ id: 'future-host' }], workspaces: [] }
  await writeFile(statePathOf(home), JSON.stringify(newer), 'utf8')
  await assert.rejects(
    () => store.upsertHost(hostRecord({ id: 'host-b' })),
    (error) => error?.code === 'store-version-ahead'
  )
  assert.equal((await readState(home)).version, 99, 'the newer file is left untouched')
  assert.equal(store.conflictStatus().versionAhead, 99, 'diagnostics report why the save was refused')
})

test('ST-10: a file replaced right after our save is merged on the next save', async (t) => {
  const home = await makeHome(t)
  await seedState(home, { version: 3, settings: {}, hosts: [], workspaces: [] })
  const { store } = await makeStore(home)
  await store.upsertHost(hostRecord({ id: 'host-a', name: 'a', host: '10.0.0.1' }))

  // Simulate a second writer that replaced the file between our rename and our
  // next save (its record's updatedAt is newer, so the merge must keep it).
  const disk = await readState(home)
  disk.hosts.push(hostRecord({ id: 'host-external', name: 'external', host: '10.0.0.9', updatedAt: '2099-01-01T00:00:00.000Z' }))
  await writeFile(statePathOf(home), JSON.stringify(disk), 'utf8')

  await store.upsertHost(hostRecord({ id: 'host-b', name: 'b', host: '10.0.0.2' }))
  const after = await readState(home)
  assert.deepEqual(after.hosts.map((row) => row.id).sort(), ['host-a', 'host-b', 'host-external'])
  assert.ok(store.conflictStatus().count >= 1)
})
