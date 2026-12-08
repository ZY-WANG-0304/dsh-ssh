// 0.6.0 W7C 回归（H-1 复审 F6/F7）：路由层「直接改内存再自己 save()」的写请求
// 失败时，进程内状态必须先于磁盘保持原样。
//
// 两条被 H-1（store 写方法与 hosts.js 路由）漏掉的路径：
//   F6: POST /ssh-remote/hosts/rename（lib/routes/hosts-extra.js）save 失败返回 400，
//       但内存里的 host.name/updatedAt 已经改了；
//   F7: POST /ssh-remote/settings（lib/routes/misc.js）save 失败返回 400，但
//       store.state.settings 已经换成新对象，且下一次任意成功的保存会把它写盘。
//
// 失败注入用 RemoteStore 的 `writeJson` 测试缝：第一次写真的 reject 一个
// `EPERM: operation not permitted, open '<state.json 绝对路径>'`，之后放行真实写入，
// 用来证明「失败值在下一次成功保存时不会被顺手写盘」。断言只看外部可观察行为：
// 400、内存未变、重新 load() 与内存一致、错误体仍脱敏（EPERM 保留、本机路径变
// [local path]）。
//
// 修复前这些断言先红：400 返回时内存已经改名 / 换成新设置，重启后丢失或复活。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerHostExtraRoutes } from '../lib/routes/hosts-extra.js'
import { registerMiscRoutes } from '../lib/routes/misc.js'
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

/**
 * A clean v3 file: `zcodeImportDone` avoids the one-time legacy import, so
 * `load()` has nothing to migrate or rewrite -- the injected failure attacks
 * only the request under test.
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

function statePathOf(home) {
  return join(home, 'ssh-remote', 'state.json')
}

/** Load a fresh store over the same DSH home, as a restart would. */
async function reload(home) {
  const fresh = new RemoteStore({ dshHome: home, secrets: false, log: () => {} })
  await fresh.load()
  return fresh
}

/**
 * A real store whose first state.json write fails with the same shape a locked /
 * read-only state file produces on Windows (EPERM with the absolute path).
 * `control.fail = false` releases the lock: later writes are real, so a test can
 * prove the refused value never sneaks to disk on the next successful save.
 */
async function flakyStore(t, state) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-w7c-gaps-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  await mkdir(join(home, 'ssh-remote'), { recursive: true })
  const statePath = statePathOf(home)
  await writeFile(statePath, JSON.stringify(state), 'utf8')
  const cause = Object.assign(
    new Error(`EPERM: operation not permitted, open '${statePath}'`),
    { code: 'EPERM' }
  )
  const writes = []
  const control = { fail: true }
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    writeJson: async (path, text) => {
      writes.push({ path, text, failed: control.fail })
      if (control.fail) throw cause
      await writeFile(path, text, 'utf8')
    }
  })
  await store.load()
  assert.equal(writes.length, 0, 'the seeded v3 file must load without a rewrite; only the tested write fails')
  return { home, statePath, store, cause, writes, control }
}

/** The store's persistence projection must equal what a restart would read. */
async function assertMemoryMatchesDisk(store, home, label = '') {
  const fresh = await reload(home)
  const persisted = store.stateForDisk()
  assert.deepEqual(fresh.hosts, clone(persisted.hosts), `${label}in-memory hosts must equal the state.json a restart reads`)
  assert.deepEqual(fresh.workspaces, clone(persisted.workspaces), `${label}in-memory workspaces must equal the state.json a restart reads`)
  assert.deepEqual(fresh.settings, clone(persisted.settings), `${label}settings must match the file`)
}

function assertIndexes(store) {
  assert.equal(store.hostIndex.size, store.hosts.length, 'host id index follows the array size')
  for (const host of store.hosts) assert.equal(store.host(host.id), host, `host(${host.id}) resolves the stored record`)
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

function routeHarness(store) {
  const routes = new Map()
  const common = {
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null },
    store,
    pool: {},
    manager: {},
    jobs: {},
    bridge: {},
    log: () => {},
    homeDir: '/home/test'
  }
  registerHostExtraRoutes(common)
  registerMiscRoutes(common)
  return routes
}

function assertRedactedAnswer(answer, statePath, home) {
  assert.equal(answer.raw.includes(statePath), false, 'the failure body must not name state.json')
  assert.equal(answer.raw.includes(home.replaceAll('\\', '\\\\')), false, 'the failure body must not name the DSH home')
  assert.equal(answer.raw.includes(REDACTED_PATH), true, 'the masked path marker replaces the local layout')
}

// ---------------------------------------------------------------------------
// F6: POST /hosts/rename -- 400 must not rename the device in memory
// ---------------------------------------------------------------------------

test('F6 W7C POST /hosts/rename: 400 keeps the old name in memory and after a restart', async (t) => {
  const seeded = hostRecord()
  const { home, statePath, store, writes, control } = await flakyStore(t, v3State({ hosts: [seeded] }))
  const routes = routeHarness(store)
  const before = store.host(seeded.id)

  const answer = await run(
    routes.get('/ssh-remote/hosts/rename'),
    fakeRequest({ method: 'POST', body: { id: seeded.id, name: 'renamed-device' } })
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.match(answer.json.error, /EPERM/u, 'the errno stays readable')
  assertRedactedAnswer(answer, statePath, home)
  assert.equal(writes.length, 1, 'the 400 came from exactly one refused state write')
  assert.equal(writes[0].failed, true)

  assert.equal(store.host(seeded.id), before, 'the record identity is kept (index/UI refs point at it)')
  assert.equal(store.host(seeded.id).name, 'alpha', 'the rename is rolled back in memory')
  assert.equal(store.host(seeded.id).updatedAt, seeded.updatedAt, 'updatedAt rolls back too')
  assertIndexes(store)
  await assertMemoryMatchesDisk(store, home)

  // The next save after the lock clears must write the old name, not the refused one.
  control.fail = false
  await store.save()
  const text = await readFile(statePath, 'utf8')
  assert.equal(text.includes('renamed-device'), false, 'the refused name must never reach state.json on a later save')
  assert.equal(text.includes('"name":"alpha"'), true, 'the old name is what a later save persists')
  assert.equal((await reload(home)).host(seeded.id).name, 'alpha')

  // The route still works once the write is allowed.
  const retry = await run(
    routes.get('/ssh-remote/hosts/rename'),
    fakeRequest({ method: 'POST', body: { id: seeded.id, name: 'renamed-device' } })
  )
  assert.equal(retry.status, 200)
  assert.equal(retry.json.host.name, 'renamed-device')
  assert.equal(store.host(seeded.id).name, 'renamed-device')
  assert.notEqual(store.host(seeded.id).updatedAt, seeded.updatedAt, 'a successful rename still bumps updatedAt')
  await assertMemoryMatchesDisk(store, home)
})

// ---------------------------------------------------------------------------
// F7: POST /settings -- 400 must not swap the in-process settings bag
// ---------------------------------------------------------------------------

test('F7 W7C POST /settings: 400 keeps the old settings, and a later save never writes the refused value', async (t) => {
  const { home, statePath, store, writes, control } = await flakyStore(t, v3State())
  const routes = routeHarness(store)
  const before = clone(store.settings)
  assert.equal(store.settings.pollIntervalMs, 5000, 'fixture default')

  const answer = await run(
    routes.get('/ssh-remote/settings'),
    fakeRequest({ method: 'POST', body: { settings: { pollIntervalMs: 4321 } } })
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.match(answer.json.error, /EPERM/u, 'the errno stays readable')
  assertRedactedAnswer(answer, statePath, home)
  assert.equal(writes.length, 1, 'the 400 came from exactly one refused state write')
  assert.equal(writes[0].failed, true)

  assert.deepEqual(store.settings, before, 'the settings bag is restored to the pre-request values')
  assert.equal(store.settings.pollIntervalMs, 5000, 'pollIntervalMs is not committed in memory either')
  assert.equal(store.state.settings.pollIntervalMs, 5000)
  await assertMemoryMatchesDisk(store, home)

  // Reading the public surface after the failed write reports the old value.
  const read = await run(routes.get('/ssh-remote/settings'), fakeRequest())
  assert.equal(read.status, 200)
  assert.equal(read.json.settings.pollIntervalMs, 5000)

  // A later whole-file save (e.g. any other successful write) must not flush 4321.
  control.fail = false
  await store.save()
  const text = await readFile(statePath, 'utf8')
  assert.equal(text.includes('4321'), false, 'the refused poll interval must never reach state.json on a later save')
  assert.equal((await reload(home)).settings.pollIntervalMs, 5000)
  assert.deepEqual((await reload(home)).settings, clone(store.stateForDisk().settings))
})

// ---------------------------------------------------------------------------
// F7b: a refused settings update must not ride along on another route's save
// ---------------------------------------------------------------------------

test('F7 W7C POST /settings: a refused update is not flushed by a later unrelated save', async (t) => {
  const seeded = hostRecord()
  const { home, statePath, store, writes, control } = await flakyStore(t, v3State({ hosts: [seeded] }))
  const routes = routeHarness(store)

  const refused = await run(
    routes.get('/ssh-remote/settings'),
    fakeRequest({ method: 'POST', body: { settings: { pollIntervalMs: 4321 } } })
  )
  assert.equal(refused.status, 400)
  assert.equal(writes.length, 1)

  // Release the lock, then let a *different* host route commit its own save.
  control.fail = false
  const renamed = await run(
    routes.get('/ssh-remote/hosts/rename'),
    fakeRequest({ method: 'POST', body: { id: seeded.id, name: 'beta' } })
  )
  assert.equal(renamed.status, 200)

  const text = await readFile(statePath, 'utf8')
  assert.equal(text.includes('4321'), false, 'the unrelated save must not flush the refused settings value')
  const fresh = await reload(home)
  assert.equal(fresh.settings.pollIntervalMs, 5000, 'the disk still carries the pre-request settings')
  assert.equal(fresh.host(seeded.id).name, 'beta', 'the unrelated save itself is committed')
  await assertMemoryMatchesDisk(store, home)
})
