// Core-owned `/ssh-remote/jobs` route for the split core package.
//
// `docs/core-service-contract.md` §18 decision 1 puts `/jobs` on core rather than
// on the files package: `jobs.start()` is called from `lib/routes/hosts.js`,
// `hosts-extra.js` and `workspaces.js`, none of which belongs to files, and the
// endpoint is plain infrastructure that every feature package may poll. The
// route registry already allocates the path to `@looooong/dsh-ssh-core`
// (`route-registry.js` OWNERS), so core registers it through its own frozen
// `routes.register` seam exactly like a feature package would.
//
// Wire protocol (unchanged from the legacy handler in `lib/routes/files.js`):
//   GET /ssh-remote/jobs?id=<jobId>  -> {ok: true, job: <snapshot DTO>}
//                                    -> 404 {ok: false, error: 'job not found'}
//   any other verb                   -> 405 {ok: false, error: 'method not allowed'}
//
// This is a faithful port of the legacy body with no behaviour changes:
// 1. The method check happens before the URL is parsed, so a POST never reaches
//    `jobs.get`.
// 2. A missing `id` becomes `''` and therefore a 404, never a listing.
// 3. `jobs.get` and `jobs.snapshot` are not wrapped in try/catch — the legacy
//    handler lets a manager failure propagate to the carrier, and swallowing it
//    here would turn a real fault into a misleading 404.
// 4. The HTTP helpers come from the neutral `lib/http-routes.js`, never from
//    `lib/routes/support.js`, so core does not drag native/local/targets/SSH
//    concerns in just to answer one JSON payload.

import { sendJson } from './vendor/http-routes.js'

const JOBS_PATH = '/ssh-remote/jobs'

function methodNotAllowed(res) {
  return sendJson(res, 405, { ok: false, error: 'method not allowed' })
}

/**
 * Route definitions for the core registry. `jobs` is the shared runtime's
 * JobManager (`get(id)` -> job|null, `snapshot(job)` -> frozen DTO); the
 * manager itself never leaves core, only the snapshot crosses the wire.
 */
export function createJobsRoutes({ jobs } = {}) {
  if (typeof jobs?.get !== 'function' || typeof jobs?.snapshot !== 'function') {
    throw new TypeError('Expected a JobManager with get and snapshot')
  }
  return [{
    kind: 'exact',
    path: JOBS_PATH,
    methods: ['GET'],
    // `async` exactly like the legacy body, so a manager failure surfaces as a
    // rejected handler promise (which the carrier reports) rather than as a
    // synchronous throw the registry wrapper would have to special-case.
    async handler(req, res) {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const url = new URL(req.url, 'http://localhost')
      const job = jobs.get(url.searchParams.get('id') || '')
      if (!job) return sendJson(res, 404, { ok: false, error: 'job not found' })
      return sendJson(res, 200, { ok: true, job: jobs.snapshot(job) })
    }
  }]
}

/**
 * Drop-in for the legacy `registerXxxRoutes({ route, ... })` convention, kept
 * symmetrical with `packages/terminal/routes.js`. The declared `methods` are
 * forwarded as the third argument so an extended `route(path, handler, methods)`
 * keeps the exact GET-only surface; the two-argument helper still works because
 * the handler answers 405 itself.
 */
export function registerJobsRoutes(register = {}) {
  const routes = createJobsRoutes({ jobs: register.jobs })
  if (typeof register.route === 'function') {
    for (const item of routes) register.route(item.path, item.handler, item.methods)
  }
  return routes
}

export { JOBS_PATH }
