import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createTerminalAccess } from '../packages/host-core/terminal-access.js'
import { createSandbox, installEnv } from '../scripts/sandbox-env.mjs'

const KEY = 'xterm-256color'
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
async function isolated(run) {
  const sandbox = createSandbox(), restore = installEnv(sandbox), previous = process.env.ZCODE_HOME
  process.env.ZCODE_HOME = sandbox.home
  try { sandbox.assertIsolated(); await run(sandbox) } finally {
    if (previous === undefined) delete process.env.ZCODE_HOME
    else process.env.ZCODE_HOME = previous
    restore(); sandbox.dispose()
  }
}
function fixture(options = {}) {
  const h1 = { id: 'h1', kind: 'ssh', name: 'build host', host: 'secret.example', username: 'private-user', port: 2200,
    defaultPath: '/home/private-user', auth: { password: 'credential' }, routes: [{ secret: 'route' }] }
  const h2 = { id: 'h2', kind: 'docker', name: 'container', host: 'local', defaultPath: '/work' }
  const hosts = new Map([[h1.id, h1], [h2.id, h2]])
  const workspaces = [{ id: 'w1', hostId: 'h1', remotePath: '/srv/app', name: 'Project' }]
  const store = {
    workspaces,
    host: (id) => hosts.get(id) || null,
    async removeHost(id) {
      if (options.removeHost) await options.removeHost(id, hosts)
      else hosts.delete(id)
      return []
    }
  }
  const calls = { clients: [], ptys: [], closed: [], listeners: [] }
  const ssh = {
    async client(host) {
      calls.clients.push(host)
      return { setNoDelay: (value) => calls.clients.push(value) }
    },
    async shellPty(host, args) {
      calls.ptys.push({ host, args })
      if (options.shellPty) return options.shellPty(host, args, calls)
      return makeRaw(calls)
    }
  }
  let runtimeClosed = false
  const access = createTerminalAccess({ store, ssh, ready: options.ready || Promise.resolve(),
    isRuntimeClosed: () => runtimeClosed, log: (...args) => options.log?.(...args) })
  return { access, store, hosts, workspaces, ssh, calls, h1, h2,
    closeRuntime() { runtimeClosed = true } }
}
function makeRaw(calls) {
  const stream = new EventEmitter()
  stream.writes = []
  stream.write = (data) => { stream.writes.push(data); return true }
  const raw = {
    stream,
    windows: [],
    setWindow(cols, rows) { this.windows.push([cols, rows]) },
    close() { calls.closed.push(raw); stream.emit('close') }
  }
  calls.ptys.at(-1).raw = raw
  return raw
}

for (const name of ['resolveContext', 'openPty', 'onHostRemoved', 'dispose']) {
  test(`private adapter exposes only ${name} as part of its frozen API`, async () => isolated(async () => {
    const f = fixture()
    assert.deepEqual(Object.keys(f.access).sort(), ['dispose', 'onHostRemoved', 'openPty', 'resolveContext'])
    assert.ok(Object.isFrozen(f.access))
    assert.equal(typeof f.access[name], 'function')
    await f.access.dispose()
  }))
}

test('context resolves defaults/title internally and returns only frozen safe fields', async () => isolated(async () => {
  const f = fixture()
  const project = await f.access.resolveContext({ hostId: 'h1', cwd: '/srv/app' })
  assert.deepEqual(project, { hostId: 'h1', cwd: '/srv/app', title: 'Project · build host' })
  assert.ok(Object.isFrozen(project))
  assert.deepEqual(Object.keys(project).sort(), ['cwd', 'hostId', 'title'])
  assert.deepEqual(await f.access.resolveContext({ hostId: 'h1' }), {
    hostId: 'h1', cwd: '/home/private-user', title: 'build host · private-user'
  })
  assert.deepEqual(await f.access.resolveContext({ hostId: 'h1', cwd: '/' }), {
    hostId: 'h1', cwd: '/', title: 'build host · /'
  })
  assert.equal(await f.access.resolveContext({ hostId: 'missing' }), null)
  assert.equal(await f.access.resolveContext({ hostId: 'h2' }), null)
  assert.equal('auth' in project, false)
  assert.equal('host' in project, false)
  assert.equal('defaultPath' in project, false)
  assert.equal('routes' in project, false)
  await f.access.dispose()
}))

test('resolveContext validates identifiers and cwd without exposing host records', async () => isolated(async () => {
  const f = fixture()
  await assert.rejects(f.access.resolveContext({ hostId: '' }), /hostId/)
  await assert.rejects(f.access.resolveContext({ hostId: 'h1', cwd: 1 }), /cwd/)
  await f.access.dispose()
}))

test('openPty validates bounded inputs before client access and refuses non-SSH targets', async () => isolated(async () => {
  const f = fixture()
  const base = { hostId: 'h1', cols: 80, rows: 24, term: KEY }
  for (const request of [
    { ...base, hostId: '' }, { ...base, cwd: 1 }, { ...base, cols: 0 }, { ...base, cols: 501 },
    { ...base, rows: 0 }, { ...base, rows: 301 }, { ...base, cols: 1.5 }, { ...base, term: 'xterm' }
  ]) assert.throws(() => f.access.openPty(request), TypeError)
  await assert.rejects(f.access.openPty({ ...base, hostId: 'h2' }), (error) => error.code === 'terminal-offline')
  await assert.rejects(f.access.openPty({ ...base, hostId: 'missing' }), (error) => error.code === 'terminal-offline')
  assert.equal(f.calls.clients.length, 0)
  assert.equal(f.calls.ptys.length, 0)
  await f.access.dispose()
}))

test('opens through the shared SSH pool, applies noDelay and returns only a restricted frozen lease', async () => isolated(async () => {
  const f = fixture()
  const opened = await f.access.openPty({ hostId: 'h1', cwd: '/srv/app', cols: 100, rows: 40, term: KEY })
  assert.deepEqual(opened.context, { hostId: 'h1', cwd: '/srv/app', title: 'Project · build host' })
  assert.ok(Object.isFrozen(opened))
  assert.ok(Object.isFrozen(opened.channel))
  assert.deepEqual(Object.keys(opened.channel).sort(), ['close', 'setWindow', 'stream'])
  assert.ok(Object.isFrozen(opened.channel.stream))
  assert.deepEqual(Object.keys(opened.channel.stream).sort(), ['listenerCount', 'off', 'on', 'removeListener', 'write'])
  assert.equal(opened.channel.where, undefined)
  assert.equal(opened.channel.raw, undefined)
  assert.equal(opened.channel.stream.pipe, undefined)
  assert.equal(f.calls.clients[0], f.h1)
  assert.equal(f.calls.clients[1], true)
  assert.deepEqual(f.calls.ptys[0].args, { cwd: '/srv/app', cols: 100, rows: 40, term: KEY })
  const sink = []
  opened.channel.stream.on('data', (chunk) => sink.push(chunk))
  f.calls.ptys[0].raw.stream.emit('data', Buffer.from('ok'))
  assert.equal(Buffer.concat(sink).toString(), 'ok')
  opened.channel.stream.write(Buffer.from('input'))
  assert.equal(f.calls.ptys[0].raw.stream.writes[0].toString(), 'input')
  opened.channel.setWindow(120, 45)
  assert.deepEqual(f.calls.ptys[0].raw.windows, [[120, 45]])
  opened.channel.close(); opened.channel.close()
  assert.equal(f.calls.closed.length, 1)
  await f.access.dispose()
}))

test('unknown stream event names and write payloads are rejected', async () => isolated(async () => {
  const f = fixture(), opened = await f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  assert.throws(() => opened.channel.stream.on('spawn', () => {}), TypeError)
  assert.throws(() => opened.channel.stream.write({}), TypeError)
  assert.throws(() => opened.channel.stream.listenerCount('data'), TypeError)
  await f.access.dispose()
}))

test('failed deletion after in-memory removal still closes leases and publishes while preserving rejection', async () => isolated(async () => {
  const failure = new Error('save failed')
  const f = fixture({ removeHost: async (id, hosts) => {
    hosts.delete(id)
    throw failure
  } })
  const opened = await f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  const events = []
  f.access.onHostRemoved((id) => events.push(id))
  await assert.rejects(f.store.removeHost('h1'), (error) => error === failure)
  assert.equal(f.calls.closed.length, 1)
  assert.deepEqual(events, ['h1'])
  assert.equal(await f.access.resolveContext({ hostId: 'h1' }), null)
  f.hosts.set('h1', { ...f.h1, name: 'recovered after failure' })
  assert.ok(await f.access.resolveContext({ hostId: 'h1' }))
  opened.channel.close()
  await f.access.dispose()
}))

test('a deleted SSH host ID can be resolved and opened again after a replacement record is added', async () => isolated(async () => {
  const f = fixture(), events = []
  f.access.onHostRemoved((id) => events.push(id))
  const first = await f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  await f.store.removeHost('h1')
  assert.deepEqual(events, ['h1'])
  assert.equal(await f.access.resolveContext({ hostId: 'h1' }), null)
  f.hosts.set('h1', { ...f.h1, name: 'restored host', defaultPath: '/restored' })
  assert.deepEqual(await f.access.resolveContext({ hostId: 'h1' }), {
    hostId: 'h1', cwd: '/restored', title: 'restored host · restored'
  })
  const second = await f.access.openPty({ hostId: 'h1', cols: 90, rows: 30, term: KEY })
  assert.notEqual(second.channel, first.channel)
  assert.equal(f.calls.ptys.length, 2)
  await f.access.dispose()
}))

test('deletion that swaps in a different record for the same ID closes the old lease and publishes', async () => isolated(async () => {
  const f = fixture({ removeHost: async (id, hosts) => {
    hosts.delete(id)
    hosts.set(id, { ...f.h1, name: 'replacement host' })
  } })
  const opened = await f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  const events = []
  f.access.onHostRemoved((id) => events.push(id))
  await f.store.removeHost('h1')
  assert.equal(f.calls.closed.length, 1)
  assert.deepEqual(events, ['h1'])
  assert.deepEqual(await f.access.resolveContext({ hostId: 'h1' }), {
    hostId: 'h1', cwd: '/home/private-user', title: 'replacement host · private-user'
  })
  const second = await f.access.openPty({ hostId: 'h1', cols: 90, rows: 30, term: KEY })
  assert.notEqual(second.channel, opened.channel)
  assert.equal(f.calls.ptys.length, 2)
  await f.access.dispose()
}))

test('removing a nonexistent host neither notifies nor tombstones its ID', async () => isolated(async () => {
  const f = fixture({ removeHost: async () => { throw new Error('store remove must not run') } }), events = []
  assert.deepEqual(events, [])
  assert.equal(await f.access.resolveContext({ hostId: 'future' }), null)
  f.hosts.set('future', { id: 'future', kind: 'ssh', name: 'future host', defaultPath: '~' })
  assert.deepEqual(await f.access.resolveContext({ hostId: 'future' }), {
    hostId: 'future', cwd: '~', title: 'future host · ~'
  })
  await f.access.dispose()
}))

test('successful deletion blocks new opens, closes existing leases and publishes only hostId', async () => isolated(async () => {
  const gate = deferred(), f = fixture({ removeHost: async (_id, hosts) => { await gate.promise; hosts.delete('h1') } })
  const opened = await f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  const events = []
  f.access.onHostRemoved((id) => events.push(id))
  const remove = f.store.removeHost('h1')
  await Promise.resolve()
  assert.equal(await f.access.resolveContext({ hostId: 'h1' }), null)
  assert.throws(() => f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY }), (error) => error.code === 'terminal-offline')
  assert.equal(f.calls.closed.length, 0)
  gate.resolve()
  await remove
  assert.equal(f.calls.closed.length, 1)
  assert.deepEqual(events, ['h1'])
  assert.equal(await f.access.resolveContext({ hostId: 'h1' }), null)
  await f.access.dispose()
}))

test('failed deletion does not publish and reopens the host gate', async () => isolated(async () => {
  const failure = new Error('store save failed'), f = fixture({ removeHost: async () => { throw failure } })
  const events = []
  f.access.onHostRemoved((id) => events.push(id))
  await assert.rejects(f.store.removeHost('h1'), (error) => error === failure)
  assert.deepEqual(events, [])
  assert.deepEqual(await f.access.resolveContext({ hostId: 'h1' }), {
    hostId: 'h1', cwd: '/home/private-user', title: 'build host · private-user'
  })
  await f.access.dispose()
}))

test('late PTY completion after successful deletion is closed and rejected before delete resolves', async () => isolated(async () => {
  const openGate = deferred(), started = deferred(), deleteGate = deferred()
  const f = fixture({
    shellPty: async (_host, _args, calls) => { started.resolve(); await openGate.promise; return makeRaw(calls) },
    removeHost: async (_id, hosts) => { hosts.delete('h1'); deleteGate.resolve() }
  })
  const opened = f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  await started.promise
  const deleted = f.store.removeHost('h1')
  await deleteGate.promise
  let deleteSettled = false
  void deleted.then(() => { deleteSettled = true })
  await Promise.resolve()
  assert.equal(deleteSettled, false)
  openGate.resolve()
  await assert.rejects(opened, (error) => error.code === 'terminal-offline')
  await deleted
  assert.equal(f.calls.closed.length, 1)
  await f.access.dispose()
}))

test('late PTY completion after adapter dispose is closed; dispose waits for it', async () => isolated(async () => {
  const openGate = deferred(), started = deferred()
  const f = fixture({ shellPty: async (_host, _args, calls) => { started.resolve(); await openGate.promise; return makeRaw(calls) } })
  const opened = f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  await started.promise
  let disposed = false
  const dispose = f.access.dispose().then(() => { disposed = true })
  await Promise.resolve()
  assert.equal(disposed, false)
  openGate.resolve()
  await assert.rejects(opened, (error) => error.code === 'terminal-closed')
  await dispose
  assert.equal(disposed, true)
  assert.equal(f.calls.closed.length, 1)
}))

test('dispose closes every lease, waits for pending opens, clears listeners and is idempotent', async () => isolated(async () => {
  const f = fixture(), one = await f.access.openPty({ hostId: 'h1', cols: 80, rows: 24, term: KEY })
  let notified = 0
  const off = f.access.onHostRemoved(() => { notified++ })
  const first = f.access.dispose()
  assert.equal(f.access.dispose(), first)
  one.channel.close()
  off(); off()
  await first
  assert.equal(f.calls.closed.length, 1)
  await assert.rejects(f.access.resolveContext({ hostId: 'h1' }), (error) => error.code === 'terminal-closed')
  assert.throws(() => f.access.onHostRemoved(() => {}), (error) => error.code === 'terminal-closed')
  assert.equal(notified, 0)
}))
