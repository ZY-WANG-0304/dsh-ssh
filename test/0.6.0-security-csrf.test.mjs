// 0.6.0 Wave 3 SEC-10：本地 JSON 接口的跨站请求防护。
//
// 背景：插件路由挂在 DSH 的 webServer 上，浏览器里任意第三方页面都能向
// 127.0.0.1:<port> 发「简单请求」POST（不触发预检）或导航式 GET。这里不做
// 完整 CSRF token，只做同源/跨站的最小校验：
//   - 无 Origin（桌面 connection 载体、curl、宿主自身调用）放行；
//   - Origin 的 host:port 与 Host 相同放行；
//   - Origin: null / 跨站 Origin / Sec-Fetch-Site: cross-site|same-site → 403。
// 只拦写方法与 SIDE_EFFECT_GETS 里的有副作用 GET。桌面载体的适配层不转发
// 请求头，所以进程内 IPC 天然放行 —— 这条也有断言，避免以后把桌面调用拦死。
import assert from 'node:assert/strict'
import test from 'node:test'

import { connectionRoute } from '../lib/connection-route.js'
import {
  SIDE_EFFECT_GETS,
  evaluateLocalOrigin,
  registerTransports,
  requiresLocalOrigin
} from '../lib/routes.js'

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    setHeader(key, value) {
      this.headers[String(key).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

function fakeRequest({ method = 'GET', headers = null } = {}) {
  const req = { method, url: '/' }
  if (headers !== null) req.headers = headers
  return req
}

/** Register a route table through both fake carriers and return the items. */
function withCarriers(routes, { log = () => {} } = {}) {
  const web = []
  const desktop = []
  const ctx = {
    inject(names, callback) {
      const carrier = names.includes('webServer')
        ? { register: (item) => { web.push(item); return () => {} } }
        : { fetch: { register: (item) => { desktop.push(item); return () => {} } } }
      callback({ get: () => carrier })
    }
  }
  const dispose = registerTransports(ctx, routes, log)
  return { web, desktop, dispose }
}

function routeTable(handler) {
  return [
    { kind: 'exact', path: '/ssh-remote/hosts/save', handler },
    { kind: 'exact', path: '/ssh-remote/hosts', handler },
    { kind: 'exact', path: '/ssh-remote/hosts/info', handler },
    { kind: 'exact', path: '/ssh-remote/runtime/visibility', handler }
  ]
}

async function call(item, request) {
  const res = fakeResponse()
  await item.handler(request, res)
  return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : null }
}

function originHeaders({ origin = '', host = '127.0.0.1:50502', site = '' } = {}) {
  const headers = {}
  if (origin) headers.origin = origin
  if (host) headers.host = host
  if (site) headers['sec-fetch-site'] = site
  return headers
}

// ---------------------------------------------------------------------------
// 纯函数判定
// ---------------------------------------------------------------------------

test('SEC-10 requiresLocalOrigin: write verbs and known side-effect GETs only', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
    assert.equal(requiresLocalOrigin({ method }, '/ssh-remote/hosts'), true, method)
  }
  assert.equal(requiresLocalOrigin({ method: 'GET' }, '/ssh-remote/hosts'), false)
  assert.equal(requiresLocalOrigin({ method: 'HEAD' }, '/ssh-remote/hosts'), false)
  for (const path of SIDE_EFFECT_GETS) {
    assert.equal(requiresLocalOrigin({ method: 'GET' }, path), true, `side-effect GET must be guarded: ${path}`)
  }
  // The audit named these three explicitly; a future edit must not drop them.
  for (const path of ['/ssh-remote/bridge/compact', '/ssh-remote/hosts/info', '/ssh-remote/workspaces']) {
    assert.equal(SIDE_EFFECT_GETS.has(path), true, `${path} must stay guarded`)
  }
  // An unrecognised verb is not provably read-only.
  assert.equal(requiresLocalOrigin({ method: 'PROPFIND' }, '/ssh-remote/hosts'), true)
})

test('SEC-10 evaluateLocalOrigin: same-origin, no-origin and cross-origin branches', () => {
  const same = evaluateLocalOrigin({ headers: originHeaders({ origin: 'http://127.0.0.1:50502' }) })
  assert.deepEqual(same, { allowed: true, reason: 'same-origin' })

  assert.equal(evaluateLocalOrigin({ headers: originHeaders() }).allowed, true)
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ origin: 'https://evil.example' }) }).allowed, false)
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ origin: 'null' }) }).allowed, false)
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ origin: 'file:///tmp/x.html' }) }).allowed, false)
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ origin: 'http://127.0.0.1:1' }) }).allowed, false)
  // Browser navigation/form provenance without an Origin header.
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ site: 'cross-site' }) }).allowed, false)
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ site: 'same-site' }) }).allowed, false)
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ site: 'none' }) }).allowed, true)
  // Default port spelled one way in Origin and the other in Host.
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ origin: 'http://127.0.0.1', host: '127.0.0.1' }) }).allowed, true)
  // IPv6 Host/Origin.
  assert.equal(evaluateLocalOrigin({
    headers: originHeaders({ origin: 'http://[::1]:50502', host: '[::1]:50502' })
  }).allowed, true)
  // A proxy may only supply x-forwarded-host.
  assert.equal(evaluateLocalOrigin({
    headers: { origin: 'http://127.0.0.1:50502', 'x-forwarded-host': '127.0.0.1:50502' }
  }).allowed, true)
  // Origin present but no authority to compare: only loopback origins pass.
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ origin: 'http://127.0.0.1:50502', host: '' }) }).allowed, true)
  assert.equal(evaluateLocalOrigin({ headers: originHeaders({ origin: 'https://evil.example', host: '' }) }).allowed, false)
  // A web `Headers` instance works too (some carriers pass one).
  const webHeaders = new Headers()
  webHeaders.set('origin', 'https://evil.example')
  webHeaders.set('host', '127.0.0.1:50502')
  assert.equal(evaluateLocalOrigin({ headers: webHeaders }).allowed, false)
})

// ---------------------------------------------------------------------------
// 载体级：守卫真的挡在处理器前面
// ---------------------------------------------------------------------------

test('SEC-10 web carrier: a cross-origin write gets 403 and never reaches the handler', async () => {
  const calls = []
  const logs = []
  const { web } = withCarriers(routeTable(async (req, res) => {
    calls.push(req.method)
    res.statusCode = 200
    res.end('{"ok":true}')
  }), { log: (level, line) => logs.push(`${level} ${line}`) })
  const save = web.find((item) => item.path === '/ssh-remote/hosts/save')

  const blocked = await call(save, fakeRequest({
    method: 'POST',
    headers: originHeaders({ origin: 'https://evil.example' })
  }))
  assert.equal(blocked.status, 403)
  assert.equal(blocked.body.ok, false)
  assert.equal(blocked.body.code, 'origin-rejected')
  assert.match(blocked.body.error, /跨站/u)
  assert.equal(blocked.headers['cache-control'], 'no-store')
  assert.deepEqual(calls, [], 'the handler must not run for a blocked request')
  assert.equal(logs.some((line) => line.includes('blocked a cross-origin request')), true)

  const allowed = await call(save, fakeRequest({
    method: 'POST',
    headers: originHeaders({ origin: 'http://127.0.0.1:50502' })
  }))
  assert.equal(allowed.status, 200)
  assert.deepEqual(calls, ['POST'])
})

test('SEC-10 web carrier: no headers, no Origin, and sec-fetch-site=none all pass', async () => {
  const calls = []
  const { web } = withCarriers(routeTable(async (req, res) => {
    calls.push(`${req.method}:${req.url}`)
    res.statusCode = 200
    res.end('{"ok":true}')
  }))
  const save = web.find((item) => item.path === '/ssh-remote/hosts/save')

  // Desktop/test style request object without a headers bag.
  assert.equal((await call(save, fakeRequest({ method: 'POST' }))).status, 200)
  // curl / host process: headers exist but no Origin.
  assert.equal((await call(save, fakeRequest({ method: 'POST', headers: originHeaders() }))).status, 200)
  // Top-level navigation (no Origin, provenance "none"): local UI entry point.
  assert.equal((await call(save, fakeRequest({ method: 'POST', headers: originHeaders({ site: 'none' }) }))).status, 200)
  assert.equal(calls.length, 3)
})

test('SEC-10 web carrier: read-only GETs stay open, side-effect GETs are guarded', async () => {
  const calls = []
  const { web } = withCarriers(routeTable(async (req, res) => {
    calls.push(req.url)
    res.statusCode = 200
    res.end('{"ok":true}')
  }))
  const read = web.find((item) => item.path === '/ssh-remote/hosts')
  const info = web.find((item) => item.path === '/ssh-remote/hosts/info')

  // A cross-site page can read nothing from this, so the read-only GET is not
  // blocked (less breakage for embeddings/proxies).
  assert.equal((await call(read, fakeRequest({ headers: originHeaders({ origin: 'https://evil.example' }) }))).status, 200)
  // A GET that probes/executes is guarded like a write.
  assert.equal((await call(info, fakeRequest({ headers: originHeaders({ origin: 'https://evil.example' }) }))).status, 403)
  assert.equal((await call(info, fakeRequest({ headers: originHeaders({ site: 'cross-site' }) }))).status, 403)
  assert.equal((await call(info, fakeRequest({ headers: originHeaders({ origin: 'http://127.0.0.1:50502' }) }))).status, 200)
  assert.deepEqual(calls, ['/', '/'])
})

test('SEC-10 web carrier: helpers pushed straight into the table are guarded too', async () => {
  const calls = []
  const { web } = withCarriers(routeTable(async (req, res) => {
    calls.push(req.method)
    res.statusCode = 200
    res.end('{"ok":true}')
  }))
  const visibility = web.find((item) => item.path === '/ssh-remote/runtime/visibility')
  const blocked = await call(visibility, fakeRequest({
    method: 'POST',
    headers: originHeaders({ origin: 'https://evil.example' })
  }))
  assert.equal(blocked.status, 403)
  assert.deepEqual(calls, [])
})

test('SEC-10 desktop carrier: request headers are not forwarded, so in-process calls pass', async () => {
  const calls = []
  const { desktop } = withCarriers(routeTable(async (req, res) => {
    calls.push(req.method)
    res.statusCode = 200
    res.end('{"ok":true}')
  }))
  const save = desktop.find((item) => item.path === '/api/ssh-remote/hosts/save')
  assert.ok(save, 'the desktop carrier must expose the same guarded surface')
  const request = new Request('http://127.0.0.1:50502/api/ssh-remote/hosts/save', {
    method: 'POST',
    headers: { origin: 'https://evil.example', host: '127.0.0.1:50502' },
    body: ''
  })
  const response = await save.fetch(request)
  assert.equal(response.status, 200)
  assert.deepEqual(calls, ['POST'])
})

test('SEC-10 connectionRoute still adapts a guarded item (shape contract)', () => {
  const adapted = connectionRoute({
    path: '/ssh-remote/hosts/save',
    methods: ['POST'],
    handler: async () => {}
  })
  assert.equal(adapted.path, '/api/ssh-remote/hosts/save')
  assert.deepEqual(adapted.methods, ['POST'])
  assert.equal(typeof adapted.fetch, 'function')
})
