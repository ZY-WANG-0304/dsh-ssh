// 0.6.0 W7C 回归（F8 + F9 子集 + F7 并发）：批处理、后台 job 和 settings 的写
// 也必须满足 H-1 / F1 的同一条承诺——「写盘失败就回滚内存，并发写不互相覆盖」。
//
// 人话版问题（按「完全不懂」的标准写）：
// 1. F8「批处理」：`beginBatch()` 之后的改动先把内存改了，真正的写盘推迟到
//    `endBatch()`。如果 `endBatch()` 的写盘失败（Windows 上文件被占用会报 EPERM），
//    用户拿到 400，但内存里的改动没有还原：下一次任意成功的保存会把这个「用户被
//    告知失败」的值写进磁盘。/workspaces/open 就是一条真实用户请求路径。
// 2. F9「后台任务」：`/hosts/action` 的 stop/restart/reinstall 在后台 job 里改设备
//    记录（日志、serviceState），最后自己 `await store.save()`。它和另一条失败请求
//    的「快照 → 回滚」重叠时，job 已经改好的日志/状态会被对方按旧快照抹掉；用户看到
//    任务成功、日志却消失。
// 3. F7「设置」并发：两个 POST /settings 重叠时，A 的写盘失败用它自己的旧快照还原，
//    会把 B 已经成功并落盘的新设置覆盖掉：B 返回 200，值却没了。
//
// 本文件不启动插件、不连真机：用真实的 RemoteStore + 真实路由 handler，只把
// 「写 state.json」换成可编排的假实现（第 N 次抛 EPERM，其余次真写临时目录），
// 并用「闸门」Promise 控制交错，不靠随机 sleep。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerHostRoutes } from '../lib/routes/hosts.js'
import { registerMiscRoutes } from '../lib/routes/misc.js'
import { registerWorkspaceRoutes } from '../lib/routes/workspaces.js'
import { RemoteStore, writeJsonAtomic } from '../lib/store.js'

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

/** A clean v3 file: `zcodeImportDone` avoids the legacy import/rewrite. */
function v3State({ hosts = [], workspaces = [], settings = {} } = {}) {
  return { version: 3, settings: { zcodeImportDone: true, ...settings }, hosts, workspaces }
}

const clone = (value) => JSON.parse(JSON.stringify(value))

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-w7c-batch-'))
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

/** Load a fresh store over the same DSH home, exactly like a process restart. */
async function reload(home) {
  const fresh = new RemoteStore({ dshHome: home, secrets: false, log: () => {} })
  await fresh.load()
  return fresh
}

/**
 * Real store whose state.json writes are scripted:
 *   `failOn(callNumber)` decides which attempts throw the EPERM a locked /
 *   read-only state file produces on Windows; every other attempt really writes
 *   the file. `writes` records call order and failure flags.
 */
async function scriptedStore(t, state, { failOn = () => false, saveDelayMs = 400 } = {}) {
  const home = await makeHome(t)
  await seedState(home, state)
  const statePath = statePathOf(home)
  const writes = []
  let calls = 0
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    saveDelayMs,
    writeJson: async (path, text) => {
      calls += 1
      const failed = Boolean(failOn(calls))
      writes.push({ call: calls, failed, text })
      if (failed) {
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${statePath}'`), { code: 'EPERM' })
      }
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0, 'the seeded v3 file must load without a rewrite; only the tested writes are scripted')
  return { home, store, writes, statePath }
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
// Deterministic interleaving primitives (no random sleeps)
// ---------------------------------------------------------------------------

function gate() {
  let open
  const promise = new Promise((resolve) => { open = resolve })
  return { promise, open }
}

/** A deadlocked queue would make the awaited promise never settle: fail loudly. */
function withTimeout(promise, label, timeoutMs = 5000) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`deadlock/timeout: ${label}`)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// ---------------------------------------------------------------------------
// Route harnesses: real route modules over the harness store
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

/** Minimal DSH workspace registry: one row per anchor path, like the real one. */
function fakeRegistry() {
  const entities = []
  let nextId = 1
  return {
    entities,
    list: () => entities,
    get: (id) => entities.find((entity) => entity.id === id) || null,
    async create(path, title) {
      const entity = {
        id: `native-${nextId++}`,
        path,
        title,
        sessionIds: [],
        async setTitle(next) { this.title = next },
        async attachSession(id) { this.sessionIds.push(id) }
      }
      entities.push(entity)
      return entity
    },
    async delete(id) {
      const index = entities.findIndex((entity) => entity.id === id)
      if (index < 0) return false
      entities.splice(index, 1)
      return true
    },
    async resolveByPath(path) {
      return entities.find((entity) => entity.path === path) || null
    },
    async indexHeaders() {},
    async listStoredHeaders() { return [] }
  }
}

// ---------------------------------------------------------------------------
// 1. F8 store level: a refused endBatch write rolls the WHOLE batch back
// ---------------------------------------------------------------------------

test('F8 store: a refused endBatch write restores every record the batch changed', async (t) => {
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({
      hosts: [hostRecord()],
      workspaces: [
        workspaceRecord(),
        workspaceRecord({ id: 'ws-2', name: 'proj-b', remotePath: '/srv/proj-b', displayName: 'alpha · proj-b' })
      ]
    }),
    { failOn: (call) => call === 1 }
  )

  store.beginBatch()
  assert.equal(store.batchDepth, 1, 'the batch is open')
  // Inside the batch the writes are deferred: memory changes, disk waits.
  await withTimeout(store.patchWorkspace('ws-1', { name: 'inside-batch' }), 'patch ws-1 inside batch')
  await withTimeout(store.patchHost('host-a', { serviceState: 'stopping' }), 'patch host inside batch')
  const added = await withTimeout(store.upsertHost({
    id: 'host-new',
    name: 'new-device',
    host: '192.0.2.50',
    port: 22,
    username: 'root',
    auth: { kind: 'password', password: '' }
  }), 'add a device inside batch')
  assert.equal(added.id, 'host-new')
  assert.equal(writes.length, 0, 'a batch defers every state write to endBatch')
  // The batch really changed memory before the flush.
  assert.equal(store.workspace('ws-1').name, 'inside-batch')
  assert.equal(store.host('host-a').serviceState, 'stopping')
  assert.ok(store.host('host-new'))

  const failure = await withTimeout(store.endBatch().then(() => null, (error) => error), 'endBatch')
  assert.ok(failure, 'endBatch must reject when its only state write is refused')
  assert.equal(failure.code, 'EPERM')
  assert.equal(writes.length, 1, 'the refused batch made exactly one flush attempt')
  assert.equal(writes[0].failed, true)

  // 400 means "nothing changed": memory must be back at the pre-batch state...
  assert.equal(store.batchDepth, 0, 'a failed batch must not stay open')
  assert.equal(store.workspace('ws-1').name, 'proj', 'the batch patch is rolled back in memory')
  assert.equal(store.host('host-a').serviceState, 'running', 'the batch host patch is rolled back')
  assert.equal(store.host('host-new'), null, 'a device added by the failed batch is removed again')
  assert.deepEqual(store.hosts.map((row) => row.id), ['host-a'], 'the host list is restored')
  assert.deepEqual(store.workspaces.map((row) => row.id), ['ws-1', 'ws-2'], 'the workspace list is restored')
  assertIndexes(store)

  // ...and the disk (which never saw the batch) agrees with it.
  const fresh = await reload(home)
  assert.equal(fresh.workspace('ws-1').name, 'proj')
  assert.equal(fresh.host('host-a').serviceState, 'running')
  assert.equal(fresh.host('host-new'), null)

  // A later successful write must persist the rolled-back state, never the batch.
  await withTimeout(store.patchHost('host-a', { name: 'after-failure' }), 'a write after the failed batch')
  assert.equal(store.host('host-a').name, 'after-failure')
  assert.equal(writes.length, 2, 'the store is still usable after the refused batch')
  assert.equal(writes[1].failed, false)
  const saved = JSON.parse(writes[1].text)
  assert.equal(saved.hosts.find((row) => row.id === 'host-a').name, 'after-failure')
  assert.equal(saved.workspaces.find((row) => row.id === 'ws-1').name, 'proj', 'the refused batch value never reaches disk')
  const after = await reload(home)
  assert.equal(after.host('host-a').name, 'after-failure')
  assert.equal(after.workspace('ws-1').name, 'proj')
})

// ---------------------------------------------------------------------------
// 2. F8 store level: nested batches roll back as one unit, without deadlock
// ---------------------------------------------------------------------------

test('F8 store: nested beginBatch/endBatch is one transaction and rolls back once', async (t) => {
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({
      hosts: [hostRecord()],
      workspaces: [
        workspaceRecord(),
        workspaceRecord({ id: 'ws-2', name: 'proj-b', remotePath: '/srv/proj-b', displayName: 'alpha · proj-b' })
      ]
    }),
    { failOn: (call) => call === 1 }
  )

  store.beginBatch()
  await withTimeout(store.patchWorkspace('ws-1', { name: 'outer-change' }), 'outer batch patch')
  store.beginBatch()
  assert.equal(store.batchDepth, 2, 'the nested batch is open')
  await withTimeout(store.patchWorkspace('ws-2', { pinned: true }), 'inner batch patch')
  await withTimeout(store.endBatch(), 'inner endBatch')
  assert.equal(store.batchDepth, 1, 'the inner endBatch only closes its own level')
  assert.equal(writes.length, 0, 'closing the inner level must not write mid-transaction')

  const failure = await withTimeout(store.endBatch().then(() => null, (error) => error), 'outer endBatch')
  assert.ok(failure, 'the outer endBatch rejects when the flush is refused')
  assert.equal(writes.length, 1, 'nested levels still coalesce into one write')
  assert.equal(store.batchDepth, 0)
  assert.equal(store.workspace('ws-1').name, 'proj', 'the outer level change is rolled back')
  assert.equal(store.workspace('ws-2').pinned, undefined, 'the inner level change is rolled back')
  assertIndexes(store)
  const fresh = await reload(home)
  assert.equal(fresh.workspace('ws-1').name, 'proj')
  assert.equal(fresh.workspace('ws-2').pinned, undefined)
})

// ---------------------------------------------------------------------------
// 3. F8 store level: a successful batch still coalesces into one write
// ---------------------------------------------------------------------------

test('F8 store: a successful batch still writes once and commits every change', async (t) => {
  const { home, store, writes } = await scriptedStore(t, v3State({
    hosts: [hostRecord()],
    workspaces: [workspaceRecord()]
  }))

  store.beginBatch()
  await withTimeout(store.patchHost('host-a', { name: 'renamed-in-batch' }), 'host patch in batch')
  // An explicit save() inside a batch must not write early either.
  await withTimeout(store.save(), 'explicit save inside batch')
  await withTimeout(store.patchWorkspace('ws-1', { pinned: true }), 'workspace patch in batch')
  assert.equal(writes.length, 0, 'an explicit save inside the batch is still deferred')
  await withTimeout(store.endBatch(), 'endBatch')

  assert.equal(writes.length, 1, 'the whole batch costs exactly one state write')
  assert.equal(writes[0].failed, false)
  assert.equal(store.batchDepth, 0)
  assert.equal(store.host('host-a').name, 'renamed-in-batch')
  assert.equal(store.workspace('ws-1').pinned, true)
  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'renamed-in-batch')
  assert.equal(fresh.workspace('ws-1').pinned, true)
})

// ---------------------------------------------------------------------------
// 3b. F8 store level: a batch opened inside a mutation still flushes, and the
// mutation can keep writing after endBatch (no self-deadlock).
test('F8 store: a batch opened inside runExclusive flushes and later writes still run', async (t) => {
  const { home, store, writes } = await scriptedStore(t, v3State({ hosts: [hostRecord()] }))

  // The native reconcile path opens its batch outside a mutation (and holds the
  // queue). A batch opened *inside* one owns the queue already: it must not wait
  // for itself, and after endBatch() the same mutation must still be able to save.
  await withTimeout(store.runExclusive(async () => {
    store.beginBatch()
    await store.patchHost('host-a', { name: 'inner' })
    await store.endBatch()
    await store.patchHost('host-a', { name: 'after' })
  }), 'runExclusive with an inner batch')

  assert.equal(store.host('host-a').name, 'after')
  assert.equal(writes.length, 2, 'the batch flush and the later patch each wrote once')
  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'after')
})

// 4. F8 store level: array-shaped removes inside a batch are rolled back too
// ---------------------------------------------------------------------------

test('F8 store: a workspace removed inside a failed batch comes back with its list and index', async (t) => {
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({
      hosts: [hostRecord()],
      workspaces: [
        workspaceRecord(),
        workspaceRecord({ id: 'ws-2', name: 'proj-b', remotePath: '/srv/proj-b', displayName: 'alpha · proj-b' })
      ]
    }),
    { failOn: (call) => call === 1 }
  )

  store.beginBatch()
  await withTimeout(store.removeWorkspace('ws-2'), 'removeWorkspace inside batch')
  assert.equal(store.workspace('ws-2'), null, 'the batch really removed the record in memory')
  assert.deepEqual(store.workspaces.map((row) => row.id), ['ws-1'])
  const failure = await withTimeout(store.endBatch().then(() => null, (error) => error), 'endBatch')
  assert.ok(failure)
  assert.equal(writes.length, 1)
  assert.deepEqual(store.workspaces.map((row) => row.id), ['ws-1', 'ws-2'], 'the removed record is restored')
  assert.ok(store.workspace('ws-2'), 'the restored record is reachable through the id index')
  assertIndexes(store)
  const fresh = await reload(home)
  assert.deepEqual(fresh.workspaces.map((row) => row.id), ['ws-1', 'ws-2'])
})

// ---------------------------------------------------------------------------
// 4b. F8 store level: a cascade device removal inside a failed batch is undone
// ---------------------------------------------------------------------------

test('F8 store: a cascade device removal inside a failed batch restores device and projects', async (t) => {
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({
      hosts: [hostRecord()],
      workspaces: [
        workspaceRecord(),
        workspaceRecord({ id: 'ws-2', name: 'proj-b', remotePath: '/srv/proj-b', displayName: 'alpha · proj-b' })
      ]
    }),
    { failOn: (call) => call === 1 }
  )

  store.beginBatch()
  await withTimeout(store.removeHost('host-a', { cascade: true }), 'removeHost inside batch')
  assert.equal(store.host('host-a'), null, 'the batch really removed the device in memory')
  assert.deepEqual(store.workspaces.map((row) => row.id), [], 'the cascade removed its projects in memory')
  const failure = await withTimeout(store.endBatch().then(() => null, (error) => error), 'endBatch')
  assert.ok(failure)
  assert.equal(writes.length, 1)
  assert.deepEqual(store.hosts.map((row) => row.id), ['host-a'], 'the device is restored')
  assert.deepEqual(store.workspaces.map((row) => row.id), ['ws-1', 'ws-2'], 'its projects are restored')
  assert.ok(store.host('host-a'))
  assert.ok(store.workspace('ws-2'))
  assertIndexes(store)
  const fresh = await reload(home)
  assert.deepEqual(fresh.hosts.map((row) => row.id), ['host-a'])
  assert.deepEqual(fresh.workspaces.map((row) => row.id), ['ws-1', 'ws-2'])
})

// ---------------------------------------------------------------------------
// 5. F8 route level: /workspaces/open answers 400 and rolls its batch back
// ---------------------------------------------------------------------------

test('F8 route: a refused /workspaces/open write leaves no native patch in memory or on disk', async (t) => {
  // The debounce is pushed far enough out that only the batch flush is scripted.
  const { home, store, writes } = await scriptedStore(t, v3State({
    hosts: [hostRecord()],
    workspaces: [workspaceRecord({ id: 'ws-native-open' })]
  }), { failOn: (call) => call === 1, saveDelayMs: 60_000 })
  const registry = fakeRegistry()
  const routes = new Map()
  registerWorkspaceRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: (name) => (name === 'workspaceRegistry' ? registry : undefined) },
    store,
    pool: {},
    manager: {},
    jobs: {},
    bridge: {},
    log: () => {}
  })

  const before = clone(store.workspace('ws-native-open'))
  assert.equal(before.nativeWorkspaceId, undefined, 'fixture starts without a native projection')

  const answer = await withTimeout(run(routes.get('/ssh-remote/workspaces/open'), fakeRequest({
    method: 'POST',
    body: { id: 'ws-native-open' }
  })), 'the open request')
  // The request scheduled a debounced save before the batch; it must not turn
  // this test into a second (unscripted) write.
  store.cancelScheduledSave()

  assert.equal(answer.status, 400, 'the refused batch flush becomes the route failure')
  assert.match(answer.json.error, /EPERM/u, 'the errno stays readable')
  assert.equal(writes.length, 1, 'the batch flush was the only state write')
  assert.equal(writes[0].failed, true)

  const record = store.workspace('ws-native-open')
  assert.equal(record.nativeWorkspaceId, undefined, 'the native row id patched by the batch is rolled back')
  assert.equal(record.nativePath, undefined, 'the native path patched by the batch is rolled back')
  assert.equal(record.nativeTitle, undefined, 'the native title patched by the batch is rolled back')
  assert.equal(store.batchDepth, 0, 'the failed batch is closed')
  assertIndexes(store)
  const fresh = await reload(home)
  assert.ok(!fresh.workspace('ws-native-open').nativeWorkspaceId, 'no native row id reached state.json')
  assert.ok(!fresh.workspace('ws-native-open').nativePath, 'no native path reached state.json')
})

// ---------------------------------------------------------------------------
// 6. F8 queue coordination: an external write never runs inside the batch, and
//    the batch rollback cannot erase it
// ---------------------------------------------------------------------------

test('F8 queue: a write issued before the batch waits for it and survives the batch rollback', async (t) => {
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({ hosts: [hostRecord()], workspaces: [workspaceRecord()] }),
    { failOn: (call) => call === 1 }
  )

  // Schedule the "other window" write in a different async context BEFORE the
  // batch starts: after beginBatch() the test's own context is the batch owner,
  // so a plain call here would deliberately run inline.
  const external = new Promise((resolve) => setImmediate(resolve))
    .then(() => store.patchHost('host-a', { name: 'external-kept' }))

  store.beginBatch()
  await withTimeout(store.patchWorkspace('ws-1', { name: 'inside-batch' }), 'batch patch')
  assert.equal(store.host('host-a').name, 'alpha', 'the external write must not start inside the batch')

  const failure = await withTimeout(store.endBatch().then(() => null, (error) => error), 'endBatch')
  assert.ok(failure, 'the batch flush is refused')
  const kept = await withTimeout(external, 'the queued external write')
  assert.equal(kept.name, 'external-kept', 'the external write still commits after the batch')

  assert.equal(store.host('host-a').name, 'external-kept', 'the batch rollback does not erase the external rename')
  assert.equal(store.workspace('ws-1').name, 'proj', 'the failed batch change is gone')
  assert.equal(writes.length, 2, 'one refused batch flush + one committed external write')
  assert.deepEqual(writes.map((row) => row.failed), [true, false])
  const saved = JSON.parse(writes[1].text)
  assert.equal(saved.hosts.find((row) => row.id === 'host-a').name, 'external-kept')
  assert.equal(saved.workspaces.find((row) => row.id === 'ws-1').name, 'proj')
  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'external-kept')
  assert.equal(fresh.workspace('ws-1').name, 'proj')
})

// ---------------------------------------------------------------------------
// 7. F9 job body: a refused concurrent request cannot erase the job's commit
// ---------------------------------------------------------------------------

test('F9 hosts job: the stop job\'s committed log/state survives a concurrent refused write', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [hostRecord()] }))
  const statePath = statePathOf(home)
  const manualWriteReached = gate()
  const releaseManualWrite = gate()
  const writes = []
  let calls = 0
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    writeJson: async (path, text) => {
      calls += 1
      const record = { call: calls, text, failed: false }
      writes.push(record)
      if (calls === 2) {
        // Hold the refused manual write open until the job has done its remote
        // work and is waiting to commit, so the race is deterministic.
        manualWriteReached.open()
        await releaseManualWrite.promise
        record.failed = true
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${statePath}'`), { code: 'EPERM' })
      }
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0)

  const stopReached = gate()
  const releaseStop = gate()
  let jobFn = null
  const routes = new Map()
  registerHostRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: {},
    store,
    pool: {},
    manager: {
      installing: new Map(),
      async stopWorkspace() {},
      async startWorkspace() {},
      invalidateHostHome() {}
    },
    jobs: {
      start(_title, fn) {
        jobFn = fn
        return { id: 'job-1' }
      }
    },
    bridge: {
      async stopHostServices() {
        stopReached.open()
        await releaseStop.promise
      },
      async bootHostServices() {},
      disconnectHost() {}
    },
    log: () => {}
  })

  // The pre-job attempt state is committed before the job starts (write #1).
  const started = await run(routes.get('/ssh-remote/hosts/action'), fakeRequest({
    method: 'POST',
    body: { id: 'host-a', op: 'stop' }
  }))
  assert.equal(started.status, 202)
  assert.equal(writes.length, 1, 'the pre-job write is committed before the job starts')
  assert.equal(typeof jobFn, 'function')

  const jobDone = jobFn(() => {})
  await withTimeout(stopReached.promise, 'the job reached the remote service stop')

  // A second menu action arrives and its own write will be refused (write #2).
  const manual = run(routes.get('/ssh-remote/hosts/action'), fakeRequest({
    method: 'POST',
    body: { id: 'host-a', op: 'disconnect' }
  }))
  await withTimeout(manualWriteReached.promise, 'the manual request reached its refused write')

  // Let the job finish its remote work and reach its commit point, then fail the
  // manual write. The job's commit has to run after the manual rollback, not
  // underneath it.
  releaseStop.open()
  for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve))
  releaseManualWrite.open()
  const manualAnswer = await withTimeout(manual, 'the manual request')
  await withTimeout(jobDone, 'the stop job')
  assert.equal(manualAnswer.status, 400, 'the manual write was refused')

  const host = store.host('host-a')
  assert.equal(host.serviceState, 'stopped', 'the job\'s committed service state survives the concurrent rollback')
  assert.ok(host.stoppedAt, 'the job\'s stoppedAt survives')
  assert.equal(host.disconnectedAt, '', 'the refused manual change is rolled back')
  const messages = (host.serviceLogs || []).map((row) => String(row.message || ''))
  assert.ok(messages.some((message) => message.includes('远端服务已停止')), 'the job\'s log line survives in memory')
  assert.equal(messages.some((message) => message.includes('已断开连接')), false, 'the refused log line is gone')
  assert.equal(store.batchDepth, 0)
  assert.equal(writes.length, 3)
  assert.deepEqual(writes.map((row) => row.failed), [false, true, false])

  const fresh = await reload(home)
  const diskHost = fresh.host('host-a')
  assert.equal(diskHost.serviceState, 'stopped', 'the job\'s state is on disk')
  assert.ok(diskHost.stoppedAt)
  assert.equal(diskHost.disconnectedAt, '', 'the refused manual change never reached disk')
  const diskMessages = (diskHost.serviceLogs || []).map((row) => String(row.message || ''))
  assert.ok(diskMessages.some((message) => message.includes('远端服务已停止')), 'the job\'s log line is on disk')
  assert.equal(diskMessages.some((message) => message.includes('已断开连接')), false)
})

// ---------------------------------------------------------------------------
// 8. F7 settings: a refused save cannot overwrite a concurrently committed value
// ---------------------------------------------------------------------------

test('F7 settings: a refused settings save cannot roll back a concurrent committed update', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ settings: { pollIntervalMs: 5000 } }))
  const statePath = statePathOf(home)
  const firstWriteReached = gate()
  const releaseFirstWrite = gate()
  const writes = []
  let calls = 0
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    writeJson: async (path, text) => {
      calls += 1
      const record = { call: calls, text, failed: false }
      writes.push(record)
      if (calls === 1) {
        firstWriteReached.open()
        await releaseFirstWrite.promise
        record.failed = true
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${statePath}'`), { code: 'EPERM' })
      }
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0)

  const routes = new Map()
  registerMiscRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: {},
    store,
    pool: {},
    manager: {},
    jobs: {},
    bridge: null,
    log: () => {}
  })

  const refused = run(routes.get('/ssh-remote/settings'), fakeRequest({
    method: 'POST',
    body: { settings: { pollIntervalMs: 4321 } }
  }))
  await withTimeout(firstWriteReached.promise, 'the first settings write was reached')

  // The second request updates the same field while the first write is pending.
  const accepted = run(routes.get('/ssh-remote/settings'), fakeRequest({
    method: 'POST',
    body: { settings: { pollIntervalMs: 6000 } }
  }))
  for (let tick = 0; tick < 20; tick += 1) await new Promise((resolve) => setImmediate(resolve))
  releaseFirstWrite.open()

  const refusedAnswer = await withTimeout(refused, 'the refused settings request')
  const acceptedAnswer = await withTimeout(accepted, 'the accepted settings request')
  assert.equal(refusedAnswer.status, 400, 'the refused update reports 400')
  assert.equal(acceptedAnswer.status, 200, 'the later update reports success')

  assert.equal(store.settings.pollIntervalMs, 6000, 'the committed update survives the refused rollback')
  const fresh = await reload(home)
  assert.equal(fresh.settings.pollIntervalMs, 6000, 'the committed update is on disk')
  assert.equal(writes.length, 2, 'one refused write + one committed write')
  assert.deepEqual(writes.map((row) => row.failed), [true, false])
  const saved = JSON.parse(writes[1].text)
  assert.equal(saved.settings.pollIntervalMs, 6000)
})
