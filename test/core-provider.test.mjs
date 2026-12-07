import test from 'node:test'
import assert from 'node:assert/strict'
import { provideCore } from '../packages/host-core/provider.js'

const KEY = '@looooong/dsh-ssh-core'
const OWNER = '@looooong/dsh-ssh-terminal'
// §18.5: the frozen files surface is exactly these 13 methods.
const FILES_API = ['chmod', 'listDirectory', 'localScratchRoot', 'makeDirectory', 'moveIntoPlace',
  'openReadStream', 'openWriteStream', 'readBytes', 'readText', 'redactError', 'stat', 'unlink', 'writeBytes']
const definition = { path: '/ssh-remote/terminal/read', methods: ['GET'], handler: () => 'response' }
function harness({ provision, effect, mount, terminal, files } = {}) {
  const events = [], mounted = [], cleanups = []
  let service, releases = 0, unmounted = 0
  const options = {
    state: { getSettings: () => ({ defaultHostId: 'h1', password: 'secret' }), listHosts: () => [], getHost: () => null },
    mount: mount || ((route) => { mounted.push(route); return () => { unmounted++ } })
  }
  if (terminal !== undefined) options.terminal = terminal
  if (files !== undefined) options.files = files
  const ctx = {
    effect(factory) {
      events.push('effect')
      if (effect) return effect(factory)
      cleanups.push(factory())
    },
    reflect: { provide(key, value) {
      events.push('provide')
      assert.equal(key, KEY)
      service = value
      if (provision) return provision(value)
      return () => { releases++ }
    } }
  }
  return { ctx, options, events, mounted, cleanups, get service() { return service },
    get releases() { return releases }, get unmounted() { return unmounted } }
}

test('cleanup effect precedes provision and only a frozen service is returned', async () => {
  const h = harness()
  const service = provideCore(h.ctx, h.options)
  assert.deepEqual(h.events, ['effect', 'provide'])
  assert.equal(service, h.service)
  assert.ok(Object.isFrozen(service))
  assert.equal(service.dispose, undefined)
  assert.equal(typeof service, 'object')
  assert.deepEqual(await service.state.getSettings(), { defaultHostId: 'h1', dshVersion: '', nodeVersion: '', localEditor: '' })
  const closeRoute = service.routes.register(OWNER, [definition])
  assert.equal(await h.mounted[0].handler({}, {}), 'response')
  closeRoute()
  assert.equal(h.unmounted, 1)
  h.cleanups[0]()
  assert.equal(h.releases, 0)
})

test('owned cleanup closes facade before unmounts and gates retained routes', async () => {
  let service, sawClosed
  const h = harness({ mount: () => () => {
    assert.throws(() => service.routes.register(OWNER, [definition]), /facade is disposed/)
    sawClosed = true
  } })
  service = provideCore(h.ctx, h.options)
  service.routes.register(OWNER, [definition])
  h.cleanups[0]()
  h.cleanups[0]()
  assert.equal(sawClosed, true)
  await assert.rejects(service.state.getSettings(), /disposed/)
  assert.equal(h.releases, 0)
})

test('cleanup remains idempotent and attempts every route even when unmount throws', async () => {
  let removed = 0
  const h = harness({ mount: () => () => { removed++; throw new Error('unmount failed') } })
  const service = provideCore(h.ctx, h.options)
  service.routes.register(OWNER, [definition, { ...definition, path: '/ssh-remote/terminal/open' }])
  assert.throws(h.cleanups[0], AggregateError)
  assert.equal(removed, 2)
  assert.doesNotThrow(h.cleanups[0])
  await assert.rejects(service.state.listHosts(), /disposed/)
})

test('provision failure immediately rolls back resources and preserves the original error', async () => {
  const failure = new Error('provision failed')
  const h = harness({ provision(service) {
    service.routes.register(OWNER, [definition])
    throw failure
  } })
  assert.throws(() => provideCore(h.ctx, h.options), (error) => error === failure)
  assert.equal(h.unmounted, 1)
  await assert.rejects(h.service.state.getSettings(), /disposed/)
  await assert.rejects(h.mounted[0].handler({}, {}), /disposed/)
  h.cleanups[0]()
  assert.equal(h.unmounted, 1)
})

test('provision and rollback errors are both retained', () => {
  const failure = new Error('provision failed')
  const cleanupFailure = new Error('cleanup failed')
  const h = harness({ mount: () => () => { throw cleanupFailure }, provision(service) {
    service.routes.register(OWNER, [definition])
    throw failure
  } })
  assert.throws(() => provideCore(h.ctx, h.options), (error) => {
    assert.ok(error instanceof AggregateError)
    assert.equal(error.errors[0], failure)
    const leafErrors = (value) => value instanceof AggregateError ? value.errors.flatMap(leafErrors) : [value]
    assert.deepEqual(leafErrors(error), [failure, cleanupFailure])
    return true
  })
  assert.doesNotThrow(h.cleanups[0])
})

test('effect registration failure closes captured resources and prevents provision', async () => {
  const failure = new Error('effect registration failed')
  let cleanup
  const h = harness({ effect(factory) { cleanup = factory(); throw failure } })
  assert.throws(() => provideCore(h.ctx, h.options), (error) => error === failure)
  assert.deepEqual(h.events, ['effect'])
  assert.doesNotThrow(cleanup)
})

test('invalid context fails before constructing or accessing adapters', () => {
  let touched = 0
  const state = { get getSettings() { touched++; throw new Error('unexpected adapter access') } }
  for (const ctx of [null, {}, { effect() {} }, { reflect: { provide() {} } },
    { effect: 1, reflect: { provide() {} } }, { effect() {}, reflect: { provide: null } }]) {
    assert.throws(() => provideCore(ctx, { state, mount() { touched++ } }), /ctx.effect/)
  }
  assert.equal(touched, 0)
})

function terminalFake() {
  const calls = [], disposer = () => {}, disposed = []
  return { calls, disposer, disposed, adapter: {
    resolveContext: (request) => { calls.push(['resolveContext', request]); return null },
    openPty: (request) => { calls.push(['openPty', request]); return { context: {}, channel: {} } },
    onHostRemoved: (listener) => { calls.push(['onHostRemoved', listener]); return disposer },
    dispose: () => { disposed.push(true) }
  } }
}

test('provided terminal is exposed through the published service capability', async () => {
  const { adapter, calls, disposer, disposed } = terminalFake()
  const h = harness({ terminal: adapter })
  const service = provideCore(h.ctx, h.options)
  assert.deepEqual(Object.keys(service).sort(), ['capabilities', 'contract', 'events', 'routes', 'state', 'terminal'])
  assert.deepEqual(service.capabilities, { terminal: true, files: false })
  assert.equal(typeof service.terminal.resolveContext, 'function')
  assert.equal(typeof service.terminal.openPty, 'function')
  assert.equal(typeof service.events.onHostRemoved, 'function')
  assert.ok(Object.isFrozen(service.terminal))
  assert.ok(Object.isFrozen(service.events))
  assert.equal(await service.terminal.resolveContext({ hostId: 'missing' }), null)
  assert.deepEqual(calls[0], ['resolveContext', { hostId: 'missing' }])
  const off = service.events.onHostRemoved(() => {})
  assert.equal(off, disposer)
  assert.equal(calls.filter(([name]) => name === 'onHostRemoved').length, 1)
  h.cleanups[0]()
  await assert.rejects(service.terminal.resolveContext({ hostId: 'h1' }), /disposed/)
  assert.throws(() => service.events.onHostRemoved(() => {}), /disposed/)
  assert.equal(h.releases, 0)
  assert.deepEqual(disposed, [])
})

test('absent terminal keeps the dormant capability on the published service', () => {
  const h = harness()
  const service = provideCore(h.ctx, h.options)
  assert.deepEqual(Object.keys(service).sort(), ['capabilities', 'contract', 'routes', 'state'])
  assert.deepEqual(service.capabilities, { terminal: false, files: false })
  assert.equal(service.terminal, undefined)
  assert.equal(service.events, undefined)
})

function filesFake() {
  const calls = [], disposed = []
  const adapter = { dispose: () => { disposed.push(true) } }
  for (const name of FILES_API) {
    adapter[name] = (...args) => {
      calls.push([name, ...args])
      if (name === 'redactError') return Object.freeze({ code: 'file-missing', message: 'x', hint: '', hintEn: '', retryable: false })
      return Promise.resolve(`${name}-result`)
    }
  }
  return { calls, adapter, disposed }
}

test('provided files adapter is exposed through the published service capability', async () => {
  const { adapter, calls, disposed } = filesFake()
  const h = harness({ files: adapter })
  const service = provideCore(h.ctx, h.options)
  assert.deepEqual(Object.keys(service).sort(), ['capabilities', 'contract', 'files', 'routes', 'state'])
  assert.deepEqual(service.capabilities, { terminal: false, files: true })
  assert.equal(service.terminal, undefined)
  assert.equal(service.events, undefined)
  assert.deepEqual(Object.keys(service.files).sort(), FILES_API)
  assert.ok(Object.isFrozen(service.files))
  assert.notEqual(service.files, adapter)
  const request = { hostId: 'h1', path: '~' }
  assert.equal(await service.files.listDirectory(request), 'listDirectory-result')
  assert.deepEqual(calls[0], ['listDirectory', request])
  assert.equal(await service.files.localScratchRoot(), 'localScratchRoot-result')
  // §18.1 keeps `redactError` synchronous; wrapping it in async would return a
  // Promise and silently break the frozen contract.
  const dto = service.files.redactError(new Error('missing'), { paths: ['/secret'] })
  assert.equal(dto.code, 'file-missing')
  assert.equal(typeof dto?.then, 'undefined')
  assert.equal(calls.at(-1)[0], 'redactError')
  assert.equal(calls.at(-1).length, 3)
  assert.equal(calls.at(-1)[1].message, 'missing')
  assert.deepEqual(calls.at(-1)[2], { paths: ['/secret'] })
  h.cleanups[0]()
  await assert.rejects(service.files.listDirectory(request), /disposed/)
  assert.throws(() => service.files.redactError(new Error('late')), /disposed/)
  // The facade never owns adapter cleanup; runtime disposal does.
  assert.deepEqual(disposed, [])
})

test('invalid terminal adapter fails provisioning before effects or provision', () => {
  const h = harness({ terminal: { resolveContext() {} } })
  assert.throws(() => provideCore(h.ctx, h.options), /terminal\.openPty/)
  assert.deepEqual(h.events, [])
  assert.equal(h.service, undefined)
})

test('invalid files adapter fails provisioning before effects or provision', () => {
  const { adapter } = filesFake()
  for (const method of FILES_API) {
    const broken = { ...adapter, [method]: null }
    const h = harness({ files: broken })
    assert.throws(() => provideCore(h.ctx, h.options), new RegExp(`files\\.${method}`))
    assert.deepEqual(h.events, [])
    assert.equal(h.service, undefined)
  }
})
