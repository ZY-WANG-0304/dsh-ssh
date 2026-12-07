// 0.6.0 Wave 4B F-01（SEC-10 补强）：Host 归属围栏 —— DNS 重绑定防御回归。
//
// 背景（人话版）：浏览器判断「两个地址是不是同源」只看 `协议://域名:端口`
// 字符串。攻击者让用户打开自己的页面 evil.example，再把 evil.example 的 DNS
// 解析改到 127.0.0.1；浏览器仍以为页面和本机插件端口同源，于是请求带着
// Origin: https://evil.example 与 Host: evil.example —— 旧守卫只比较这两个值
// 相等就放行。Host 是页面唯一无法伪造的头（浏览器按它以为的 URL 填写），所以
// Host 必须归属本机（loopback / IP 字面量）或部署显式声明的 trustedHosts。
//
// 本文件覆盖：纯函数分支、载体级 403（写请求 / 只读 GET / 无 Origin 旧客户端）、
// trustedHosts 的「精确 host:port」与「裸 host 任意端口」语义、环境变量与宿主
// connection.trustedHosts 两种配置来源、畸形配置的丢弃。原有
// 0.6.0-security-csrf.test.mjs 继续钉住跨站/同源各旧分支，两边的断言不重叠。
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TRUSTED_HOSTS_ENV,
  evaluateHostOwnership,
  evaluateLocalOrigin,
  parseTrustedHosts,
  registerTransports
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

/**
 * Register a route table through both fake carriers. `connection` optionally
 * stands in for the host's `connection` service (it is where a `dsh web
 * --trusted-host` deployment publishes its declared authorities).
 */
function withCarriers(routes, { log = () => {}, options = {}, connection = null } = {}) {
  const web = []
  const desktop = []
  const connectionService = connection ?? {}
  if (!connectionService.fetch || typeof connectionService.fetch.register !== 'function') {
    connectionService.fetch = {
      register: (item) => {
        desktop.push(item)
        return () => {}
      }
    }
  }
  const ctx = {
    inject(names, callback) {
      if (names.includes('webServer')) {
        callback({
          get: () => ({
            register: (item) => {
              web.push(item)
              return () => {}
            }
          })
        })
        return
      }
      if (names.includes('connection')) {
        callback({ get: () => connectionService })
      }
    }
  }
  const dispose = registerTransports(ctx, routes, log, options)
  return { web, desktop, dispose }
}

function routeTable(handler) {
  return [
    { kind: 'exact', path: '/ssh-remote/hosts/save', handler },
    { kind: 'exact', path: '/ssh-remote/hosts', handler },
    { kind: 'exact', path: '/ssh-remote/hosts/info', handler }
  ]
}

async function call(item, request) {
  const res = fakeResponse()
  await item.handler(request, res)
  return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : null }
}

function headersOf({ origin = '', host = '127.0.0.1:50502', site = '', forwardedHost = '' } = {}) {
  const headers = {}
  if (origin) headers.origin = origin
  if (host) headers.host = host
  if (site) headers['sec-fetch-site'] = site
  if (forwardedHost) headers['x-forwarded-host'] = forwardedHost
  return headers
}

function handlerOf(calls) {
  return async (req, res) => {
    calls.push(`${req.method}:${req.url}`)
    res.statusCode = 200
    res.end('{"ok":true}')
  }
}

// ---------------------------------------------------------------------------
// 纯函数判定
// ---------------------------------------------------------------------------

test('F-01 重绑定：Origin 与 Host 相等也不再放行（Host 是攻击者域名）', () => {
  // 这就是攻击形状：浏览器认为页面在 evil.example 上，Host 与 Origin 都写
  // evil.example，旧守卫的 sameAuthority 判定为 true。
  assert.deepEqual(
    evaluateLocalOrigin({ headers: headersOf({ origin: 'https://evil.example:50502', host: 'evil.example:50502' }) }),
    { allowed: false, reason: 'host-not-local' }
  )
  // 浏览器同源 GET 不带 Origin，只靠 Host 识别重绑定。
  assert.deepEqual(
    evaluateHostOwnership({ headers: headersOf({ host: 'evil.example:50502', site: 'same-origin' }) }),
    { allowed: false, reason: 'host-not-local' }
  )
  // 无端口的域名形状同样拒绝。
  assert.equal(
    evaluateLocalOrigin({ headers: headersOf({ origin: 'https://evil.example', host: 'evil.example' }) }).allowed,
    false
  )
})

test('F-01 正常使用：loopback / IP 字面量（带端口、大小写、IPv6）仍然放行', () => {
  for (const [origin, host] of [
    ['http://127.0.0.1:50502', '127.0.0.1:50502'],
    ['http://localhost:50502', 'localhost:50502'],
    ['http://LOCALHOST:50502', 'LocalHost:50502'],
    ['http://[::1]:50502', '[::1]:50502'],
    ['http://192.168.1.5:50502', '192.168.1.5:50502'],
    ['http://203.0.113.9:50502', '203.0.113.9:50502'],
    ['http://[2001:db8::1]:50502', '[2001:db8::1]:50502']
  ]) {
    assert.deepEqual(
      evaluateLocalOrigin({ headers: headersOf({ origin, host }) }),
      { allowed: true, reason: 'same-origin' },
      `${origin} / ${host}`
    )
  }
  // 默认端口两侧写法不同（http 默认 80 被 Origin 省略、Host 也省略）。
  assert.equal(
    evaluateLocalOrigin({ headers: headersOf({ origin: 'http://127.0.0.1', host: '127.0.0.1' }) }).allowed,
    true
  )
  // 代理只给 x-forwarded-host 时，loopback 仍按旧规则放行。
  assert.equal(
    evaluateLocalOrigin({ headers: { origin: 'http://127.0.0.1:50502', 'x-forwarded-host': '127.0.0.1:50502' } }).allowed,
    true
  )
  // 代理把 Host 改写成 loopback、Origin 仍是公网域名：保持 cross-origin 拒绝
  // （部署约束，需要 trustedHosts 才能用域名访问，见下一条）。
  assert.equal(
    evaluateLocalOrigin({
      headers: headersOf({ origin: 'https://dsh.example.com', host: '127.0.0.1:50502', forwardedHost: 'dsh.example.com' })
    }).allowed,
    false
  )
})

test('F-01 跨站 Origin 与 Host 不等仍拒绝（旧分支不变）', () => {
  assert.deepEqual(
    evaluateLocalOrigin({ headers: headersOf({ origin: 'https://evil.example:50502', host: '127.0.0.1:50502' }) }),
    { allowed: false, reason: 'cross-origin' }
  )
  assert.equal(
    evaluateLocalOrigin({ headers: headersOf({ origin: 'http://127.0.0.1:50502', host: '127.0.0.1:50503' }) }).allowed,
    false
  )
})

test('F-01 Host 归属：未知域名/畸形 Host 拒绝，空 Host 保持旧行为', () => {
  assert.deepEqual(
    evaluateHostOwnership({ headers: headersOf({ host: 'evil.example:50502' }) }),
    { allowed: false, reason: 'host-not-local' }
  )
  assert.deepEqual(
    evaluateHostOwnership({ headers: headersOf({ host: '[' }) }),
    { allowed: false, reason: 'bad-host' }
  )
  assert.equal(evaluateHostOwnership({ headers: headersOf({ host: 'evil.example/path' }) }).allowed, false)
  // 空 Host（HTTP/1.0、极少见）与没有 headers（桌面载体）保持放行，与原行为一致。
  assert.deepEqual(evaluateHostOwnership({ headers: headersOf({ host: '' }) }), { allowed: true, reason: 'no-host' })
  assert.deepEqual(evaluateHostOwnership({ headers: null }), { allowed: true, reason: 'no-headers' })
  // 没有 Host 时 Origin 分支维持旧规则：loopback Origin 放行，其它拒绝。
  assert.equal(evaluateLocalOrigin({ headers: { origin: 'http://127.0.0.1:50502' } }).allowed, true)
  assert.equal(evaluateLocalOrigin({ headers: { origin: 'https://evil.example' } }).allowed, false)
})

test('F-01 trustedHosts：精确 host:port 与裸 host（任意端口）两种语义', () => {
  const appOrigin = headersOf({ origin: 'https://app.internal:50502', host: 'app.internal:50502' })
  // 默认空 = 域名一律拒绝。
  assert.equal(evaluateLocalOrigin({ headers: appOrigin }).allowed, false)
  // 显式声明后放行，且仍要求 Origin 与 Host 同源。
  assert.deepEqual(evaluateLocalOrigin({ headers: appOrigin }, { trustedHosts: ['app.internal:50502'] }), {
    allowed: true,
    reason: 'same-origin'
  })
  assert.deepEqual(evaluateLocalOrigin({ headers: appOrigin }, { trustedHosts: ['app.internal'] }), {
    allowed: true,
    reason: 'same-origin'
  })
  // 只信任 app.internal，不等于信任 evil.example。
  assert.equal(
    evaluateLocalOrigin(
      { headers: headersOf({ origin: 'https://evil.example:50502', host: 'evil.example:50502' }) },
      { trustedHosts: ['app.internal:50502'] }
    ).allowed,
    false
  )
  // trustedHosts 只决定 Host 归属，Origin 仍必须同源。
  assert.equal(
    evaluateLocalOrigin(
      { headers: headersOf({ origin: 'https://evil.example:50502', host: 'app.internal:50502' }) },
      { trustedHosts: ['app.internal:50502'] }
    ).allowed,
    false
  )
  // 精确端口条目不接受别的端口；裸 host 条目接受任意端口。
  assert.equal(
    evaluateLocalOrigin(
      { headers: headersOf({ origin: 'https://app.internal:50503', host: 'app.internal:50503' }) },
      { trustedHosts: ['app.internal:50502'] }
    ).allowed,
    false
  )
  assert.equal(
    evaluateLocalOrigin(
      { headers: headersOf({ origin: 'https://app.internal:50503', host: 'app.internal:50503' }) },
      { trustedHosts: ['app.internal'] }
    ).allowed,
    true
  )
  // 代理只给 x-forwarded-host 的域名部署：同样按 trustedHosts 放行。
  assert.equal(
    evaluateLocalOrigin(
      { headers: { origin: 'https://app.internal:50502', 'x-forwarded-host': 'app.internal:50502' } },
      { trustedHosts: ['app.internal:50502'] }
    ).allowed,
    true
  )
})

test('F-01 parseTrustedHosts：逗号列表规范化，畸形条目丢弃', () => {
  assert.deepEqual(parseTrustedHosts('app.internal, app.internal:50502 , APP.INTERNAL:50502'), [
    'app.internal',
    'app.internal:50502'
  ])
  assert.deepEqual(parseTrustedHosts(''), [])
  assert.deepEqual(parseTrustedHosts([]), [])
  assert.deepEqual(parseTrustedHosts(['app.internal', 42, '']), ['app.internal'])
  // 任何会被 WHATWG 解析「改写」的值都不是授权：路径、userinfo、裸 IPv6、
  // 非规范 IP（0x7f.0.0.1 / 127.1）、含空格的名字全部丢弃。
  for (const bad of [
    'https://evil.example',
    'evil.example/path',
    'user@evil.example',
    'evil.example:notaport',
    '0x7f.0.0.1',
    '127.1',
    'evil example'
  ]) {
    assert.deepEqual(parseTrustedHosts(bad), [], bad)
  }
  // 显式默认端口仍算显式端口（按精确端口授权，不扩大成任意端口）。
  assert.deepEqual(parseTrustedHosts('evil.example:80'), ['evil.example:80'])
  assert.deepEqual(parseTrustedHosts('[::1]:50502'), ['[::1]:50502'])
})

// ---------------------------------------------------------------------------
// 载体级：围栏真的挡在处理器前面
// ---------------------------------------------------------------------------

test('F-01 载体：重绑定写请求 403，处理器不执行', async () => {
  const calls = []
  const logs = []
  const { web } = withCarriers(routeTable(handlerOf(calls)), {
    log: (level, line) => logs.push(`${level} ${line}`)
  })
  const save = web.find((item) => item.path === '/ssh-remote/hosts/save')

  const blocked = await call(save, fakeRequest({
    method: 'POST',
    headers: headersOf({ origin: 'https://evil.example:50502', host: 'evil.example:50502' })
  }))
  assert.equal(blocked.status, 403)
  assert.equal(blocked.body.ok, false)
  assert.equal(blocked.body.code, 'origin-rejected')
  assert.match(blocked.body.error, /跨站/u)
  assert.equal(blocked.headers['cache-control'], 'no-store')
  assert.deepEqual(calls, [], '被拒绝的请求不能进入处理器')
  assert.equal(logs.some((line) => line.includes('blocked a host-not-local request')), true)

  const allowed = await call(save, fakeRequest({
    method: 'POST',
    headers: headersOf({ origin: 'http://127.0.0.1:50502', host: '127.0.0.1:50502' })
  }))
  assert.equal(allowed.status, 200)
  assert.deepEqual(calls, ['POST:/'])
})

test('F-01 载体：只读 GET 也过 Host 围栏，但跨站 Origin 的只读 GET 保持放行', async () => {
  const calls = []
  const { web } = withCarriers(routeTable(handlerOf(calls)))
  const read = web.find((item) => item.path === '/ssh-remote/hosts')

  // 重绑定页面读接口：浏览器认为同源，GET 不带 Origin —— 只有 Host 能识别。
  const rebound = await call(read, fakeRequest({ headers: headersOf({ host: 'evil.example:50502', site: 'same-origin' }) }))
  assert.equal(rebound.status, 403)
  assert.equal(rebound.body.code, 'origin-rejected')
  assert.deepEqual(calls, [])

  // 兼容：普通跨站页面读只读接口保持原样（跨站页面读不到响应体；原 HEAD 行为）。
  const crossSiteRead = await call(read, fakeRequest({
    headers: headersOf({ origin: 'https://evil.example', host: '127.0.0.1:50502' })
  }))
  assert.equal(crossSiteRead.status, 200)

  // 无 Origin 的旧客户端从 loopback 访问：放行。
  const oldClient = await call(read, fakeRequest({ headers: headersOf({ host: '127.0.0.1:50502' }) }))
  assert.equal(oldClient.status, 200)
  assert.deepEqual(calls, ['GET:/', 'GET:/'])
})

test('F-01 载体：无 Origin 的写请求按 Host 判定（旧客户端放行 / 重绑定拒绝）', async () => {
  const calls = []
  const { web } = withCarriers(routeTable(handlerOf(calls)))
  const save = web.find((item) => item.path === '/ssh-remote/hosts/save')

  // curl / 宿主自身 / 旧客户端：没有 Origin，Host 是本机 → 放行。
  const oldClient = await call(save, fakeRequest({ method: 'POST', headers: headersOf({ host: '127.0.0.1:50502' }) }))
  assert.equal(oldClient.status, 200)

  // 重绑定页面：没有 Origin 也不能放过，Host 是攻击者域名 → 403。
  const blocked = await call(save, fakeRequest({ method: 'POST', headers: headersOf({ host: 'evil.example:50502' }) }))
  assert.equal(blocked.status, 403)
  assert.equal(blocked.body.code, 'origin-rejected')
  assert.deepEqual(calls, ['POST:/'])
})

test('F-01 载体：trustedHosts 只在显式配置后放行自定义域名', async () => {
  const calls = []
  const saveOf = (options) => withCarriers(routeTable(handlerOf(calls)), { options }).web
    .find((item) => item.path === '/ssh-remote/hosts/save')
  const request = () => fakeRequest({
    method: 'POST',
    headers: headersOf({ origin: 'https://app.internal:50502', host: 'app.internal:50502' })
  })

  assert.equal((await call(saveOf(), request())).status, 403)
  assert.equal((await call(saveOf({ trustedHosts: ['app.internal:50502'] }), request())).status, 200)
  assert.deepEqual(calls, ['POST:/'])
})

test('F-01 载体：环境变量 DSH_SSH_TRUSTED_HOSTS 生效，畸形条目告警并丢弃', async () => {
  const previous = process.env[TRUSTED_HOSTS_ENV]
  process.env[TRUSTED_HOSTS_ENV] = 'app.internal:50502, https://bad/entry'
  const calls = []
  const logs = []
  try {
    const { web } = withCarriers(routeTable(handlerOf(calls)), {
      log: (level, line) => logs.push(`${level} ${line}`)
    })
    const save = web.find((item) => item.path === '/ssh-remote/hosts/save')
    const declared = await call(save, fakeRequest({
      method: 'POST',
      headers: headersOf({ origin: 'https://app.internal:50502', host: 'app.internal:50502' })
    }))
    assert.equal(declared.status, 200)
    assert.equal(logs.some((line) => line.includes('ignored 1 malformed trusted-host entry')), true)

    const undeclared = await call(save, fakeRequest({
      method: 'POST',
      headers: headersOf({ origin: 'https://evil.example:50502', host: 'evil.example:50502' })
    }))
    assert.equal(undeclared.status, 403)
    assert.deepEqual(calls, ['POST:/'])
  } finally {
    if (previous === undefined) delete process.env[TRUSTED_HOSTS_ENV]
    else process.env[TRUSTED_HOSTS_ENV] = previous
  }
})

test('F-01 载体：宿主 connection.trustedHosts 一并采信（dsh web --trusted-host）', async () => {
  const calls = []
  const connection = { trustedHosts: ['proxy.internal:50502'] }
  const { web } = withCarriers(routeTable(handlerOf(calls)), { connection })
  const save = web.find((item) => item.path === '/ssh-remote/hosts/save')

  const declared = await call(save, fakeRequest({
    method: 'POST',
    headers: headersOf({ origin: 'https://proxy.internal:50502', host: 'proxy.internal:50502' })
  }))
  assert.equal(declared.status, 200)

  const undeclared = await call(save, fakeRequest({
    method: 'POST',
    headers: headersOf({ origin: 'https://evil.example:50502', host: 'evil.example:50502' })
  }))
  assert.equal(undeclared.status, 403)
  assert.deepEqual(calls, ['POST:/'])
})

test('F-01 桌面载体：没有转发 headers 的进程内调用不受 Host 围栏影响', async () => {
  const calls = []
  const { desktop } = withCarriers(routeTable(handlerOf(calls)))
  const save = desktop.find((item) => item.path === '/api/ssh-remote/hosts/save')
  assert.ok(save, '桌面载体必须暴露同样的守卫表面')
  const request = new Request('http://127.0.0.1:50502/api/ssh-remote/hosts/save', {
    method: 'POST',
    headers: { origin: 'https://evil.example', host: '127.0.0.1:50502' },
    body: ''
  })
  const response = await save.fetch(request)
  assert.equal(response.status, 200)
  assert.deepEqual(calls, ['POST:/ssh-remote/hosts/save'])
})
