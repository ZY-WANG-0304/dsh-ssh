// 0.6.0 W1 回归：状态/存储/迁移 + 凭据（ST-01/02/03/04/05/06/12、SEC-03）。
//
// 这些测试只断言外部可观察行为：
//   - load() 不等系统凭据库（后台批量补读；按需读取只发生一次，失败可重试）；
//   - realpath 结果进进程缓存，重复解析 0 次系统调用，清缓存后重新解析；
//   - 一次 batch / 一次防抖窗口只写一次 state.json；干净 v3 文件不被重写；
//   - 迁移前留 .bak-vN 备份（保留 3 份），更高版本的文件只读、拒绝降级覆盖；
//   - 原子写重命名遇到 Windows 文件锁会重试，彻底失败时清掉 .tmp；
//   - host()/workspace() 走索引且数组被外部改写后能自愈；
//   - 失败响应体保留 code/hint，抹掉本机路径（SEC-03）。
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { RemoteStore, writeJsonAtomic } from '../lib/store.js'
import {
  attachAnchorSessions,
  canonicalLocalPath,
  clearLocalPathCache,
  localPathCacheStats,
  normalizeLocal
} from '../lib/native.js'
import { registerHostRoutes } from '../lib/routes/hosts.js'
import { registerWorkspaceRoutes } from '../lib/routes/workspaces.js'
import { REDACTED_PATH } from '../lib/util.js'

const HOME_MARKER = 'dsh-ssh-store-opt-'

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), HOME_MARKER))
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

function v3State(overrides = {}) {
  return {
    version: 3,
    settings: { zcodeImportDone: true },
    hosts: [],
    workspaces: [],
    ...overrides
  }
}

const VIRTUAL_HOST = {
  id: 'h-vault',
  kind: 'ssh',
  name: 'vault-device',
  host: '10.0.0.9',
  port: 22,
  username: 'root',
  auth: { kind: 'password', password: '', passphrase: '', secretBackend: 'windows' }
}

/** The smallest credential-store double; records how often it was asked. */
function fakeSecrets({ initial = new Map(), reads = null, backend = 'windows' } = {}) {
  const data = new Map(initial)
  const reads_ = reads || []
  return {
    data,
    reads: reads_,
    backend: async () => backend,
    read: async (id) => data.get(id) || null,
    readMany: async (ids) => {
      reads_.push([...ids])
      return new Map(ids.filter((id) => data.has(id)).map((id) => [id, data.get(id)]))
    },
    write: async (id, value) => {
      data.set(id, value)
      return true
    },
    writeMany: async (entries) => {
      const written = new Set()
      for (const [id, value] of entries) {
        data.set(id, value)
        written.add(id)
      }
      return written
    },
    remove: async (id) => {
      data.delete(id)
      return true
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Wait until `writes.length >= expected`, polling with a bounded timeout instead of
 * betting on a fixed sleep.
 *
 * ST-03 used `await sleep(60)` to wait for the saveSoon(10) chain:
 * `setTimeout -> save() -> reconcileExternalWrite() -> snapshot -> onWrite -> write`.
 * A full-suite run (190 test files in parallel) measured this test at 1544ms and the
 * counter sometimes still read 1 when the fixed window expired — a timing flake, not
 * a debounce regression. Polling keeps the exact same assertion (a burst coalesces
 * into one write) without fixing the window length; the timeout is bounded and only
 * fires when the write genuinely never arrives, with the observed count in the message.
 */
async function waitForWriteCount(writes, expected, label, timeoutMs = 5000) {
  const startedAt = Date.now()
  while (writes.length < expected) {
    const elapsed = Date.now() - startedAt
    if (elapsed >= timeoutMs) {
      assert.fail(
        `${label}: no write observed within ${timeoutMs}ms (writes.length=${writes.length}, waited ${elapsed}ms). ` +
          'The debounce chain (timer -> save -> reconcile -> write) must commit to disk in bounded time; ' +
          'if this fires under a full-suite run, the write chain simply takes longer than the old fixed 60ms window.'
      )
    }
    await sleep(10)
  }
  return Date.now() - startedAt
}

// ---------------------------------------------------------------------------
// ST-01: 凭据读取不阻塞启动，按需读取一次，失败可重试
// ---------------------------------------------------------------------------

test('load() resolves before the credential store answers (ST-01)', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [VIRTUAL_HOST] }))
  let release = () => {}
  const gate = new Promise((resolve) => { release = resolve })
  const reads = []
  const secrets = fakeSecrets({ initial: new Map([['h-vault', { password: 'from-vault', passphrase: '' }]]) })
  secrets.readMany = async (ids) => {
    reads.push([...ids])
    await gate
    return new Map([['h-vault', { password: 'from-vault', passphrase: '' }]])
  }
  const store = new RemoteStore({ dshHome: home, secrets, secretsMode: 'background' })
  // load() must resolve while readMany() is still pending: startup never waits
  // for a 10 s credential-store round trip.
  await store.load()
  assert.equal(reads.length, 0, 'load() performs no credential read at all')
  assert.equal(store.host('h-vault').auth.password, '', 'the record is usable before hydration')
  assert.ok(store.secretsReady, 'the background restore promise is exposed')
  release()
  await store.secretsReady
  assert.equal(reads.length, 1, 'the batched read ran exactly once in the background')
  assert.equal(store.host('h-vault').auth.password, 'from-vault')
})

test('ensureSecrets() reads once, caches, and retries after a failure (ST-01)', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({ hosts: [VIRTUAL_HOST] }))
  const reads = []
  const secrets = fakeSecrets({ initial: new Map([['h-vault', { password: 'vault-2', passphrase: '' }]]) })
  let failFirst = true
  secrets.readMany = async (ids) => {
    reads.push([...ids])
    if (failFirst) {
      failFirst = false
      throw Object.assign(new Error('credential backend locked'), { code: 'EBUSY' })
    }
    return new Map([['h-vault', { password: 'vault-2', passphrase: '' }]])
  }
  const store = new RemoteStore({ dshHome: home, secrets, secretsMode: 'lazy' })
  await store.load()
  assert.equal(reads.length, 0, 'lazy mode performs no read during load')

  await store.ensureSecrets('h-vault')
  assert.equal(reads.length, 1, 'the first connect attempt reads the store')
  assert.equal(store.host('h-vault').auth.password, '', 'a failed read leaves the record empty')

  // A failed read drops the cache, so the next caller may try again.
  await store.ensureSecrets('h-vault')
  assert.equal(reads.length, 2, 'a failed read is retried')
  assert.equal(store.host('h-vault').auth.password, 'vault-2')

  // Success is cached on the record: no further credential-store process.
  await store.ensureSecrets('h-vault')
  await store.ensureSecrets(store.host('h-vault'))
  assert.equal(reads.length, 2, 'a hydrated device is never read twice')
})

test('agent-authenticated devices are never read from the credential store (ST-01)', async (t) => {
  const home = await makeHome(t)
  const agentHost = {
    id: 'h-agent',
    name: 'agent-device',
    host: '10.0.0.10',
    auth: { kind: 'agent', secretBackend: 'windows' }
  }
  await seedState(home, v3State({ hosts: [agentHost] }))
  const secrets = fakeSecrets()
  const store = new RemoteStore({ dshHome: home, secrets })
  await store.load()
  await store.secretsReady
  await store.ensureSecrets('h-agent')
  assert.deepEqual(secrets.reads, [], 'an agent device owns no stored credential')
})

// ---------------------------------------------------------------------------
// ST-02: realpath 进程缓存
// ---------------------------------------------------------------------------

test('canonicalLocalPath caches realpath and clearLocalPathCache invalidates it (ST-02)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-realpath-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  clearLocalPathCache()
  const before = localPathCacheStats()

  const real = realpathSync.native(dir)
  const first = canonicalLocalPath(dir)
  assert.equal(first, real)
  const second = canonicalLocalPath(dir)
  assert.equal(second, first)
  const afterTwo = localPathCacheStats()
  assert.equal(afterTwo.realpathCalls - before.realpathCalls, 1, 'the second lookup is a cache hit')
  assert.ok(afterTwo.hits > before.hits)

  // Invalidate on a reload/dispose hook: the next call pays for a realpath again.
  clearLocalPathCache()
  assert.equal(localPathCacheStats().size, 0)
  canonicalLocalPath(dir)
  assert.equal(
    localPathCacheStats().realpathCalls - afterTwo.realpathCalls,
    1,
    'invalidation really drops the cached spelling'
  )
})

test('two spellings of one directory share one cache entry (ST-02)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-realpath-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  clearLocalPathCache()
  const real = realpathSync.native(dir)
  // `dir/.` resolves through path.resolve() to the same key, so the cache entry
  // is shared instead of a second realpath call.
  assert.equal(canonicalLocalPath(dir), real)
  const before = localPathCacheStats()
  assert.equal(canonicalLocalPath(join(dir, '.')), real)
  const after = localPathCacheStats()
  assert.equal(after.realpathCalls - before.realpathCalls, 0, 'one directory is resolved once')
})

test('attachAnchorSessions uses the reconcile pass cwd index (ST-02)', async () => {
  // The pass builds id -> canonical cwd once; the map is used as-is, so a wrong
  // entry proves the shared map is consulted rather than a per-header realpath.
  const target = '/home/alice/.dsh/anchors/ws-1'
  const sessionIds = []
  const entity = {
    sessionIds: [],
    async attachSession(id) {
      sessionIds.push(id)
      this.sessionIds.push(id)
    }
  }
  const registry = { async indexHeaders() {} }
  const headers = [{ id: 'sess-1', cwd: '/somewhere/else' }]
  const normalizedCwds = new Map([['/somewhere/else', normalizeLocal(target)]])
  const result = await attachAnchorSessions({
    registry,
    ctx: {},
    entity,
    path: target,
    headers,
    log: () => {},
    normalizedCwds
  })
  assert.deepEqual(result, { attached: 1, wanted: 1 })
  assert.deepEqual(sessionIds, ['sess-1'])
})

// ---------------------------------------------------------------------------
// ST-03: 合并写入 / 防抖
// ---------------------------------------------------------------------------

test('a batch and a debounce window each cost one state write (ST-03)', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State())
  const writes = []
  const store = new RemoteStore({
    dshHome: home,
    secrets: false,
    saveDelayMs: 10,
    onWrite: (path) => writes.push(path)
  })
  await store.load()
  assert.equal(writes.length, 0, 'a clean v3 file is not rewritten (ST-05)')

  store.beginBatch()
  await store.save()
  await store.save()
  assert.equal(writes.length, 0, 'the whole batch defers its write to the end')
  await store.endBatch()
  assert.equal(writes.length, 1, 'the batch wrote exactly once')

  store.saveSoon(10)
  store.saveSoon(10)
  store.saveSoon(10)
  // Poll for the debounced write instead of a fixed sleep(60): under load the
  // write chain can legitimately outlast 60ms (see waitForWriteCount). A pending
  // debounce would be flushed below, so a bug that writes twice cannot hide.
  const burstWaitMs = await waitForWriteCount(writes, 2, 'a burst of saveSoon(10) calls must coalesce into one debounced write')
  await store.flushSave()
  assert.equal(writes.length, 2, `a burst coalesces into one debounced write (settled after ${burstWaitMs}ms)`)

  // An explicit save flushes a pending debounce instead of writing twice.
  store.saveSoon(10)
  await store.save()
  await store.flushSave()
  assert.equal(writes.length, 3, 'an explicit save flushes the pending debounce instead of writing twice')
  await store.dispose()
})

// ---------------------------------------------------------------------------
// ST-04: state.json 不再持久化可推导字段
// ---------------------------------------------------------------------------

test('save() drops per-process probe results from state.json (ST-04)', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({
    hosts: [{
      ...VIRTUAL_HOST,
      auth: { kind: 'password', password: '', passphrase: '' },
      connState: 'online',
      connCheckedAt: '2026-01-01T00:00:00.000Z',
      connError: 'probe said something'
    }],
    workspaces: [{
      id: 'w-1',
      hostId: 'h-vault',
      name: 'api',
      remotePath: '/srv/api',
      lastStatus: { state: 'running', logTail: 'x'.repeat(4000) },
      lastStatusAt: '2026-01-01T00:00:00.000Z'
    }]
  }))
  const store = new RemoteStore({ dshHome: home, secrets: false })
  await store.load()
  await store.save()
  const saved = JSON.parse(await readFile(statePathOf(home), 'utf8'))
  assert.equal(saved.hosts[0].connState, undefined)
  assert.equal(saved.hosts[0].connCheckedAt, undefined)
  assert.equal(saved.hosts[0].connError, undefined)
  assert.equal(saved.workspaces[0].lastStatus, undefined)
  assert.equal(saved.workspaces[0].lastStatusAt, undefined)
})

// ---------------------------------------------------------------------------
// ST-05: 迁移备份 / 不重写干净文件 / 不降级
// ---------------------------------------------------------------------------

test('a migration keeps a byte-identical .bak-vN copy of the original (ST-05)', async (t) => {
  const home = await makeHome(t)
  const original = { version: 1, settings: {}, hosts: [], workspaces: [] }
  await seedState(home, original)
  const before = await readFile(statePathOf(home), 'utf8')
  const store = new RemoteStore({ dshHome: home, secrets: false })
  await store.load()

  const names = await readdir(rootOf(home))
  const backups = names.filter((name) => name.startsWith('state.json.bak-v'))
  assert.equal(backups.length, 1)
  assert.match(backups[0], /^state\.json\.bak-v1-/u)
  assert.equal(await readFile(join(rootOf(home), backups[0]), 'utf8'), before, 'the backup is the original file')
  const migrated = JSON.parse(await readFile(statePathOf(home), 'utf8'))
  assert.equal(migrated.version, 3)
  // The backup ring keeps at most three files.
  for (let round = 0; round < 4; round += 1) {
    await seedState(home, original)
    const again = new RemoteStore({ dshHome: home, secrets: false })
    await again.load()
  }
  const after = (await readdir(rootOf(home))).filter((name) => name.startsWith('state.json.bak-v'))
  assert.ok(after.length <= 3, `the backup ring kept ${after.length} files`)
})

test('a state file from a newer version is read-only and is never downgraded (ST-05)', async (t) => {
  const home = await makeHome(t)
  const original = {
    version: 99,
    settings: { zcodeImportDone: true },
    hosts: [{ ...VIRTUAL_HOST, futureField: 'kept' }],
    workspaces: []
  }
  await seedState(home, original)
  const before = await readFile(statePathOf(home), 'utf8')
  const beforeStat = await stat(statePathOf(home))
  const writes = []
  const store = new RemoteStore({ dshHome: home, secrets: false, onWrite: (path) => writes.push(path) })
  const state = await store.load()
  assert.equal(store.versionAhead, 99)
  assert.equal(state.hosts.length, 1, 'a newer file stays readable')
  await assert.rejects(() => store.save(), (error) => error?.code === 'store-version-ahead')
  assert.equal(writes.length, 0, 'no write is attempted for a newer file')
  assert.equal(await readFile(statePathOf(home), 'utf8'), before, 'the bytes are untouched')
  assert.equal((await stat(statePathOf(home))).mtimeMs, beforeStat.mtimeMs, 'the file is not rewritten')
  assert.equal(
    (await readdir(rootOf(home))).filter((name) => name.startsWith('state.json.bak-v')).length,
    0,
    'a newer file is not migrated, so there is nothing to back up'
  )
})

// ---------------------------------------------------------------------------
// ST-06: 原子写重试 + 临时文件清理
// ---------------------------------------------------------------------------

test('atomic write retries a Windows rename lock and then commits (ST-06)', async () => {
  const writes = []
  const sleeps = []
  let attempts = 0
  let tempPath = ''
  const handle = {
    async writeFile(text) {
      writes.push(text)
    },
    async sync() {},
    async close() {
      handle.closed = true
    }
  }
  const io = {
    mkdir: async () => {},
    open: async (path) => {
      tempPath = path
      return handle
    },
    rename: async (from, to) => {
      attempts += 1
      if (attempts < 3) throw Object.assign(new Error('file locked'), { code: 'EPERM' })
      writes.push(`rename:${from}->${to}`)
    },
    unlink: async (path) => {
      writes.push(`unlink:${path}`)
    },
    chmod: async () => {},
    sleep: async (ms) => {
      sleeps.push(ms)
    }
  }
  const target = join(tmpdir(), 'dsh-ssh-atomic-ok', 'state.json')
  await writeJsonAtomic(target, { hello: 'world' }, io)
  assert.equal(attempts, 3, 'the rename was retried and then committed')
  assert.deepEqual(sleeps, [20, 50], 'the documented backoff was used')
  assert.match(tempPath, /\.tmp$/u)
  assert.deepEqual(writes, ['{"hello":"world"}', `rename:${tempPath}->${target}`])
})

test('atomic write cleans up its .tmp file when the rename keeps failing (ST-06)', async () => {
  const writes = []
  let attempts = 0
  let tempPath = ''
  const handle = {
    async writeFile() {},
    async sync() {},
    async close() {
      handle.closed = true
    }
  }
  const io = {
    mkdir: async () => {},
    open: async (path) => {
      tempPath = path
      return handle
    },
    rename: async () => {
      attempts += 1
      throw Object.assign(new Error('file locked'), { code: 'EBUSY' })
    },
    unlink: async (path) => {
      writes.push(path)
    },
    chmod: async () => {},
    sleep: async () => {}
  }
  const target = join(tmpdir(), 'dsh-ssh-atomic-fail', 'state.json')
  await assert.rejects(() => writeJsonAtomic(target, { hello: 'world' }, io), (error) => error?.code === 'EBUSY')
  assert.equal(attempts, 4, 'the document retry count is exhausted (initial try + 3)')
  assert.equal(handle.closed, true)
  assert.deepEqual(writes, [tempPath], 'the temp file is removed on failure')

  // A non-retryable rename error fails immediately and still cleans up.
  writes.length = 0
  const fast = {
    ...io,
    rename: async () => {
      throw Object.assign(new Error('no such directory'), { code: 'ENOENT' })
    },
    sleep: async () => {
      throw new Error('a non-retryable error must not sleep')
    }
  }
  await assert.rejects(() => writeJsonAtomic(target, 'x', fast), (error) => error?.code === 'ENOENT')
  assert.deepEqual(writes, [tempPath])
})

// ---------------------------------------------------------------------------
// ST-12: id 索引
// ---------------------------------------------------------------------------

test('host()/workspace() use an index and repair it after a direct array edit (ST-12)', async (t) => {
  const home = await makeHome(t)
  await seedState(home, v3State({
    hosts: [VIRTUAL_HOST, { ...VIRTUAL_HOST, id: 'h-two', name: 'two' }],
    workspaces: [{ id: 'w-1', hostId: 'h-vault', name: 'api', remotePath: '/srv/api' }]
  }))
  const store = new RemoteStore({ dshHome: home, secrets: false })
  await store.load()
  assert.equal(store.hostIndex.size, 2)
  assert.equal(store.workspaceIndex.size, 1)
  assert.equal(store.host('h-two').name, 'two')

  // A test/driver that edits the array directly must not leave the index stale.
  const injected = { ...VIRTUAL_HOST, id: 'h-direct', name: 'direct' }
  store.state.hosts = [...store.state.hosts, injected]
  assert.equal(store.host('h-direct'), injected)
  assert.equal(store.hostIndex.get('h-direct'), injected)
  store.state.hosts = store.state.hosts.filter((row) => row.id !== 'h-two')
  assert.equal(store.host('h-two'), null)
})

// ---------------------------------------------------------------------------
// SEC-03: 失败响应体 / 设备页自由文本不泄露本机路径
// ---------------------------------------------------------------------------

const WINDOWS_KEY_PATH = 'C:\\Users\\alice\\.ssh\\id_ed25519'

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

function routeStore({ root, host, workspaces = [] }) {
  return {
    root,
    settings: {},
    hosts: [host],
    workspaces,
    host: (id) => (id && id === host.id ? host : null),
    workspace: (id) => workspaces.find((row) => row.id === id) || null,
    appendHostLog(idOrHost, level, message) {
      if (!Array.isArray(host.serviceLogs)) host.serviceLogs = []
      host.serviceLogs.push({ at: '2026-01-01T00:00:00.000Z', level, message })
    },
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

test('a failed /hosts/test keeps code and hint but masks the key path (SEC-03)', async (t) => {
  const home = await makeHome(t)
  const root = rootOf(home)
  const host = { ...VIRTUAL_HOST, auth: { kind: 'key', privateKeyPath: WINDOWS_KEY_PATH, passphrase: '' } }
  const store = routeStore({ root, host })
  const pool = {
    async probe() {
      throw Object.assign(
        new Error(`无法读取私钥 ${WINDOWS_KEY_PATH}（${root}\\state.json: EACCES）`),
        { code: 'remote-authentication-key-missing' }
      )
    }
  }
  const routes = registerRoutes(registerHostRoutes, {
    ctx: {},
    store,
    pool,
    manager: { installing: new Map() },
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: {},
    log: () => {}
  })
  const answer = await run(
    routes.get('/ssh-remote/hosts/test'),
    fakeRequest({ method: 'POST', url: '/ssh-remote/hosts/test', body: { host: { id: host.id, host: host.host, auth: { kind: 'key', privateKeyPath: WINDOWS_KEY_PATH } } } })
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.code, 'remote-authentication-key-missing', 'the actionable code survives')
  assert.ok(answer.json.hint.length > 0, 'the catalog hint still explains the next step')
  assert.equal(answer.raw.includes(WINDOWS_KEY_PATH), false)
  assert.equal(answer.raw.includes(root), false)
  assert.equal(answer.raw.includes(REDACTED_PATH), true)
})

test('/hosts and a failed workspace status mask local paths in free text (SEC-03)', async (t) => {
  const home = await makeHome(t)
  const root = rootOf(home)
  const host = {
    ...VIRTUAL_HOST,
    connError: `probe failed: EACCES ${root}\\state.json`,
    serviceLogs: [{ at: '2026-01-01T00:00:00.000Z', level: 'error', message: `restart failed: ${WINDOWS_KEY_PATH}` }]
  }
  const workspace = { id: 'w-1', hostId: host.id, name: 'api', remotePath: '/srv/api', nativePath: join(root, 'anchors', 'ws-1') }
  const store = routeStore({ root, host, workspaces: [workspace] })
  const registered = registerRoutes(registerHostRoutes, {
    ctx: {},
    store,
    pool: {},
    manager: { installing: new Map() },
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: {},
    log: () => {}
  })
  const hosts = await run(registered.get('/ssh-remote/hosts'), fakeRequest({ method: 'GET', url: '/ssh-remote/hosts' }))
  assert.equal(hosts.status, 200)
  assert.equal(hosts.raw.includes(WINDOWS_KEY_PATH), false)
  assert.equal(hosts.raw.includes(root), false)

  const wsStore = routeStore({ root, host, workspaces: [workspace] })
  const wsRoutes = registerRoutes(registerWorkspaceRoutes, {
    ctx: {},
    store: wsStore,
    pool: {},
    manager: {
      installing: new Map(),
      async status() {
        throw new Error(`读取状态失败: ${root}\\state.json: EPERM`)
      }
    },
    jobs: { start: () => ({ id: 'job-1' }) },
    bridge: {},
    log: () => {}
  })
  const status = await run(
    wsRoutes.get('/ssh-remote/workspaces/status'),
    fakeRequest({ method: 'GET', url: `/ssh-remote/workspaces/status?id=${workspace.id}` })
  )
  assert.equal(status.status, 200)
  assert.equal(status.json.ok, false)
  assert.equal(status.raw.includes(root), false)
  assert.equal(status.raw.includes(REDACTED_PATH), true)
})
