// Multi-line route CRUD (spec G.3).
//
//   GET  /ssh-remote/hosts/routes?hostId=
//        -> { ok, routes:[{id,name,host,port,username,priority,lastOkAt,
//                          lastErrorAt,failCount,source,sourceAlias[,via]}],
//             activeRouteId }
//        `via` (0.6.0 B-02) appears only for a line that jumps through another
//        saved device: `{ deviceId, routeId? }`, no credentials.
//   POST /ssh-remote/hosts/routes  { hostId, op:'add'|'update'|'remove'|'activate', route }
//        -> { ok, routes, activeRouteId, route?, reconnectRequired? }
//        add/update are checked as a jump graph (existence, kind, cycles, depth)
//        because `base` carries the device list; a bad `via` is a 400.
//
// The pure validation/transform functions live in lib/ssh-routes.js; this module
// only reads the body, writes the host through `store.patchHost`, drops the
// pooled connections so the next dial re-reads the new list, and maps errors.
// Route order/candidate selection is *not* duplicated here: lib/ssh.js owns it.
//
// Status codes: 400 for invalid input, `route-none` (delete the last line /
// activate a missing one) and `config-write-failed`; 404 when the device does not
// exist; 405 for a wrong verb. `activate` answers `reconnectRequired:true`, the
// only operation that changes which line the next connection uses.

import {
  activateRoute,
  addRoute,
  removeRoute,
  routeView,
  settleActiveRouteId,
  updateRoute
} from '../ssh-routes.js'
import { errorText, redactText } from '../util.js'
import { readBody, sendError, sendJson } from './support.js'
import { sendRedactedError } from './transfer.js'

const PREFIX = '/ssh-remote/hosts/routes'
const OPS = new Set(['add', 'update', 'remove', 'activate'])

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function methodNotAllowed(res) {
  return sendJson(res, 405, { ok: false, error: 'method not allowed' })
}

function statusForError(error) {
  const code = String(error?.code || '')
  if (code === 'host-not-found' || code === 'known-host-not-found') return 404
  return 400
}

/** GET wire body for one host; the active id always points at an existing line. */
export function routesPayload(host) {
  const routes = Array.isArray(host?.routes) ? host.routes.map(routeView) : []
  return { routes, activeRouteId: settleActiveRouteId(routes, host?.activeRouteId) }
}

function hostOrFail(store, hostId) {
  const host = store.host(hostId)
  if (!host) throw codedError('host-not-found', `设备不存在：${hostId}`)
  return host
}

function bodyHostId(body) {
  const hostId = String(body?.hostId ?? body?.id ?? '').trim()
  if (!hostId) throw codedError('missing-host-id', '缺少设备 id')
  return hostId
}

function bodyRouteId(body) {
  const route = body?.route && typeof body.route === 'object' ? body.route : null
  const id = String(route?.id ?? body?.routeId ?? '').trim()
  if (!id) throw codedError('missing-route-id', '缺少线路 id')
  return id
}

/**
 * Persist one host patch and make the transport forget its pooled connections.
 * The in-memory host is rolled back by `store.patchHost` when the disk write
 * fails, so a failed `config-write-failed` cannot leave the session showing
 * routes that a restart would lose.
 *
 * W7D/F-C: do not add a second, older snapshot here. `patchHost` runs inside the
 * store's mutation queue and restores exactly the record it changed; a snapshot
 * taken before the await would be stale as soon as another route/save request
 * committed while this one was queued, and re-applying it would silently erase a
 * change the user already got a 200 for.
 */
async function writeHost(store, pool, host, patch) {
  let updated
  try {
    updated = await store.patchHost(host.id, patch)
  } catch (error) {
    // H-4: save() failures name `<store.root>/state.json`; the mask keeps this
    // machine's layout out of the 400 body on both entry points (below and the
    // handler's catch-all sendError).
    throw codedError('config-write-failed', `线路配置写入失败：${redactText(errorText(error), { store })}`)
  }
  if (!updated) throw codedError('host-not-found', `设备不存在：${host.id}`)
  // Next dial must read the new list; existing forwards keep riding the current
  // connection until the next reconnect, which is the G.3 remove rule.
  try {
    pool?.closeHost?.(host.id)
  } catch {
    // A pool failure must not fail an already persisted config change.
  }
  return updated
}

async function handleGet({ store }, req, res) {
  const url = new URL(req.url || '/', 'http://localhost')
  const hostId = String(url.searchParams.get('hostId') || '').trim()
  if (!hostId) return sendError(res, 400, codedError('missing-host-id', '缺少设备 id'))
  const host = hostOrFail(store, hostId)
  return sendJson(res, 200, { ok: true, ...routesPayload(host) })
}

async function handlePost({ store, pool }, req, res) {
  const body = await readBody(req)
  const hostId = bodyHostId(body)
  const op = String(body?.op || '').trim()
  if (!OPS.has(op)) return sendError(res, 400, codedError('unknown-route-op', `未知的线路操作：${op || '(空)'}`))
  const host = hostOrFail(store, hostId)
  // The jump graph is only checkable when the device list is readable; a fake
  // store in tests may expose `host()` alone, and the pure helpers then validate
  // the edited line on its own (which is also what they did before 0.6.0).
  const graph = { hosts: Array.isArray(store.hosts) ? store.hosts : undefined, hostId: host.id }
  let patch = null
  let response = {}
  if (op === 'add') {
    const result = addRoute(host.routes, body.route, {
      port: host.port,
      username: host.username,
      activeRouteId: host.activeRouteId,
      ...graph
    })
    patch = { routes: result.routes, activeRouteId: result.activeRouteId }
    response = { route: result.route }
  } else if (op === 'update') {
    const result = updateRoute(host.routes, body.route, graph)
    patch = { routes: result.routes }
    response = { route: result.route }
  } else if (op === 'remove') {
    const result = removeRoute(host.routes, host.activeRouteId, bodyRouteId(body))
    patch = { routes: result.routes, activeRouteId: result.activeRouteId }
    response = { removed: result.removed }
  } else {
    const result = activateRoute(host.routes, bodyRouteId(body))
    patch = { activeRouteId: result.activeRouteId }
    response = { reconnectRequired: true }
  }
  const updated = await writeHost(store, pool, host, patch)
  return sendJson(res, 200, { ok: true, ...routesPayload(updated), ...response })
}

/**
 * @param {object} options
 * @param {object} options.store  Store instance (required; `store.host(id)` + `patchHost`)
 * @param {object} [options.pool] TargetPool; `closeHost` is called after a write
 * @returns {Array<{kind: 'exact', path: string, methods: string[], handler: Function}>}
 */
export function createRouteRoutes({ store, pool = null } = {}) {
  if (!store || typeof store.host !== 'function' || typeof store.patchHost !== 'function') {
    throw new Error('dsh-ssh-remote: expected a Store for the route routes')
  }
  const context = { store, pool }

  // One exact entry for both verbs: the route table dispatches on path only, so
  // two entries for the same path would shadow each other instead of merging.
  const routes = [
    {
      path: PREFIX,
      methods: ['GET', 'POST'],
      handler: async (req, res) => {
        try {
          if (req.method === 'GET') return await handleGet(context, req, res)
          if (req.method === 'POST') return await handlePost(context, req, res)
          return methodNotAllowed(res)
        } catch (error) {
          // H-4: the handler catch-all is the second door for the same fs text
          // (`hostOrFail`/validation errors are catalog copy; this also forwards
          // pool or store failures, so mask before it becomes the 400 body).
          return sendRedactedError(res, statusForError(error), error, { store })
        }
      }
    }
  ]
  return routes.map(({ path, methods, handler }) => ({ kind: 'exact', path, methods, handler }))
}

/**
 * Adapter for lib/routes.js: `registerRouteRoutes({ ...register, store, pool })`.
 * Register before the broad `/ssh-remote/hosts` route (the route table is
 * order-sensitive) so both verbs on `/hosts/routes` win.
 */
export function registerRouteRoutes(register = {}) {
  const routes = createRouteRoutes(register)
  if (typeof register.route === 'function') {
    for (const item of routes) register.route(item.path, item.handler, item.methods)
  }
  return routes
}