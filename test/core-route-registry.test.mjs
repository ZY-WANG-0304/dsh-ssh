import test from 'node:test'
import assert from 'node:assert/strict'
import { createRouteRegistry } from '../packages/host-core/route-registry.js'

const TERMINAL = '@looooong/dsh-ssh-terminal'
const FILES = '@looooong/dsh-ssh-files'
const CORE = '@looooong/dsh-ssh-core'
const route = (path = '/ssh-remote/terminal/read', methods = ['GET'], handler = () => 'ok') => ({
  kind: 'exact', path, methods, handler
})
function harness(options = {}) {
  const mounted = []
  const removed = []
  const registry = createRouteRegistry({
    mount(definition) {
      mounted.push(definition)
      return () => removed.push(definition)
    },
    ...options
  })
  return { registry, mounted, removed }
}
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('only the minimal registry API and sanitized exact mount definitions are exposed', async () => {
  const { registry, mounted } = harness()
  const req = {}, res = {}
  let seen
  const definition = route(undefined, ['GET'], function (...args) { seen = [this, args]; return 'response' })
  definition.ctx = { private: true }
  definition.store = { private: true }
  registry.register(TERMINAL, [definition])
  assert.deepEqual(Object.keys(registry).sort(), ['dispose', 'register'])
  assert.ok(Object.isFrozen(registry))
  assert.deepEqual(Object.keys(mounted[0]).sort(), ['handler', 'kind', 'methods', 'path'])
  definition.methods.push('POST')
  definition.handler = () => assert.fail('must retain validated handler')
  assert.deepEqual(mounted[0].methods, ['GET'])
  assert.equal(await mounted[0].handler(req, res), 'response')
  assert.deepEqual(seen, [undefined, [req, res]])
})

test('allocated roots and descendants accept every supported explicit verb', () => {
  const { registry, mounted } = harness()
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
  registry.register(TERMINAL, [route('/ssh-remote/terminal', methods), route('/ssh-remote/terminal/session/read')])
  for (const root of ['files', 'editor', 'transfer']) {
    registry.register(FILES, [route(`/ssh-remote/${root}`, methods), route(`/ssh-remote/${root}/nested/action`)])
  }
  assert.equal(mounted.length, 8)
  registry.dispose()
})

test('unknown owners, cross-owner paths, unallocated endpoints and prefix lookalikes never mount', () => {
  const { registry, mounted } = harness()
  // §18 决策 1 turns `@looooong/dsh-ssh-core` into a known owner, so the unknown
  // list keeps its original intent (an identity that was never allocated one).
  for (const owner of ['', 'terminal', '@looooong/dsh-ssh-workspaces', '__proto__']) {
    assert.throws(() => registry.register(owner, [route()]), /owner/)
  }
  // ...and that owner may only take `/ssh-remote/jobs`, never a terminal path.
  assert.throws(() => registry.register(CORE, [route()]), /allocated/)
  for (const path of ['/ssh-remote/files', '/ssh-remote/editor/x', '/ssh-remote/transfer/x',
    '/ssh-remote/overview', '/ssh-remote/jobs', '/ssh-remote/health', '/ssh-remote/settings',
    '/ssh-remote/terminal-extra', '/ssh-remote/terminals/read']) {
    assert.throws(() => registry.register(TERMINAL, [route(path)]), /allocated/)
  }
  assert.throws(() => registry.register(FILES, [route()]), /allocated/)
  assert.equal(mounted.length, 0)
})

test('noncanonical, encoded, traversal and pattern paths are rejected before mounting', () => {
  const { registry, mounted } = harness()
  for (const suffix of ['/', '//read', '/.', '/..', '/a/../read', '/a/./read', '/read?x=1', '/read#x',
    '/%2e%2e/files', '/%72ead', '/a%2fb', '/a\\b', '/:id', '/*', '/a b', '/a\n', '/a\0']) {
    assert.throws(() => registry.register(TERMINAL, [route(`/ssh-remote/terminal${suffix}`)]), /canonical/)
  }
  for (const path of [null, {}, 'ssh-remote/terminal/read', 'https://host/ssh-remote/terminal/read']) {
    assert.throws(() => registry.register(TERMINAL, [route(path)]), /canonical/)
  }
  assert.equal(mounted.length, 0)
})

test('definitions reject non-exact kinds, missing handlers, empty batches and invalid explicit verbs', () => {
  const { registry, mounted } = harness()
  for (const definitions of [null, {}, [], [null], [{ ...route(), kind: 'prefix' }],
    [{ ...route(), kind: null }], [{ ...route(), handler: null }]]) {
    assert.throws(() => registry.register(TERMINAL, definitions), TypeError)
  }
  for (const methods of [undefined, null, 'GET', [], ['get'], ['TRACE'], ['CONNECT'], ['GET', 'GET'],
    ['GET', null], new Array(1)]) {
    assert.throws(() => registry.register(TERMINAL, [{ ...route(), methods }]), /methods/)
  }
  assert.equal(mounted.length, 0)
})

test('omitted kind defaults to exact for mounting and dispatch', async () => {
  const { registry, mounted, removed } = harness()
  const definition = route(undefined, ['GET'], () => 'default-kind response')
  delete definition.kind
  const close = registry.register(TERMINAL, [definition])
  assert.equal(Object.hasOwn(definition, 'kind'), false)
  assert.equal(mounted[0].kind, 'exact')
  assert.equal(await mounted[0].handler({}, {}), 'default-kind response')
  close()
  assert.deepEqual(removed, [mounted[0]])
  await assert.rejects(mounted[0].handler({}, {}), /disposed/)
})

test('conflicts validate the whole batch, while disjoint verbs coexist and release independently', () => {
  const { registry, mounted, removed } = harness()
  const get = registry.register(TERMINAL, [route()])
  assert.throws(() => registry.register(TERMINAL, [route('/ssh-remote/terminal/new'), route()]), /Duplicate/)
  assert.equal(mounted.length, 1)
  assert.throws(() => registry.register(TERMINAL, [route('/ssh-remote/terminal/new'), route('/ssh-remote/terminal/new')]), /Duplicate/)
  assert.equal(mounted.length, 1)
  const post = registry.register(TERMINAL, [route(undefined, ['POST'])])
  get()
  get()
  assert.deepEqual(removed, [mounted[0]])
  const replacement = registry.register(TERMINAL, [route()])
  assert.throws(() => registry.register(TERMINAL, [route(undefined, ['POST'])]), /Duplicate/)
  post()
  replacement()
})

test('partial mount failure rolls back in reverse order and releases the entire batch', async () => {
  const mounted = [], removed = []
  const failure = new Error('carrier failed')
  let fail = true
  const { registry } = harness({ mount(definition) {
    if (definition.path.endsWith('/third') && fail) throw failure
    mounted.push(definition)
    return () => removed.push(definition.path)
  } })
  const definitions = ['first', 'second', 'third'].map((name) => route(`/ssh-remote/terminal/${name}`))
  assert.throws(() => registry.register(TERMINAL, definitions), (error) => error === failure)
  assert.deepEqual(removed, ['/ssh-remote/terminal/second', '/ssh-remote/terminal/first'])
  await assert.rejects(mounted[0].handler({}, {}), /disposed/)
  fail = false
  registry.register(TERMINAL, definitions)
  registry.dispose()
  assert.equal(removed.length, 5)
})

test('a mount must synchronously return a disposer and prior mounts are rolled back', () => {
  let calls = 0, cleaned = 0
  const { registry } = harness({ mount() { return ++calls === 2 ? undefined : () => cleaned++ } })
  const definitions = [route(), route('/ssh-remote/terminal/open')]
  assert.throws(() => registry.register(TERMINAL, definitions), /synchronously/)
  assert.equal(cleaned, 1)
  registry.register(TERMINAL, definitions)
  registry.dispose()
  assert.equal(cleaned, 3)
})

test('readiness gates feature invocation and preserves handler results and errors', async () => {
  const ready = deferred()
  let calls = 0
  const { registry, mounted } = harness({ ready: ready.promise })
  const failure = new Error('feature failure')
  registry.register(TERMINAL, [route(undefined, ['GET'], () => { calls++; return 42 }),
    route('/ssh-remote/terminal/error', ['GET'], () => { throw failure })])
  const pending = mounted[0].handler({}, {})
  await Promise.resolve()
  assert.equal(calls, 0)
  ready.resolve()
  assert.equal(await pending, 42)
  assert.equal(calls, 1)
  await assert.rejects(mounted[1].handler({}, {}), (error) => error === failure)
})

test('readiness rejection never invokes the feature', async () => {
  const ready = deferred()
  const { registry, mounted } = harness({ ready: ready.promise })
  registry.register(TERMINAL, [route(undefined, ['GET'], () => assert.fail('not ready'))])
  const pending = mounted[0].handler({}, {})
  const failure = new Error('startup failed')
  ready.reject(failure)
  await assert.rejects(pending, (error) => error === failure)
  registry.dispose()
})

test('feature disposal blocks queued and retained handlers without affecting another feature', async () => {
  const ready = deferred()
  const { registry, mounted, removed } = harness({ ready: ready.promise })
  const close = registry.register(TERMINAL, [route(undefined, ['GET'], () => assert.fail('disposed feature'))])
  registry.register(FILES, [route('/ssh-remote/files/read', ['GET'], () => 'files')])
  const queued = mounted[0].handler({}, {})
  close()
  await assert.rejects(mounted[0].handler({}, {}), /disposed/)
  ready.resolve()
  await assert.rejects(queued, /disposed/)
  assert.equal(await mounted[1].handler({}, {}), 'files')
  registry.dispose()
  registry.dispose()
  close()
  assert.equal(removed.length, 2)
  assert.throws(() => registry.register(TERMINAL, [route()]), /disposed/)
  await assert.rejects(mounted[1].handler({}, {}), /disposed/)
})

test('cleanup errors do not prevent other unmounts or leak reservations', () => {
  const removed = []
  const { registry } = harness({ mount(definition) { return () => {
    removed.push(definition.path)
    if (definition.path.endsWith('/read')) throw new Error('cleanup failed')
  } } })
  const close = registry.register(TERMINAL, [route(), route('/ssh-remote/terminal/open')])
  assert.throws(close, AggregateError)
  close()
  assert.equal(removed.length, 2)
  registry.register(TERMINAL, [route()])
  registry.register(FILES, [route('/ssh-remote/files/read')])
  assert.throws(() => registry.dispose(), AggregateError)
  assert.equal(removed.length, 4)
  registry.dispose()
  assert.throws(() => registry.register(TERMINAL, [route()]), /disposed/)
})

test('batch reservations prevent reentrant conflicts during mount', () => {
  let registry, mounts = 0
  registry = createRouteRegistry({ mount() {
    mounts++
    assert.throws(() => registry.register(TERMINAL, [route('/ssh-remote/terminal/open')]), /Duplicate/)
    return () => {}
  } })
  registry.register(TERMINAL, [route(), route('/ssh-remote/terminal/open')])
  assert.equal(mounts, 2)
  registry.dispose()
})

test('registry disposal during mount also releases the returned mount resource', async () => {
  let registry, captured, cleaned = 0
  registry = createRouteRegistry({ mount(definition) {
    captured = definition
    registry.dispose()
    return () => cleaned++
  } })
  assert.throws(() => registry.register(TERMINAL, [route()]), /disposed/)
  assert.equal(cleaned, 1)
  await assert.rejects(captured.handler({}, {}), /disposed/)
  registry.dispose()
  assert.equal(cleaned, 1)
})
