import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createCarrierMount } from '../packages/host-core/route-carriers.js'

test('core carrier imports the neutral adapter without loading the legacy aggregator', async () => {
  const source = await readFile(resolve(dirname(fileURLToPath(import.meta.url)), '../packages/host-core/route-carriers.js'), 'utf8')
  assert.match(source, /from ['"]\.\/vendor\/connection-route\.js['"]/)
  assert.doesNotMatch(source, /from ['"]\.\.\/\.\.\/lib\/routes\.js['"]|from ['"]\.\.\/\.\.\/lib\/routes\/support\.js['"]/)
})

test('connection adapter depends only on the neutral HTTP constants module', async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const adapter = await readFile(resolve(root, 'lib/connection-route.js'), 'utf8')
  assert.ok(adapter.includes("from './http-constants.js'"))
  assert.doesNotMatch(adapter, /from ['"]\.\/routes(?:\/|\.js)|from ['"]\.\/.*(?:hosts|workspaces|files|terminal|forwards)/)
})

const definition = (path = '/ssh-remote/terminal/read', methods = ['GET']) => ({
  kind: 'exact', path, methods, handler: (req, res) => res.end(`${req.method} ${req.url}`)
})
function carrier({ failAt = 0, failure = new Error('register failed'), cleanupError, invalidResult = false } = {}) {
  const mounted = [], removed = []
  const object = { register(route) {
    assert.equal(this, object)
    mounted.push(route)
    if (mounted.length === failAt) throw failure
    if (invalidResult) return undefined
    return () => { removed.push(route); if (cleanupError) throw cleanupError }
  } }
  return { object, connection: { fetch: object }, mounted, removed, failure }
}
const leaves = (error) => error instanceof AggregateError ? error.errors.flatMap(leaves) : [error]

for (const mode of ['web', 'connection', 'both']) {
  test(`${mode} mode mounts and cleans only attached carriers`, async () => {
    const hub = createCarrierMount(), web = carrier(), desktop = carrier()
    if (mode !== 'connection') hub.attachWebServer(web.object)
    if (mode !== 'web') hub.attachConnection(desktop.connection)
    const source = definition(undefined, ['GET', 'POST']), close = hub.mount(source)
    source.methods.push('DELETE')
    if (mode !== 'connection') {
      assert.equal(web.mounted[0].kind, 'exact')
      assert.equal(web.mounted[0].path, '/ssh-remote/terminal/read')
      assert.deepEqual(web.mounted[0].methods, ['GET', 'POST'])
    }
    if (mode !== 'web') {
      assert.equal(desktop.mounted[0].path, '/api/ssh-remote/terminal/read')
      assert.deepEqual(desktop.mounted[0].methods, ['GET', 'POST'])
      const response = await desktop.mounted[0].fetch(new Request('http://localhost/api/ssh-remote/terminal/read?cursor=1'))
      assert.equal(await response.text(), 'GET /ssh-remote/terminal/read?cursor=1')
    }
    close(); close(); hub.dispose(); hub.dispose()
    assert.equal(web.removed.length, mode === 'connection' ? 0 : 1)
    assert.equal(desktop.removed.length, mode === 'web' ? 0 : 1)
  })
}

test('zero carriers and invalid attachments fail explicitly without registrations', () => {
  const hub = createCarrierMount()
  assert.throws(() => hub.mount(definition()), /No carrier/)
  for (const value of [null, {}, { register: 1 }]) assert.throws(() => hub.attachWebServer(value), TypeError)
  for (const value of [null, {}, { fetch: { register: null } }]) assert.throws(() => hub.attachConnection(value), TypeError)
  hub.dispose()
})

test('late attach replays active routes; detach preserves other carrier and allows reattach', async () => {
  const hub = createCarrierMount(), web = carrier(), desktop = carrier(), replacement = carrier()
  const detachWeb = hub.attachWebServer(web.object)
  const closeOne = hub.mount(definition()), closeTwo = hub.mount(definition('/ssh-remote/files/read'))
  const detachDesktop = hub.attachConnection(desktop.connection)
  assert.equal(desktop.mounted.length, 2)
  detachWeb(); detachWeb()
  assert.equal(web.removed.length, 2)
  assert.equal(desktop.removed.length, 0)
  await assert.rejects(web.mounted[0].handler({}, {}), /disposed/)
  const response = await desktop.mounted[0].fetch(new Request('http://localhost/api/ssh-remote/terminal/read'))
  assert.equal(response.status, 200)
  closeOne()
  assert.equal(desktop.removed.length, 1)
  hub.attachWebServer(replacement.object)
  assert.deepEqual(replacement.mounted.map((route) => route.path), ['/ssh-remote/files/read'])
  detachDesktop(); closeTwo(); hub.dispose()
  assert.equal(replacement.removed.length, 1)
})

test('mount failure rolls back only new route across existing carriers', async () => {
  const hub = createCarrierMount(), web = carrier(), desktop = carrier({ failAt: 2 })
  hub.attachWebServer(web.object); hub.attachConnection(desktop.connection)
  hub.mount(definition())
  assert.throws(() => hub.mount(definition('/ssh-remote/files/read')), (error) => error === desktop.failure)
  assert.deepEqual(web.removed, [web.mounted[1]])
  assert.equal(desktop.removed.length, 0)
  await assert.rejects(web.mounted[1].handler({}, {}), /disposed/)
  hub.dispose()
  assert.equal(web.removed.length, 2)
  assert.equal(desktop.removed.length, 1)
})

test('late attach failure reverses only new carrier mounts and leaves routes intact', async () => {
  const hub = createCarrierMount(), web = carrier(), desktop = carrier({ failAt: 3 }), replacement = carrier()
  hub.attachWebServer(web.object)
  for (const name of ['one', 'two', 'three']) hub.mount(definition(`/ssh-remote/terminal/${name}`))
  assert.throws(() => hub.attachConnection(desktop.connection), (error) => error === desktop.failure)
  assert.deepEqual(desktop.removed, [desktop.mounted[1], desktop.mounted[0]])
  assert.equal(web.removed.length, 0)
  await assert.rejects(desktop.mounted[0].fetch(new Request('http://localhost/api/ssh-remote/terminal/one')), /disposed/)
  hub.attachConnection(replacement.connection)
  assert.equal(replacement.mounted.length, 3)
  hub.dispose()
})

test('rollback and cleanup errors preserve all original causes and remain idempotent', () => {
  const cleanup = new Error('cleanup'), failure = new Error('register')
  const hub = createCarrierMount(), web = carrier({ cleanupError: cleanup }), desktop = carrier({ failAt: 1, failure })
  hub.attachWebServer(web.object); hub.attachConnection(desktop.connection)
  assert.throws(() => hub.mount(definition()), (error) => { assert.deepEqual(leaves(error), [failure, cleanup]); return true })
  hub.dispose()
  const second = createCarrierMount(), a = carrier({ cleanupError: cleanup }), bError = new Error('desktop cleanup'), b = carrier({ cleanupError: bError })
  second.attachWebServer(a.object); second.attachConnection(b.connection); const close = second.mount(definition())
  assert.throws(() => second.dispose(), (error) => { assert.deepEqual(leaves(error), [bError, cleanup]); return true })
  second.dispose(); close()
  assert.equal(a.removed.length, 1); assert.equal(b.removed.length, 1)
})

test('hub closure invalidates retained handlers and every mutation; old disposers remain safe', async () => {
  const hub = createCarrierMount(), web = carrier(), desktop = carrier()
  const detach = hub.attachWebServer(web.object)
  const close = hub.mount(definition())
  hub.dispose()
  await assert.rejects(web.mounted[0].handler({}, {}), /disposed/)
  assert.throws(() => hub.mount(definition()), /disposed/)
  assert.throws(() => hub.attachWebServer(web.object), /disposed/)
  assert.throws(() => hub.attachConnection(desktop.connection), /disposed/)
  close(); detach(); hub.dispose()
})

test('validation, duplicates and reentrant mutations cause no extra registrations', () => {
  const hub = createCarrierMount(), web = carrier()
  hub.attachWebServer(web.object)
  for (const route of [null, { ...definition(), kind: 'prefix' }, { ...definition(), handler: null },
    definition('/outside'), definition('/ssh-remote/terminal/../files'), definition('/ssh-remote/terminal/read?x=1'),
    definition(undefined, []), definition(undefined, ['get']), definition(undefined, ['GET', 'GET'])]) assert.throws(() => hub.mount(route), TypeError)
  assert.equal(web.mounted.length, 0)
  hub.mount(definition())
  assert.throws(() => hub.mount(definition()), /Duplicate/)
  hub.mount(definition(undefined, ['POST']))
  assert.throws(() => hub.attachWebServer(web.object), /already attached/)
  assert.equal(web.mounted.length, 2)
  hub.dispose()
  const other = createCarrierMount()
  other.attachWebServer({ register() { other.dispose() } })
  assert.throws(() => other.mount(definition()), /in progress/)
  other.dispose()
})

test('late attach rollback retains errors and permits a replacement carrier', () => {
  const hub = createCarrierMount(), web = carrier(), cleanupError = new Error('late cleanup')
  hub.attachWebServer(web.object)
  hub.mount(definition()); hub.mount(definition('/ssh-remote/files/read'))
  const late = carrier({ failAt: 2, cleanupError })
  assert.throws(() => hub.attachConnection(late.connection), (error) => {
    assert.deepEqual(leaves(error), [late.failure, cleanupError]); return true
  })
  assert.equal(web.removed.length, 0)
  const replacement = carrier()
  hub.attachConnection(replacement.connection)
  assert.equal(replacement.mounted.length, 2)
  hub.dispose()
})

test('invalid carrier disposer rolls back previous mounts for route', () => {
  const hub = createCarrierMount(), web = carrier(), bad = carrier({ invalidResult: true })
  hub.attachWebServer(web.object); hub.attachConnection(bad.connection)
  assert.throws(() => hub.mount(definition()), /synchronous disposer/)
  assert.equal(web.removed.length, 1)
  hub.dispose()
})
