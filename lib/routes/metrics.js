// Device health metrics route (spec G.2).
//
//   GET /ssh-remote/hosts/metrics?id=&fresh=&minAgeMs=
//     -> { ok, at, uptimeSec, cpu:{count,load1,load5,load15},
//          memory:{totalBytes,availableBytes}, disk:[{mount,totalBytes,availableBytes}],
//          latencyMs, stale, error? }
//
// `minAgeMs` is optional and only affects refresh sharing: a cached sample
// younger than it is returned even when `fresh=1`, so several windows can poll
// the device without one SSH sample each. Invalid values are ignored (0 = off);
// a bare `fresh=1` still forces a new sample and the 15s TTL is unchanged.
//
// Status codes: 404 when the device id is unknown (`设备不存在`), 400 with the
// adjacent catalogued code when the device is offline and there is no older
// sample to degrade to. When an older sample exists the route answers 200 with
// `stale:true` and the failure message, which is the G.1 degradation rule the
// health cards rely on. Wrong verb is 405, as in lib/routes/terminal.js.
//
// The cache itself lives in lib/host-metrics.js so the parsing/caching tests do
// not need an HTTP layer; `metrics` is injectable for route-level tests.

import { MetricsCache, normalizeMinAgeMs } from '../host-metrics.js'
import { sendError, sendJson } from './support.js'
import { sendRedactedError } from './transfer.js'

const PREFIX = '/ssh-remote/hosts/metrics'

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function methodNotAllowed(res) {
  return sendJson(res, 405, { ok: false, error: 'method not allowed' })
}

function truthyFlag(raw) {
  const value = String(raw ?? '').trim().toLowerCase()
  return value === '1' || value === 'true' || value === 'yes'
}

/**
 * @param {object} options
 * @param {object} options.store   Store instance (required; `store.host(id)`)
 * @param {object} options.pool    TargetPool passed to the metrics cache
 * @param {MetricsCache} [options.metrics]  Injectable cache (tests, reuse)
 * @returns {Array<{kind: 'exact', path: string, methods: string[], handler: Function}>}
 */
export function createMetricsRoutes({ store, pool = null, metrics = null } = {}) {
  if (!store || typeof store.host !== 'function') {
    throw new Error('dsh-ssh-remote: expected a Store for the metrics routes')
  }
  const cache = metrics instanceof MetricsCache ? metrics : new MetricsCache({ pool })
  if (!(metrics instanceof MetricsCache) && pool) cache.attachPool(pool)

  const routes = [
    {
      path: PREFIX,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        const url = new URL(req.url || '/', 'http://localhost')
        const id = String(url.searchParams.get('id') || '').trim()
        if (!id) return sendError(res, 400, codedError('missing-host-id', '缺少设备 id'))
        const host = store.host(id)
        if (!host) return sendError(res, 404, codedError('host-not-found', `设备不存在：${id}`))
        const fresh = truthyFlag(url.searchParams.get('fresh'))
        // Optional share window for automatic pollers; bad input degrades to 0
        // (old behaviour) instead of rejecting the health request.
        const minAgeMs = normalizeMinAgeMs(url.searchParams.get('minAgeMs'))
        try {
          const sample = await cache.read(host, { fresh, minAgeMs })
          return sendJson(res, 200, { ok: true, ...sample })
        } catch (error) {
          // No older sample: the device is offline/unreachable and the body must
          // say so with an actionable code instead of a blank dashboard.
          // H-4: host-metrics decorates the failure with the raw producer text
          // (a connect failure can name `<home>/.ssh/<key>`); mask its readable
          // half before it becomes the 400 body.
          return sendRedactedError(res, 400, error, { store })
        }
      }
    }
  ]
  return routes.map(({ path, methods, handler }) => ({ kind: 'exact', path, methods, handler }))
}

/**
 * Adapter for lib/routes.js: `registerMetricsRoutes({ ...register, store, pool })`.
 * Must be registered before the broad `/ssh-remote/hosts` route so the exact
 * metrics path wins; the route table's order is significant.
 */
export function registerMetricsRoutes(register = {}) {
  const routes = createMetricsRoutes(register)
  if (typeof register.route === 'function') {
    for (const item of routes) register.route(item.path, item.handler, item.methods)
  }
  return routes
}