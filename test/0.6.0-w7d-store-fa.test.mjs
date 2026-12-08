// 0.6.0 W7D 回归：store 复审的两条 P3（F-A / F-C）。
//
// 人话版问题（按「完全不懂」的标准写）：
// 1. F-A「批处理刷盘太早」：`beginBatch()` 打开批处理时，如果写队列里已经有一个
//    正在跑的写（它可能刚改完内存、正等写盘结果），批处理会在队列末尾放一个
//    「闸门」，等前面那个写彻底结束（成功或回滚）后才轮到批处理。问题出在
//    `endBatch()` 的最后一步：它直接把内存写成 state.json，却没有先等那个闸门。
//    如果批处理期间外部代码（比如后台探测）调了一次 `save()`，这次 save 只会给
//    批处理记一个「有改动，结束时写一次」的标记就返回；于是 `endBatch()` 立刻写盘，
//    把前面那个写「改了一半、还没回滚」的内存状态写进磁盘。随后那个写失败回滚，
//    内存恢复原样，磁盘却留下了用户被 400 拒绝掉的中间值——磁盘和内存不一致。
// 2. F-C「线路写失败时覆盖别人已经成功的改动」：`/hosts/routes` 的 `writeHost()`
//    在调用 `store.patchHost()` 之前先拍了一张旧快照，失败时再 `Object.assign`
//    把设备记录盖回去。但 `patchHost()` 自己已经在写队列里做了正确回滚。如果在这
//    次请求排队/写盘期间，另一个线路请求已经成功提交（返回 200），外层再用「它进队
//    前的旧快照」盖一次，就会把那个已经确认成功的改动悄悄删掉。
//
// 这两个用例在修复前都应当是红的（红点见 analysis/optimize/reports/w7d-store-fa.md）。
// 测试不启动插件、不连真机：用真实 `RemoteStore` + 真实路由 handler，只把
// 「写 state.json」换成可编排的假实现，并用「闸门」Promise 控制交错，不靠随机 sleep。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerRouteRoutes } from '../lib/routes/route-routes.js'
import { RemoteStore, writeJsonAtomic } from '../lib/store.js'

// ---------------------------------------------------------------------------
// Fixtures: state.json v3 in a throwaway DSH home
// ---------------------------------------------------------------------------

function hostRecord(overrides = {}) {
  return {
    id: 'host-a',
    kind: 'ssh',
    name: 'probe-host',
    host: '192.0.2.10',
    port: 22,
    username: 'root',
    auth: { kind: 'password', password: '', passphrase: '' },
    hostKeyMode: 'accept-new',
    assetInstallMode: 'local-download-upload',
    defaultPath: '~',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deviceId: 'machine-probe',
    hostname: 'probe',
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

function routeRecord(overrides = {}) {
  return {
    id: 'r2',
    name: '备用',
    host: '192.0.2.20',
    port: 2222,
    username: 'ops',
    priority: 10,
    lastOkAt: '',
    lastErrorAt: '',
    failCount: 0,
    source: 'manual',
    sourceAlias: '',
    ...overrides
  }
}

/** A clean v3 file: `zcodeImportDone` avoids the legacy import/rewrite. */
function v3State({ hosts = [], workspaces = [], settings = {} } = {}) {
  return { version: 3, settings: { zcodeImportDone: true, ...settings }, hosts, workspaces }
}

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-w7d-store-fa-'))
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ---------------------------------------------------------------------------
// Route harness (same shape as test/0.6.0-w7c-store-batch.test.mjs)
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

// ---------------------------------------------------------------------------
// F-A. A batch flush must wait for the mutations that were queued before it
// ---------------------------------------------------------------------------

test('F-A store: a batch flush waits for the queued mutation, so its refused half-applied state never reaches disk', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [hostRecord()] }))
  const statePath = statePathOf(home)
  const rollbackGate = gate()
  const writeRefused = gate()
  const secondWriteReached = gate()
  const releaseSecondWrite = gate()
  const writes = []
  // Set by the queued mutation once its refused write has been rolled back; the
  // batch flush must snapshot AFTER this point.
  let mutationSettled = false
  let calls = 0

  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    saveDelayMs: 60_000,
    writeJson: async (path, text) => {
      calls += 1
      const record = { call: calls, failed: false, text, mutationSettled }
      writes.push(record)
      if (calls === 1) {
        // The mutation queued before the batch: its write is refused, like a
        // locked/read-only state.json on Windows.
        record.failed = true
        writeRefused.open()
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${statePath}'`), { code: 'EPERM' })
      }
      // Everything after the first attempt is the batch flush. Hold it so the
      // test can decide whether the snapshot was taken before or after the
      // queued mutation's rollback (the text is already fixed at this point).
      secondWriteReached.open()
      await releaseSecondWrite.promise
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0, 'the seeded v3 file must load without a rewrite')

  // 1. The mutation that was queued BEFORE the batch opened: it changes memory,
  //    its write is refused, and its rollback is held (the queue stays busy).
  const failedMutation = withTimeout(store.runExclusive(async () => {
    const host = store.host('host-a')
    host.name = 'A-half-applied'
    try {
      await store.save()
    } catch (error) {
      await rollbackGate.promise // hold the rollback: the mutation still owns the queue
      host.name = 'probe-host'
      mutationSettled = true
      throw error
    }
  }).then(() => 'resolved', (error) => error), 'the pre-batch mutation')
  await withTimeout(writeRefused.promise, 'the pre-batch mutation reached its refused write')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].failed, true)

  // 2. The batch opens while that mutation still owns the queue. The external
  //    save() below is the deploy/ssh-config shape: during a batch it only marks
  //    batchDirty and returns without waiting for the queue barrier.
  store.beginBatch()
  await withTimeout(store.save(), 'the external save inside the batch')
  assert.equal(store.batchDepth, 1, 'the batch is open')
  let endResult = null
  const ending = store.endBatch().then(
    () => { endResult = 'ok'; return endResult },
    (error) => { endResult = error; return endResult }
  )

  // 3. Before the fix the flush starts immediately: its write attempt shows up
  //    while the pre-batch mutation is still on the queue. After the fix the
  //    flush waits for the barrier, so no second write can appear yet.
  const flushedEarly = await Promise.race([
    secondWriteReached.promise.then(() => true),
    sleep(80).then(() => false)
  ])
  assert.equal(mutationSettled, false, 'the mutation is still holding its rollback at this point')

  // 4. Let the queued mutation finish (it is refused on purpose), then let the
  //    held batch flush complete.
  rollbackGate.open()
  const mutationResult = await failedMutation
  assert.equal(mutationResult?.code, 'EPERM', 'the pre-batch write really failed')
  assert.equal(mutationSettled, true)
  releaseSecondWrite.open()
  const batchResult = await withTimeout(ending, 'endBatch')
  assert.equal(batchResult, 'ok', 'the batch itself still commits')

  // 5. The whole point: disk must agree with the rolled-back memory. The batch
  //    flush may only snapshot after the queued mutation settled.
  assert.equal(flushedEarly, false, 'the batch flush must not write while a pre-batch mutation is still queued')
  assert.equal(writes.length, 2, 'one refused mutation write + one batch flush')
  assert.deepEqual(writes.map((row) => row.failed), [true, false])
  assert.equal(writes[1].mutationSettled, true, 'the flush snapshot was taken after the queued mutation settled')
  assert.equal(store.host('host-a').name, 'probe-host')
  assert.equal(JSON.parse(writes[1].text).hosts.find((row) => row.id === 'host-a').name, 'probe-host',
    'the refused half-applied name never reaches disk')
  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').name, 'probe-host', 'a restart reads back the rolled-back state')
})

// ---------------------------------------------------------------------------
// F-C. A refused route write must not roll back a concurrent committed change
// ---------------------------------------------------------------------------

test('F-C route: a refused route write keeps the route change another request already committed', async (t) => {
  const host = hostRecord({
    routes: [routeRecord({ id: 'r1', name: '默认', host: '192.0.2.10', port: 22, username: 'root', priority: 0 }), routeRecord()],
    activeRouteId: 'r1'
  })
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [host] }))
  const statePath = statePathOf(home)
  const firstWriteReached = gate()
  const releaseFirstWrite = gate()
  const writes = []
  let calls = 0

  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    log: () => {},
    saveDelayMs: 60_000,
    writeJson: async (path, text) => {
      calls += 1
      const record = { call: calls, failed: false, text }
      writes.push(record)
      if (calls === 1) {
        // Request A's write is refused while request B is waiting behind it.
        firstWriteReached.open()
        await releaseFirstWrite.promise
        record.failed = true
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${statePath}'`), { code: 'EPERM' })
      }
      await writeJsonAtomic(path, text)
    }
  })
  await store.load()
  assert.equal(writes.length, 0, 'the seeded v3 file must load without a rewrite')

  const registered = new Map()
  const pool = { closed: [], closeHost(id) { this.closed.push(id) } }
  registerRouteRoutes({
    route: (path, handler) => registered.set(path, handler),
    store,
    pool
  })
  const handler = registered.get('/ssh-remote/hosts/routes')
  assert.equal(typeof handler, 'function')

  // Observe when the second route request has queued its store write, so the
  // test releases A only while B is genuinely waiting behind it.
  const patchHostCalls = []
  const secondPatchQueued = gate()
  const realPatchHost = store.patchHost.bind(store)
  store.patchHost = (id, patch) => {
    patchHostCalls.push({ id, patch })
    if (patchHostCalls.length === 2) secondPatchQueued.open()
    return realPatchHost(id, patch)
  }

  // Request A: activate r2 → its state write is refused (queued first).
  const refused = run(handler, fakeRequest({
    method: 'POST',
    body: { hostId: 'host-a', op: 'activate', route: { id: 'r2' } }
  }))
  await withTimeout(firstWriteReached.promise, 'the refused route request reached its state write')

  // Request B: add a third line. It is computed from the current memory and its
  // patchHost call queues behind A; that write succeeds.
  const accepted = run(handler, fakeRequest({
    method: 'POST',
    body: { hostId: 'host-a', op: 'add', route: { name: 'third-line', host: '192.0.2.30' } }
  }))
  await withTimeout(secondPatchQueued.promise, 'the second route request queued its store write')

  releaseFirstWrite.open()
  const refusedAnswer = await withTimeout(refused, 'the refused route request')
  const acceptedAnswer = await withTimeout(accepted, 'the accepted route request')

  assert.equal(refusedAnswer.status, 400, 'the refused write answers 400')
  assert.equal(refusedAnswer.json.code, 'config-write-failed')
  assert.equal(acceptedAnswer.status, 200, 'the other route request reports success')
  assert.deepEqual(pool.closed, ['host-a'], 'only the committed route change drops the pooled connection')

  // The 200 the user already saw must survive A's rollback: A only restores the
  // record it changed (via store.patchHost), not a stale pre-queue snapshot.
  assert.equal(acceptedAnswer.json.activeRouteId, 'r2', 'the accepted response body keeps the committed activation')
  assert.deepEqual(acceptedAnswer.json.routes.map((row) => row.id), ['r1', 'r2', 'r3'])
  const hostNow = store.host('host-a')
  assert.equal(hostNow.activeRouteId, 'r2', 'the committed activation survives the refused rollback in memory')
  assert.deepEqual(hostNow.routes.map((row) => row.id), ['r1', 'r2', 'r3'], 'the committed third line survives in memory')

  assert.equal(writes.length, 2, 'one refused write + one committed write')
  assert.deepEqual(writes.map((row) => row.failed), [true, false])
  const saved = JSON.parse(writes[1].text).hosts.find((row) => row.id === 'host-a')
  assert.equal(saved.activeRouteId, 'r2', 'the committed activation is on disk')
  assert.deepEqual(saved.routes.map((row) => row.id), ['r1', 'r2', 'r3'], 'the committed third line is on disk')

  // And a restart reads back the committed state, not the stale snapshot.
  const fresh = await reload(home)
  assert.equal(fresh.host('host-a').activeRouteId, 'r2')
  assert.deepEqual(fresh.host('host-a').routes.map((row) => row.id), ['r1', 'r2', 'r3'])
})
