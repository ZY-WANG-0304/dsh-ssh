// Coverage for the split terminal package's ported TerminalManager
// (`packages/terminal/manager.js`). The legacy suite (`test/terminal-session.test.mjs`,
// `test/0.5.0-feature-terminal.test.mjs`) keeps covering `lib/terminal.js`; this
// file proves the same behaviour when the transport seam is the frozen core
// service instead of `{ pool, store }`.
//
// The fake core implements only the §17.1 surface: `terminal.resolveContext`,
// `terminal.openPty` (an EventEmitter-backed `{stream, setWindow, close}`) and
// `events.onHostRemoved`. The headless xterm shadow and serialize addon are the
// real dependencies, so snapshots are exercised end to end.

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  TerminalManager,
  createTerminalManager,
  TERMINAL_LIMITS
} from '../packages/terminal/manager.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const START = 1700000000000
const CLOSED_TTL = 5 * 60 * 1000
const KiB = 1024

const DEFAULT_HOSTS = [
  { id: 'h1', kind: 'ssh', name: 'dev-1', defaultPath: '/home/user' },
  { id: 'h2', kind: 'ssh', name: 'dev-2', defaultPath: '/home/other' },
  { id: 'docker1', kind: 'docker', name: 'container', defaultPath: '/work' }
]
const DEFAULT_WORKSPACES = [{ hostId: 'h1', remotePath: '/srv/app', name: 'Web App' }]

function basename(value) {
  const parts = String(value ?? '').split(/[\\/]+/u).filter(Boolean)
  return parts.at(-1) || '/'
}

/**
 * Fake core service: mirrors the documented Core semantics (SSH-only context
 * resolution, default cwd from the host, title rules) while recording every
 * call so the tests can assert the seam arguments.
 */
function fakeCore(options = {}) {
  const hosts = new Map(DEFAULT_HOSTS.map((host) => [host.id, { ...host }]))
  const workspaces = (options.workspaces || DEFAULT_WORKSPACES).map((row) => ({ ...row }))
  const calls = { resolveContext: [], openPty: [], closed: [] }
  const streams = []
  const listeners = new Set()
  const state = { failures: 0 }
  let disposed = false

  const contextFor = (hostId, cwd) => {
    const host = hosts.get(String(hostId ?? ''))
    if (!host || host.kind !== 'ssh') return null
    const workdir = cwd ? String(cwd) : String(host.defaultPath || '~')
    const device = String(host.name || host.host || host.id || '设备')
    const project = workspaces.find((row) => row.hostId === hostId && row.remotePath === workdir)
    const title = project?.name ? `${project.name} · ${device}` : `${device} · ${basename(workdir)}`
    return Object.freeze({ hostId, cwd: workdir, title })
  }

  const core = {
    contract: Object.freeze({ name: '@looooong/dsh-ssh-core', version: 1 }),
    capabilities: Object.freeze({ terminal: true, files: false }),
    terminal: {
      async resolveContext(request = {}) {
        calls.resolveContext.push({ ...request })
        if (disposed) {
          const error = new Error('Core facade is disposed')
          error.code = 'terminal-closed'
          throw error
        }
        return contextFor(request.hostId, request.cwd)
      },
      async openPty(request = {}) {
        calls.openPty.push({ ...request })
        if (state.failures > 0) {
          state.failures -= 1
          const error = new Error('connect ECONNRESET')
          error.code = 'ECONNRESET'
          throw error
        }
        const context = contextFor(request.hostId, request.cwd)
        if (!context) {
          const error = new Error('设备不存在或已被删除，请刷新设备列表')
          error.code = 'terminal-offline'
          throw error
        }
        const stream = new EventEmitter()
        stream.written = []
        stream.windowCalls = []
        stream.closed = false
        stream.write = (chunk) => {
          stream.written.push(Buffer.from(chunk))
          return true
        }
        stream.close = () => {
          if (stream.closed) return
          stream.closed = true
          stream.emit('close')
        }
        const channel = {
          stream,
          setWindow(cols, rows) {
            stream.windowCalls.push([cols, rows])
          },
          close() {
            calls.closed.push(channel)
            stream.close()
          }
        }
        streams.push(stream)
        return { context, channel }
      }
    },
    events: {
      onHostRemoved(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
  }

  return {
    core,
    calls,
    streams,
    state,
    listeners,
    hosts,
    get lastStream() {
      return streams[streams.length - 1]
    },
    setFailures(count) {
      state.failures = Math.max(0, Number(count) || 0)
    },
    removeHost(hostId) {
      hosts.delete(hostId)
      for (const listener of [...listeners]) listener(hostId)
    },
    closeCore() {
      disposed = true
    }
  }
}

function harness(t, options = {}) {
  const fake = fakeCore(options)
  const clock = { time: START }
  const logs = []
  const terminal = new TerminalManager({
    core: fake.core,
    log: (level, message) => logs.push({ level, message }),
    now: () => clock.time,
    autoReap: options.autoReap ?? false,
    limits: { sweepMs: 24 * 60 * 60 * 1000, reconnectDelays: [2, 2, 2], ...options.limits }
  })
  t.after(() => terminal.dispose())
  return {
    core: fake.core,
    calls: fake.calls,
    streams: fake.streams,
    state: fake.state,
    listeners: fake.listeners,
    hosts: fake.hosts,
    setFailures: fake.setFailures,
    removeHost: fake.removeHost,
    closeCore: fake.closeCore,
    clock,
    logs,
    terminal
  }
}

const b64 = (text) => Buffer.from(String(text), 'utf8').toString('base64')
const unb64 = (text) => Buffer.from(String(text || ''), 'base64').toString('utf8')
const dataText = (result) => (result.data || []).map(unb64).join('')
const byteLength = (text) => Buffer.byteLength(String(text), 'utf8')

/** A test that hangs must fail quickly and name itself. */
async function within(promise, ms = 2000) {
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`promise did not settle within ${ms}ms`)), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** Poll a predicate without a hard-coded sleep; fail with the label. */
async function waitFor(predicate, label, ms = 1500) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await delay(2)
  }
}

// ── package surface ─────────────────────────────────────────────────────────
test('the package exports the ported manager, factory and frozen limits', () => {
  assert.equal(typeof TerminalManager, 'function')
  assert.equal(typeof createTerminalManager, 'function')
  assert.ok(Object.isFrozen(TERMINAL_LIMITS))
  assert.deepEqual({ ...TERMINAL_LIMITS }, {
    maxPerHost: 8,
    idleMs: 30 * 60 * 1000,
    closedTtlMs: 5 * 60 * 1000,
    bufferBytes: 256 * 1024,
    readBytes: 64 * 1024,
    inputBytes: 64 * 1024,
    chunkBytes: 16 * 1024,
    waitMs: 15000,
    maxWaitMs: 15000,
    scrollbackLines: 1000,
    sweepMs: 30000,
    reconnectDelays: [500, 1000, 2000, 4000]
  })
  const manager = createTerminalManager({ core: fakeCore().core, autoReap: false })
  assert.ok(manager instanceof TerminalManager)
  manager.dispose()
})

test('manager.js imports only node: builtins and the two xterm packages', async () => {
  const source = await readFile(path.join(HERE, '..', 'packages', 'terminal', 'manager.js'), 'utf8')
  const specifiers = [...source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gmu)].map((match) => match[1])
  assert.ok(specifiers.length > 0, 'the file must have imports')
  for (const specifier of specifiers) {
    assert.ok(
      specifier.startsWith('node:') || specifier === '@xterm/headless' || specifier === '@xterm/addon-serialize',
      `unexpected import ${specifier}: the split package must not reach into lib/`
    )
  }
})

// ── open ────────────────────────────────────────────────────────────────────
test('open resolves the context, opens the PTY and returns the D.3 payload', async (t) => {
  const { calls, terminal } = harness(t)
  const opened = await terminal.open('h1', { cwd: '/srv/app', cols: 100, rows: 30 })

  assert.deepEqual(Object.keys(opened).sort(), ['cols', 'cursor', 'cwd', 'id', 'rows', 'snapshot', 'state', 'title'])
  assert.equal(typeof opened.id, 'string')
  assert.equal(opened.title, 'Web App · dev-1', 'title comes from the resolved context')
  assert.equal(opened.cwd, '/srv/app')
  assert.equal(opened.cols, 100)
  assert.equal(opened.rows, 30)
  assert.equal(opened.state, 'live')
  assert.equal(opened.cursor, 0)
  assert.deepEqual(opened.snapshot, { base64: '' })
  assert.equal(terminal.size, 1)
  assert.equal(terminal.countFor('h1'), 1)

  assert.deepEqual(calls.resolveContext[0], { hostId: 'h1', cwd: '/srv/app' })
  assert.deepEqual(calls.openPty[0], {
    hostId: 'h1',
    cwd: '/srv/app',
    cols: 100,
    rows: 30,
    term: 'xterm-256color'
  })

  assert.deepEqual(await terminal.list('h1'), [
    { id: opened.id, title: 'Web App · dev-1', cwd: '/srv/app', state: 'live', createdAt: new Date(START).toISOString() }
  ])
})

test('open falls back to the context default cwd and clamps geometry', async (t) => {
  const { calls, terminal } = harness(t)
  const defaults = await terminal.open('h1')
  assert.equal(defaults.cwd, '/home/user', 'empty cwd uses the context default')
  assert.equal(defaults.cols, 80)
  assert.equal(defaults.rows, 24)
  assert.equal(defaults.title, 'dev-1 · user')
  assert.equal(calls.openPty[0].cwd, '/home/user')

  const clamped = await terminal.open('h1', { cwd: '/srv/app', cols: 0, rows: 9999 })
  assert.equal(clamped.cols, 1)
  assert.equal(clamped.rows, 300)
  assert.equal(calls.openPty[1].cols, 1)
  assert.equal(calls.openPty[1].rows, 300)
})

test('unknown, non-SSH and missing devices are terminal-offline and open nothing', async (t) => {
  const { calls, terminal } = harness(t)

  await assert.rejects(terminal.open('nope'), (error) => error.code === 'terminal-offline'
    && /设备不存在或已被删除，请刷新设备列表/u.test(error.message))
  await assert.rejects(terminal.open('docker1'), (error) => error.code === 'terminal-offline')
  await assert.rejects(terminal.open(''), (error) => error.code === 'terminal-offline'
    && /缺少设备参数 hostId/u.test(error.message))
  await assert.rejects(terminal.open(undefined), (error) => error.code === 'terminal-offline')

  assert.equal(calls.openPty.length, 0, 'no PTY is requested for an unresolvable device')
  assert.equal(terminal.size, 0)
})

test('a failing openPty maps to terminal-offline and leaves no session behind', async (t) => {
  const { terminal, setFailures } = harness(t)
  setFailures(1)
  const error = await terminal.open('h1').catch((value) => value)
  assert.equal(error.code, 'terminal-offline')
  assert.match(error.message, /终端打开失败.*ECONNRESET/u)
  assert.equal(terminal.size, 0)

  const missingCore = new TerminalManager({ autoReap: false })
  t.after(() => missingCore.dispose())
  await assert.rejects(missingCore.open('h1'), (value) => value.code === 'terminal-offline')
})

test('the per-device cap counts live and dead sessions and closing one frees a slot', async (t) => {
  const { terminal, streams } = harness(t, { limits: { maxPerHost: 2 } })
  const first = await terminal.open('h1')
  const second = await terminal.open('h1')
  const overLimit = await terminal.open('h1').catch((error) => error)
  assert.equal(overLimit.code, 'terminal-limit')
  assert.match(overLimit.message, /同一设备最多同时打开 2 个终端/u)

  // A dead session keeps its slot until it is closed by the user.
  streams.at(-1).emit('exit', 0, '')
  streams.at(-1).emit('close')
  assert.equal(terminal.sessions.get(second.id).state, 'dead')
  await assert.rejects(terminal.open('h1'), (error) => error.code === 'terminal-limit')

  terminal.close(second.id)
  const third = await terminal.open('h1')
  assert.equal(third.state, 'live')
  assert.equal(terminal.countFor('h1'), 2)
  assert.equal(terminal.sessions.get(first.id).state, 'live')
})

// ── context resolution and list ─────────────────────────────────────────────
test('resolveContext delegates to core and list only exposes that device', async (t) => {
  const { calls, terminal } = harness(t)
  const context = await terminal.resolveContext('h1', '/srv/app')
  assert.deepEqual(context, { hostId: 'h1', cwd: '/srv/app', title: 'Web App · dev-1' })
  assert.ok(Object.isFrozen(context))
  assert.deepEqual(calls.resolveContext.at(-1), { hostId: 'h1', cwd: '/srv/app' })
  await assert.rejects(terminal.resolveContext('nope'), (error) => error.code === 'terminal-offline')

  const first = await terminal.open('h1', { cwd: '/srv/app' })
  const second = await terminal.open('h2')
  assert.deepEqual((await terminal.list('h1')).map((row) => row.id), [first.id])
  assert.deepEqual((await terminal.list('h2')).map((row) => row.id), [second.id])
  assert.equal((await terminal.list('h1'))[0].title, 'Web App · dev-1')
  await assert.rejects(terminal.list('nope'), (error) => error.code === 'terminal-offline')
  await assert.rejects(terminal.list(), (error) => error.code === 'terminal-offline')
})

// ── read ────────────────────────────────────────────────────────────────────
test('read streams byte-cursored base64 chunks and is resumable', async (t) => {
  const { terminal, streams } = harness(t)
  const opened = await terminal.open('h1', { cwd: '/srv/app' })
  const stream = streams.at(-1)

  stream.emit('data', Buffer.from('hello\r\n'))
  stream.emit('data', Buffer.from('world'))
  const first = await within(terminal.read(opened.id, { cursor: opened.cursor, waitMs: 0 }))
  assert.equal(first.cursor, 12, 'cursor counts produced bytes, not events')
  assert.equal(first.state, 'live')
  assert.equal(first.title, 'Web App · dev-1')
  assert.equal(dataText(first), 'hello\r\nworld')
  assert.equal(first.data.length, 2, 'one entry per channel data event')

  const second = await within(terminal.read(opened.id, { cursor: first.cursor, waitMs: 0 }))
  assert.equal(second.cursor, 12)
  assert.deepEqual(second.data, [])

  const fromMiddle = await within(terminal.read(opened.id, { cursor: 7, waitMs: 0 }))
  assert.equal(dataText(fromMiddle), 'world')
})

test('a read with no output parks and resolves when data arrives', async (t) => {
  const { terminal, streams } = harness(t)
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)

  let settled = false
  const pending = terminal.read(opened.id, { cursor: 0, waitMs: 5000 }).finally(() => { settled = true })
  await delay(10)
  assert.equal(settled, false, 'the poll must stay open while there is no output')
  assert.equal(terminal.sessions.get(opened.id).waiters.size, 1)

  stream.emit('data', Buffer.from('ping'))
  const result = await within(pending)
  assert.equal(dataText(result), 'ping')
  assert.equal(result.cursor, 4)
  assert.equal(terminal.sessions.get(opened.id).waiters.size, 0)
})

test('read honours the wait budget and the abort signal', async (t) => {
  const { terminal } = harness(t)
  const opened = await terminal.open('h1')

  const immediate = await within(terminal.read(opened.id, { cursor: 0, waitMs: 0 }), 500)
  assert.deepEqual(immediate.data, [])
  assert.equal(immediate.cursor, 0)

  const timedOut = await within(terminal.read(opened.id, { cursor: 0, waitMs: 40 }))
  assert.deepEqual(timedOut.data, [])
  assert.equal(timedOut.state, 'live')
  assert.equal(terminal.sessions.get(opened.id).waiters.size, 0, 'the timer releases its waiter')

  const controller = new AbortController()
  const parked = terminal.read(opened.id, { cursor: 0, waitMs: 5000, signal: controller.signal })
  await delay(10)
  assert.equal(terminal.sessions.get(opened.id).waiters.size, 1)
  controller.abort()
  const aborted = await within(parked, 500)
  assert.equal(aborted.aborted, true)
  assert.equal(terminal.sessions.get(opened.id).waiters.size, 0, 'an aborted waiter is removed')
})

test('a stale cursor gets a reset snapshot; the retained ring is readable from its start', async (t) => {
  const { terminal, streams } = harness(t, {
    limits: { bufferBytes: 8 * KiB, readBytes: 4 * KiB, chunkBytes: KiB }
  })
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)
  // Exactly 1 KiB per event, so each one is a single ring chunk.
  for (let index = 0; index < 20; index += 1) stream.emit('data', Buffer.from(`${String(index).padStart(2, '0')}-${'x'.repeat(1021)}`))

  const reset = await within(terminal.read(opened.id, { cursor: 0, waitMs: 0 }))
  assert.deepEqual(reset.data, [])
  assert.equal(reset.cursor, 20 * KiB)
  assert.equal(reset.reset.cursor, 20 * KiB)
  assert.ok(reset.reset.snapshot.length > 0, 'the reset path must carry a restore snapshot')

  const kept = await within(terminal.read(opened.id, { cursor: 12 * KiB, waitMs: 0 }))
  assert.equal(kept.data.length, 4, 'four 1 KiB pieces fill the 4 KiB read budget')
  assert.equal(Buffer.concat(kept.data.map((entry) => Buffer.from(entry, 'base64'))).length, 4 * KiB)
  assert.equal(kept.cursor, 16 * KiB)
})

test('a single read never returns more than readBytes', async (t) => {
  const { terminal, streams } = harness(t)
  const opened = await terminal.open('h1')
  streams.at(-1).emit('data', Buffer.alloc(100 * KiB, 'x'))

  const first = await within(terminal.read(opened.id, { cursor: 0, waitMs: 0 }))
  const firstBytes = Buffer.concat(first.data.map((entry) => Buffer.from(entry, 'base64')))
  assert.equal(firstBytes.length, 64 * KiB)
  assert.equal(first.cursor, 64 * KiB)

  const second = await within(terminal.read(opened.id, { cursor: first.cursor, waitMs: 0 }))
  const secondBytes = Buffer.concat(second.data.map((entry) => Buffer.from(entry, 'base64')))
  assert.equal(secondBytes.length, 100 * KiB - 64 * KiB)
})

// ── input / resize ──────────────────────────────────────────────────────────
test('input decodes base64, rejects bad payloads and never echoes locally', async (t) => {
  const { terminal, streams, logs } = harness(t)
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)

  terminal.input(opened.id, b64('ls -la\r'))
  assert.equal(Buffer.concat(stream.written).toString('utf8'), 'ls -la\r')

  const snapshot = await within(terminal.snapshot(opened.id))
  assert.equal(unb64(snapshot.snapshot.base64), '', 'no local echo may pollute the shadow screen')

  assert.throws(() => terminal.input(opened.id, Buffer.from('x')), /data 必须是 base64 字符串/u)
  assert.throws(() => terminal.input(opened.id, null), /data 必须是 base64 字符串/u)
  assert.equal(stream.written.length, 1)

  const huge = Buffer.alloc(TERMINAL_LIMITS.inputBytes + 1, 0x61).toString('base64')
  assert.throws(() => terminal.input(opened.id, huge), /输入过大/u)
  assert.equal(stream.written.length, 1)

  stream.emit('data', Buffer.from('super-secret-output'))
  await within(terminal.snapshot(opened.id))
  for (const entry of logs) {
    assert.doesNotMatch(entry.message, /ls -la|super-secret-output|base64/u, 'payloads never reach the log')
  }
  assert.ok(logs.some((entry) => /terminal open/u.test(entry.message)), 'lifecycle events are logged')
})

test('resize clamps and forwards setWindow to the PTY handle', async (t) => {
  const { terminal, streams } = harness(t)
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)

  assert.deepEqual(terminal.resize(opened.id, 120, 40), { cols: 120, rows: 40 })
  assert.deepEqual(stream.windowCalls, [[120, 40]])
  assert.deepEqual(terminal.resize(opened.id, 0, 9999), { cols: 1, rows: 300 })
  assert.deepEqual(stream.windowCalls[1], [1, 300])
  assert.equal((await within(terminal.snapshot(opened.id))).cursor, 0)
})

// ── close / lifecycle ───────────────────────────────────────────────────────
test('close leaves a readable tombstone, frees the slot and is idempotent', async (t) => {
  const { terminal, streams, clock, calls } = harness(t)
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)
  stream.emit('data', Buffer.from('bye'))

  assert.deepEqual(terminal.close(opened.id), { id: opened.id, state: 'closed' })
  assert.equal(terminal.countFor('h1'), 0, 'a closed session frees its per-device slot')
  assert.equal(stream.closed, true)
  assert.equal(calls.closed.length, 1, 'the Core channel was closed')
  assert.equal((await terminal.list('h1'))[0].state, 'closed')

  const tombstone = await within(terminal.read(opened.id, { cursor: opened.cursor, waitMs: 0 }))
  assert.equal(tombstone.state, 'closed')
  assert.equal(dataText(tombstone), 'bye', 'the last output stays readable while the tombstone exists')
  assert.throws(() => terminal.input(opened.id, b64('x')), (error) => error.code === 'terminal-closed')
  assert.throws(() => terminal.resize(opened.id, 80, 24), (error) => error.code === 'terminal-closed')
  assert.equal((await within(terminal.snapshot(opened.id))).state, 'closed')

  clock.time += CLOSED_TTL - 1
  terminal.reapIdle()
  assert.equal(terminal.size, 1)
  clock.time += 1
  terminal.reapIdle()
  assert.equal(terminal.size, 0)

  assert.deepEqual(terminal.close(opened.id), { id: opened.id, state: 'closed' }, 'close is idempotent')
  await assert.rejects(terminal.read(opened.id, { cursor: 0, waitMs: 0 }), (error) => error.code === 'terminal-closed')
})

test('a remote exit marks the session dead with its code and never reconnects', async (t) => {
  const { terminal, streams, clock, calls } = harness(t)
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)
  stream.emit('data', Buffer.from('last line'))
  stream.emit('error', new Error('ssh channel closed'))
  stream.emit('exit', 7, '')
  stream.emit('close')

  assert.equal(terminal.countFor('h1'), 1, 'dead sessions still occupy the per-device slot')
  assert.equal((await terminal.list('h1'))[0].state, 'dead')
  assert.match(terminal.sessions.get(opened.id).errorText, /ssh channel closed/u)
  const result = await within(terminal.read(opened.id, { cursor: 0, waitMs: 5000 }))
  assert.equal(result.state, 'dead')
  assert.equal(result.exitCode, 7)
  assert.equal(dataText(result), 'last line')
  assert.throws(() => terminal.input(opened.id, b64('x')), (error) => error.code === 'terminal-closed')

  await delay(30)
  assert.equal(calls.openPty.length, 1, 'a remote exit is final: no reconnect')

  clock.time += TERMINAL_LIMITS.idleMs - 1
  terminal.reapIdle()
  assert.equal(terminal.size, 1)
  clock.time += 1
  terminal.reapIdle()
  assert.equal(terminal.size, 0, 'dead sessions are reclaimed after the idle window')
})

test('a user close during a blip cancels the retry and keeps the tombstone', async (t) => {
  const { terminal, streams, calls } = harness(t, { limits: { reconnectDelays: [60, 60] } })
  const opened = await terminal.open('h1')
  streams.at(-1).emit('close')
  assert.equal(terminal.sessions.get(opened.id).reconnecting, true)

  terminal.close(opened.id)
  await delay(120)
  assert.equal(calls.openPty.length, 1, 'the pending reconnect never fires')
  assert.equal((await terminal.list('h1'))[0].state, 'closed')
  assert.equal(terminal.size, 1)
})

// ── reconnect ───────────────────────────────────────────────────────────────
test('a channel close without an exit reconnects through core with the recorded geometry', async (t) => {
  const { terminal, calls, streams } = harness(t)
  const opened = await terminal.open('h1', { cwd: '/srv/app', cols: 100, rows: 30 })
  const stream = streams.at(-1)
  stream.emit('data', Buffer.from('before\r\n'))
  const seen = await within(terminal.read(opened.id, { cursor: 0, waitMs: 0 }))
  assert.equal(dataText(seen), 'before\r\n')

  stream.emit('error', new Error('ssh channel closed'))
  stream.emit('close')
  const flagged = await within(terminal.read(opened.id, { cursor: seen.cursor, waitMs: 0 }))
  assert.equal(flagged.state, 'live', 'a blip is not a dead session')
  assert.equal(flagged.reconnecting, true)
  assert.deepEqual(flagged.data, [])
  assert.equal((await terminal.snapshot(opened.id)).reconnecting, true)

  await waitFor(() => calls.openPty.length === 2, 'the replacement channel')
  assert.deepEqual(calls.openPty[1], {
    hostId: 'h1',
    cwd: '/srv/app',
    cols: 100,
    rows: 30,
    term: 'xterm-256color'
  }, 'the reconnect re-opens the same context and geometry')

  const fresh = streams.at(-1)
  assert.notEqual(fresh, stream)
  await waitFor(() => terminal.sessions.get(opened.id).reconnecting === false, 'the reconnect flag clears')
  const after = await within(terminal.read(opened.id, { cursor: seen.cursor, waitMs: 0 }))
  assert.equal(after.state, 'live')
  assert.equal(after.reconnecting, undefined)

  fresh.emit('data', Buffer.from('after\r\n'))
  const resumed = await within(terminal.read(opened.id, { cursor: seen.cursor, waitMs: 0 }))
  assert.equal(dataText(resumed), 'after\r\n', 'output resumes exactly after the old cursor')
  assert.equal(resumed.cursor, seen.cursor + byteLength('after\r\n'))
  const screen = unb64((await terminal.snapshot(opened.id)).snapshot.base64)
  assert.match(screen, /before/u)
  assert.match(screen, /after/u)

  terminal.input(opened.id, b64('echo ok\r'))
  assert.equal(Buffer.concat(fresh.written).toString('utf8'), 'echo ok\r')
})

test('input typed while reconnecting is queued and flushed in order', async (t) => {
  const { terminal, calls, streams } = harness(t)
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)
  stream.emit('close')
  const typed = Buffer.concat([Buffer.from('ls -la\r'), Buffer.alloc(2000, 0x63)])
  terminal.input(opened.id, typed.toString('base64'))
  assert.equal(stream.written.length, 0, 'nothing is written into the dead channel')

  await waitFor(() => calls.openPty.length === 2, 'the replacement channel')
  const fresh = streams.at(-1)
  await waitFor(() => fresh.written.length === 1, 'the queued keystrokes')
  assert.deepEqual(Buffer.concat(fresh.written), typed, 'queued input is delivered byte-for-byte')
  terminal.input(opened.id, b64('pwd\r'))
  assert.ok(Buffer.concat(fresh.written).toString('utf8').endsWith('pwd\r'))
})

test('the reconnect input backlog is bounded by one input payload', async (t) => {
  const { terminal, streams } = harness(t, { limits: { reconnectDelays: [60, 60] } })
  const opened = await terminal.open('h1')
  streams.at(-1).emit('close')
  assert.equal(terminal.sessions.get(opened.id).reconnecting, true)

  const chunk = Buffer.alloc(TERMINAL_LIMITS.inputBytes - 1, 0x61)
  terminal.input(opened.id, chunk.toString('base64'))
  assert.throws(
    () => terminal.input(opened.id, chunk.toString('base64')),
    /终端重连中，最多缓存 64 KB 输入/u
  )
  assert.equal(terminal.sessions.get(opened.id).pendingInputBytes, chunk.length)
})

test('reconnect gives up after the configured attempts and marks the session dead', async (t) => {
  const { terminal, streams, calls, setFailures } = harness(t, { limits: { reconnectDelays: [2, 2, 2] } })
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)
  stream.emit('data', Buffer.from('kept'))
  setFailures(3)
  stream.emit('close')

  await waitFor(() => terminal.sessions.get(opened.id).state === 'dead', 'the give-up state')
  assert.equal(calls.openPty.length, 4, 'one open plus three reconnect attempts')
  const final = await within(terminal.read(opened.id, { cursor: 0, waitMs: 0 }))
  assert.equal(final.state, 'dead')
  assert.equal(final.reconnecting, undefined)
  assert.equal(dataText(final), 'kept', 'bytes captured before the drop stay readable')
  assert.throws(() => terminal.input(opened.id, b64('x')), (error) => error.code === 'terminal-closed')
  await delay(30)
  assert.equal(calls.openPty.length, 4, 'no retry after giving up')
})

// ── host removal ────────────────────────────────────────────────────────────
test('onHostRemoved closes only that host sessions and leaves other hosts alone', async (t) => {
  const { terminal, streams, removeHost, listeners } = harness(t)
  const one = await terminal.open('h1', { cwd: '/srv/app' })
  const two = await terminal.open('h2')
  assert.equal(listeners.size, 1, 'the manager subscribes exactly once')

  removeHost('h1')
  assert.equal(terminal.sessions.get(one.id).state, 'closed', 'live sessions of the removed host are retired')
  assert.equal(streams[0].closed, true, 'the removed host channel is closed')
  assert.equal(terminal.sessions.get(two.id).state, 'live', 'the other host keeps running')
  assert.equal(streams[1].closed, false)
  assert.equal(terminal.countFor('h2'), 1)
  // The tombstone still answers reads until its TTL, but the device is gone.
  const tombstone = await within(terminal.read(one.id, { cursor: 0, waitMs: 0 }))
  assert.equal(tombstone.state, 'closed')
  await assert.rejects(terminal.open('h1'), (error) => error.code === 'terminal-offline')
})

test('a host removed while openPty is pending rejects with terminal-offline and leaves no session', async (t) => {
  const fake = fakeCore()
  const terminal = new TerminalManager({ core: fake.core, autoReap: false, now: () => START })
  t.after(() => terminal.dispose())
  // Simulate Core's own late-teardown guarantee: remove the host first, then let
  // openPty reject because its host record is gone.
  fake.hosts.delete('h1')
  await assert.rejects(terminal.open('h1'), (error) => error.code === 'terminal-offline')
  assert.equal(terminal.size, 0)
})

// ── dispose ─────────────────────────────────────────────────────────────────
test('dispose clears the sweeper, closes channels, settles readers and is idempotent', async (t) => {
  const { terminal, streams, listeners } = harness(t, { autoReap: true })
  assert.ok(terminal.sweepTimer, 'the sweeper runs while the manager is live')
  const opened = await terminal.open('h1')
  const stream = streams.at(-1)
  const pending = terminal.read(opened.id, { cursor: 0, waitMs: 5000 })
  await delay(5)

  terminal.dispose()
  assert.equal(terminal.size, 0)
  assert.equal(stream.closed, true)
  assert.equal(terminal.sweepTimer, null, 'the sweeper interval is cleared')
  assert.equal(listeners.size, 0, 'the host-removed subscription is released')

  const result = await within(pending, 500)
  assert.equal(result.state, 'closed')
  assert.deepEqual(result.data, [])
  await assert.rejects(terminal.open('h1'), (error) => error.code === 'terminal-closed')
  await assert.rejects(terminal.read(opened.id, { cursor: 0, waitMs: 0 }), (error) => error.code === 'terminal-closed')

  assert.doesNotThrow(() => terminal.dispose(), 'dispose is idempotent')
  assert.equal(listeners.size, 0)
})

test('dispose during a reconnect clears the retry timer and closes everything', async (t) => {
  const { terminal, streams, calls } = harness(t, { limits: { reconnectDelays: [80, 80] } })
  await terminal.open('h1')
  streams.at(-1).emit('close')
  assert.equal(terminal.sessions.size, 1)

  terminal.dispose()
  await delay(120)
  assert.equal(calls.openPty.length, 1, 'the pending reconnect never fires')
  assert.equal(terminal.size, 0)
})
