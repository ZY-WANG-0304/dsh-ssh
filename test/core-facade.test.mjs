import test from 'node:test'
import assert from 'node:assert/strict'
import { createCoreFacade } from '../packages/host-core/facade.js'

function harness(overrides = {}) {
  const state = {
    getSettings: () => ({}),
    listHosts: () => [],
    getHost: () => null,
    ...overrides.state
  }
  const routes = { register: () => () => {}, ...overrides.routes }
  const options = { state, routes }
  if ('terminal' in overrides) options.terminal = overrides.terminal
  return { ...createCoreFacade(options), state, routes }
}
function terminalAdapter(overrides = {}) {
  const calls = []
  const adapter = {
    resolveContext: (request) => { calls.push(['resolveContext', request]); return { hostId: request?.hostId, cwd: '/srv', title: 'host · srv' } },
    openPty: (request) => { calls.push(['openPty', request]); return { context: {}, channel: {} } },
    onHostRemoved: (listener) => { calls.push(['onHostRemoved', listener]); return () => {} },
    ...overrides
  }
  return { adapter, calls }
}
function deferred() {
  let resolve
  const promise = new Promise((yes) => { resolve = yes })
  return { promise, resolve }
}

test('factory validates every required adapter', () => {
  assert.throws(() => createCoreFacade(), /state.getSettings/)
  for (const method of ['getSettings', 'listHosts', 'getHost']) {
    for (const invalid of [null, 1, {}]) {
      assert.throws(() => harness({ state: { [method]: invalid } }), TypeError)
    }
  }
  assert.throws(() => harness({ routes: { register: null } }), /routes.register/)
  for (const method of ['resolveContext', 'openPty', 'onHostRemoved']) {
    assert.throws(() => harness({ terminal: { ...terminalAdapter().adapter, [method]: null } }), new RegExp(`terminal\\.${method}`))
  }
  assert.throws(() => harness({ terminal: {} }), /terminal\.resolveContext/)
  assert.throws(() => harness({ terminal: { resolveContext() {} } }), /terminal\.openPty/)
  assert.throws(() => harness({ terminal: { resolveContext() {}, openPty() {} } }), /terminal\.onHostRemoved/)
  for (const terminal of [1, 'terminal', false]) {
    assert.throws(() => harness({ terminal }), TypeError)
  }
})

test('absent terminal keeps the four-key service and false capability', () => {
  for (const terminal of [undefined, null]) {
    const { service } = harness(terminal === undefined ? {} : { terminal })
    assert.deepEqual(Object.keys(service).sort(), ['capabilities', 'contract', 'routes', 'state'])
    assert.deepEqual(service.capabilities, { terminal: false, files: false })
    assert.equal(service.terminal, undefined)
    assert.equal(service.events, undefined)
  }
})

test('public surface is frozen and contains no adapter references', () => {
  const { service, state, routes } = harness()
  assert.deepEqual(Object.keys(service).sort(), ['capabilities', 'contract', 'routes', 'state'])
  assert.deepEqual(service.contract, { name: '@looooong/dsh-ssh-core', version: 1 })
  assert.deepEqual(service.capabilities, { terminal: false, files: false })
  assert.equal(service.terminal, undefined)
  assert.equal(service.events, undefined)
  assert.deepEqual(Object.keys(service.state).sort(), ['getHost', 'getSettings', 'listHosts'])
  assert.deepEqual(Object.keys(service.routes), ['register'])
  for (const value of [service, service.contract, service.capabilities, service.state, service.routes]) {
    assert.ok(Object.isFrozen(value))
  }
  assert.notEqual(service.state, state)
  assert.notEqual(service.routes, routes)
})

test('terminal capability exposes frozen terminal and events containers only', () => {
  const { adapter } = terminalAdapter()
  const { service } = harness({ terminal: adapter })
  assert.deepEqual(Object.keys(service).sort(), ['capabilities', 'contract', 'events', 'routes', 'state', 'terminal'])
  assert.deepEqual(service.capabilities, { terminal: true, files: false })
  assert.deepEqual(Object.keys(service.terminal).sort(), ['openPty', 'resolveContext'])
  assert.deepEqual(Object.keys(service.events), ['onHostRemoved'])
  for (const value of [service, service.capabilities, service.terminal, service.events, service.state, service.routes]) {
    assert.ok(Object.isFrozen(value))
  }
  assert.notEqual(service.terminal, adapter)
  assert.notEqual(service.events, adapter)
})

test('terminal and events delegate requests, listeners and results unchanged', async () => {
  const pty = { context: { hostId: 'h1', cwd: '~', title: 't' }, channel: {} }
  const disposer = () => {}
  const requests = []
  const { adapter, calls } = terminalAdapter({
    resolveContext: (request) => { requests.push(request); return null },
    openPty: (request) => { requests.push(request); return pty },
    onHostRemoved: (listener) => { calls.push(['onHostRemoved', listener]); return disposer }
  })
  const { service } = harness({ terminal: adapter })
  const contextRequest = { hostId: 'missing' }
  assert.equal(await service.terminal.resolveContext(contextRequest), null)
  assert.equal(requests[0], contextRequest)
  const openRequest = { hostId: 'h1', cwd: '~', cols: 80, rows: 24, term: 'xterm-256color' }
  assert.equal(await service.terminal.openPty(openRequest), pty)
  assert.equal(requests[1], openRequest)
  const listener = () => {}
  assert.equal(service.events.onHostRemoved(listener), disposer)
  assert.deepEqual(calls.at(-1), ['onHostRemoved', listener])
  assert.equal(calls.filter(([name]) => name === 'onHostRemoved').length, 1)
})

test('terminal errors propagate unchanged and the facade owns no adapter cleanup', async () => {
  const failure = new Error('adapter failed')
  let disposed = 0
  const { service, dispose } = harness({ terminal: {
    resolveContext: async () => { throw failure },
    openPty: async () => { throw failure },
    onHostRemoved: () => () => {},
    dispose: () => { disposed++ }
  } })
  await assert.rejects(service.terminal.resolveContext({ hostId: 'h1' }), (error) => error === failure)
  await assert.rejects(service.terminal.openPty({ hostId: 'h1' }), (error) => error === failure)
  dispose()
  assert.equal(disposed, 0)
})

test('disposal gates terminal calls but not an already-returned event disposer', async () => {
  const pending = deferred()
  let subscribed
  let unsubscribed = 0
  const { service, dispose } = harness({ terminal: {
    resolveContext: () => pending.promise,
    openPty: () => pending.promise,
    onHostRemoved(listener) { subscribed = listener; return () => { unsubscribed++ } }
  } })
  const off = service.events.onHostRemoved(() => {})
  const contextRead = service.terminal.resolveContext({ hostId: 'h1' })
  const ptyRead = service.terminal.openPty({ hostId: 'h1' })
  assert.equal(typeof subscribed, 'function')
  dispose()
  dispose()
  assert.throws(() => service.events.onHostRemoved(() => {}), /disposed/)
  pending.resolve(null)
  await assert.rejects(contextRead, /disposed/)
  await assert.rejects(ptyRead, /disposed/)
  assert.doesNotThrow(() => off())
  assert.equal(unsubscribed, 1)
})

test('settings allowlist drops secrets and unknown fields and returns fresh immutable copies', async () => {
  const source = { defaultHostId: 'h1', dshVersion: '1', nodeVersion: '22', localEditor: 'editor',
    password: 'secret', auth: { password: 'secret' }, path: '/private', pollIntervalMs: 42, future: {} }
  const { service } = harness({ state: { getSettings: () => source } })
  const first = await service.state.getSettings()
  assert.deepEqual(first, { defaultHostId: 'h1', dshVersion: '1', nodeVersion: '22', localEditor: 'editor' })
  assert.ok(Object.isFrozen(first))
  assert.throws(() => { first.defaultHostId = 'changed' }, TypeError)
  source.defaultHostId = 'h2'
  assert.equal(first.defaultHostId, 'h1')
  const second = await service.state.getSettings()
  assert.notEqual(first, second)
  assert.equal(second.defaultHostId, 'h2')
  const empty = harness({ state: { getSettings: () => ({ defaultHostId: {}, dshVersion: 1 }) } })
  assert.deepEqual(await empty.service.state.getSettings(), { defaultHostId: '', dshVersion: '', nodeVersion: '', localEditor: '' })
})

test('host reads expose only immutable identity DTOs and preserve missing results', async () => {
  const host = { id: 'h1', name: 'host', kind: 'docker', auth: { password: 'secret' },
    routes: [{ password: 'secret' }], privateKeyPath: '/private', nativePath: '/private' }
  const source = [host, { id: 'h2', name: 'wsl', kind: 'wsl' }, { id: 3, name: null, kind: 'unknown' }]
  const { service } = harness({ state: { listHosts: () => source, getHost: (id) => id === 'h1' ? host : undefined } })
  const list = await service.state.listHosts()
  assert.deepEqual(list, [{ id: 'h1', name: 'host', kind: 'docker' }, { id: 'h2', name: 'wsl', kind: 'wsl' }, { id: '', name: '', kind: 'ssh' }])
  assert.ok(Object.isFrozen(list))
  assert.ok(list.every(Object.isFrozen))
  assert.throws(() => list.push({}), TypeError)
  assert.throws(() => { list[0].name = 'changed' }, TypeError)
  const single = await service.state.getHost('h1')
  assert.deepEqual(single, list[0])
  assert.notEqual(single, list[0])
  assert.ok(Object.isFrozen(single))
  host.name = 'new name'
  source.push({ id: 'extra' })
  assert.equal(list.length, 3)
  assert.equal(single.name, 'host')
  const next = await service.state.listHosts()
  assert.notEqual(next, list)
  assert.notEqual(next[0], list[0])
  assert.equal(next[0].name, 'new name')
  assert.equal(await service.state.getHost('missing'), null)
  assert.equal(await harness().service.state.getHost('missing'), null)
})

test('invalid host IDs and malformed host lists fail without unintended adapter calls', async () => {
  let reads = 0
  const { service } = harness({ state: { getHost: () => { reads++; return null }, listHosts: () => ({}) } })
  for (const id of ['', '  ', null, undefined, 1, {}]) {
    await assert.rejects(service.state.getHost(id), /nonempty host ID/)
  }
  assert.equal(reads, 0)
  await assert.rejects(service.state.listHosts(), /host list array/)
})

test('routes delegate arguments and return the feature disposer unchanged', () => {
  const definitions = [{ path: '/ssh-remote/terminal/read' }]
  let seen, cleaned = 0
  const disposer = () => cleaned++
  const { service, dispose } = harness({ routes: { register(...args) { seen = [this, args]; return disposer } } })
  const result = service.routes.register('feature', definitions)
  assert.equal(result, disposer)
  assert.equal(seen[0].register instanceof Function, true)
  assert.deepEqual(seen[1], ['feature', definitions])
  assert.equal(seen[1][1], definitions)
  dispose()
  result()
  assert.equal(cleaned, 1)
})

test('disposal gates all new calls and owns no adapter cleanup', async () => {
  let touched = 0
  const called = () => { touched++; return [] }
  const { service, dispose } = harness({ state: { getSettings: called, listHosts: called, getHost: called, dispose: called },
    routes: { register: called, dispose: called } })
  dispose()
  dispose()
  await assert.rejects(service.state.getSettings(), /disposed/)
  await assert.rejects(service.state.listHosts(), /disposed/)
  await assert.rejects(service.state.getHost('h1'), /disposed/)
  assert.throws(() => service.routes.register('feature', []), /disposed/)
  assert.equal(touched, 0)
})

for (const method of ['getSettings', 'listHosts', 'getHost']) {
  test(`pending ${method} cannot publish a snapshot after disposal`, async () => {
    const pending = deferred()
    const { service, dispose } = harness({ state: { [method]: () => pending.promise } })
    const read = service.state[method]('h1')
    dispose()
    pending.resolve(method === 'listHosts' ? [{ id: 'h1' }] : { id: 'h1' })
    await assert.rejects(read, /disposed/)
  })
}

test('adapter failures propagate without replacing the original error', async () => {
  const failure = new Error('adapter failed')
  for (const method of ['getSettings', 'listHosts', 'getHost']) {
    const { service } = harness({ state: { [method]: async () => { throw failure } } })
    await assert.rejects(service.state[method]('h1'), (error) => error === failure)
  }
})
