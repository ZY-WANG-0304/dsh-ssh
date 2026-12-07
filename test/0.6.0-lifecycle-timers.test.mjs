import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

// Only apply is evaluated with fake dependencies; no real SSH/profile module import.
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'index.js'), 'utf8')
const applySource = source.slice(source.indexOf('function apply(ctx) {'), source.indexOf('\nconst plugin ='))
assert.ok(applySource.startsWith('function apply(ctx) {'))

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function harness() {
  const load = deferred(), events = [], timers = new Map()
  let clock = 0, serial = 0, teardown, onRouteChanged
  const store = {
    root: 'fake-root', secretStore: {}, settings: { pluginSync: 'check' }, hosts: [{ id: 'host-1', activeRouteId: 'route-2', routes: [{ id: 'route-2' }] }], workspaces: [],
    load: () => load.promise,
    host: (id) => store.hosts.find((host) => host.id === id),
    async patchHost(id, patch) { events.push(['patch', id, patch.activeRouteId]) },
    async removeHost() {},
    async save() {},
    async dispose() { events.push(['store-dispose']) }
  }
  class Store { constructor() { return store } }
  class AsyncLocalStorage { getStore() { return undefined } run(_store, fn) { return fn() } }
  class Pool { constructor(options) { if (options?.onRouteChanged) onRouteChanged = options.onRouteChanged } dispose() { events.push(['pool-dispose']) } }
  class Manager {
    async syncAllPlugins() { events.push(['plugin-sync']); return { available: true, rows: [] } }
    async probeConnection() { return 'connected' }
    async statusMany() { return [] }
    dispose() { events.push(['manager-dispose']) }
  }
  class Bridge { installLlmRouting() { events.push(['routing']); return true } async handleAgentCreated() { events.push(['agent-attach']) } dispose() { events.push(['bridge-dispose']) } }
  class Service { dispose() { return Promise.resolve() } list() { return [] } }
  const ctx = {
    effect(fn) { teardown = fn() },
    on() { return () => events.push(['agent-listener-dispose']) },
    get() { return { list: () => [{ id: 'agent-1' }] } }
  }
  const fakeTimer = (fn, ms) => {
    const handle = { id: ++serial, unref() {} }
    timers.set(handle, { due: clock + ms, fn })
    return handle
  }
  const context = {
    resolveDshHome: () => 'fake-home', console: { log() {}, warn() {}, error() {} },
    RemoteStore: Store, SSHPool: Pool, TargetPool: Pool, RemoteManager: Manager, JobManager: Service,
    TerminalManager: Service, ForwarderPool: Service, EditorManager: Service, TransferManager: Service,
    SessionBridge: Bridge, createRoutes: () => [], registerTransports: () => () => events.push(['routes-dispose']),
    reconcileNativeWorkspaces: async () => { events.push(['native']); return { available: true, rows: [] } },
    clearLocalPathCache: () => events.push(['clear-local-path-cache']),
    AsyncLocalStorage,
    createVisibilityPoll: () => ({ start: () => events.push(['poll-start']), dispose: () => events.push(['poll-dispose']) }),
    readBody: async () => ({}), sendJson() {}, clampPollInterval: () => 5000, errorText: (error) => String(error),
    // 0.6.0 SEC-08：apply() 现在通过 createPluginLog 打日志；本 harness 只测
    // timer/生命周期，不测日志内容，这里给一个吞掉的 sink 即可（日志本身由
    // test/0.6.0-security-log.test.mjs 与 test/0.6.0-sandbox-harness.test.mjs 覆盖）。
    createPluginLog: () => () => {},
    setTimeout: fakeTimer, clearTimeout: (handle) => timers.delete(handle),
    mkdir: async () => {}, writeFile: async () => {}, dirname: () => '', join: (...parts) => parts.join('/')
  }
  vm.runInNewContext(`${applySource}\nthis.apply = apply`, context, { filename: 'isolated-lib-index.js' })
  context.apply(ctx)
  async function settle() { for (let i = 0; i < 16; i++) await Promise.resolve() }
  async function advance(ms) {
    const end = clock + ms
    while (true) {
      const due = [...timers].filter(([, task]) => task.due <= end).sort((a, b) => a[1].due - b[1].due)[0]
      if (!due) break
      clock = due[1].due
      timers.delete(due[0])
      due[1].fn()
      await settle()
    }
    clock = end
  }
  return { store, events, timers, load, settle, advance, close: () => teardown(), route: () => onRouteChanged(store.hosts[0]) }
}

const work = (h) => h.events.filter(([kind]) => ['routing', 'native', 'plugin-sync', 'agent-attach', 'poll-start'].includes(kind))

for (const settled of [false, true]) {
  test(`close ${settled ? 'after' : 'before'} ready settles cancels deferred 5s/8s/15s/30s work`, async () => {
    const h = harness()
    if (settled) { h.load.resolve(); await h.settle() }
    const before = work(h)
    const closing = h.close()
    if (!settled) { h.load.resolve(); await h.settle() }
    await closing
    for (const ms of [5000, 3000, 7000, 15000]) {
      await h.advance(ms)
      assert.deepEqual(work(h), before, `unexpected work by ${ms}ms after close`)
    }
    assert.equal(h.events.filter(([kind]) => kind === 'routes-dispose').length, 1)
    assert.equal(h.events.filter(([kind]) => kind === 'poll-dispose').length, 1)
  })
}

test('pending coalesced route health persists exactly once on close, not after 750ms', async () => {
  const h = harness()
  h.load.resolve(); await h.settle()
  h.route(); h.route()
  const result = h.close()
  assert.equal(typeof result?.then, 'function', 'Cordis async disposer exposes awaitable cleanup')
  await result
  await h.settle()
  assert.equal(h.events.filter(([kind]) => kind === 'patch').length, 1)
  h.route()
  assert.equal(h.timers.size, 0, 'route changes after close cannot enqueue another timer')
  await h.advance(750)
  assert.equal(h.events.filter(([kind]) => kind === 'patch').length, 1)
})

test('route flush waiting for ready preserves pending host without relying on effect await', async () => {
  const h = harness()
  h.route()
  h.close()
  h.load.resolve(); await h.settle()
  assert.equal(h.events.filter(([kind]) => kind === 'patch').length, 1)
  await h.advance(30000)
  assert.equal(h.events.filter(([kind]) => kind === 'patch').length, 1)
})

test('duplicate close and ready reject do not revive work or persist over failed load', async () => {
  const h = harness()
  h.route()
  const closing = h.close()
  h.load.reject(new Error('fake load failure'))
  await closing
  await h.close()
  await h.settle()
  await h.advance(30000)
  assert.deepEqual(work(h), [['routing']])
  assert.equal(h.events.filter(([kind]) => kind === 'patch').length, 0)
  assert.equal(h.events.filter(([kind]) => kind === 'routes-dispose').length, 1)
})
