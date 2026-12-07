// `/ssh-remote/jobs` is core-owned infrastructure (`docs/core-service-contract.md`
// §18 decision 1), so this file checks the three things that decision actually
// buys: the handler is a faithful port of the legacy body, the real route
// registry allocates the path to the core package id, and the entry publishes
// exactly that one route through its own frozen `routes.register` seam.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createJobsRoutes, registerJobsRoutes, JOBS_PATH } from '../packages/host-core/jobs-route.js'
import { createRouteRegistry } from '../packages/host-core/route-registry.js'

const CORE = '@looooong/dsh-ssh-core'

/** Minimal Node-style response capture; `sendJson` only uses these members. */
function response() {
  const headers = {}
  return {
    statusCode: 0,
    headers,
    body: undefined,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value },
    end(body) { this.body = body }
  }
}

function request(method, url) {
  return { method, url, headers: {} }
}

function json(res) {
  return JSON.parse(res.body)
}

/** A JobManager double: only the two members the route is allowed to touch. */
function jobManager(jobs = []) {
  const calls = []
  return {
    calls,
    get(id) {
      calls.push(['get', id])
      return jobs.find((job) => job.id === id) || null
    },
    snapshot(job) {
      calls.push(['snapshot', job.id])
      return { id: job.id, title: job.title, state: job.state, lines: [] }
    }
  }
}

test('createJobsRoutes declares one exact GET route on the allocated core path', () => {
  const routes = createJobsRoutes({ jobs: jobManager() })
  assert.equal(routes.length, 1)
  assert.deepEqual(Object.keys(routes[0]).sort(), ['handler', 'kind', 'methods', 'path'])
  assert.equal(routes[0].kind, 'exact')
  assert.equal(routes[0].path, '/ssh-remote/jobs')
  assert.equal(JOBS_PATH, '/ssh-remote/jobs')
  // Explicit `methods` is mandatory: without it the desktop carrier would fall
  // back to `['GET','POST']` (§9.2) and advertise a verb the handler rejects.
  assert.deepEqual(routes[0].methods, ['GET'])
  assert.equal(typeof routes[0].handler, 'function')
})

test('createJobsRoutes requires a JobManager surface', () => {
  for (const jobs of [undefined, null, {}, { get() {} }, { snapshot() {} }]) {
    assert.throws(() => createJobsRoutes({ jobs }), /JobManager/u)
  }
  assert.throws(() => createJobsRoutes(), /JobManager/u)
})

test('GET with a known id answers the snapshot DTO through get() then snapshot()', async () => {
  const jobs = jobManager([{ id: 'job-1', title: '上传', state: 'running' }])
  const [route] = createJobsRoutes({ jobs })
  const res = response()
  await route.handler(request('GET', '/ssh-remote/jobs?id=job-1'), res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(json(res), { ok: true, job: { id: 'job-1', title: '上传', state: 'running', lines: [] } })
  // The order is part of the port: the id lookup happens first, and the DTO is
  // built by `jobs.snapshot(job)` on the record `get` returned.
  assert.deepEqual(jobs.calls, [['get', 'job-1'], ['snapshot', 'job-1']])
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
})

test('a missing or empty id is a 404, never a listing', async () => {
  for (const url of ['/ssh-remote/jobs', '/ssh-remote/jobs?id=', '/ssh-remote/jobs?id=missing']) {
    const jobs = jobManager([{ id: 'job-1', title: 'x', state: 'done' }])
    const [route] = createJobsRoutes({ jobs })
    const res = response()
    await route.handler(request('GET', url), res)
    assert.equal(res.statusCode, 404, url)
    const body = json(res)
    assert.equal(body.ok, false)
    assert.equal(body.error, 'job not found')
    // Legacy `get(url.searchParams.get('id') || '')`: the empty string is still
    // looked up once, and `snapshot` is never reached.
    assert.deepEqual(jobs.calls, [['get', url.includes('missing') ? 'missing' : '']])
  }
})

test('every non-GET verb is a 405 before the id is touched', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
    const jobs = jobManager([{ id: 'job-1', title: 'x', state: 'done' }])
    const [route] = createJobsRoutes({ jobs })
    const res = response()
    await route.handler(request(method, '/ssh-remote/jobs?id=job-1'), res)
    assert.equal(res.statusCode, 405, method)
    assert.equal(json(res).error, 'method not allowed')
    assert.deepEqual(jobs.calls, [], `${method} must not reach the JobManager`)
  }
})

test('the handler stays async like the legacy body and does not swallow manager failures', async () => {
  const jobs = jobManager()
  const [route] = createJobsRoutes({ jobs })
  // The legacy route body is `async (req, res) => {…}`; keeping it async means a
  // manager failure rejects the handler promise, which is what the carrier
  // reports, instead of becoming a synchronous throw inside the registry wrapper.
  assert.equal(route.handler(request('GET', '/ssh-remote/jobs?id=x'), response()) instanceof Promise, true)

  const failure = new Error('job manager exploded')
  const [broken] = createJobsRoutes({ jobs: { get() { throw failure }, snapshot() {} } })
  await assert.rejects(broken.handler(request('GET', '/ssh-remote/jobs?id=x'), response()), (error) => error === failure)
})

test('the real registry allocates /ssh-remote/jobs to the core package id only', () => {
  const mounted = []
  const registry = createRouteRegistry({ mount: (definition) => { mounted.push(definition); return () => {} } })
  const routes = createJobsRoutes({ jobs: jobManager() })
  const dispose = registry.register(CORE, routes)
  assert.equal(typeof dispose, 'function')
  assert.equal(mounted.length, 1)
  assert.equal(mounted[0].path, '/ssh-remote/jobs')
  assert.deepEqual(mounted[0].methods, ['GET'])

  // A second registration of the same (path, method) pair is a duplicate...
  assert.throws(() => registry.register(CORE, routes), /Duplicate route: GET \/ssh-remote\/jobs/u)
  // ...and no feature package can take the path away from core (§9.2 owner table).
  for (const owner of ['@looooong/dsh-ssh-terminal', '@looooong/dsh-ssh-files']) {
    assert.throws(() => registry.register(owner, routes), /not allocated to this feature/u, owner)
  }
  registry.dispose()
})

test('registerJobsRoutes adapts to the legacy register.route convention', () => {
  const jobs = jobManager()
  const calls = []
  const routes = registerJobsRoutes({ jobs, route: (path, handler, methods) => calls.push({ path, handler, methods }) })
  assert.equal(routes.length, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/ssh-remote/jobs')
  assert.equal(calls[0].handler, routes[0].handler)
  // The declared methods ride along so a three-argument `route()` helper keeps
  // the GET-only surface; the two-argument helper still gets a 405 answer.
  assert.deepEqual(calls[0].methods, ['GET'])
  assert.deepEqual(registerJobsRoutes({ jobs }).length, 1)
})
