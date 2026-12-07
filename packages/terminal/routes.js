// Terminal routes (spec D.3) for the split terminal capability package:
// list / open / read / input / resize / snapshot / close. Handlers are the usual
// Node-style `(req, res)` pair used by every route module in this repository;
// `createTerminalRoutes()` returns the route definitions so the integrator can
// splice them into the route table, and `registerTerminalRoutes(register)` is a
// drop-in for the existing `registerXxxRoutes({ route, ... })` convention.
//
// Wire protocol (response shapes are exact; spec D.3):
//   GET  /ssh-remote/terminal/list?hostId=            -> {ok, terminals}
//   POST /ssh-remote/terminal/open {hostId,cwd,cols,rows}
//                                                     -> {ok, id, title, cwd, cols, rows, state, cursor, snapshot:{base64}}
//   GET  /ssh-remote/terminal/read?id=&cursor=&waitMs= -> {ok, cursor, data:[<base64>], state, exitCode?, title?, reset?}
//   POST /ssh-remote/terminal/input {id,data}          -> {ok}
//   POST /ssh-remote/terminal/resize {id,cols,rows}    -> {ok, cols, rows}
//   GET  /ssh-remote/terminal/snapshot?id=             -> {ok, snapshot:{base64}, cursor, title, state}
//   POST /ssh-remote/terminal/close {id}               -> {ok, state:'closed'}
//
// Status codes follow spec 0.4: only 400/404/405. A missing/recycled session on
// read/snapshot is 404 `terminal-closed`; every other terminal failure is 400.
//
// The read route is a long poll: it keeps the response open until there is
// output, the session ends, `waitMs` expires, or the client disconnects. A
// disconnected request (`req` 'close') aborts the manager waiter and clears its
// timer, so a crashed page cannot leave a 15 s timer behind.
//
// This is a faithful port of `lib/routes/terminal.js` with two deliberate
// differences (see `docs/core-service-contract.md` §17.2):
// 1. The HTTP helpers come from the neutral `lib/http-routes.js`, never from
//    `lib/routes/support.js` (which would drag native/local/targets/SSH/route
//    concerns into a split feature package).
// 2. `terminal.list(hostId)` is async in the ported manager (it validates the
//    device through Core), so the list handler awaits it. Everything else is
//    1:1 with the legacy module.

import { readBody, sendError, sendJson } from './vendor/http-routes.js'

const PREFIX = '/ssh-remote/terminal'

/** Route-level bounds from D.3; the manager clamps the PTY geometry as well. */
export const TERMINAL_ROUTE_LIMITS = Object.freeze({
  waitMs: 15000,
  maxWaitMs: 15000,
  inputBytes: 64 * 1024,
  minSize: 2,
  maxSize: 500,
  defaultCols: 80,
  defaultRows: 24
})

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function methodNotAllowed(res) {
  return sendJson(res, 405, { ok: false, error: 'method not allowed' })
}

function statusForError(routeName, error) {
  const code = String(error?.code || '')
  // `terminal-closed` means "gone" for resource reads, but a refused write on
  // an ended session is a plain request error.
  if (code === 'terminal-closed') return routeName === 'read' || routeName === 'snapshot' ? 404 : 400
  return 400
}

/** D.3: cols/rows default to 80x24 and are clamped into 2..500. */
function geometryValue(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(TERMINAL_ROUTE_LIMITS.minSize, Math.min(TERMINAL_ROUTE_LIMITS.maxSize, Math.round(number)))
}

function cursorValue(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return 0
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.floor(value)
}

function waitMsValue(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return TERMINAL_ROUTE_LIMITS.waitMs
  const value = Number(raw)
  if (!Number.isFinite(value)) return TERMINAL_ROUTE_LIMITS.waitMs
  return Math.max(0, Math.min(TERMINAL_ROUTE_LIMITS.maxWaitMs, Math.floor(value)))
}

function removeRequestListener(req, event, handler) {
  if (!req || typeof req.on !== 'function') return
  if (typeof req.off === 'function') req.off(event, handler)
  else if (typeof req.removeListener === 'function') req.removeListener(event, handler)
}

/**
 * The client always sends `Buffer.toString('base64')`. `Buffer.from(str,
 * 'base64')` is lenient (it drops junk and accepts bad padding), so validate a
 * strict round-trip first: junk must not reach the remote PTY.
 */
function inputDataValue(raw) {
  if (typeof raw !== 'string') throw new Error('data 必须是 base64 字符串')
  if (raw === '') return { data: '', bytes: 0 }
  if (raw.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(raw)) {
    throw new Error('data 必须是 base64 字符串')
  }
  const decoded = Buffer.from(raw, 'base64')
  if (decoded.toString('base64') !== raw) throw new Error('data 必须是 base64 字符串')
  return { data: raw, bytes: decoded.length }
}

/**
 * @param {object} options
 * @param {object} options.terminal  TerminalManager instance (required)
 * @returns {Array<{kind: 'exact', path: string, methods: string[], handler: Function}>}
 */
export function createTerminalRoutes({ terminal } = {}) {
  if (!terminal || typeof terminal.open !== 'function' || typeof terminal.read !== 'function') {
    throw new Error('dsh-ssh-remote: expected a TerminalManager for the terminal routes')
  }

  const guarded = (name, run) => async (req, res) => {
    try {
      return await run(req, res)
    } catch (error) {
      return sendError(res, statusForError(name, error), error)
    }
  }

  const routes = [
    {
      path: `${PREFIX}/list`,
      methods: ['GET'],
      handler: guarded('list', async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        const url = new URL(req.url || '/', 'http://localhost')
        const hostId = String(url.searchParams.get('hostId') || '')
        // Port difference 2: the split manager resolves the device through Core,
        // which makes `list` async. Await it so the response keeps the D.3 shape.
        const terminals = await terminal.list(hostId)
        return sendJson(res, 200, { ok: true, terminals })
      })
    },
    {
      path: `${PREFIX}/open`,
      methods: ['POST'],
      handler: guarded('open', async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        const body = await readBody(req)
        const hostId = String(body.hostId || '').trim()
        if (!hostId) throw codedError('terminal-offline', '缺少设备参数 hostId')
        const opened = await terminal.open(hostId, {
          cwd: typeof body.cwd === 'string' ? body.cwd : '',
          cols: geometryValue(body.cols, TERMINAL_ROUTE_LIMITS.defaultCols),
          rows: geometryValue(body.rows, TERMINAL_ROUTE_LIMITS.defaultRows)
        })
        return sendJson(res, 200, { ok: true, ...opened })
      })
    },
    {
      path: `${PREFIX}/read`,
      methods: ['GET'],
      handler: guarded('read', async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        const url = new URL(req.url || '/', 'http://localhost')
        const id = String(url.searchParams.get('id') || '')
        const cursor = cursorValue(url.searchParams.get('cursor'))
        const waitMs = waitMsValue(url.searchParams.get('waitMs'))
        const controller = new AbortController()
        const onClose = () => controller.abort()
        req.on?.('close', onClose)
        try {
          const result = await terminal.read(id, { cursor, waitMs, signal: controller.signal })
          return sendJson(res, 200, { ok: true, ...result })
        } finally {
          removeRequestListener(req, 'close', onClose)
        }
      })
    },
    {
      path: `${PREFIX}/input`,
      methods: ['POST'],
      handler: guarded('input', async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        const body = await readBody(req)
        const id = String(body.id || '')
        const input = inputDataValue(body.data)
        if (input.bytes > TERMINAL_ROUTE_LIMITS.inputBytes) {
          throw new Error(`终端输入过大（单次最多 ${Math.floor(TERMINAL_ROUTE_LIMITS.inputBytes / 1024)} KB）`)
        }
        terminal.input(id, input.data)
        return sendJson(res, 200, { ok: true })
      })
    },
    {
      path: `${PREFIX}/resize`,
      methods: ['POST'],
      handler: guarded('resize', async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        const body = await readBody(req)
        const id = String(body.id || '')
        const resized = terminal.resize(id, body.cols, body.rows)
        return sendJson(res, 200, { ok: true, cols: resized.cols, rows: resized.rows })
      })
    },
    {
      path: `${PREFIX}/snapshot`,
      methods: ['GET'],
      handler: guarded('snapshot', async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        const url = new URL(req.url || '/', 'http://localhost')
        const id = String(url.searchParams.get('id') || '')
        const snapshot = await terminal.snapshot(id)
        return sendJson(res, 200, { ok: true, ...snapshot })
      })
    },
    {
      path: `${PREFIX}/close`,
      methods: ['POST'],
      handler: guarded('close', async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        const body = await readBody(req)
        terminal.close(String(body.id || ''))
        return sendJson(res, 200, { ok: true, state: 'closed' })
      })
    }
  ]
  return routes.map(({ path, methods, handler }) => ({ kind: 'exact', path, methods, handler }))
}

/**
 * Convenience adapter for the split route carrier, matching the other route
 * modules: `registerTerminalRoutes({ ...register, terminal })`. The declared
 * `methods` are forwarded as the third argument so an extended
 * `route(path, handler, methods)` can keep the exact GET/POST surface on both
 * carriers; the existing two-argument helper still works (handlers answer 405
 * for a wrong verb).
 */
export function registerTerminalRoutes(register = {}) {
  const routes = createTerminalRoutes(register)
  if (typeof register.route === 'function') {
    for (const item of routes) register.route(item.path, item.handler, item.methods)
  }
  return routes
}
