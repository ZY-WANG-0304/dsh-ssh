// 0.6.0 Wave 2 core optimisation regressions (w2-core):
//   * PERF-05 / offline-probe-storm: the background poll probes with a single
//     handshake attempt and a short connect budget, and a device that keeps
//     failing (or never changes) is probed less and less often;
//   * host-status-no-backoff: "no change slows down" without losing a real
//     state change, and any user action restores every-round probing;
//   * visibility-single-slot: lib/index.js forwards `body.clientId`, and a
//     silent window's report expires even while polling is stopped;
//   * STAB-02: unload awaits forwards/editor disposal before the transport;
//   * ST-08: known_hosts.json lastSeen refreshes are throttled, trust writes
//     are not;
//   * SEC-02: create rejects control characters in name/path;
//   * ST-01: lazy secrets mode + SSHPool.hydrateSecret wiring.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AsyncLocalStorage } from 'node:async_hooks'
import vm from 'node:vm'
import { createVisibilityPoll } from '../lib/bridge/runtime-poll.js'
import { SSHPool } from '../lib/ssh.js'
import { RemoteManager } from '../lib/remote.js'
import { RemoteStore } from '../lib/store.js'
import { REDACTED_PATH, clampPollInterval, errorText, redactText } from '../lib/util.js'

const here = dirname(fileURLToPath(import.meta.url))
const INDEX = readFileSync(join(here, '..', 'lib', 'index.js'), 'utf8')
const applySource = INDEX.slice(INDEX.indexOf('function apply(ctx) {'), INDEX.indexOf('\nconst plugin ='))
assert.ok(applySource.startsWith('function apply(ctx) {'))
// Module-level constants/helpers the apply body reads at poll/log time (the
// lifecycle test harness never runs a poll, so it does not need this preamble).
// 0.6.0 SEC-08 added `export function` helpers to this slice: the vm script is a
// classic script, so `export` has to be stripped before it can be evaluated.
const preambleSource = INDEX
  .slice(INDEX.indexOf('const name ='), INDEX.indexOf('function resolveDshHome() {'))
  .replace(/\bexport (?=function )/gu, '')
assert.ok(preambleSource.includes('BACKGROUND_CONNECT_TIMEOUT_MS'))
assert.ok(preambleSource.includes('function createPluginLog('))

const settle = async (rounds = 24) => {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve()
}

// Objects/arrays created inside the vm realm have that realm's prototypes, so
// assert on a structured copy to compare only the data.
const plain = (value) => JSON.parse(JSON.stringify(value))

// ---------------------------------------------------------------------------
// lib/index.js boot harness: every external dependency is a double, the poll
// function is driven directly, and the fake timer queue is never advanced.
// ---------------------------------------------------------------------------

function makeHost(overrides = {}) {
  return {
    id: 'h1',
    kind: 'ssh',
    name: 'build-1',
    host: 'build.example',
    port: 22,
    username: 'deploy',
    auth: { kind: 'password', password: 'pw', passphrase: '' },
    routes: [],
    connState: '',
    serviceState: 'running',
    ...overrides
  }
}

function boot({ hosts = [], workspaces = [], settings = { pluginSync: 'off' }, disposeReject = {}, disposeDelay = {} } = {}) {
  const h = {
    events: [],
    warnings: [],
    calls: { probe: [], status: [], exec: [], run: [], visibility: [] },
    behavior: {},
    disposeReject,
    disposeDelay,
    body: {},
    serial: 0,
    timers: new Map(),
    teardown: null,
    routes: null,
    poller: null,
    manager: null,
    managerOptions: null,
    storeOptions: null,
    sshPoolOptions: null,
    response: null,
    poll: null
  }
  const state = { hosts, workspaces }
  const store = {
    root: 'fake-root',
    secretStore: { fake: true },
    settings,
    get hosts() { return state.hosts },
    get workspaces() { return state.workspaces },
    load: async () => state,
    host: (id) => state.hosts.find((host) => host.id === id) || null,
    async patchHost() {},
    async removeHost() {},
    async save() {},
    async ensureSecrets(target) {
      h.calls.hydrate = (h.calls.hydrate || []).concat(String(target?.id || ''))
      if (target?.auth) target.auth.password = `${target.auth.password || ''}`
      return true
    },
    async dispose() { h.events.push(['store-dispose']) }
  }
  class Store {
    constructor(options) { h.storeOptions = options; return store }
  }
  class SshPool {
    constructor(options) { h.sshPoolOptions = options }
    dispose() { h.events.push(['ssh-pool-dispose']) }
  }
  class TargetPool {
    constructor(options) { h.targetPoolOptions = options }
    async exec(host, command, options = {}) {
      h.calls.exec.push({ host, command, options })
      const behavior = h.behavior.exec
      if (behavior) return await behavior(host, command, options)
      return { stdout: 'ok', stderr: '', code: 0 }
    }
    async run(host, command, options = {}) {
      h.calls.run.push({ host, command, options })
      return { stdout: '', stderr: '', code: 0 }
    }
    dispose() { h.events.push(['pool-dispose']) }
  }
  class Manager {
    constructor(options) {
      this.pool = options.pool
      this.store = options.store
      h.managerOptions = options
      h.manager = this
    }
    async syncAllPlugins() { return { available: true, rows: [] } }
    async probeConnection(host, options = {}) {
      h.calls.probe.push({ host, options })
      const behavior = h.behavior.probe
      if (behavior) return await behavior(host, options, this)
      host.connState = 'connected'
      return host.connState
    }
    async statusMany(host, list, options = {}) {
      h.calls.status.push({ host, list, options })
      const behavior = h.behavior.status
      if (behavior) return await behavior(host, list, options, this)
      host.connState = 'connected'
      return []
    }
    dispose() { h.events.push(['manager-dispose']) }
  }
  class Jobs {
    dispose() { h.events.push(['jobs-dispose']) }
  }
  class Terminal {
    list() { return [] }
    close() {}
    dispose() { h.events.push(['terminal-dispose']) }
  }
  class Forwards {
    constructor(options) { h.forwardsOptions = options }
    async dispose() {
      h.events.push(['forwards-start'])
      for (let index = 0; index < (h.disposeDelay.forwards || 0); index += 1) await Promise.resolve()
      if (h.disposeReject.forwards) throw new Error('forward dispose exploded')
      h.events.push(['forwards-end'])
    }
    stopAll() { return Promise.resolve() }
  }
  class Editor {
    constructor(options) { h.editorOptions = options }
    async dispose() {
      h.events.push(['editor-start'])
      for (let index = 0; index < (h.disposeDelay.editor || 0); index += 1) await Promise.resolve()
      if (h.disposeReject.editor) throw new Error('editor dispose exploded')
      h.events.push(['editor-end'])
    }
  }
  class Transfer {
    dispose() { h.events.push(['transfer-dispose']) }
  }
  class Bridge {
    installLlmRouting() { return true }
    async handleAgentCreated() {}
    busyWorkspace() { return false }
    dispose() { h.events.push(['bridge-dispose']) }
  }
  const ctx = {
    effect(fn) { h.teardown = fn(); return () => {} },
    on() { return () => {} },
    get() { return null }
  }
  const fakeTimer = (fn, ms) => {
    const handle = { id: ++h.serial, ms, unref() {} }
    h.timers.set(handle.id, { handle, fn })
    return handle
  }
  const context = {
    resolveDshHome: () => 'fake-home',
    console: {
      log() {},
      warn(message) { h.warnings.push(String(message)) },
      error(message) { h.warnings.push(String(message)) }
    },
    RemoteStore: Store,
    SSHPool: SshPool,
    TargetPool,
    RemoteManager: Manager,
    JobManager: Jobs,
    TerminalManager: Terminal,
    ForwarderPool: Forwards,
    EditorManager: Editor,
    TransferManager: Transfer,
    SessionBridge: Bridge,
    createRoutes: () => {
      const routes = []
      h.routes = routes
      return routes
    },
    registerTransports: () => () => h.events.push(['routes-dispose']),
    reconcileNativeWorkspaces: async () => ({ available: false, rows: [], attached: 0 }),
    clearLocalPathCache: () => h.events.push(['clear-local-path-cache']),
    AsyncLocalStorage,
    createVisibilityPoll: (config) => {
      h.pollerOptions = config
      return {
        start: async () => h.events.push(['poll-start']),
        dispose: () => h.events.push(['poll-dispose']),
        setVisibility: (next) => {
          h.calls.visibility.push(next)
          return { running: true, mounted: next.mounted, visible: next.visible, clients: 1 }
        }
      }
    },
    readBody: async () => h.body,
    sendJson: (_res, status, payload) => { h.response = { status, payload } },
    clampPollInterval,
    errorText,
    redactText,
    REDACTED_PATH,
    setTimeout: fakeTimer,
    clearTimeout: (handle) => h.timers.delete(handle?.id),
    mkdir: async () => {},
    writeFile: async () => {},
    dirname: () => '',
    join: (...parts) => parts.join('/')
  }
  vm.runInNewContext(`${preambleSource}\n${applySource}\nthis.apply = apply`, context, { filename: 'isolated-lib-index.js' })
  context.apply(ctx)
  h.poll = h.pollerOptions?.poll
  assert.equal(typeof h.poll, 'function', 'lib/index.js must hand createVisibilityPoll a poll function')
  h.pollOnce = async () => {
    await h.poll()
    await settle()
  }
  h.close = async () => {
    const closing = h.teardown()
    await closing
    await settle()
    return closing
  }
  h.visibilityRoute = () => h.routes.find((route) => route.path === '/ssh-remote/runtime/visibility')
  return h
}

// ---------------------------------------------------------------------------
// PERF-05 / offline-probe-storm: single-attempt background probes + cooldown
// ---------------------------------------------------------------------------

test('PERF-05: the background poll probes with attempts:1 and a 10s connect budget', async () => {
  const host = makeHost()
  const h = boot({ hosts: [host] })
  h.behavior.probe = async (target, options, manager) => {
    // What lib/remote/deploy.js does after this wave: forward both knobs.
    await manager.pool.exec(target, 'printf ok', {
      timeoutMs: 15000,
      attempts: options.attempts,
      connectTimeoutMs: options.connectTimeoutMs
    })
    target.connState = 'connected'
    return target.connState
  }
  await h.pollOnce()
  assert.equal(h.calls.probe.length, 1)
  assert.deepEqual(plain(h.calls.probe[0].options), {
    background: true,
    attempts: 1,
    connectTimeoutMs: 10000
  }, 'background probe must ask for one handshake and the short budget')
  assert.equal(h.calls.exec.length, 1)
  assert.equal(h.calls.exec[0].options.attempts, 1)
  assert.equal(h.calls.exec[0].options.connectTimeoutMs, 10000)
  await h.close()
})

test('PERF-05: the statusMany path gets attempts:1 through async context, without its own option', async () => {
  const host = makeHost()
  const workspace = { id: 'ws-1', hostId: 'h1', name: 'proj', lastStatus: { state: 'running', httpStatus: 0 } }
  const h = boot({ hosts: [host], workspaces: [workspace] })
  h.behavior.status = async (target, list, options, manager) => {
    // lib/remote/status.js builds its own exec options; the narrowing must come
    // from the background async context, not from the poll's option object.
    await manager.pool.exec(target, 'status script', { timeoutMs: 20000 })
    target.connState = 'connected'
    return list
  }
  await h.pollOnce()
  assert.equal(h.calls.status.length, 1)
  assert.deepEqual(plain(h.calls.status[0].options), { background: true, fresh: true, skipLog: true })
  assert.equal(h.calls.exec.length, 1)
  assert.equal(h.calls.exec[0].options.attempts, 1, 'ALS must inject attempts:1 into status probes')
  assert.equal(h.calls.exec[0].options.connectTimeoutMs, 10000)
  await h.close()
})

test('PERF-05: a user action keeps the transport retry budget and users are never delayed by pacing', async () => {
  const host = makeHost()
  const h = boot({ hosts: [host] })
  // Direct manager call = user action: no background async context, no options.
  await h.manager.probeConnection(host)
  await h.manager.pool.exec(host, 'printf ok', { timeoutMs: 15000 })
  assert.equal(h.calls.exec[0].options.attempts, undefined, 'user probes keep CONNECT_ATTEMPTS=5')
  assert.equal(h.calls.exec[0].options.connectTimeoutMs, undefined)
  // User actions are not skipped even while the device is in a cooldown.
  h.behavior.probe = async (target) => { target.connState = 'unreachable'; return 'unreachable' }
  await h.pollOnce()
  await h.pollOnce()
  const probesBefore = h.calls.probe.length
  await h.manager.probeConnection(host)
  assert.equal(h.calls.probe.length, probesBefore + 1, 'a user probe must run immediately')
  const skippedRoundBefore = h.calls.probe.length
  await h.pollOnce()
  assert.equal(h.calls.probe.length, skippedRoundBefore + 1, 'the user action reset the cooldown')
  await h.close()
})

test('offline-probe-storm: consecutive failures skip 1/2/4 rounds and success resumes probing', async () => {
  const host = makeHost()
  const h = boot({ hosts: [host] })
  h.behavior.probe = async (target) => { target.connState = 'unreachable'; return 'unreachable' }
  await h.pollOnce() // failure 1 -> skip 1
  assert.equal(h.calls.probe.length, 1)
  await h.pollOnce() // skipped
  assert.equal(h.calls.probe.length, 1, 'one cooldown round')
  await h.pollOnce() // failure 2 -> skip 2
  assert.equal(h.calls.probe.length, 2)
  await h.pollOnce()
  await h.pollOnce()
  assert.equal(h.calls.probe.length, 2, 'two cooldown rounds')
  await h.pollOnce() // failure 3 -> skip 4
  assert.equal(h.calls.probe.length, 3)
  for (let round = 0; round < 4; round += 1) await h.pollOnce()
  assert.equal(h.calls.probe.length, 3, 'four cooldown rounds')
  // Recovery: one successful probe clears the failure counter, and the next
  // rounds probe again (the state digest still changes: unreachable -> connected).
  h.behavior.probe = async (target) => { target.connState = 'connected'; return 'connected' }
  await h.pollOnce()
  assert.equal(h.calls.probe.length, 4)
  await h.pollOnce()
  assert.equal(h.calls.probe.length, 5, 'recovery restores every-round probing while the state changes')
  assert.equal(host.connState, 'connected')
  await h.close()
})

test('host-status-no-backoff: an unchanged device slows down, a real state change restores it', async () => {
  const host = makeHost()
  const workspace = { id: 'ws-1', hostId: 'h1', name: 'proj', lastStatus: { state: 'running', httpStatus: 0 } }
  const h = boot({ hosts: [host], workspaces: [workspace] })
  h.behavior.status = async (target, list) => {
    target.connState = 'connected'
    return list
  }
  // Rounds 1-3 probe (the slowdown starts after two unchanged rounds), rounds
  // 4, 6, 7, 8 are skipped; round 5 probes with a longer skip.
  const probeRounds = []
  for (let round = 1; round <= 20; round += 1) {
    const before = h.calls.status.length
    await h.pollOnce()
    if (h.calls.status.length > before) probeRounds.push(round)
  }
  assert.deepEqual(probeRounds, [1, 2, 3, 5, 9, 17], 'skip grows 0/0/1/3/7/11 (cap 11 rounds = ~60s at 5s)')
  // A change on the device is picked up at most one 60 s cap later (that is the
  // trade-off of "no change slows down"). Once seen, the digest changed and the
  // device returns to every-round probing for two rounds before slowing again.
  workspace.lastStatus.state = 'error'
  let detected = false
  for (let round = 0; round < 12 && !detected; round += 1) {
    const before = h.calls.status.length
    await h.pollOnce()
    if (h.calls.status.length > before) detected = true
  }
  assert.equal(detected, true, 'the changed status is picked up within the 60s cap')
  assert.deepEqual(plain(h.calls.status.at(-1).list), [workspace], 'the changed workspace is probed')
  const beforeRestore = h.calls.status.length
  await h.pollOnce()
  assert.equal(h.calls.status.length, beforeRestore + 1, 'back to every-round probing')
  await h.pollOnce()
  assert.equal(h.calls.status.length, beforeRestore + 2, 'still every-round while the new state is fresh')
  await h.close()
})

test('host-status-no-backoff: a device with no projects uses the same pacing', async () => {
  const host = makeHost()
  const h = boot({ hosts: [host] })
  h.behavior.probe = async (target) => { target.connState = 'connected'; return 'connected' }
  const rounds = []
  for (let round = 1; round <= 9; round += 1) {
    const before = h.calls.probe.length
    await h.pollOnce()
    if (h.calls.probe.length > before) rounds.push(round)
  }
  assert.deepEqual(rounds, [1, 2, 3, 5, 9])
  await h.close()
})

// ---------------------------------------------------------------------------
// visibility-single-slot: clientId forwarding + independent expiry
// ---------------------------------------------------------------------------

test('visibility: the route forwards clientId per window and tolerates the legacy client', async () => {
  const host = makeHost()
  const h = boot({ hosts: [host] })
  const route = h.visibilityRoute()
  assert.ok(route, 'the visibility route must be registered')
  h.body = { clientId: 'window-a', mounted: true, visible: true }
  await route.handler({}, {})
  assert.deepEqual(plain(h.calls.visibility.at(-1)), { mounted: true, visible: true, clientId: 'window-a' })
  assert.equal(h.response.status, 200)
  assert.equal(h.response.payload.ok, true)
  // Hidden report keeps the window id too: another window must not be stopped.
  h.body = { clientId: 'window-a', mounted: true, visible: false }
  await route.handler({}, {})
  assert.deepEqual(plain(h.calls.visibility.at(-1)), { mounted: true, visible: false, clientId: 'window-a' })
  // An older bundle sends no clientId; the poller's legacy slot handles it.
  h.body = { mounted: true, visible: true }
  await route.handler({}, {})
  assert.equal(h.calls.visibility.at(-1).clientId, undefined)
  assert.match(INDEX, /clientId: body\?\.clientId/u)
  await h.close()
})

test('visibility: a silent window report expires without any poll cycle (unref timer)', async () => {
  let clock = 0
  let serial = 0
  const tasks = new Map()
  const setTimer = (fn, ms) => {
    const id = ++serial
    tasks.set(id, { at: clock + ms, fn })
    return { id, unref() {} }
  }
  const clearTimer = (handle) => tasks.delete(handle.id)
  const advance = async (ms) => {
    const end = clock + ms
    for (;;) {
      let due = null
      for (const [id, task] of tasks) {
        if (task.at <= end && (!due || task.at < due.task.at)) due = { id, task }
      }
      if (!due) break
      clock = due.task.at
      tasks.delete(due.id)
      due.task.fn()
      await settle(4)
    }
    clock = end
  }
  let polls = 0
  const poller = createVisibilityPoll({
    poll: async () => { polls += 1 },
    delay: () => 5000,
    setTimer,
    clearTimer,
    now: () => clock
  })
  await poller.start()
  assert.equal(polls, 1)
  poller.setVisibility({ clientId: 'window-a', mounted: true, visible: false })
  assert.equal(poller.state().clients, 1)
  assert.equal(poller.state().running, false, 'a hidden window stops polling')
  await advance(61000)
  assert.equal(poller.state().clients, 0, 'the silent report expired while polling was stopped')
  assert.equal(polls, 1, 'expiry never triggers a poll')
  // A fresh report from a second window re-arms both timers.
  poller.setVisibility({ clientId: 'window-b', mounted: true, visible: true })
  await settle(4)
  assert.equal(polls, 2, 'a newly visible window performs one immediate refresh')
  assert.equal(poller.state().clients, 1)
  poller.dispose()
  assert.equal(tasks.size, 0, 'dispose leaves no expiry timer behind')
})

test('visibility: legacy and per-window reports aggregate without overwriting each other', () => {
  const poller = createVisibilityPoll({
    poll: async () => {},
    delay: () => 5000,
    setTimer: () => 1,
    clearTimer: () => {},
    now: () => Date.now()
  })
  poller.setVisibility({ mounted: true, visible: false })
  assert.equal(poller.state().running, false)
  poller.setVisibility({ clientId: 'b', mounted: true, visible: true })
  assert.equal(poller.state().running, true, 'one visible window keeps polling alive')
  poller.setVisibility({ clientId: 'b', mounted: true, visible: false })
  assert.equal(poller.state().running, false, 'hiding the only visible window stops polling')
  poller.dispose()
})

// ---------------------------------------------------------------------------
// STAB-02: unload ordering
// ---------------------------------------------------------------------------

test('STAB-02: unload awaits forwards/editor disposal before the transport and flushes the store last', async () => {
  const h = boot({ disposeDelay: { forwards: 3, editor: 3 } })
  await h.close()
  const at = (name) => h.events.findIndex(([event]) => event === name)
  assert.ok(at('forwards-end') >= 0 && at('editor-end') >= 0, 'both async services finished before cleanup returned')
  assert.ok(at('forwards-end') < at('bridge-dispose'), 'forwards close remote channels before the bridge goes away')
  assert.ok(at('forwards-end') < at('manager-dispose'))
  assert.ok(at('forwards-end') < at('pool-dispose'), 'forwards must be awaited before pool.dispose()')
  assert.ok(at('editor-end') < at('pool-dispose'), 'editor must be awaited before pool.dispose()')
  assert.ok(at('transfer-dispose') < at('pool-dispose'))
  assert.ok(at('store-dispose') > at('pool-dispose'), 'state flush runs after the transport teardown')
  assert.ok(at('clear-local-path-cache') > at('store-dispose'), 'derived caches are dropped after the flush')
  assert.match(INDEX, /await Promise\.allSettled\(\[/u)
  assert.match(INDEX, /await store\.dispose\(\)/u)
  assert.match(INDEX, /clearLocalPathCache\(\)/u)
})

test('STAB-02: one failing service cannot skip the rest of the teardown', async () => {
  const h = boot({ disposeReject: { forwards: true } })
  await h.close()
  const events = h.events.map(([event]) => event)
  assert.equal(events.includes('forwards-end'), false)
  assert.ok(events.includes('editor-end'), 'editor still disposed after the forward failure')
  assert.ok(events.includes('pool-dispose'))
  assert.ok(events.includes('store-dispose'))
  assert.equal(h.warnings.some((line) => line.includes('forward disposal failed')), true)
})

// ---------------------------------------------------------------------------
// ST-08: known_hosts lastSeen write throttle
// ---------------------------------------------------------------------------

test('ST-08: lastSeen-only refreshes are throttled; trust writes stay immediate', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-known-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'known_hosts.json')
  const key = 'slow.example:22'
  const nowIso = new Date().toISOString()
  await writeFile(path, JSON.stringify({
    [key]: { algo: 'ssh-ed25519', fingerprint: 'SHA256:known', firstSeen: nowIso, lastSeen: nowIso }
  }), 'utf8')
  const saved = []
  const pool = new SSHPool({
    knownHostsPath: path,
    saveKnownHosts: async (value) => { saved.push(value) },
    log: () => {}
  })
  t.after(() => pool.dispose())
  await pool.loadKnownHosts()
  const verify = pool.hostVerifier({ id: 'h1', host: 'slow.example', port: 22, hostKeyMode: 'accept-new' })
  for (let round = 0; round < 5; round += 1) assert.equal(verify('SHA256:known'), true)
  await settle()
  assert.equal(saved.length, 0, 'five successful handshakes must not rewrite a fresh file')

  // Pretend the file on disk is old: the entry's persisted lastSeen is a year
  // stale and the write window has passed, so exactly one refresh is written...
  pool.knownHostsSavedAt = Date.now() - 10 * 60 * 1000
  pool.knownHostsSavedSeen.set(key, '2020-01-01T00:00:00.000Z')
  assert.equal(verify('SHA256:known'), true)
  await settle()
  assert.equal(saved.length, 1, 'a stale lastSeen is worth one write')

  // ...and the next successful handshakes are throttled again by the write time.
  for (let round = 0; round < 3; round += 1) assert.equal(verify('SHA256:known'), true)
  await settle()
  assert.equal(saved.length, 1)

  // First trust on first use is deferred to the handshake (no write yet), and
  // finalisation writes immediately even inside the throttle window.
  const learn = pool.hostVerifier({ id: 'h2', host: 'new.example', port: 22, hostKeyMode: 'accept-new' })
  assert.equal(learn('SHA256:new'), true)
  await settle()
  assert.equal(saved.length, 1, 'a pending record is not written before its algorithm is known')
  pool.finalizeKnownHost('new.example:22', 'ssh-ed25519')
  await settle()
  assert.equal(saved.length, 2, 'finalizeKnownHost writes immediately')

  // A user who forgot a key gets the deletion on disk immediately as well.
  assert.equal(await pool.forgetHostKey({ id: 'h1', host: 'slow.example', port: 22 }), true)
  assert.equal(saved.length, 3, 'forgetHostKey writes immediately')
})

// ---------------------------------------------------------------------------
// SEC-02: create boundary rejects control characters
// ---------------------------------------------------------------------------

function fakeRemote(host) {
  const calls = []
  const manager = new RemoteManager({
    dshHome: 'C:\\fake-home',
    pool: {
      async exec(_host, command, options) { calls.push({ command, options }); return { stdout: '', stderr: '', code: 0 } },
      async run() { return { stdout: '', stderr: '', code: 0 } }
    },
    store: { settings: {}, workspaces: [], host: () => host, async save() {} },
    log: () => {}
  })
  manager.hostHome = async () => '/home/deploy'
  manager.preflight = async () => ({ ok: true, checks: [] })
  manager.calls = calls
  return manager
}

test('SEC-02: create refuses a workspace name that would inject a unit line', async () => {
  const host = makeHost()
  const manager = fakeRemote(host)
  manager.resolveRemotePath = async () => '/srv/proj'
  await assert.rejects(
    () => manager.createNow(host, { name: 'proj\nUser=root' }),
    /工作区名称/u
  )
  assert.equal(manager.calls.length, 0, 'validation runs before any remote command')
})

test('SEC-02: create refuses a remote path with control characters', async () => {
  const host = makeHost()
  const manager = fakeRemote(host)
  manager.resolveRemotePath = async () => '/srv/proj\r\nExecStartPre=/bin/false'
  await assert.rejects(
    () => manager.createNow(host, { name: 'proj', remotePath: '/srv/proj' }),
    /远程工作区路径/u
  )
  assert.equal(manager.calls.length, 0)
})

test('SEC-02: an ordinary single-line name still reaches the remote commands', async () => {
  const host = makeHost()
  const manager = fakeRemote(host)
  manager.resolveRemotePath = async () => '/srv/proj'
  manager.calls.length = 0
  manager.pool.exec = async (_host, command) => {
    manager.calls.push({ command })
    throw new Error('MARKER: reached the remote step')
  }
  await assert.rejects(
    () => manager.createNow(host, { name: '正常 名称; not-evil' }),
    /MARKER/u
  )
})

// ---------------------------------------------------------------------------
// ST-01: lazy secrets + hydrateSecret
// ---------------------------------------------------------------------------

test('ST-01: lib/index.js boots the store lazily and hands SSHPool a hydrateSecret callback', async () => {
  const host = makeHost()
  const h = boot({ hosts: [host] })
  assert.equal(h.storeOptions.secretsMode, 'lazy', 'startup must not wait for the credential store')
  assert.equal(h.sshPoolOptions.secrets, h.managerOptions.store.secretStore)
  assert.equal(typeof h.sshPoolOptions.hydrateSecret, 'function')
  // The callback is the store's on-demand read, not a second copy of the secret.
  await h.sshPoolOptions.hydrateSecret(host)
  assert.deepEqual(h.calls.hydrate, ['h1'])
  await h.close()
})

test('ST-01: connectConfig hydrates a stored secret before the "no password" error', async () => {
  const calls = []
  const pool = new SSHPool({
    knownHostsPath: 'unused.json',
    saveKnownHosts: async () => {},
    log: () => {},
    hydrateSecret: async (host) => {
      calls.push(host.id)
      host.auth.password = 'hydrated-pw'
    }
  })
  const config = await pool.connectConfig({
    id: 'h1',
    host: 'vault.example',
    port: 22,
    username: 'deploy',
    hostKeyMode: 'off',
    auth: { kind: 'password', password: '', passphrase: '', secretBackend: 'windows' }
  })
  assert.deepEqual(calls, ['h1'])
  assert.equal(config.password, 'hydrated-pw')
})

test('ST-01: a failing hydration keeps the existing "enter the password again" message', async () => {
  const warnings = []
  const pool = new SSHPool({
    knownHostsPath: 'unused.json',
    saveKnownHosts: async () => {},
    log: (level, message) => warnings.push([level, message]),
    hydrateSecret: async () => { throw new Error('vault locked') }
  })
  await assert.rejects(
    () => pool.connectConfig({
      id: 'h1',
      host: 'vault.example',
      port: 22,
      username: 'deploy',
      hostKeyMode: 'off',
      auth: { kind: 'password', password: '', passphrase: '', secretBackend: 'windows' }
    }),
    /系统凭据库中没有该设备的密码/u
  )
  assert.equal(warnings.some(([level, message]) => level === 'warn' && message.includes('vault locked')), true)
})

test('ST-01: lazy store startup reads no credentials and ensureSecrets reads once', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-lazy-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  // RemoteStore keeps its files under <dshHome>/ssh-remote/.
  const root = join(dir, 'ssh-remote')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'state.json'), JSON.stringify({
    version: 3,
    settings: { zcodeImportDone: true },
    hosts: [{
      id: 'h-vault',
      kind: 'ssh',
      name: 'vault',
      host: 'vault.example',
      port: 22,
      username: 'root',
      auth: { kind: 'password', password: '', passphrase: '', secretBackend: 'windows' }
    }],
    workspaces: []
  }), 'utf8')
  const reads = []
  let released = false
  const secretStore = {
    backend: async () => 'windows',
    read: async (id) => { reads.push(id); return { password: 'from-vault', passphrase: '' } },
    readMany: async (ids) => {
      reads.push([...ids])
      // A locked credential store answers slowly: startup must not wait for it.
      if (!released) await new Promise((resolve) => setTimeout(resolve, 50))
      return new Map([['h-vault', { password: 'from-vault', passphrase: '' }]])
    },
    write: async () => true,
    remove: async () => true
  }
  const store = new RemoteStore({ dshHome: dir, secrets: secretStore, secretsMode: 'lazy', log: () => {} })
  t.after(() => store.dispose())
  await store.load()
  assert.deepEqual(reads, [], 'lazy load performs no credential read')
  assert.equal(store.host('h-vault').auth.password, '')
  released = true
  await store.ensureSecrets('h-vault')
  assert.equal(store.host('h-vault').auth.password, 'from-vault')
  const readCount = reads.length
  await store.ensureSecrets('h-vault')
  assert.equal(reads.length, readCount, 'the on-demand read is cached')
})
