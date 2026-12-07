import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createSandbox, installEnv } from '../scripts/sandbox-env.mjs'

let generation = 0
async function entry(desktop) {
  const descriptor = Object.getOwnPropertyDescriptor(process.versions, 'electron')
  try {
    if (desktop) Object.defineProperty(process.versions, 'electron', { configurable: true, value: 'test-runtime-signal' })
    else delete process.versions.electron
    return await import(`../packages/host-core/index.js?mode=${desktop}&generation=${generation++}`)
  } finally {
    if (descriptor) Object.defineProperty(process.versions, 'electron', descriptor)
    else delete process.versions.electron
  }
}
async function isolated(callback) {
  const sandbox = createSandbox(), restore = installEnv(sandbox), legacy = process.env.ZCODE_HOME
  process.env.ZCODE_HOME = sandbox.home
  try { sandbox.assertIsolated(); await callback(sandbox) } finally {
    if (legacy === undefined) delete process.env.ZCODE_HOME
    else process.env.ZCODE_HOME = legacy
    restore(); sandbox.dispose()
  }
}
function context({ desktop = false, provideFailure, effectFailureAt, injectFailure } = {}) {
  const effects = [], events = [], child = {}, mounted = [], removed = []
  let service
  const carrier = { register(route) { mounted.push(route); return () => removed.push(route) } }
  const ctx = {
    get: (key) => key === (desktop ? 'connection' : 'webServer') ? (desktop ? { fetch: carrier } : carrier) : undefined,
    effect(factory) {
      const index = effects.length
      events.push(`effect:${index}`)
      if (effectFailureAt === index) throw new Error('effect failed')
      const cleanup = factory()
      effects.push(async () => { events.push(`cleanup:${index}`); await cleanup() })
    },
    inject(keys, callback) {
      assert.deepEqual(keys, ['webServer'])
      if (injectFailure) throw injectFailure
      child.callback = callback
    },
    reflect: { provide(key, value) {
      assert.equal(key, '@looooong/dsh-ssh-core')
      service = value
      if (provideFailure) throw provideFailure
      events.push('provide')
      effects.push(async () => { events.push('release-service') })
    } }
  }
  return { ctx, effects, events, child, mounted, removed, get service() { return service },
    async unload() { for (const cleanup of [...effects].reverse()) await cleanup() } }
}

test('module selects exactly one required platform carrier and canonical identity', async () => {
  for (const desktop of [false, true]) {
    const module = await entry(desktop)
    assert.equal(module.name, '@looooong/dsh-ssh-core')
    assert.deepEqual(module.inject, [desktop ? 'connection' : 'webServer'])
    assert.equal(module.default.apply, module.apply)
  }
})

for (const desktop of [false, true]) {
  test(`${desktop ? 'Desktop' : 'Web'} entry publishes core-only state and cleans in reverse ownership order`, async () => isolated(async (sandbox) => {
    const module = await entry(desktop), h = context({ desktop })
    await module.apply(h.ctx)
    // §18.9 T1: the runtime builds the private files adapter and the entry passes
    // it through, so the capability is live even while `packages/files` stays
    // dormant (`files-contract-not-wired`).
    assert.deepEqual(h.service.capabilities, { terminal: true, files: true })
    assert.equal(typeof h.service.terminal.resolveContext, 'function')
    assert.equal(typeof h.service.terminal.openPty, 'function')
    assert.equal(typeof h.service.events.onHostRemoved, 'function')
    assert.equal(typeof h.service.files.listDirectory, 'function')
    assert.equal(typeof h.service.files.redactError, 'function')
    assert.ok(Object.isFrozen(h.service.terminal))
    assert.ok(Object.isFrozen(h.service.files))
    assert.ok(Object.isFrozen(h.service.events))
    assert.equal(await h.service.terminal.resolveContext({ hostId: 'missing' }), null)
    const off = h.service.events.onHostRemoved(() => {})
    assert.equal(typeof off, 'function')
    off()
    assert.deepEqual(await h.service.state.listHosts(), [])
    assert.equal(await h.service.state.getHost('missing'), null)
    // §18 decision 1: `/ssh-remote/jobs` is core infrastructure, so the entry
    // mounts exactly one route of its own before any feature package registers
    // anything. The Desktop connection carrier wraps definitions with
    // `connectionRoute()`, which prefixes `/api`; the Web carrier takes the path
    // verbatim.
    assert.equal(h.mounted.length, 1)
    assert.equal(h.mounted[0].path, `${desktop ? '/api' : ''}/ssh-remote/jobs`)
    assert.deepEqual(h.mounted[0].methods, ['GET'])
    assert.ok(existsSync(join(sandbox.dshHome, 'ssh-remote', 'state.json')))
    if (desktop) assert.equal(typeof h.child.callback, 'function')
    else assert.equal(h.child.callback, undefined)
    const route = { kind: 'exact', path: '/ssh-remote/terminal/test', methods: ['GET'], handler: (_req, res) => res.end('ok') }
    h.service.routes.register('@looooong/dsh-ssh-terminal', [route])
    // The feature route is added on top of core's own `/ssh-remote/jobs`.
    assert.equal(h.mounted.length, 2)
    await h.unload()
    assert.equal(h.removed.length, 2)
    assert.deepEqual(h.events.slice(-4), ['release-service', 'cleanup:2', 'cleanup:1', 'cleanup:0'])
    await assert.rejects(h.service.state.listHosts(), /disposed/)
    await assert.rejects(h.service.terminal.resolveContext({ hostId: 'missing' }), /disposed/)
    assert.throws(() => h.service.events.onHostRemoved(() => {}), /disposed/)
    assert.throws(() => h.service.routes.register('@looooong/dsh-ssh-terminal', [route]), /disposed/)
  }))
}

test('Desktop optional Web child can arrive late and detach independently', async () => isolated(async () => {
  const module = await entry(true), h = context({ desktop: true })
  await module.apply(h.ctx)
  await h.service.state.listHosts()
  const route = { kind: 'exact', path: '/ssh-remote/files/test', methods: ['GET'], handler: (_req, res) => res.end('ok') }
  h.service.routes.register('@looooong/dsh-ssh-files', [route])
  const secondary = [], removed = []
  const detach = h.child.callback({ get(key) { assert.equal(key, 'webServer'); return { register(value) { secondary.push(value); return () => removed.push(value) } } } })
  // Both live routes replay onto the late Web carrier: core's own `/ssh-remote/jobs`
  // plus the files route registered above.
  assert.equal(secondary.length, 2)
  detach()
  assert.equal(removed.length, 2)
  assert.equal(h.removed.length, 0)
  await h.unload()
  assert.equal(h.removed.length, 2)
}))

test('invalid context and required service fail before state load', async () => isolated(async (sandbox) => {
  const module = await entry(false)
  for (const ctx of [null, {}, { effect() {}, get() {}, reflect: { provide() {} } }]) {
    await assert.rejects(module.apply(ctx), TypeError)
  }
  assert.equal(existsSync(join(sandbox.dshHome, 'ssh-remote', 'state.json')), false)
}))

test('synchronous setup failures roll back runtime and leave registered effects idempotent', async () => isolated(async (sandbox) => {
  const module = await entry(false), failure = new Error('provide failed'), h = context({ provideFailure: failure })
  await assert.rejects(module.apply(h.ctx), (error) => error === failure)
  await assert.rejects(h.service.state.listHosts(), /disposed/)
  await h.unload()
  assert.equal(existsSync(join(sandbox.dshHome, 'ssh-remote', 'state.json')), false)
  for (const effectFailureAt of [0, 1, 2]) {
    const broken = context({ effectFailureAt })
    await assert.rejects(module.apply(broken.ctx), /effect failed/)
    await broken.unload()
  }
}))

test('optional child setup failure rolls back before publishing service', async () => isolated(async () => {
  const module = await entry(true), failure = new Error('child failed'), h = context({ desktop: true, injectFailure: failure })
  await assert.rejects(module.apply(h.ctx), (error) => error === failure)
  assert.equal(h.service, undefined)
  await h.unload()
}))

test('unset DSH_HOME uses isolated home .dsh legacy policy', async () => isolated(async (sandbox) => {
  delete process.env.DSH_HOME
  const module = await entry(false), h = context()
  await module.apply(h.ctx)
  await h.service.state.listHosts()
  assert.ok(existsSync(join(sandbox.home, '.dsh', 'ssh-remote', 'state.json')))
  await h.unload()
}))
