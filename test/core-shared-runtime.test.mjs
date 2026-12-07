import test from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { readFile, stat as nodeStat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { createSharedRuntime } from '../packages/host-core/shared-runtime.js'
import { createSandbox, installEnv } from '../scripts/sandbox-env.mjs'

const home = resolve('fake-core-home')
function deferred() { let resolve; const promise = new Promise((yes) => { resolve = yes }); return { promise, resolve } }
function harness(overrides = {}) {
  const events = overrides.events || [], options = {}, resources = {}
  const factories = {}
  for (const key of ['store', 'ssh', 'target', 'remote', 'jobs']) {
    factories[key] = (input) => {
      options[key] = input
      events.push(`create:${key}`)
      const value = key === 'store' ? {
        root: join(input.dshHome, 'ssh-remote'), secretStore: {}, settings: { defaultHostId: 'h1' },
        hosts: [{ id: 'h1', kind: 'ssh', name: 'host', host: 'fake.test', username: 'tester', port: 22, defaultPath: '~' }],
        workspaces: [],
        host(id) { return this.hosts.find((host) => host.id === id) || null },
        async removeHost(id) { this.hosts = this.hosts.filter((host) => host.id !== id); return [] },
        load() { events.push('load'); return overrides.load?.() }
      } : key === 'ssh' ? {
        async client(host) { events.push('ssh:client'); return overrides.client?.(host) ?? null },
        async shellPty(host, options) {
          events.push('ssh:shellPty')
          if (overrides.shellPty) return overrides.shellPty(host, options, events)
          throw Object.assign(new Error('no test PTY configured'), { code: 'terminal-offline' })
        },
        dispose() { events.push(`dispose:${key}`); return overrides.dispose?.[key]?.() }
      } : key === 'target' ? {
        // The files adapter validates this surface at construction (§18.8), so the
        // fake pool has to carry the same seams as the real TargetPool.
        kind: () => 'ssh',
        async exec() { return { code: 0, stdout: '', stderr: '' } },
        async run() { return { code: 0, stdout: '', stderr: '' } },
        async listDirs() { return [] },
        async readFile() { return { text: '', truncated: false, binary: false } },
        async writeFile() {},
        dispose() { events.push(`dispose:${key}`); return overrides.dispose?.[key]?.() }
      } : key === 'remote' ? {
        // Same reason: `createFilesAccess` requires the path-resolution seams.
        async hostHome(host) { return String(host?.defaultPath || '~') },
        async resolveRemotePath(host, input) { return String(input || host?.defaultPath || '~') },
        dispose() { events.push(`dispose:${key}`); return overrides.dispose?.[key]?.() }
      } : { dispose() { events.push(`dispose:${key}`); return overrides.dispose?.[key]?.() } }
      resources[key] = value
      if (key === 'store') resources.originalRemoveHost = value.removeHost
      if (overrides.fail === key) throw overrides.failure
      return value
    }
  }
  return { events, options, resources, factories, create: (extra = {}) => createSharedRuntime({ dshHome: home, factories, ...extra }) }
}

test('explicit absolute home required before factory access', () => {
  for (const dshHome of [undefined, null, '', ' ', 'relative']) {
    assert.throws(() => createSharedRuntime({ dshHome, factories: { store() { assert.fail('factory') } } }), /absolute/)
  }
})

test('constructs one shared graph synchronously, loads later, and exposes only state', async () => {
  const h = harness()
  let changed
  const runtime = h.create({ secretWrites: false, onRouteChanged: (host) => { changed = host } })
  assert.deepEqual(h.events, ['create:store', 'create:ssh', 'create:target', 'create:remote', 'create:jobs'])
  assert.equal(h.options.store.secretWrites, false)
  assert.equal(h.options.ssh.secrets, h.resources.store.secretStore)
  assert.equal(h.options.ssh.knownHostsPath, join(home, 'ssh-remote', 'known_hosts.json'))
  assert.equal(h.options.target.sshPool, h.resources.ssh)
  assert.equal(h.options.remote.pool, h.resources.target)
  assert.equal(h.options.remote.store, h.resources.store)
  assert.equal(h.options.remote.dshHome, home)
  assert.equal(h.options.ssh.resolveDevice('h1'), h.resources.store.hosts[0])
  h.options.ssh.onRouteChanged('changed')
  assert.equal(changed, 'changed')
  // §18 decision 1: `jobs` is core infrastructure and now leaves the runtime so
  // the entry can register `/ssh-remote/jobs`; it is still private to core (the
  // facade does not re-export it), so no feature package can reach it.
  assert.deepEqual(Object.keys(runtime).sort(), ['dispose', 'files', 'jobs', 'ready', 'state', 'terminal'])
  assert.equal(runtime.jobs, h.resources.jobs)
  assert.deepEqual(Object.keys(runtime.terminal).sort(), ['dispose', 'onHostRemoved', 'openPty', 'resolveContext'])
  // §18.5: the adapter is the 13 frozen methods plus its own disposer.
  assert.deepEqual(Object.keys(runtime.files).sort(), [
    'chmod', 'dispose', 'listDirectory', 'localScratchRoot', 'makeDirectory', 'moveIntoPlace',
    'openReadStream', 'openWriteStream', 'readBytes', 'readText', 'redactError', 'stat', 'unlink', 'writeBytes'
  ])
  assert.ok(Object.isFrozen(runtime.files))
  assert.notEqual(runtime.terminal, h.resources.store)
  assert.notEqual(runtime.terminal, h.resources.ssh)
  assert.notEqual(runtime.files, h.resources.store)
  assert.notEqual(runtime.files, h.resources.ssh)
  assert.notEqual(runtime.files, h.resources.target)
  assert.notEqual(runtime.files, h.resources.remote)
  await runtime.ready
  assert.equal(await runtime.state.getSettings(), h.resources.store.settings)
  assert.equal(await runtime.state.listHosts(), h.resources.store.hosts)
  assert.equal(await runtime.state.getHost('h1'), h.resources.store.hosts[0])
  await runtime.dispose()
  assert.deepEqual(h.events.slice(-3), ['dispose:jobs', 'dispose:remote', 'dispose:target'])
  assert.throws(() => h.options.ssh.resolveDevice('h1'), /disposed/)
  assert.throws(() => h.options.ssh.onRouteChanged('late'), /disposed/)
  assert.throws(() => h.options.ssh.saveKnownHosts({}), /disposed/)
  assert.equal(changed, 'changed')
})

test('private terminal capability shares SSH, publishes host removal and closes before TargetPool', async () => {
  const sandbox = createSandbox(), restore = installEnv(sandbox)
  const previousLegacy = process.env.ZCODE_HOME
  process.env.ZCODE_HOME = sandbox.home
  const events = []
  let raw
  try {
    sandbox.assertIsolated()
    const h = harness({ events, shellPty(host, options) {
      events.push(`open:${host.id}:${options.cwd}`)
      const stream = new EventEmitter()
      stream.write = () => true
      raw = { stream, setWindow() {}, close() { events.push('pty:close'); stream.emit('close') } }
      return raw
    } })
    const runtime = h.create({ dshHome: sandbox.dshHome, secretWrites: false })
    const originalRemoveHost = h.resources.originalRemoveHost
    await runtime.ready
    assert.deepEqual(await runtime.terminal.resolveContext({ hostId: 'h1', cwd: '/srv/app' }), {
      hostId: 'h1', cwd: '/srv/app', title: 'host · app'
    })
    const removed = []
    runtime.terminal.onHostRemoved((hostId) => removed.push(hostId))
    const result = await runtime.terminal.openPty({ hostId: 'h1', cwd: '/srv/app', cols: 80, rows: 24, term: 'xterm-256color' })
    assert.equal(result.channel.stream.pipe, undefined)
    assert.ok(events.includes('ssh:client'))
    assert.ok(events.includes('ssh:shellPty'))
    await h.resources.store.removeHost('h1')
    assert.deepEqual(removed, ['h1'])
    assert.equal(events.includes('pty:close'), true)
    assert.equal(h.resources.store.host('h1'), null)
    await runtime.dispose()
    assert.ok(events.indexOf('pty:close') < h.events.indexOf('dispose:target'))
    assert.equal(h.resources.store.removeHost, originalRemoveHost)
  } finally {
    if (previousLegacy === undefined) delete process.env.ZCODE_HOME
    else process.env.ZCODE_HOME = previousLegacy
    restore(); sandbox.dispose()
  }
})

test('state waits for load and disposal waits for in-flight load before cleanup', async () => {
  const pending = deferred(), h = harness({ load: () => pending.promise })
  const runtime = h.create()
  let returned = false
  const read = runtime.state.getSettings().then(() => { returned = true })
  await Promise.resolve()
  assert.equal(returned, false)
  const disposal = runtime.dispose()
  assert.equal(runtime.dispose(), disposal)
  assert.equal(h.events.some((event) => event.startsWith('dispose:')), false)
  pending.resolve()
  await assert.rejects(read, /disposed/)
  await disposal
  await assert.rejects(runtime.state.getHost('h1'), /disposed/)
})

test('immediate dispose skips deferred load and rejects public readiness', async () => {
  const h = harness(), runtime = h.create()
  await runtime.dispose()
  await assert.rejects(runtime.ready, /disposed/)
  assert.equal(h.events.includes('load'), false)
})

test('load rejection propagates to state but does not block cleanup', async () => {
  const failure = new Error('load failed'), h = harness({ load: () => Promise.reject(failure) })
  const runtime = h.create()
  await assert.rejects(runtime.ready, (error) => error === failure)
  await assert.rejects(runtime.state.listHosts(), (error) => error === failure)
  await runtime.dispose()
  assert.deepEqual(h.events.slice(-3), ['dispose:jobs', 'dispose:remote', 'dispose:target'])
})

test('construction failure rolls back all previous resources with SSH ownership', () => {
  for (const key of ['ssh', 'target', 'remote', 'jobs']) {
    const failure = new Error(key), h = harness({ fail: key, failure })
    assert.throws(() => h.create(), (error) => error === failure)
    const disposed = h.events.filter((event) => event.startsWith('dispose:'))
    assert.deepEqual(disposed, key === 'ssh' ? [] : key === 'target' ? ['dispose:ssh'] :
      key === 'remote' ? ['dispose:target'] : ['dispose:remote', 'dispose:target'])
    assert.equal(h.events.includes('load'), false)
  }
})

test('rollback preserves construction and cleanup errors', () => {
  const failure = new Error('construct'), cleanup = new Error('cleanup')
  const h = harness({ fail: 'jobs', failure, dispose: { remote() { throw cleanup } } })
  assert.throws(() => h.create(), (error) => {
    assert.deepEqual(error.errors, [failure, cleanup]); return true
  })
  assert.equal(h.events.at(-1), 'dispose:target')
})

test('cleanup aggregates failures and falls back to SSH on target rejection', async () => {
  const failures = [new Error('jobs'), new Error('remote'), new Error('target')]
  const h = harness({ dispose: { jobs() { throw failures[0] }, remote() { throw failures[1] }, target() { return Promise.reject(failures[2]) } } })
  const runtime = h.create()
  await runtime.ready
  const disposal = runtime.dispose()
  await assert.rejects(disposal, (error) => { assert.deepEqual(error.errors, failures); return true })
  assert.equal(runtime.dispose(), disposal)
  assert.deepEqual(h.events.slice(-4), ['dispose:jobs', 'dispose:remote', 'dispose:target', 'dispose:ssh'])
})

const leafErrors = (value) => value instanceof AggregateError ? value.errors.flatMap(leafErrors) : [value]

test('async construction rollback is serial, observable and internally handled', async () => {
  const pending = deferred(), failure = new Error('construct'), remoteError = new Error('remote'), targetError = new Error('target'), sshError = new Error('ssh')
  const unhandled = []
  const onUnhandled = (error) => unhandled.push(error)
  process.on('unhandledRejection', onUnhandled)
  try {
    const h = harness({ fail: 'jobs', failure, dispose: {
      remote: () => pending.promise.then(() => { throw remoteError }),
      target: () => Promise.reject(targetError), ssh: () => Promise.reject(sshError)
    } })
    let caught
    try { h.create() } catch (error) { caught = error }
    assert.ok(caught instanceof AggregateError)
    assert.deepEqual(caught.errors, [failure])
    assert.equal(Object.getOwnPropertyDescriptor(caught, 'rollback').writable, false)
    assert.equal(h.events.includes('dispose:target'), false)
    pending.resolve()
    // Delay observing rollback deliberately; its internal sink must handle it.
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(unhandled, [])
    await assert.rejects(caught.rollback, (error) => {
      assert.deepEqual(leafErrors(error), [failure, remoteError, targetError, sshError]); return true
    })
    assert.deepEqual(h.events.slice(-3), ['dispose:remote', 'dispose:target', 'dispose:ssh'])
  } finally { process.off('unhandledRejection', onUnhandled) }
})

test('async successful rollback still rejects with original construction error', async () => {
  const failure = new Error('construct')
  const h = harness({ fail: 'jobs', failure, dispose: { remote: () => Promise.resolve() } })
  let caught
  try { h.create() } catch (error) { caught = error }
  await assert.rejects(caught.rollback, (error) => { assert.deepEqual(leafErrors(error), [failure]); return true })
})

test('normal disposal retains target and asynchronous SSH fallback errors', async () => {
  const targetError = new Error('target'), sshError = new Error('ssh')
  const h = harness({ dispose: { target: () => Promise.reject(targetError), ssh: () => Promise.reject(sshError) } })
  const runtime = h.create()
  await runtime.ready
  await assert.rejects(runtime.dispose(), (error) => {
    assert.deepEqual(leafErrors(error), [targetError, sshError]); return true
  })
})

test('known-host callback waits for readiness and is fenced on disposal', async () => {
  const sandbox = createSandbox(), pending = deferred()
  const restore = installEnv(sandbox)
  try {
    sandbox.assertIsolated()
    const h = harness({ load: () => pending.promise })
    const runtime = h.create({ dshHome: sandbox.dshHome })
    const write = h.options.ssh.saveKnownHosts({ host: 'key' })
    const disposal = runtime.dispose()
    pending.resolve()
    await assert.rejects(write, /disposed/)
    await disposal
    assert.equal(existsSync(h.options.ssh.knownHostsPath), false)
  } finally { restore(); sandbox.dispose() }
})

test('known-host callback persists through the shared store path before disposal', async () => {
  const sandbox = createSandbox(), restore = installEnv(sandbox)
  try {
    sandbox.assertIsolated()
    const h = harness(), runtime = h.create({ dshHome: sandbox.dshHome })
    await h.options.ssh.saveKnownHosts({ sample: 'key' })
    assert.deepEqual(JSON.parse(await readFile(h.options.ssh.knownHostsPath, 'utf8')), { sample: 'key' })
    await runtime.dispose()
  } finally { restore(); sandbox.dispose() }
})

test('real default factories smoke only inside fully isolated temporary home', async () => {
  const sandbox = createSandbox(), restore = installEnv(sandbox)
  const previousLegacy = process.env.ZCODE_HOME
  // RemoteStore also consults this legacy override; explicitly fence it.
  process.env.ZCODE_HOME = sandbox.home
  let runtime
  try {
    sandbox.assertIsolated()
    runtime = createSharedRuntime({ dshHome: sandbox.dshHome, secretWrites: false })
    await runtime.ready
    assert.deepEqual(await runtime.state.listHosts(), [])
    assert.equal(await runtime.state.getHost('missing'), null)
    assert.equal(typeof (await runtime.state.getSettings()).defaultHostId, 'string')
    assert.ok(existsSync(join(sandbox.dshHome, 'ssh-remote', 'state.json')))
    assert.equal(JSON.parse(await readFile(join(sandbox.dshHome, 'ssh-remote', 'state.json'), 'utf8')).hosts.length, 0)
    await runtime.dispose()
  } finally {
    if (runtime) await runtime.dispose()
    if (previousLegacy === undefined) delete process.env.ZCODE_HOME
    else process.env.ZCODE_HOME = previousLegacy
    restore(); sandbox.dispose()
  }
})

test('wired files adapter creates the real scratch root and closes with the runtime', async () => {
  const sandbox = createSandbox(), restore = installEnv(sandbox)
  const previousLegacy = process.env.ZCODE_HOME
  // RemoteStore also consults this legacy override; explicitly fence it.
  process.env.ZCODE_HOME = sandbox.home
  try {
    sandbox.assertIsolated()
    const runtime = createSharedRuntime({ dshHome: sandbox.dshHome, secretWrites: false })
    await runtime.ready
    // §18.4: `<store.root>/edit`, created on demand, mode 0700 where the
    // filesystem carries POSIX modes.
    const root = await runtime.files.localScratchRoot()
    assert.equal(root, join(sandbox.dshHome, 'ssh-remote', 'edit'))
    const info = await nodeStat(root)
    assert.equal(info.isDirectory(), true)
    if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o700)
    await runtime.dispose()
    // §18.1: after runtime dispose every files call rejects instead of returning
    // an empty value, and the code identifies the closed file service.
    for (const call of [
      () => runtime.files.localScratchRoot(),
      () => runtime.files.stat({ hostId: 'missing', path: '~' })
    ]) {
      await assert.rejects(call(), (error) => error?.code === 'files-closed')
    }
    // `redactError` stays synchronous (§18.1), so its closure gate throws.
    assert.throws(() => runtime.files.redactError(new Error('late')), (error) => error?.code === 'files-closed')
  } finally {
    if (previousLegacy === undefined) delete process.env.ZCODE_HOME
    else process.env.ZCODE_HOME = previousLegacy
    restore(); sandbox.dispose()
  }
})
