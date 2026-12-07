// Route-level coverage for the split terminal package's ported routes
// (`packages/terminal/routes.js`). The legacy suite
// (`test/terminal-route.test.mjs`) keeps covering `lib/routes/terminal.js`; this
// file proves the same wire contract on the package side, plus the one
// deliberate difference: `terminal.list(hostId)` is async and the list handler
// must await it.
//
// The manager is a plain fake here — the real TerminalManager is covered by
// `test/core-terminal-manager.test.mjs`. Requests/responses use the same shapes
// as the legacy suite: `Readable` for bodies, an object with
// `setHeader`/`end` for responses, and an `EventEmitter` for GET requests so
// the long-poll `close` listener can be observed.

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  createTerminalRoutes,
  registerTerminalRoutes,
  TERMINAL_ROUTE_LIMITS
} from '../packages/terminal/routes.js'

const PREFIX = '/ssh-remote/terminal'
const HERE = path.dirname(fileURLToPath(import.meta.url))

function codedError(code, message = code) {
  const error = new Error(message)
  error.code = code
  return error
}

function getRequest(url) {
  const req = new EventEmitter()
  req.method = 'GET'
  req.url = url
  return req
}

function postRequest(url, body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body ?? {}))])
  stream.method = 'POST'
  stream.url = url
  return stream
}

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

function payload(res) {
  return JSON.parse(res.body)
}

/** Fake terminal manager: async `list` like the ported manager, sync writes. */
function fakeTerminal(overrides = {}) {
  const calls = { list: [], open: [], read: [], input: [], resize: [], snapshot: [], close: [] }
  return {
    calls,
    async list(hostId) {
      calls.list.push(hostId)
      if (overrides.list) return overrides.list(hostId)
      return []
    },
    async open(hostId, options) {
      calls.open.push({ hostId, options })
      if (overrides.open) return overrides.open(hostId, options)
      return {
        id: 't1',
        title: 'Web App · dev-1',
        cwd: options.cwd || '/home/user',
        cols: options.cols,
        rows: options.rows,
        state: 'live',
        cursor: 0,
        snapshot: { base64: '' }
      }
    },
    async read(id, options) {
      calls.read.push({ id, options })
      if (overrides.read) return overrides.read(id, options)
      return { cursor: options.cursor, data: [], state: 'live', title: 'Web App · dev-1' }
    },
    input(id, data) {
      calls.input.push({ id, data })
      if (overrides.input) return overrides.input(id, data)
      return { id, bytes: Buffer.from(data, 'base64').length }
    },
    resize(id, cols, rows) {
      calls.resize.push({ id, cols, rows })
      if (overrides.resize) return overrides.resize(id, cols, rows)
      return { cols, rows }
    },
    async snapshot(id) {
      calls.snapshot.push(id)
      if (overrides.snapshot) return overrides.snapshot(id)
      return { snapshot: { base64: 'c2NyZWVu' }, cursor: 6, title: 'Web App · dev-1', state: 'live' }
    },
    close(id) {
      calls.close.push(id)
      if (overrides.close) return overrides.close(id)
      return { id, state: 'closed' }
    }
  }
}

function build(overrides) {
  const terminal = fakeTerminal(overrides)
  const routes = createTerminalRoutes({ terminal })
  const byPath = new Map(routes.map((route) => [route.path, route]))
  const call = async (routePath, req) => {
    const response = fakeResponse()
    await byPath.get(routePath).handler(req, response)
    return response
  }
  return { terminal, routes, byPath, call }
}

test('the route table is exactly the seven D.3 endpoints with their verbs', () => {
  const { routes } = build({})
  assert.equal(routes.length, 7)
  for (const route of routes) {
    assert.equal(route.kind, 'exact')
    assert.equal(typeof route.handler, 'function')
    assert.ok(Array.isArray(route.methods) && route.methods.length >= 1)
    assert.ok(route.path.startsWith(`${PREFIX}/`))
  }
  assert.deepEqual(
    routes.map((route) => [route.path.slice(PREFIX.length + 1), route.methods.join(',')]),
    [
      ['list', 'GET'],
      ['open', 'POST'],
      ['read', 'GET'],
      ['input', 'POST'],
      ['resize', 'POST'],
      ['snapshot', 'GET'],
      ['close', 'POST']
    ]
  )
  assert.equal(TERMINAL_ROUTE_LIMITS.waitMs, 15000)
  assert.equal(TERMINAL_ROUTE_LIMITS.maxWaitMs, 15000)
  assert.equal(TERMINAL_ROUTE_LIMITS.inputBytes, 64 * 1024)
})

test('the package routes import the neutral HTTP helpers, never the legacy graph', async () => {
  const source = await readFile(path.join(HERE, '..', 'packages', 'terminal', 'routes.js'), 'utf8')
  const specifiers = [...source.matchAll(/^\s*(?:import|export)[^'\n]*from\s+'([^']+)'/gmu)].map((match) => match[1])
  assert.deepEqual(specifiers, ['./vendor/http-routes.js'])
  for (const forbidden of [
    'lib/routes/support.js',
    'lib/routes/terminal.js',
    'lib/terminal.js',
    'lib/ssh.js',
    'lib/store.js',
    'lib/targets.js',
    'lib/index.js'
  ]) {
    assert.ok(!specifiers.some((specifier) => specifier.endsWith(forbidden)), `routes.js must not import ${forbidden}`)
  }
})

test('createTerminalRoutes requires a terminal manager', () => {
  assert.throws(() => createTerminalRoutes(), /TerminalManager/u)
  assert.throws(() => createTerminalRoutes({ terminal: {} }), /TerminalManager/u)
})

test('registerTerminalRoutes adapts to the register.route convention', () => {
  const terminal = fakeTerminal()
  const registered = []
  const routes = registerTerminalRoutes({
    route: (routePath, handler, methods) => registered.push({ path: routePath, handler, methods }),
    terminal
  })
  assert.equal(routes.length, 7)
  assert.equal(registered.length, 7)
  assert.deepEqual(registered.map((row) => row.path), routes.map((row) => row.path))
  assert.deepEqual(registered.map((row) => row.methods), routes.map((row) => row.methods))
  for (const row of registered) assert.equal(typeof row.handler, 'function')
  // The bare-array form is returned even without a route() hook.
  assert.equal(registerTerminalRoutes({ terminal }).length, 7)
})

test('list awaits the async manager and returns {ok, terminals}', async () => {
  const rows = [{ id: 'term-1', title: 'Web App · dev-1', cwd: '/srv/app', state: 'live', createdAt: '2026-01-01T00:00:00.000Z' }]
  const { call, terminal } = build({
    // A promise that settles on a later turn: a handler that forgot `await`
    // would serialize `{}` here.
    list: async () => {
      await delay(5)
      return rows
    }
  })
  const res = await call(`${PREFIX}/list`, getRequest(`${PREFIX}/list?hostId=h1`))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), { ok: true, terminals: rows })
  assert.deepEqual(terminal.calls.list, ['h1'])
})

test('list maps a missing/unknown device to 400 terminal-offline', async () => {
  const { call, terminal } = build({
    list: async (hostId) => {
      if (!hostId) throw codedError('terminal-offline', '缺少设备参数 hostId')
      throw codedError('terminal-offline', '设备不存在或已被删除')
    }
  })
  for (const url of [`${PREFIX}/list`, `${PREFIX}/list?hostId=nope`]) {
    const res = await call(`${PREFIX}/list`, getRequest(url))
    assert.equal(res.statusCode, 400)
    const body = payload(res)
    assert.equal(body.ok, false)
    assert.equal(body.code, 'terminal-offline')
    assert.ok(body.hint.length > 0, 'the actionable hint must travel with coded errors')
  }
  assert.equal(terminal.calls.list.length, 2)
})

test('open forwards a normalized geometry and returns {ok, ...opened}', async () => {
  const { call, terminal } = build({})
  const res = await call(`${PREFIX}/open`, postRequest(`${PREFIX}/open`, { hostId: ' h1 ', cwd: '/srv/app', cols: 300, rows: 30 }))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), {
    ok: true,
    id: 't1',
    title: 'Web App · dev-1',
    cwd: '/srv/app',
    cols: 300,
    rows: 30,
    state: 'live',
    cursor: 0,
    snapshot: { base64: '' }
  })
  assert.deepEqual(terminal.calls.open, [
    { hostId: 'h1', options: { cwd: '/srv/app', cols: 300, rows: 30 } }
  ])
})

test('open clamps cols/rows to 2..500, defaults to 80x24 and ignores non-string cwd', async () => {
  const { call, terminal } = build({})
  await call(`${PREFIX}/open`, postRequest(`${PREFIX}/open`, { hostId: 'h1', cols: 0, rows: 99999 }))
  await call(`${PREFIX}/open`, postRequest(`${PREFIX}/open`, { hostId: 'h1', cwd: 42 }))
  await call(`${PREFIX}/open`, postRequest(`${PREFIX}/open`, { hostId: 'h1', cols: 'abc', rows: null, cwd: '/srv/app' }))
  assert.deepEqual(terminal.calls.open.map((row) => row.options), [
    { cwd: '', cols: 2, rows: 500 },
    { cwd: '', cols: 80, rows: 24 },
    { cwd: '/srv/app', cols: 80, rows: 24 }
  ])
})

test('open failures are 400: terminal-offline for input/transport, terminal-limit for the cap', async () => {
  const missing = build({
    open: async () => {
      throw codedError('terminal-offline', '设备不存在或已被删除')
    }
  })
  const missingRes = await missing.call(`${PREFIX}/open`, postRequest(`${PREFIX}/open`, { hostId: 'nope' }))
  assert.equal(missingRes.statusCode, 400)
  assert.equal(payload(missingRes).code, 'terminal-offline')

  const noHost = await missing.call(`${PREFIX}/open`, postRequest(`${PREFIX}/open`, { hostId: '' }))
  assert.equal(noHost.statusCode, 400)
  assert.equal(payload(noHost).code, 'terminal-offline')
  assert.equal(missing.terminal.calls.open.length, 1, 'a missing hostId never reaches the manager')

  const limited = build({
    open: async () => {
      throw codedError('terminal-limit', '同一设备最多同时打开 8 个终端')
    }
  })
  const limitedRes = await limited.call(`${PREFIX}/open`, postRequest(`${PREFIX}/open`, { hostId: 'h1' }))
  assert.equal(limitedRes.statusCode, 400)
  assert.equal(payload(limitedRes).code, 'terminal-limit')
})

test('read forwards id/cursor/waitMs and the abort signal', async () => {
  const { call, terminal } = build({})
  const res = await call(`${PREFIX}/read`, getRequest(`${PREFIX}/read?id=term-1&cursor=7&waitMs=0`))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), { ok: true, cursor: 7, data: [], state: 'live', title: 'Web App · dev-1' })
  const first = terminal.calls.read[0]
  assert.equal(first.id, 'term-1')
  assert.equal(first.options.cursor, 7)
  assert.equal(first.options.waitMs, 0)
  assert.ok(first.options.signal instanceof AbortSignal)
})

test('read normalizes cursor/waitMs per D.3', async () => {
  const { call, terminal } = build({})
  const cases = [
    ['', 0, 15000],
    ['?id=t', 0, 15000],
    ['?id=t&cursor=abc&waitMs=abc', 0, 15000],
    ['?id=t&cursor=-5&waitMs=-5', 0, 0],
    ['?id=t&cursor=12.9&waitMs=999999', 12, 15000],
    ['?id=t&waitMs=', 0, 15000]
  ]
  for (const [query, cursor, waitMs] of cases) {
    await call(`${PREFIX}/read`, getRequest(`${PREFIX}/read${query}`))
    const last = terminal.calls.read[terminal.calls.read.length - 1]
    assert.equal(last.options.cursor, cursor, `cursor for ${query || '(no query)'}`)
    assert.equal(last.options.waitMs, waitMs, `waitMs for ${query || '(no query)'}`)
  }
})

test('a client disconnect aborts the long-poll signal and the listener is removed', async () => {
  let captured
  const { call } = build({
    read: (id, options) => new Promise((resolve) => {
      captured = { id, options, resolve }
    })
  })
  const req = getRequest(`${PREFIX}/read?id=t1&cursor=0&waitMs=15000`)
  assert.equal(req.listenerCount('close'), 0)
  const pending = call(`${PREFIX}/read`, req).catch((error) => error)

  await delay(10)
  assert.equal(req.listenerCount('close'), 1, 'the long poll parks one close listener')
  assert.equal(captured.options.signal.aborted, false)
  req.emit('close')
  assert.equal(captured.options.signal.aborted, true, 'req close must abort the manager waiter')

  captured.resolve({ cursor: 0, data: [], state: 'closed', title: 'Web App · dev-1', aborted: true })
  const res = await pending
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), { ok: true, cursor: 0, data: [], state: 'closed', title: 'Web App · dev-1', aborted: true })
  assert.equal(req.listenerCount('close'), 0, 'the listener must not leak after the response')
})

test('read maps a missing/recycled session to 404 terminal-closed', async () => {
  const { call } = build({
    read: async () => {
      throw codedError('terminal-closed', '会话不存在或已被回收')
    }
  })
  const res = await call(`${PREFIX}/read`, getRequest(`${PREFIX}/read?id=gone&cursor=0&waitMs=0`))
  assert.equal(res.statusCode, 404)
  const body = payload(res)
  assert.equal(body.ok, false)
  assert.equal(body.code, 'terminal-closed')
  assert.equal(body.retryable, false)
  assert.ok(body.hint.length > 0)
})

test('read maps other terminal failures to 400', async () => {
  const { call } = build({
    read: async () => {
      throw codedError('terminal-offline', '终端没有可用的通道')
    }
  })
  const res = await call(`${PREFIX}/read`, getRequest(`${PREFIX}/read?id=t&cursor=0&waitMs=0`))
  assert.equal(res.statusCode, 400)
  assert.equal(payload(res).code, 'terminal-offline')
})

test('input validates the payload and forwards base64 untouched', async () => {
  const { call, terminal } = build({})
  const data = Buffer.from('ls -la\r').toString('base64')
  const res = await call(`${PREFIX}/input`, postRequest(`${PREFIX}/input`, { id: 't1', data }))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), { ok: true })
  assert.deepEqual(terminal.calls.input, [{ id: 't1', data }])
})

test('input rejects a non-string or non-base64 payload with the Chinese message', async () => {
  const { call, terminal } = build({})
  for (const body of [
    { id: 't1' },
    { id: 't1', data: 42 },
    { id: 't1', data: null },
    { id: 't1', data: 'not base64!' },
    // Bad padding / junk that `Buffer.from(_, 'base64')` would silently drop.
    { id: 't1', data: 'eA=' },
    { id: 't1', data: 'eA===' }
  ]) {
    const res = await call(`${PREFIX}/input`, postRequest(`${PREFIX}/input`, body))
    assert.equal(res.statusCode, 400)
    const body2 = payload(res)
    assert.equal(body2.ok, false)
    assert.match(body2.error, /base64/u)
  }
  assert.equal(terminal.calls.input.length, 0, 'invalid input never reaches the manager')
})

test('input rejects oversized input before the manager', async () => {
  const { call, terminal } = build({})
  const huge = {
    id: 't1',
    data: Buffer.alloc(TERMINAL_ROUTE_LIMITS.inputBytes + 1, 0x61).toString('base64')
  }
  const oversized = await call(`${PREFIX}/input`, postRequest(`${PREFIX}/input`, huge))
  assert.equal(oversized.statusCode, 400)
  assert.match(payload(oversized).error, /输入过大/u)
  assert.equal(terminal.calls.input.length, 0)
})

test('input on an ended session is 400 terminal-closed', async () => {
  const { call } = build({
    input: () => {
      throw codedError('terminal-closed', '会话已结束，请重新打开终端')
    }
  })
  const res = await call(`${PREFIX}/input`, postRequest(`${PREFIX}/input`, { id: 't1', data: 'eA==' }))
  assert.equal(res.statusCode, 400)
  assert.equal(payload(res).code, 'terminal-closed')
})

test('resize forwards the geometry and echoes the clamped values', async () => {
  const { call, terminal } = build({ resize: () => ({ cols: 1, rows: 300 }) })
  const res = await call(`${PREFIX}/resize`, postRequest(`${PREFIX}/resize`, { id: 't1', cols: 120, rows: 40 }))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), { ok: true, cols: 1, rows: 300 })
  assert.deepEqual(terminal.calls.resize, [{ id: 't1', cols: 120, rows: 40 }])
})

test('resize on an ended session is 400 terminal-closed', async () => {
  const { call } = build({
    resize: () => {
      throw codedError('terminal-closed', '会话已结束，请重新打开终端')
    }
  })
  const res = await call(`${PREFIX}/resize`, postRequest(`${PREFIX}/resize`, { id: 't1', cols: 80, rows: 24 }))
  assert.equal(res.statusCode, 400)
  assert.equal(payload(res).code, 'terminal-closed')
})

test('snapshot returns {ok, ...snapshot}; unknown ids are 404', async () => {
  const { call } = build({})
  const res = await call(`${PREFIX}/snapshot`, getRequest(`${PREFIX}/snapshot?id=t1`))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), {
    ok: true,
    snapshot: { base64: 'c2NyZWVu' },
    cursor: 6,
    title: 'Web App · dev-1',
    state: 'live'
  })

  const missing = build({
    snapshot: async () => {
      throw codedError('terminal-closed', '会话不存在或已被回收')
    }
  })
  const missingRes = await missing.call(`${PREFIX}/snapshot`, getRequest(`${PREFIX}/snapshot?id=gone`))
  assert.equal(missingRes.statusCode, 404)
  assert.equal(payload(missingRes).code, 'terminal-closed')
})

test('close is idempotent success for a known or unknown id', async () => {
  const { call, terminal } = build({})
  for (const body of [{ id: 't1' }, {}]) {
    const res = await call(`${PREFIX}/close`, postRequest(`${PREFIX}/close`, body))
    assert.equal(res.statusCode, 200)
    assert.deepEqual(payload(res), { ok: true, state: 'closed' })
  }
  assert.deepEqual(terminal.calls.close, ['t1', ''])
})

test('close maps a refused close to 400 terminal-closed', async () => {
  const { call } = build({
    close: () => {
      throw codedError('terminal-closed', '终端服务已经停止')
    }
  })
  const res = await call(`${PREFIX}/close`, postRequest(`${PREFIX}/close`, { id: 't1' }))
  assert.equal(res.statusCode, 400)
  assert.equal(payload(res).code, 'terminal-closed')
})

test('an uncoded failure is 400 and keeps the neutral sendError body', async () => {
  const { call } = build({
    read: async () => {
      throw new Error('boom')
    }
  })
  const res = await call(`${PREFIX}/read`, getRequest(`${PREFIX}/read?id=t&cursor=0&waitMs=0`))
  assert.equal(res.statusCode, 400)
  const body = payload(res)
  assert.deepEqual(Object.keys(body).sort(), ['code', 'error', 'hint', 'hintEn', 'ok', 'retryable'].sort())
  assert.equal(body.ok, false)
  assert.equal(body.error, 'boom')
  assert.equal(body.code, '')
  assert.equal(body.retryable, false)
})

test('a wrong verb answers 405 without touching the manager', async () => {
  const { call, terminal } = build({})
  const cases = [
    [`${PREFIX}/list`, postRequest(`${PREFIX}/list`)],
    [`${PREFIX}/open`, getRequest(`${PREFIX}/open`)],
    [`${PREFIX}/read`, postRequest(`${PREFIX}/read`)],
    [`${PREFIX}/input`, getRequest(`${PREFIX}/input`)],
    [`${PREFIX}/resize`, getRequest(`${PREFIX}/resize`)],
    [`${PREFIX}/snapshot`, postRequest(`${PREFIX}/snapshot`)],
    [`${PREFIX}/close`, getRequest(`${PREFIX}/close`)]
  ]
  for (const [routePath, req] of cases) {
    const res = await call(routePath, req)
    assert.equal(res.statusCode, 405, `405 for ${req.method} ${routePath}`)
    assert.deepEqual(payload(res), { ok: false, error: 'method not allowed' })
  }
  assert.deepEqual(terminal.calls, { list: [], open: [], read: [], input: [], resize: [], snapshot: [], close: [] })
})
