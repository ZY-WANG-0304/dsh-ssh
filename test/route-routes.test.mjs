// Coverage for lib/routes/route-routes.js and the pure helpers in
// lib/ssh-routes.js (spec G.3): GET wire shape, add/update/remove/activate,
// validation, 404/400/405 mapping, store persistence + pool.closeHost, the
// last-route rule, active-route reselection, reconnectRequired, and the
// config-write-failed mapping (W7D/F-C: store.patchHost owns the rollback now;
// the route layer no longer keeps a stale snapshot of its own). The transport
// itself (candidate order) is lib/ssh.js's job and is not re-tested here.

import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import {
  addRoute,
  activateRoute,
  nextRouteId,
  normalizeNewRoute,
  removeRoute,
  routeTarget,
  routeView,
  settleActiveRouteId,
  updateRoute
} from '../lib/ssh-routes.js'
import { createRouteRoutes, registerRouteRoutes, routesPayload } from '../lib/routes/route-routes.js'

const PREFIX = '/ssh-remote/hosts/routes'

function routeHost(overrides = {}) {
  return {
    id: 'h1',
    name: 'dev-1',
    host: '10.0.0.5',
    port: 22,
    username: 'deploy',
    os: 'Linux',
    activeRouteId: 'r1',
    routes: [
      {
        id: 'r1',
        name: '默认',
        host: '10.0.0.5',
        port: 22,
        username: 'deploy',
        priority: 0,
        lastOkAt: '2026-11-26T08:00:00.000Z',
        lastErrorAt: '',
        failCount: 2,
        source: 'ssh-config',
        sourceAlias: 'dev-1'
      },
      {
        id: 'r2',
        name: '备用',
        host: '10.0.0.6',
        port: 2222,
        username: 'ops',
        priority: 10,
        lastOkAt: '2026-11-25T08:00:00.000Z',
        lastErrorAt: '2026-11-25T09:00:00.000Z',
        failCount: 1,
        source: 'manual',
        sourceAlias: ''
      }
    ],
    ...overrides
  }
}

function fakeStore(hosts = [], { patchHost = null } = {}) {
  const byId = new Map(hosts.map((row) => [row.id, row]))
  const calls = []
  return {
    calls,
    host: (id) => byId.get(id) || null,
    async patchHost(id, patch) {
      calls.push({ id, patch })
      if (patchHost) return await patchHost(id, patch, byId)
      const host = byId.get(id)
      if (!host) return null
      Object.assign(host, patch)
      return host
    }
  }
}

function fakePool() {
  const closed = []
  return {
    closed,
    closeHost(hostId) {
      closed.push(hostId)
    }
  }
}

function getRequest(url) {
  return { method: 'GET', url }
}

function postRequest(url, body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body ?? {}))])
  stream.method = 'POST'
  stream.url = url
  return stream
}

function rawPostRequest(url, text) {
  const stream = Readable.from([Buffer.from(String(text))])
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

async function call(routes, req) {
  const route = routes.find((row) => row.path === PREFIX)
  assert.ok(route, `missing route ${PREFIX}`)
  const res = fakeResponse()
  await route.handler(req, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

// --- pure helpers -----------------------------------------------------------

test('routeView yields exactly the G.3 GET shape', () => {
  const view = routeView(routeHost().routes[0])
  assert.deepEqual(view, {
    id: 'r1',
    name: '默认',
    host: '10.0.0.5',
    port: 22,
    username: 'deploy',
    priority: 0,
    lastOkAt: '2026-11-26T08:00:00.000Z',
    lastErrorAt: '',
    failCount: 2,
    source: 'ssh-config',
    sourceAlias: 'dev-1'
  })
})

test('routeTarget and nextRouteId', () => {
  assert.equal(routeTarget({ host: '10.0.0.6', port: 2222, username: 'ops' }), 'ops@10.0.0.6:2222')
  assert.equal(routeTarget({ host: '10.0.0.6', port: 22 }), '10.0.0.6:22')
  assert.equal(routeTarget({}), '')
  assert.equal(nextRouteId([]), 'r1')
  assert.equal(nextRouteId([{ id: 'r1' }, { id: 'r3' }]), 'r2')
})

test('addRoute defaults name, port, username and stays manual', () => {
  const result = addRoute(routeHost().routes, { host: '10.0.0.7', priority: '5' }, { port: 22, username: 'deploy', activeRouteId: 'r1' })
  assert.equal(result.route.id, 'r3')
  assert.equal(result.route.name, '线路 3')
  assert.equal(result.route.port, 22)
  assert.equal(result.route.username, 'deploy')
  assert.equal(result.route.priority, 5)
  assert.equal(result.route.source, 'manual')
  assert.equal(result.activeRouteId, 'r1')
  assert.equal(result.routes.length, 3)
})

test('addRoute on an empty list activates the first line', () => {
  const result = addRoute([], { name: '主线', host: '10.0.0.9' }, { port: 2200, username: 'root', activeRouteId: '' })
  assert.equal(result.routes[0].id, 'r1')
  assert.equal(result.routes[0].name, '主线')
  assert.equal(result.routes[0].port, 2200)
  assert.equal(result.routes[0].username, 'root')
  assert.equal(result.activeRouteId, 'r1')
})

test('normalizeNewRoute validates host/username/port/priority/name', () => {
  assert.throws(() => normalizeNewRoute({ host: '  ' }, { username: 'deploy' }), /地址不能为空/u)
  assert.throws(() => normalizeNewRoute({ host: 'a b' }, { username: 'deploy' }), /空格/u)
  assert.throws(() => normalizeNewRoute({ host: 'h', username: 'a:b' }, {}), /冒号/u)
  assert.throws(() => normalizeNewRoute({ host: 'h', port: 70000 }, { username: 'u' }), /1-65535/u)
  assert.throws(() => normalizeNewRoute({ host: 'h', priority: 1000 }, { username: 'u' }), /0-999/u)
  assert.throws(() => normalizeNewRoute({ host: 'h', priority: 1.5 }, { username: 'u' }), /0-999/u)
  assert.throws(() => normalizeNewRoute({ host: 'h', name: 'x'.repeat(65) }, { username: 'u' }), /64/u)
  const ok = normalizeNewRoute({ host: '10.0.0.9', name: ' 线路 A ' }, { username: 'u' })
  assert.equal(ok.name, '线路 A')
  assert.equal(ok.port, 22)
})

test('updateRoute cannot forge source and preserves runtime counters', () => {
  const result = updateRoute(routeHost().routes, {
    id: 'r2',
    name: '备用线路',
    host: '10.0.0.8',
    port: 2201,
    username: 'ops2',
    priority: 20,
    source: 'evil',
    sourceAlias: 'evil'
  })
  const updated = result.routes[1]
  assert.equal(updated.name, '备用线路')
  assert.equal(updated.host, '10.0.0.8')
  assert.equal(updated.port, 2201)
  assert.equal(updated.username, 'ops2')
  assert.equal(updated.priority, 20)
  assert.equal(updated.source, 'manual')
  assert.equal(updated.sourceAlias, '')
  assert.equal(updated.lastOkAt, '2026-11-25T08:00:00.000Z')
  assert.equal(updated.failCount, 1)
  assert.equal(result.routes[0].name, '默认')
})

test('removeRoute reselects the next line and refuses to go to zero', () => {
  const removingActive = removeRoute(routeHost().routes, 'r1', 'r1')
  assert.equal(removingActive.routes.length, 1)
  assert.equal(removingActive.routes[0].id, 'r2')
  assert.equal(removingActive.activeRouteId, 'r2')

  const removingOther = removeRoute(routeHost().routes, 'r1', 'r2')
  assert.equal(removingOther.activeRouteId, 'r1')

  const single = routeHost({ routes: [routeHost().routes[0]], activeRouteId: 'r1' })
  assert.throws(() => removeRoute(single.routes, 'r1', 'r1'), (error) => {
    assert.equal(error.code, 'route-none')
    return true
  })
  assert.throws(() => removeRoute(routeHost().routes, 'r1', 'missing'), /不存在/u)
})

test('activateRoute and settleActiveRouteId', () => {
  const active = activateRoute(routeHost().routes, 'r2')
  assert.equal(active.activeRouteId, 'r2')
  assert.equal(active.routes.length, 2)
  assert.throws(() => activateRoute(routeHost().routes, 'missing'), (error) => error.code === 'route-none')
  assert.equal(settleActiveRouteId(routeHost().routes, 'r2'), 'r2')
  assert.equal(settleActiveRouteId(routeHost().routes, 'gone'), 'r1')
  assert.equal(settleActiveRouteId([], 'r1'), '')
})

// --- GET --------------------------------------------------------------------

test('GET returns the exact G.3 body', async () => {
  const store = fakeStore([routeHost()])
  const routes = createRouteRoutes({ store, pool: fakePool() })
  const { status, body } = await call(routes, getRequest(`${PREFIX}?hostId=h1`))
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.activeRouteId, 'r1')
  assert.equal(body.routes.length, 2)
  assert.deepEqual(body.routes[0], {
    id: 'r1',
    name: '默认',
    host: '10.0.0.5',
    port: 22,
    username: 'deploy',
    priority: 0,
    lastOkAt: '2026-11-26T08:00:00.000Z',
    lastErrorAt: '',
    failCount: 2,
    source: 'ssh-config',
    sourceAlias: 'dev-1'
  })
  assert.equal(store.calls.length, 0)
})

test('GET: 400 for a missing hostId, 404 for an unknown device', async () => {
  const routes = createRouteRoutes({ store: fakeStore([routeHost()]), pool: fakePool() })
  const missing = await call(routes, getRequest(PREFIX))
  assert.equal(missing.status, 400)
  assert.equal(missing.body.code, 'missing-host-id')
  const unknown = await call(routes, getRequest(`${PREFIX}?hostId=nope`))
  assert.equal(unknown.status, 404)
  assert.equal(unknown.body.code, 'host-not-found')
})

test('routesPayload settles a stale activeRouteId to the first line', () => {
  const payload = routesPayload(routeHost({ activeRouteId: 'gone' }))
  assert.equal(payload.activeRouteId, 'r1')
  assert.equal(routesPayload(null).routes.length, 0)
})

// --- POST: add --------------------------------------------------------------

test('POST add appends a manual line, persists it, drops pooled connections', async () => {
  const host = routeHost()
  const store = fakeStore([host])
  const pool = fakePool()
  const routes = createRouteRoutes({ store, pool })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h1',
    op: 'add',
    route: { name: '', host: '10.0.0.7', port: '2200', username: 'ops', priority: '5' }
  }))
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.routes.length, 3)
  assert.equal(body.activeRouteId, 'r1')
  assert.equal(body.route.id, 'r3')
  assert.equal(body.route.name, '线路 3')
  assert.equal(body.route.port, 2200)
  assert.equal(body.route.priority, 5)
  assert.equal(body.route.source, 'manual')
  assert.equal(host.routes.length, 3)
  assert.equal(store.calls.length, 1)
  assert.equal(store.calls[0].id, 'h1')
  assert.deepEqual(pool.closed, ['h1'])
})

test('POST add on a routeless device makes the new line active', async () => {
  const host = routeHost({ id: 'h2', routes: [], activeRouteId: '' })
  const store = fakeStore([host])
  const routes = createRouteRoutes({ store, pool: fakePool() })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h2',
    op: 'add',
    route: { name: '主线', host: '10.0.0.9' }
  }))
  assert.equal(status, 200)
  assert.equal(body.activeRouteId, 'r1')
  assert.equal(body.routes[0].port, 22)
  assert.equal(body.routes[0].username, 'deploy')
})

// --- POST: update -----------------------------------------------------------

test('POST update edits the editable fields only', async () => {
  const host = routeHost()
  const store = fakeStore([host])
  const pool = fakePool()
  const routes = createRouteRoutes({ store, pool })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h1',
    op: 'update',
    route: { id: 'r2', name: '备用线路', host: '10.0.0.8', port: 2201, username: 'ops2', priority: 20, source: 'evil', sourceAlias: 'evil' }
  }))
  assert.equal(status, 200)
  assert.equal(body.route.name, '备用线路')
  assert.equal(body.route.source, 'manual')
  assert.equal(body.route.sourceAlias, '')
  assert.equal(body.routes[1].host, '10.0.0.8')
  assert.equal(host.routes[1].lastOkAt, '2026-11-25T08:00:00.000Z')
  assert.deepEqual(pool.closed, ['h1'])
})

test('POST update: validation errors are 400 and name the field', async () => {
  const routes = createRouteRoutes({ store: fakeStore([routeHost()]), pool: fakePool() })
  const badPriority = await call(routes, postRequest(PREFIX, { hostId: 'h1', op: 'update', route: { id: 'r2', priority: 1.5 } }))
  assert.equal(badPriority.status, 400)
  assert.match(badPriority.body.error, /优先级/u)
  const longName = await call(routes, postRequest(PREFIX, { hostId: 'h1', op: 'update', route: { id: 'r2', name: 'x'.repeat(65) } }))
  assert.equal(longName.status, 400)
  assert.match(longName.body.error, /64/u)
  const missing = await call(routes, postRequest(PREFIX, { hostId: 'h1', op: 'update', route: { id: 'gone', host: '10.0.0.10' } }))
  assert.equal(missing.status, 400)
  assert.match(missing.body.error, /不存在/u)
})

// --- POST: remove -----------------------------------------------------------

test('POST remove the active line reselects the next line', async () => {
  const host = routeHost()
  const store = fakeStore([host])
  const pool = fakePool()
  const routes = createRouteRoutes({ store, pool })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h1',
    op: 'remove',
    route: { id: 'r1' }
  }))
  assert.equal(status, 200)
  assert.equal(body.routes.length, 1)
  assert.equal(body.routes[0].id, 'r2')
  assert.equal(body.activeRouteId, 'r2')
  assert.equal(body.removed.id, 'r1')
  assert.equal(host.routes.length, 1)
  assert.deepEqual(pool.closed, ['h1'])
})

test('POST remove refuses to delete the last line with route-none', async () => {
  const host = routeHost({ routes: [routeHost().routes[0]], activeRouteId: 'r1' })
  const store = fakeStore([host])
  const routes = createRouteRoutes({ store, pool: fakePool() })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h1',
    op: 'remove',
    route: { id: 'r1' }
  }))
  assert.equal(status, 400)
  assert.equal(body.ok, false)
  assert.equal(body.code, 'route-none')
  assert.match(body.error, /最后一条/u)
  assert.equal(host.routes.length, 1)
  assert.equal(store.calls.length, 0)
})

// --- POST: activate ---------------------------------------------------------

test('POST activate writes activeRouteId and asks for a reconnect', async () => {
  const host = routeHost()
  const store = fakeStore([host])
  const pool = fakePool()
  const routes = createRouteRoutes({ store, pool })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h1',
    op: 'activate',
    route: { id: 'r2' }
  }))
  assert.equal(status, 200)
  assert.equal(body.activeRouteId, 'r2')
  assert.equal(body.reconnectRequired, true)
  assert.equal(host.activeRouteId, 'r2')
  assert.deepEqual(pool.closed, ['h1'])
})

test('POST activate an unknown line is route-none', async () => {
  const routes = createRouteRoutes({ store: fakeStore([routeHost()]), pool: fakePool() })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h1',
    op: 'activate',
    route: { id: 'gone' }
  }))
  assert.equal(status, 400)
  assert.equal(body.code, 'route-none')
})

// --- POST: errors -----------------------------------------------------------

test('POST: unknown device is 404, unknown op is 400', async () => {
  const routes = createRouteRoutes({ store: fakeStore([routeHost()]), pool: fakePool() })
  const unknownHost = await call(routes, postRequest(PREFIX, {
    hostId: 'nope',
    op: 'add',
    route: { host: '10.0.0.7' }
  }))
  assert.equal(unknownHost.status, 404)
  assert.equal(unknownHost.body.code, 'host-not-found')
  const unknownOp = await call(routes, postRequest(PREFIX, { hostId: 'h1', op: 'explode', route: {} }))
  assert.equal(unknownOp.status, 400)
  assert.equal(unknownOp.body.code, 'unknown-route-op')
})

test('POST: a disk write failure is config-write-failed; the store, not the route, rolls back', async () => {
  const host = routeHost()
  const failing = fakeStore([host], {
    patchHost: async (id, patch, byId) => {
      // Mimic the real store.patchHost contract: snapshot the record, apply the
      // patch, and restore exactly that snapshot when the write fails. W7D/F-C
      // removed the route layer's second, stale-snapshot rollback: a route-level
      // `previous` would erase a write another request committed in the meantime.
      const record = byId.get(id)
      const previous = structuredClone(record)
      Object.assign(record, patch)
      try {
        throw new Error('EACCES: permission denied, open state.json')
      } catch (error) {
        for (const key of Object.keys(record)) {
          if (!Object.hasOwn(previous, key)) delete record[key]
        }
        for (const [key, value] of Object.entries(previous)) record[key] = structuredClone(value)
        throw error
      }
    }
  })
  const routes = createRouteRoutes({ store: failing, pool: fakePool() })
  const { status, body } = await call(routes, postRequest(PREFIX, {
    hostId: 'h1',
    op: 'update',
    route: { id: 'r2', name: '写盘失败' }
  }))
  assert.equal(status, 400)
  assert.equal(body.ok, false)
  assert.equal(body.code, 'config-write-failed')
  assert.match(body.error, /写入失败/u)
  assert.equal(host.routes[1].name, '备用', 'the store rollback put the line back')
  assert.equal(host.routes.length, 2, 'no half-applied route list is left behind')
})

test('POST: a malformed JSON body is 400, not a crash', async () => {
  const routes = createRouteRoutes({ store: fakeStore([routeHost()]), pool: fakePool() })
  const { status, body } = await call(routes, rawPostRequest(PREFIX, '{oops'))
  assert.equal(status, 400)
  assert.equal(body.ok, false)
})

test('wrong verb is 405 for both handlers', async () => {
  const routes = createRouteRoutes({ store: fakeStore([routeHost()]), pool: fakePool() })
  const req = { method: 'PUT', url: PREFIX }
  const { status } = await call(routes, req)
  assert.equal(status, 405)
})

test('registerRouteRoutes splices one exact entry with both verbs', () => {
  const registered = []
  const returned = registerRouteRoutes({
    store: fakeStore([routeHost()]),
    pool: fakePool(),
    route: (path, handler, methods) => registered.push({ path, handler, methods })
  })
  assert.equal(returned.length, 1)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].path, PREFIX)
  assert.deepEqual(registered[0].methods, ['GET', 'POST'])
  assert.equal(registered[0].handler, returned[0].handler)
})

test('createRouteRoutes requires a usable store', () => {
  assert.throws(() => createRouteRoutes({}), /Store/u)
  assert.throws(() => createRouteRoutes({ store: { host() {} } }), /Store/u)
})