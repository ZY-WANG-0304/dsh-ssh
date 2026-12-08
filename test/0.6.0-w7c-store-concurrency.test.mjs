// 0.6.0 W7C 回归（F1）：store 的「快照 → 改内存 → save() →（失败则还原）」
// 必须是不可打断的临界区，否则失败回滚会覆盖另一个已经成功的并发写入。
//
// 人话版问题：H-1 修复给每个写方法加了「写盘失败就按请求前快照还原内存」。
// 但两个写操作同时进行时，A 的写盘失败会用它自己的旧快照把 B 已经成功的改动
// 一起还原掉：用户看到 B 返回 200（成功），结果 B 的改名 / 新增设备在内存和
// 磁盘上都消失了。本文件断言的就是「A 失败只回滚 A 自己，B 成功必须保留」。
//
// 本文件不启动插件、不连真机：用真实的 RemoteStore + 真实的 hosts 路由 handler，
// 只把「写 state.json」替换成可编排的假实现（第 N 次抛 EPERM，其余次真写文件），
// 并用一个「闸门」Promise 控制交错 —— 并发顺序是确定的，不靠随机 sleep。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerHostRoutes } from '../lib/routes/hosts.js'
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

/**
 * A clean v3 file: `zcodeImportDone` avoids the legacy import and the records
 * carry their full shape, so `load()` has nothing to migrate and does not
 * rewrite it (a write during load would confuse the fail-injection counters).
 */
function v3State({ hosts = [], workspaces = [], settings = {} } = {}) {
  return { version: 3, settings: { zcodeImportDone: true, ...settings }, hosts, workspaces }
}

const clone = (value) => JSON.parse(JSON.stringify(value))

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-w7c-'))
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
 *   the file. `writes` records call order, failure flags and the exact payload.
 */
async function scriptedStore(t, state, { failOn = () => false } = {}) {
  const home = await makeHome(t)
  await seedState(home, state)
  const statePath = statePathOf(home)
  const writes = []
  let calls = 0
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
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

/** Resolve once `predicate()` is true; fail the test instead of hanging forever. */
async function until(predicate, { label = 'condition', timeoutMs = 3000 } = {}) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setImmediate(resolve))
  }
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
// Route harness: the real registerHostRoutes over the harness store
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
        return { stdout: ['hostname=probe-1', 'osUser=root', 'deviceId=machine-alpha'].join('\n') }
      },
      async probe() {
        return { ok: true }
      }
    },
    manager: { installing: new Map(), invalidateHostHome() {} },
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: { disconnectHost() {} },
    log: () => {},
    ...overrides
  })
  return routes
}

// ---------------------------------------------------------------------------
// 1. Store level: one failed write + one successful write on the same record
// ---------------------------------------------------------------------------

test('F1: a failed patchHost rollback cannot erase a concurrent successful patchHost', async (t) => {
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({ hosts: [hostRecord()] }),
    { failOn: (call) => call === 1 }
  )

  // Both calls are made in the same tick: A's write is refused, B's succeeds.
  const first = store.patchHost('host-a', { name: 'A-failed' })
  const second = store.patchHost('host-a', { name: 'B-kept' })

  await assert.rejects(withTimeout(first, 'failed patchHost'), (error) => error?.code === 'EPERM',
    'the refused write reaches A unchanged')
  const kept = await withTimeout(second, 'successful patchHost')
  assert.equal(kept.name, 'B-kept', 'B really reports its own commit')

  assert.equal(store.host('host-a').name, 'B-kept', 'B\'s successful rename must stay in memory')
  assert.equal(writes.length, 2, 'each write method performs exactly one state write')
  assert.equal(writes[0].failed, true, 'A was the refused write')
  assert.equal(writes[1].failed, false, 'B was the committed write')
  assertIndexes(store)

  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'B-kept', 'B\'s successful rename must stay on disk after a restart')
  assert.deepEqual(fresh.hosts, clone(store.stateForDisk().hosts), 'memory and disk describe the same records')
})

// ---------------------------------------------------------------------------
// 2. Store level: array-shaped writes (removeHost) must not drop the new device
// ---------------------------------------------------------------------------

test('F1: a failed removeHost rollback cannot drop the device a concurrent upsertHost added', async (t) => {
  const hostB = hostRecord({ id: 'host-b', name: 'beta', host: '192.0.2.20', deviceId: 'machine-beta' })
  const workspace = workspaceRecord({ hostId: 'host-b', deviceName: 'beta', displayName: 'beta · proj' })
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({ hosts: [hostRecord(), hostB], workspaces: [workspace] }),
    { failOn: (call) => call === 1 }
  )

  const removing = store.removeHost('host-b', { cascade: true })
  const adding = store.upsertHost({
    id: 'host-new',
    name: 'new-device',
    host: '192.0.2.50',
    port: 22,
    username: 'root',
    auth: { kind: 'password', password: '' }
  })

  await assert.rejects(withTimeout(removing, 'failed removeHost'), (error) => error?.code === 'EPERM')
  const added = await withTimeout(adding, 'successful upsertHost')
  assert.equal(added.id, 'host-new')

  // The removal failed, so host-b and its project must still be there; the
  // addition succeeded, so host-new must not be swallowed by the rollback.
  const ids = store.hosts.map((row) => row.id).sort()
  assert.deepEqual(ids, ['host-a', 'host-b', 'host-new'], 'a failed delete keeps host-b and must not erase the new device')
  assert.deepEqual(store.workspaces.map((row) => row.id), ['ws-1'], 'the cascade project comes back because the delete failed')
  assert.equal(store.host('host-b').name, 'beta')
  assertIndexes(store)
  assert.equal(writes.length, 2)
  assert.equal(writes[0].failed, true)
  assert.equal(writes[1].failed, false)

  const fresh = await reload(home)
  assert.deepEqual(fresh.hosts.map((row) => row.id).sort(), ['host-a', 'host-b', 'host-new'], 'disk keeps both the restored and the added device')
  assert.deepEqual(fresh.workspaces.map((row) => row.id), ['ws-1'], 'disk keeps the project of the device whose delete failed')
})

// ---------------------------------------------------------------------------
// 3. Store level: three overlapping writes queue instead of overwriting
// ---------------------------------------------------------------------------

test('F1: three overlapping patches queue up; only the failed one rolls back', async (t) => {
  const hostB = hostRecord({ id: 'host-b', name: 'beta', host: '192.0.2.20', deviceId: 'machine-beta' })
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({ hosts: [hostRecord(), hostB] }),
    { failOn: (call) => call === 1 }
  )

  const failing = store.patchHost('host-a', { name: 'A-failed' })
  const second = store.patchHost('host-a', { name: 'B-kept' })
  const third = store.patchHost('host-b', { name: 'C-kept' })

  await assert.rejects(withTimeout(failing, 'failed patchHost'), (error) => error?.code === 'EPERM')
  await withTimeout(Promise.all([second, third]), 'two successful patchHost calls')

  assert.equal(store.host('host-a').name, 'B-kept', 'the later successful write on the same record wins')
  assert.equal(store.host('host-b').name, 'C-kept', 'a write on another record is not affected')
  assert.equal(writes.length, 3, 'three writes, each one queued behind the previous')
  assert.deepEqual(writes.map((row) => row.failed), [true, false, false])
  assertIndexes(store)

  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'B-kept', 'the surviving overlapping write is on disk')
  assert.equal(fresh.host('host-b').name, 'C-kept')
})

// ---------------------------------------------------------------------------
// 4. Route level: /hosts/action direct record write vs /hosts/save
// ---------------------------------------------------------------------------

test('F1 route: a failed /hosts/action write (400) rolls back while a concurrent /hosts/save (200) keeps its rename', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [hostRecord()] }))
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
      writes.push({ call: calls, text })
      if (calls === 1) {
        // Hold the refused write open until B really overlapped it, so this
        // test reproduces the race deterministically instead of by luck.
        firstWriteReached.open()
        await releaseFirstWrite.promise
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${statePathOf(home)}'`), { code: 'EPERM' })
      }
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0)
  const routes = hostDeps(store)

  // A: 断开连接（直接改设备记录再 save；这里第一次写盘被拒绝）。
  const action = run(routes.get('/ssh-remote/hosts/action'), fakeRequest({
    method: 'POST',
    url: '/ssh-remote/hosts/action',
    body: { id: 'host-a', op: 'disconnect' }
  }))
  await withTimeout(firstWriteReached.promise, 'the action request reached its state write')

  // A's write is now suspended. B arrives and saves a new device name.
  const save = run(routes.get('/ssh-remote/hosts/save'), fakeRequest({
    method: 'POST',
    url: '/ssh-remote/hosts/save',
    body: {
      host: {
        id: 'host-a',
        name: 'renamed-by-b',
        host: '192.0.2.10',
        port: 22,
        username: 'root',
        auth: { kind: 'password', password: '' }
      }
    }
  }))
  // Give B enough turns to reach its own write (two macrotask ticks is far
  // more than the route needs; it proves nothing random is involved).
  for (let tick = 0; tick < 2; tick += 1) await new Promise((resolve) => setImmediate(resolve))

  releaseFirstWrite.open()
  const answerA = await withTimeout(action, 'action request')
  const answerB = await withTimeout(save, 'save request')
  assert.equal(answerA.status, 400, 'A reports the refused write')
  assert.equal(answerB.status, 200, 'B reports its committed save')

  // B's rename must survive both in the live record and on disk...
  assert.equal(store.host('host-a').name, 'renamed-by-b', 'B\'s rename survives A\'s rollback in memory')
  const after = await reload(home)
  assert.equal(after.host('host-a').name, 'renamed-by-b', 'B\'s rename survives A\'s rollback on disk')
  // ...while A's uncommitted changes are gone (A was refused, so nothing of it
  // may describe a connection state that was never written).
  assert.equal(store.host('host-a').disconnectedAt, '', 'A\'s disconnectedAt is rolled back')
  assert.deepEqual(store.host('host-a').serviceLogs, [], 'A\'s "已断开连接" log line is rolled back')
  assert.equal(after.host('host-a').disconnectedAt, '')
  assert.deepEqual(after.host('host-a').serviceLogs, [], 'the rolled-back log line is not on disk either')
  assert.equal(writes.length, 2, 'exactly one refused write and one committed write')
  assert.equal(calls, 2)
  assertIndexes(store)
})

// ---------------------------------------------------------------------------
// 4b. Route level: /hosts/info (GET that writes identity) vs /hosts/save
// ---------------------------------------------------------------------------

test('F1 route: a failed /hosts/info identity write does not erase a concurrent /hosts/save rename', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [hostRecord()] }))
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
      writes.push({ call: calls, text })
      if (calls === 1) {
        firstWriteReached.open()
        await releaseFirstWrite.promise
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${statePathOf(home)}'`), { code: 'EPERM' })
      }
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0)
  // The fake pool reports a different hostname/deviceId, so /hosts/info decides
  // to persist the discovered identity on its first write (which is refused).
  const routes = hostDeps(store)

  const info = run(routes.get('/ssh-remote/hosts/info'), fakeRequest({ url: '/ssh-remote/hosts/info?id=host-a' }))
  await withTimeout(firstWriteReached.promise, 'the info request reached its identity write')

  const save = run(routes.get('/ssh-remote/hosts/save'), fakeRequest({
    method: 'POST',
    url: '/ssh-remote/hosts/save',
    body: {
      host: {
        id: 'host-a',
        name: 'renamed-by-b',
        host: '192.0.2.10',
        port: 22,
        username: 'root',
        auth: { kind: 'password', password: '' }
      }
    }
  }))
  for (let tick = 0; tick < 2; tick += 1) await new Promise((resolve) => setImmediate(resolve))

  releaseFirstWrite.open()
  const answerInfo = await withTimeout(info, 'info request')
  const answerSave = await withTimeout(save, 'save request')
  // /hosts/info keeps its contract: 200 with the probe error in the body.
  assert.equal(answerInfo.status, 200)
  assert.ok(answerInfo.json.error, 'the refused identity write is reported in the 200 body')
  assert.equal(answerSave.status, 200)

  assert.equal(store.host('host-a').name, 'renamed-by-b', 'B\'s rename survives the failed GET write in memory')
  assert.equal(store.host('host-a').hostname, 'alpha', 'the refused probe identity is rolled back')
  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'renamed-by-b', 'B\'s rename survives the failed GET write on disk')
  assert.equal(fresh.host('host-a').hostname, 'alpha', 'the refused probe identity is not on disk')
  assert.equal(writes.length, 2)
  assert.equal(calls, 2)
  assertIndexes(store)
})

// ---------------------------------------------------------------------------
// 5. Queue health: rapid consecutive writes stay ordered, bounded and unlockable
// ---------------------------------------------------------------------------

test('W7C queue: rapid consecutive writes do not deadlock, finish in call order and persist every patch', async (t) => {
  const hosts = Array.from({ length: 12 }, (_, index) => hostRecord({
    id: `host-${String(index).padStart(2, '0')}`,
    name: `device-${index}`,
    host: `198.51.100.${index + 1}`
  }))
  const { home, store, writes } = await scriptedStore(t, v3State({ hosts }))

  const completion = []
  const pending = hosts.map((host, index) => store.patchHost(host.id, { name: `renamed-${index}` })
    .then((record) => {
      completion.push(index)
      return record
    }))

  // A read must stay available while the write queue is busy (reads do not queue).
  assert.ok(store.host('host-00'), 'host() reads work while writes are queued')

  await withTimeout(Promise.all(pending), 'twelve queued patchHost calls')
  assert.deepEqual(completion, Array.from({ length: 12 }, (_, index) => index),
    'the writes finish in the order they were issued (queue order == return order)')
  assert.equal(writes.length, 12, 'one state write per queued mutation, no lost or duplicated write')
  for (const [index, write] of writes.entries()) {
    const saved = JSON.parse(write.text)
    for (let hostIndex = 0; hostIndex <= index; hostIndex += 1) {
      assert.equal(saved.hosts[hostIndex].name, `renamed-${hostIndex}`,
        `state write #${index + 1} must already contain patch #${hostIndex + 1} (save order == call order)`)
    }
    for (let hostIndex = index + 1; hostIndex < 12; hostIndex += 1) {
      assert.equal(saved.hosts[hostIndex].name, `device-${hostIndex}`,
        `state write #${index + 1} must not contain a patch that has not run yet`)
    }
  }

  const fresh = await reload(home)
  assert.deepEqual(fresh.hosts.map((row) => row.name), hosts.map((_, index) => `renamed-${index}`),
    'all twelve patches are on disk after the queue drained')
  assertIndexes(store)
})

// ---------------------------------------------------------------------------
// 6. Queue coordination with the existing batching / debounce machinery
// ---------------------------------------------------------------------------

test('W7C queue: beginBatch/endBatch still coalesce and do not deadlock with the mutation queue', async (t) => {
  const { home, store, writes } = await scriptedStore(t, v3State({
    hosts: [hostRecord()],
    workspaces: [workspaceRecord()]
  }))

  store.beginBatch()
  const first = store.patchWorkspace('ws-1', { name: 'inside-batch' })
  const second = store.patchWorkspace('ws-1', { pinned: true })
  await withTimeout(Promise.all([first, second]), 'patches inside a batch')
  assert.equal(writes.length, 0, 'a batch defers its write to the end')
  await withTimeout(store.endBatch(), 'endBatch')
  assert.equal(writes.length, 1, 'the batch wrote exactly once')

  const fresh = await reload(home)
  assert.equal(fresh.workspace('ws-1').name, 'inside-batch')
  assert.equal(fresh.workspace('ws-1').pinned, true)
})

test('W7C queue: a debounced saveSoon waits for the in-flight mutation instead of writing around it', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [hostRecord()] }))
  const inFlight = gate()
  const writes = []
  let calls = 0
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    saveDelayMs: 0,
    writeJson: async (path, text) => {
      calls += 1
      writes.push({ call: calls, text })
      if (calls === 1) {
        inFlight.open()
        await new Promise((resolve) => setImmediate(resolve))
      }
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0)

  const patch = store.patchHost('host-a', { name: 'slow-write' })
  await until(() => writes.length === 1, { label: 'the patch reached its state write' })
  store.saveSoon(0)
  inFlight.open()
  await withTimeout(patch, 'the in-flight patch')
  await until(() => writes.length >= 2, { label: 'the debounced save ran after the mutation' })
  await withTimeout(new Promise((resolve) => setTimeout(resolve, 20)), 'debounce settle')

  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'slow-write', 'the debounced write observes the completed mutation, not a half-applied one')
  assert.equal(store.host('host-a').name, 'slow-write')
  for (const write of writes) {
    assert.equal(JSON.parse(write.text).hosts[0].name, 'slow-write',
      'no state write may contain a state older than the committed mutation it follows')
  }
})

test('W7C queue: a nested runExclusive/write inside the critical section does not deadlock (reentrant)', async (t) => {
  const { home, store } = await scriptedStore(t, v3State({ hosts: [hostRecord()] }))

  await withTimeout(store.runExclusive(async () => {
    const patched = await store.patchHost('host-a', { name: 'nested-write' })
    assert.equal(patched.name, 'nested-write')
    // A nested exclusive block must run inline instead of waiting for itself.
    return store.runExclusive(async () => store.save())
  }), 'nested runExclusive')

  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'nested-write', 'the nested write really persisted')
})

test('W7C queue: an external save() issued during a failed mutation never writes the uncommitted state', async (t) => {
  const { home, store, writes } = await scriptedStore(
    t,
    v3State({ hosts: [hostRecord()] }),
    { failOn: (call) => call === 1 }
  )

  const failing = store.patchHost('host-a', { name: 'should-vanish' })
  // The explicit save must not be interleaved into the failed mutation; it has
  // to see either the old state or the rolled-back state.
  const explicit = store.save()
  await assert.rejects(withTimeout(failing, 'failed patchHost'), (error) => error?.code === 'EPERM')
  await withTimeout(explicit, 'explicit save')

  assert.equal(store.host('host-a').name, 'alpha', 'the failed change is gone from memory')
  assert.equal(writes.length, 2, 'the failed write and the explicit save each attempted one write')
  assert.equal(writes[0].failed, true)
  assert.equal(writes[1].failed, false)
  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'alpha', 'the explicit save wrote the rolled-back state, never the refused patch')
})
