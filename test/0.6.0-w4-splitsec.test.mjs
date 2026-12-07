// 0.6.0 Wave 4B（拆分包安全缺口）：审计 F-02 与 F-05 的回归。
//
// 人话版背景（给不熟悉安全术语的读者）：
//
// * 「跨站请求」= 用户在浏览器里打开的第三方网站，偷偷向用户本机的插件端口
//   （127.0.0.1:<端口>）发请求。浏览器默认允许这种「简单请求」发出，副作用可能
//   已经发生。
// * 「DNS 重绑定」= 攻击者先让自己的域名 evil.example 正常解析，访问后再把它
//   解析到 127.0.0.1。浏览器判断「是否同源」只看 `协议://域名:端口` 字符串，于是
//   它仍以为页面和本机端口同源，把发往本机接口的请求当成同源请求。唯一可靠的
//   判据是 Host 头：浏览器必须写出它以为访问的域名，攻击者无法把它伪造成
//   localhost。所以 Host 不是本机（loopback / IP 字面量 / 部署声明的 trusted
//   host）就拒绝。F-02 是「拆分包的载体（carrier）完全没这道守卫」。
// * 「脱敏」= 把错误文本里的本机绝对路径（例如 C:\Users\alice\secret）替换成
//   `[local path]`，既不回显用户目录结构，又保留 ENOENT/EACCES 这类可操作信息。
//   F-05 是「拆分包的 /remote/*、/local/* 失败体直接把原始错误文本回给客户端」。
//
// 本文件分三部分：
// A. 拆分包 carrier 守卫（F-02）：假 webServer / connection 载体注册路由，断言
//    重绑定/跨站写被 403 且处理器不执行、同源/无头桌面调用放行、trustedHosts
//    三个来源都生效。
// B. 与根 `lib/routes.js` 守卫的逐形状一致性门禁：拆分包的守卫是根实现的一份
//    镜像（拆分包只能 import 自己的文件与 vendor/，根守卫不在 vendor 闭包里，
//    见 `packages/host-core/route-carriers.js` 顶部注释）。根守卫改语义而镜像没
//    跟上时，这一节会红。
// C. files 包失败体脱敏（F-05）：假 core 的 `redactError` 像真实
//    `packages/host-core/files-access.js` 一样委托真实 `redactText`，断言 7 个
//    raw `errorText` 站点在失败时都不再回显本机绝对路径，而失败体形状不变
//    （`test/files-routes-port.test.mjs` 钉住的既有断言继续为真）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { ERROR_CATALOG } from '../lib/errors.js'
import { redactText } from '../lib/util.js'
import {
  SIDE_EFFECT_GETS as LEGACY_SIDE_EFFECT_GETS,
  TRUSTED_HOSTS_ENV,
  evaluateHostOwnership as legacyEvaluateHostOwnership,
  evaluateLocalOrigin as legacyEvaluateLocalOrigin,
  parseTrustedHosts as legacyParseTrustedHosts,
  requiresLocalOrigin as legacyRequiresLocalOrigin
} from '../lib/routes.js'
import {
  SIDE_EFFECT_GETS as SPLIT_SIDE_EFFECT_GETS,
  createCarrierMount,
  evaluateHostOwnership as splitEvaluateHostOwnership,
  evaluateLocalOrigin as splitEvaluateLocalOrigin,
  parseTrustedHosts as splitParseTrustedHosts,
  requiresLocalOrigin as splitRequiresLocalOrigin
} from '../packages/host-core/route-carriers.js'
import { createFilesRoutes } from '../packages/files/routes.js'

// ── 通用假对象 ───────────────────────────────────────────────────────────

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

/**
 * 请求头矩阵构造器：空字符串表示「这个头不发送」。浏览器里的 Host 一定存在，
 * 但 HTTP/1.0 与桌面进程内调用可以没有 Host，所以两条路径都要能测。
 */
function headersOf({ origin = '', host = '127.0.0.1:50502', site = '', forwardedHost = '' } = {}) {
  const headers = {}
  if (origin) headers.origin = origin
  if (host) headers.host = host
  if (site) headers['sec-fetch-site'] = site
  if (forwardedHost) headers['x-forwarded-host'] = forwardedHost
  return headers
}

// ── A. 拆分包 carrier 守卫（F-02）────────────────────────────────────────

function fakeWebCarrier() {
  const mounted = []
  return {
    mounted,
    object: {
      register(item) {
        mounted.push(item)
        return () => {}
      }
    }
  }
}

/**
 * 假桌面 connection 载体。`service.trustedHosts` 是宿主
 * `dsh web --trusted-host` 的声明位置，守卫要像根载体一样一并采信。
 */
function fakeConnectionCarrier(service = {}) {
  const mounted = []
  service.fetch = {
    register(item) {
      mounted.push(item)
      return () => {}
    }
  }
  return { mounted, service }
}

/** 注册一条测试路由，记录每次真正进入处理器的调用。 */
function testRoute(calls, { path = '/ssh-remote/terminal/input', methods = ['GET', 'POST'] } = {}) {
  return {
    kind: 'exact',
    path,
    methods,
    handler(req, res) {
      calls.push(`${req.method} ${req.url}`)
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end('{"ok":true}')
    }
  }
}

function buildHub({ options = {}, connectionService } = {}) {
  const web = fakeWebCarrier()
  const desktop = fakeConnectionCarrier(connectionService)
  const hub = createCarrierMount(options)
  hub.attachWebServer(web.object)
  hub.attachConnection(desktop.service)
  const calls = []
  const close = hub.mount(testRoute(calls))
  assert.ok(web.mounted[0], 'web 载体必须收到路由')
  assert.ok(desktop.mounted[0], '桌面载体必须收到路由')
  return { hub, web: web.mounted[0], desktop: desktop.mounted[0], calls, close }
}

async function callWeb(definition, req) {
  const res = fakeResponse()
  // 真实 web 载体传的是带 url 的 node req；这里补一个默认值，处理器看到的形状
  // 才和线上一致（守卫本身不读 url，只读 method/headers）。
  await definition.handler({ url: '/ssh-remote/terminal/input', ...req }, res)
  return {
    status: res.statusCode,
    headers: res.headers,
    body: res.body ? JSON.parse(res.body) : null
  }
}

async function callDesktop(definition, path = '/ssh-remote/terminal/input') {
  // 桌面载体不转发请求头（进程内 IPC），所以带 Origin/Host 的 Request 也会被
  // 适配成无 headers 的 node-ish req —— 守卫必须像根载体一样放行这类调用。
  const response = await definition.fetch(new Request(`http://127.0.0.1:50502/api${path}`, { method: 'POST' }))
  return { status: response.status, body: await response.text() }
}

test('F-02 拆分包 carrier：DNS 重绑定写请求 403，处理器不执行', async () => {
  const logs = []
  const { web, calls } = buildHub({ options: { log: (level, message) => logs.push(`${level} ${message}`) } })

  // 攻击形状：浏览器以为页面在 evil.example 上，Origin 与 Host 都写
  // evil.example（旧守卫只比较两者相等就会放行）。
  const blocked = await callWeb(web, {
    method: 'POST',
    headers: headersOf({ origin: 'https://evil.example:50502', host: 'evil.example:50502' })
  })
  assert.equal(blocked.status, 403)
  assert.equal(blocked.body.ok, false)
  assert.equal(blocked.body.code, 'origin-rejected')
  assert.match(blocked.body.error, /跨站/u)
  assert.equal(blocked.headers['cache-control'], 'no-store')
  assert.deepEqual(calls, [], '被拒绝的请求不能进入处理器')
  assert.ok(
    logs.some((line) => line.includes('blocked a host-not-local request to /ssh-remote/terminal/input')),
    `守卫必须留下一条统一格式的 warn 日志：${logs.join(' | ')}`
  )
})

test('F-02 拆分包 carrier：同源 / IP 字面量 / 无头桌面载体放行，无 Origin 仍按 Host 判定', async () => {
  const { web, desktop, calls } = buildHub()
  const call = (headers) => callWeb(web, { method: 'POST', headers })

  // 浏览器同源页面（loopback）。
  assert.equal((await call(headersOf({ origin: 'http://127.0.0.1:50502', host: '127.0.0.1:50502' }))).status, 200)
  // 局域网 IP 字面量：DNS 重绑定只能靠域名，字面量无法被重绑定，保持放行。
  assert.equal((await call(headersOf({ origin: 'http://192.168.1.5:50502', host: '192.168.1.5:50502' }))).status, 200)
  // 无 Origin 的旧客户端（curl / 宿主进程自己）从 loopback 访问：放行。
  assert.equal((await call(headersOf({ host: 'localhost:50502' }))).status, 200)
  // 无 Origin 也救不了重绑定页面：Host 是攻击者域名就拒绝。
  assert.equal((await call(headersOf({ host: 'evil.example:50502' }))).status, 403)
  // 桌面载体不转发 headers：进程内 IPC 不受浏览器入口规则影响。
  assert.equal((await callDesktop(desktop)).status, 200)

  assert.deepEqual(calls, [
    'POST /ssh-remote/terminal/input',
    'POST /ssh-remote/terminal/input',
    'POST /ssh-remote/terminal/input',
    'POST /ssh-remote/terminal/input'
  ])
})

test('F-02 拆分包 carrier：只读 GET 也过 Host 围栏，跨站 Origin 的只读 GET 保持放行', async () => {
  const { web, calls } = buildHub()
  const call = (headers) => callWeb(web, { method: 'GET', headers })

  // 重绑定页面读接口：浏览器认为同源，GET 通常不带 Origin —— 只有 Host 能识别。
  const rebound = await call(headersOf({ host: 'evil.example:50502', site: 'same-origin' }))
  assert.equal(rebound.status, 403)
  assert.equal(rebound.body.code, 'origin-rejected')
  assert.deepEqual(calls, [])

  // 兼容：普通跨站页面的只读 GET 保持根守卫的既有语义（跨站读不到响应体）。
  assert.equal((await call(headersOf({ origin: 'https://evil.example', host: '127.0.0.1:50502' }))).status, 200)
  // 没有 headers 的桌面/进程内调用放行。
  const bare = await callWeb(web, { method: 'GET' })
  assert.equal(bare.status, 200)
  assert.equal(calls.length, 2)
})

test('F-02 拆分包 carrier：trustedHosts 三个来源（构造参数 / 环境变量 / 宿主 connection）', async () => {
  const declaredRequest = () => ({
    method: 'POST',
    headers: headersOf({ origin: 'https://app.internal:50502', host: 'app.internal:50502' })
  })
  const evilRequest = () => ({
    method: 'POST',
    headers: headersOf({ origin: 'https://evil.example:50502', host: 'evil.example:50502' })
  })

  // 来源 1：createCarrierMount({ trustedHosts })（插件配置路径）。
  const configured = buildHub({ options: { trustedHosts: ['app.internal:50502'] } })
  assert.equal((await callWeb(configured.web, declaredRequest())).status, 200)
  assert.equal((await callWeb(configured.web, evilRequest())).status, 403)

  // 来源 2：部署环境变量 DSH_SSH_TRUSTED_HOSTS；畸形条目告警并丢弃。
  const previous = process.env[TRUSTED_HOSTS_ENV]
  process.env[TRUSTED_HOSTS_ENV] = 'env.internal:50502, https://bad/entry'
  try {
    const logs = []
    const fromEnv = buildHub({ options: { log: (level, message) => logs.push(`${level} ${message}`) } })
    const envRequest = {
      method: 'POST',
      headers: headersOf({ origin: 'https://env.internal:50502', host: 'env.internal:50502' })
    }
    assert.equal((await callWeb(fromEnv.web, envRequest)).status, 200)
    assert.ok(
      logs.some((line) => line.includes('ignored 1 malformed trusted-host entry')),
      `畸形 trustedHosts 必须告警：${logs.join(' | ')}`
    )
    assert.equal((await callWeb(fromEnv.web, evilRequest())).status, 403)
  } finally {
    if (previous === undefined) delete process.env[TRUSTED_HOSTS_ENV]
    else process.env[TRUSTED_HOSTS_ENV] = previous
  }

  // 来源 3：宿主 connection 服务上的 trustedHosts（dsh web --trusted-host）。
  const hosted = buildHub({ connectionService: { trustedHosts: ['proxy.internal:50502'] } })
  const proxyRequest = {
    method: 'POST',
    headers: headersOf({ origin: 'https://proxy.internal:50502', host: 'proxy.internal:50502' })
  }
  assert.equal((await callWeb(hosted.web, proxyRequest)).status, 200)
  assert.equal((await callWeb(hosted.web, evilRequest())).status, 403)
})

// ── B. 与根守卫的一致性门禁 ──────────────────────────────────────────────

test('镜像门禁：拆分包守卫与根 lib/routes.js 的每个判定逐形状一致', () => {
  // 副作用 GET 清单必须与根完全一致；根以后新增/删除一条，这里先红。
  assert.deepEqual([...SPLIT_SIDE_EFFECT_GETS], [...LEGACY_SIDE_EFFECT_GETS])

  // 部署配置解析（trustedHosts）必须同语义：合法条目规范化、畸形条目丢弃。
  const configSamples = [
    '',
    undefined,
    'app.internal, app.internal:50502 , APP.INTERNAL:50502',
    'app.internal:80',
    '[::1]:50502',
    'https://evil.example',
    'evil.example/path',
    'user@evil.example',
    'evil.example:notaport',
    '0x7f.0.0.1',
    '127.1',
    'evil example',
    ['app.internal', 42, '']
  ]
  for (const sample of configSamples) {
    assert.deepEqual(
      splitParseTrustedHosts(sample),
      legacyParseTrustedHosts(sample),
      `trustedHosts 解析漂移：${JSON.stringify(sample)}`
    )
  }

  // 请求形状矩阵：方法 × headers × 路径 × trustedHosts 配置。任何一格判定
  // （allowed/reason）不同都会让本测试红，从而拦住「根修了、拆分包没修」。
  const headersMatrix = [
    undefined,
    {},
    headersOf({ host: '127.0.0.1:50502' }),
    headersOf({ host: 'localhost:50502' }),
    headersOf({ host: '[::1]:50502' }),
    headersOf({ host: '192.168.1.5:50502' }),
    headersOf({ host: 'evil.example:50502' }),
    headersOf({ host: 'evil.example:50502', site: 'same-origin' }),
    headersOf({ host: 'evil.example:50502', origin: 'https://evil.example:50502' }),
    headersOf({ host: '127.0.0.1:50502', origin: 'http://127.0.0.1:50502' }),
    headersOf({ host: '127.0.0.1:50502', origin: 'https://evil.example:50502' }),
    headersOf({ host: '127.0.0.1:50502', origin: 'https://evil.example' }),
    headersOf({ host: '127.0.0.1:50502', origin: 'null' }),
    headersOf({ host: '127.0.0.1:50502', origin: 'not a url' }),
    headersOf({ host: '127.0.0.1:50502', origin: 'ftp://127.0.0.1' }),
    headersOf({ host: '127.0.0.1:50502', site: 'cross-site' }),
    headersOf({ host: '[' }),
    headersOf({ host: '' }),
    headersOf({ host: 'app.internal:50502', origin: 'https://app.internal:50502' }),
    { origin: 'http://127.0.0.1:50502' },
    { origin: 'https://evil.example' }
  ]
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
  const paths = ['/ssh-remote/terminal/input', '/ssh-remote/files/stat', '/ssh-remote/health', '/ssh-remote/hosts/info']
  const optionSets = [{}, { trustedHosts: ['app.internal:50502'] }]

  for (const method of methods) {
    for (const headers of headersMatrix) {
      const req = headers === undefined ? { method, url: '/' } : { method, url: '/', headers }
      for (const path of paths) {
        for (const options of optionSets) {
          const label = `${method} ${path} ${JSON.stringify(headers)} ${JSON.stringify(options)}`
          assert.deepEqual(splitRequiresLocalOrigin(req, path), legacyRequiresLocalOrigin(req, path), `requiresLocalOrigin ${label}`)
          assert.deepEqual(splitEvaluateHostOwnership(req, options), legacyEvaluateHostOwnership(req, options), `evaluateHostOwnership ${label}`)
          assert.deepEqual(splitEvaluateLocalOrigin(req, options), legacyEvaluateLocalOrigin(req, options), `evaluateLocalOrigin ${label}`)
        }
      }
    }
  }
})

// ── C. files 包失败体脱敏（F-05）─────────────────────────────────────────

const FILES_HOST = 'h1'

function errorTextOf(error) {
  if (error instanceof Error) return error.message || String(error)
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/**
 * §18 冻结核心服务的假实现，只填本测试用到的部分。`redactError` 不是 stub：
 * 它像 `packages/host-core/files-access.js` 一样把 message/hint/hintEn 交给真实
 * `redactText`（上下文是 `{store, paths}`），所以「路由忘了传 paths」会真的泄漏，
 * 测试不会空转。
 */
function makeCore(options = {}) {
  const store = {
    root: options.root ?? join(tmpdir(), 'dsh-splitsec-store'),
    hosts: [],
    workspaces: [],
    settings: {}
  }
  return {
    store,
    core: {
      contract: { name: '@looooong/dsh-ssh-core', version: 1 },
      capabilities: { terminal: false, files: true },
      state: {
        async getSettings() {
          return {}
        },
        async getHost(id) {
          return id === FILES_HOST ? { id: FILES_HOST, name: '构建机', kind: 'ssh' } : null
        }
      },
      files: {
        async listDirectory(request) {
          if (options.listDirectory) return options.listDirectory(request)
          return { path: request.path, home: '/home/user', parent: '/home', entries: [] }
        },
        async readText(request) {
          if (options.readText) return options.readText(request)
          return { path: request.path, text: '', bytes: 0, truncated: false, binary: false, size: 0, mtimeMs: 0 }
        },
        async stat() {
          throw new Error('unused by this test')
        },
        async readBytes() {
          throw new Error('unused by this test')
        },
        async openReadStream() {
          throw new Error('unused by this test')
        },
        async makeDirectory(request) {
          if (options.makeDirectory) return options.makeDirectory(request)
          return { path: `${request.path}/${request.name}` }
        },
        redactError(error, redactOptions = {}) {
          const code = String(error?.code || '')
          const catalog = code ? ERROR_CATALOG[code] : null
          const paths = Array.isArray(redactOptions?.paths)
            ? redactOptions.paths.filter((value) => typeof value === 'string' && value)
            : []
          const context = { store, paths }
          return {
            code,
            message: redactText(errorTextOf(error), context),
            hint: redactText(error?.hint || catalog?.hint || '', context),
            hintEn: redactText(error?.hintEn || catalog?.hintEn || '', context),
            retryable: error?.retryable === true || catalog?.retryable === true
          }
        }
      }
    }
  }
}

function getRequest(url) {
  const req = new Readable({ read() {} })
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

/**
 * 响应体是否真的拼出了这个值。Windows 路径在 JSON 里会变成双反斜杠，所以只查
 * 原始字符串会「看起来没泄漏」，必须同时查转义后的拼法。
 */
function bodySpells(res, value) {
  const text = String(value || '')
  if (!text) return false
  return res.body.includes(text) || res.body.includes(JSON.stringify(text).slice(1, -1))
}

function buildFiles(options = {}) {
  const made = makeCore(options)
  const routes = createFilesRoutes({
    core: made.core,
    editor: {
      async openLocal() {
        throw new Error('unused by this test')
      }
    },
    transfer: {
      async enqueueUpload() {
        throw new Error('unused by this test')
      },
      async enqueueDownload() {
        throw new Error('unused by this test')
      }
    },
    ctx: options.ctx
  })
  const byPath = new Map(routes.map((route) => [route.path, route]))
  const call = async (path, req) => {
    const res = fakeResponse()
    await byPath.get(path).handler(req, res)
    return res
  }
  return { ...made, call }
}

test('F-05 /local/list：ENOENT 失败体保留原因、不回显本机绝对路径', async () => {
  const { call, store } = buildFiles()
  const gone = join(store.root, 'missing-folder')
  const res = await call('/ssh-remote/local/list', getRequest(`/ssh-remote/local/list?path=${encodeURIComponent(gone)}`))

  assert.equal(res.statusCode, 400)
  const body = payload(res)
  assert.equal(body.ok, false)
  assert.equal(bodySpells(res, gone), false, '失败体不能回显请求的本机绝对路径')
  assert.equal(bodySpells(res, store.root), false, '失败体不能回显 store 根（本机目录结构）')
  assert.match(body.error, /ENOENT/u, 'errno 原因要保留，用户才知道是「不存在」')
  assert.match(body.error, /\[local path\]/u, '路径位置应替换为统一的脱敏占位符')
})

test('F-05 /local/mkdir：EEXIST 失败体保留原因、不回显目标绝对路径', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-splitsec-mkdir-'))
  try {
    const taken = join(root, 'taken')
    await mkdir(taken)
    const { call } = buildFiles()
    const res = await call('/ssh-remote/local/mkdir', postRequest('/ssh-remote/local/mkdir', { path: root, name: 'taken' }))

    assert.equal(res.statusCode, 400)
    const body = payload(res)
    assert.equal(body.ok, false)
    assert.equal(bodySpells(res, taken), false, '失败体不能回显要创建的绝对路径')
    assert.match(body.error, /EEXIST/u)
    assert.match(body.error, /\[local path\]/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('F-05 /local/pick：browse 失败原因与外层失败体都不回显本机路径，形状不变', async () => {
  const secret = join(tmpdir(), 'dsh-splitsec-store', 'private', 'dialog-target')

  // 1) native picker 抛错 -> 200 { ok:true, kind:'browse', reason:<脱敏文案> }。
  const browse = buildFiles({
    ctx: {
      get: () => ({
        async capability() {
          return {
            kind: 'native',
            async pick() {
              throw new Error(`EACCES: permission denied, open '${secret}'`)
            }
          }
        }
      })
    }
  })
  const browseRes = await browse.call('/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))
  assert.equal(browseRes.statusCode, 200)
  const browseBody = payload(browseRes)
  assert.deepEqual(Object.keys(browseBody).sort(), ['kind', 'ok', 'reason'], '成功响应形状不变')
  assert.equal(browseBody.ok, true)
  assert.equal(browseBody.kind, 'browse')
  assert.equal(bodySpells(browseRes, secret), false)
  assert.match(browseBody.reason, /EACCES/u)
  assert.match(browseBody.reason, /\[local path\]/u)

  // 2) picker 查询本身抛错 -> 400 文本失败体（同一条 sendTextFailure）。
  const outer = buildFiles({
    ctx: {
      get() {
        throw new Error(`ENOENT: picker unavailable for '${secret}'`)
      }
    }
  })
  const outerRes = await outer.call('/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))
  assert.equal(outerRes.statusCode, 400)
  assert.equal(bodySpells(outerRes, secret), false)
  assert.match(payload(outerRes).error, /\[local path\]/u)
})

test('F-05 /remote/{list,read,mkdir}：失败体也走脱敏（与 legacy sendRedactedError 同规则）', async () => {
  const echoPath = join(tmpdir(), 'dsh-splitsec-store', 'remote-echo')
  const echo = () => {
    throw new Error(`ENOENT: no such file or directory, scandir '${echoPath}'`)
  }
  const cases = [
    ['/ssh-remote/remote/list', getRequest(`/ssh-remote/remote/list?hostId=${FILES_HOST}&path=/home/user`), { listDirectory: echo }],
    ['/ssh-remote/remote/read', getRequest(`/ssh-remote/remote/read?hostId=${FILES_HOST}&path=/a.txt`), { readText: echo }],
    ['/ssh-remote/remote/mkdir', postRequest('/ssh-remote/remote/mkdir', { hostId: FILES_HOST, path: '/home/user', name: 'x' }), { makeDirectory: echo }]
  ]
  for (const [path, req, overrides] of cases) {
    const { call } = buildFiles(overrides)
    const res = await call(path, req)
    assert.equal(res.statusCode, 400, `${path} 仍回答 400`)
    assert.equal(bodySpells(res, echoPath), false, `${path} 失败体不能回显本机路径`)
    assert.match(payload(res).error, /\[local path\]/u, `${path} 应保留脱敏占位符`)
  }
})

test('F-05 形状不变：codeless 的 host not found 失败体仍是纯文本（port 测试钉住的形状）', async () => {
  const { call } = buildFiles()
  const res = await call('/ssh-remote/remote/list', getRequest('/ssh-remote/remote/list?hostId=nope'))
  assert.equal(res.statusCode, 400)
  assert.deepEqual(payload(res), { ok: false, error: 'host not found' })
})
