// JSON routes shared by the Web carrier (`webServer.register`) and the Desktop
// carrier (`connection.fetch.register` under /api). The client picks the prefix
// by location.protocol, exactly like dsh-remote does for dsh-app.
//
// The route bodies live in ./routes/*.js (one group per file) so no single file
// grows past a few hundred lines; this module only composes them.

import { homedir } from 'node:os'
import { errorText } from './util.js'
import { connectionRoute } from './connection-route.js'
export { connectionRoute } from './connection-route.js'
import { registerHostRoutes } from './routes/hosts.js'
import { registerHostExtraRoutes } from './routes/hosts-extra.js'
import { registerWorkspaceRoutes } from './routes/workspaces.js'
import { registerFileRoutes } from './routes/files.js'
import { registerTransferRoutes } from './routes/transfer.js'
import { registerFileExtraRoutes } from './routes/files-extra.js'
import { registerMetricsRoutes } from './routes/metrics.js'
import { registerRouteRoutes } from './routes/route-routes.js'
import { registerSshConfigRoutes } from './routes/ssh-config-routes.js'
import { registerKnownHostsRoutes } from './routes/known-hosts.js'
import { registerTerminalRoutes } from './routes/terminal.js'
import { registerForwardsRoutes } from './routes/forwards.js'
import { registerMiscRoutes } from './routes/misc.js'
import { registerPluginRoutes } from './routes/plugins.js'

// ---------------------------------------------------------------------------
// 0.6.0 SEC-10：本地 JSON 接口的跨站请求防护 + Host 归属围栏（Wave 4A F-01）。
//
// 插件接口挂在 DSH 的 webServer 上；浏览器里任何第三方页面都能向
// 127.0.0.1:<port> 发一个「简单请求」POST（表单或文本，不触发预检）或一个
// 导航式 GET。只读 GET 的响应有 CORS 兜底（跨站页面读不到响应体），但写方法、
// 会写状态的 GET、以及被 DNS 重绑定（见下）后的任意 GET 都能被利用。规则：
//   - Host 必须是本机（localhost / 127.0.0.1 / [::1]）、IP 字面量、或部署通过
//     trustedHosts 显式声明的 authority，否则 403；
//   - 有 Origin 时，Origin 与 Host 必须是同一个 host:port（同源页面）→ 放行；
//   - Origin: null、跨站 Origin、Sec-Fetch-Site: cross-site/same-site → 403；
//   - 没有 Origin（旧客户端、curl、宿主进程自己的调用）在 Host 通过后放行。
// 桌面载体的适配层不转发请求头（进程内 IPC，不是浏览器入口），因此天然放行。
//
// 为什么先看 Host（0.6.0 W4B F-01，DNS 重绑定）：浏览器判断同源只看
// `协议://域名:端口`。攻击者让用户的浏览器打开 evil.example，再把 evil.example
// 的 DNS 解析改到 127.0.0.1；浏览器仍以为页面和本机端口同源，于是发往本机
// 监听器的请求带着 Origin: https://evil.example 与 Host: evil.example —— 两者
// 相等，旧的「Origin === Host」判定会放行。Host 是攻击者页面唯一无法伪造的头
// （浏览器按它以为的 URL 填写），所以 Host 必须归属本机或部署显式声明。
// 读接口同样要过这道围栏：重绑定页面能「同源」读到响应体，只挡写方法等于把
// `/hosts`、`/remote/read` 这些读接口留在攻击面里。
//
// Origin/Sec-Fetch-Site 校验只作用于写方法与下面这组有副作用的 GET：只读 GET
// 的跨站请求本来就拿不到响应体，保持原语义、少挡正常嵌入；Host 围栏则对所有
// 请求生效（见 registerTransports）。这些 GET 是 0.5.0 契约留下的
// （`/bridge/compact?run=true` 会真的执行压缩），本轮不改方法（客户端调用点
// 不在本任务范围），由这里的守卫兜住：跨站来源不能再借它们触发副作用。新增
// 路由若声明 POST/PUT/PATCH/DELETE 自动受保护；新增有副作用的 GET 需要加进
// 这个集合（`test/0.6.0-security-csrf.test.mjs` 会检查）。
// ---------------------------------------------------------------------------
export const SIDE_EFFECT_GETS = new Set([
  '/ssh-remote/bridge', // 重新登记 compact 命令（有状态）
  '/ssh-remote/bridge/compact', // ?run=true 会真的执行压缩
  '/ssh-remote/bridge/probe', // 启动/探测 Bridge SDK 运行时
  '/ssh-remote/hosts/info', // SSH 探测，可能写回缓存的设备身份
  '/ssh-remote/hosts/metrics', // 每次请求都重新采样远端
  '/ssh-remote/workspaces', // ?refresh=1 会对所有设备重新探测
  '/ssh-remote/workspaces/status', // 新鲜探测
  '/ssh-remote/forwards/ports', // 扫描远端监听端口
  '/ssh-remote/health', // ?deep=1 全链路探测
  '/ssh-remote/diagnostics' // 预检会跑一串远端命令
])

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// Wave 4B (F-01)：部署显式声明的非本机 authority（反向代理/自定义域名用户用）。
// 逗号分隔的裸 `host` 或 `host:port`；不带端口表示该主机的任意端口，语义照 DSH
// 宿主 /api 围栏的 trustedHosts。默认空 = 只接受 loopback 与 IP 字面量。
// DSH 宿主在 `dsh web --trusted-host` 启动时会把同一组 authority 放进 `connection`
// 服务，registerTransports 会一并采信，让插件的路由和宿主 /api 的信任范围一致。
export const TRUSTED_HOSTS_ENV = 'DSH_SSH_TRUSTED_HOSTS'

const EMPTY_TRUSTED_HOSTS = Object.freeze([])

/** Header from either a node request object or a web `Headers` instance. */
function headerOf(headers, name) {
  if (!headers || typeof headers !== 'object') return ''
  if (typeof headers.get === 'function') {
    const value = headers.get(name)
    return typeof value === 'string' ? value : ''
  }
  const value = headers[name] ?? headers[name.toLowerCase()]
  if (Array.isArray(value)) return String(value[0] ?? '')
  return typeof value === 'string' ? value : ''
}

function parseAuthority(authority) {
  const value = String(authority || '').trim().toLowerCase()
  if (!value) return null
  if (value.startsWith('[')) {
    const end = value.indexOf(']')
    if (end < 0) return null
    const rest = value.slice(end + 1)
    // Keep the brackets: WHATWG `URL.hostname` spells an IPv6 literal as `[::1]`.
    return { hostname: value.slice(0, end + 1), port: rest.startsWith(':') ? rest.slice(1) : '' }
  }
  const index = value.lastIndexOf(':')
  if (index > 0 && value.indexOf(':') === index) {
    return { hostname: value.slice(0, index), port: value.slice(index + 1) }
  }
  return { hostname: value, port: '' }
}

function sameAuthority(url, hostHeader) {
  const host = parseAuthority(hostHeader)
  if (!host || host.hostname !== url.hostname.toLowerCase()) return false
  // A Host without a port means the scheme's default port; an Origin always
  // serializes a non-default port.
  if (!host.port) return !url.port
  const originPort = url.port || (url.protocol === 'https:' ? '443' : '80')
  return host.port === originPort
}

/** Whether a normalized hostname names the local loopback authority. */
function isLoopbackHostname(hostname) {
  const name = String(hostname || '').toLowerCase()
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || name === '::1'
}

/**
 * Whether a Host hostname is an IPv4/IPv6 literal. A literal is not a DNS name,
 * so no attacker can point it at 127.0.0.1; a browser dialing a literal sends it
 * verbatim in Host. Accepting literals keeps LAN serving
 * (`http://192.168.1.5:<port>`) working without opening the rebinding path.
 */
function isIpLiteralHostname(hostname) {
  const name = String(hostname || '')
  if (name.startsWith('[')) return /^\[[0-9a-f:.]+\]$/iu.test(name)
  const parts = name.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => /^\d{1,3}$/u.test(part) && Number(part) <= 255)
}

/**
 * Canonical form of a bare authority: `hostname` when the configured text has
 * no explicit port, else `hostname:port`. The port is judged from URL parses
 * under both special schemes (their default ports differ, so `:80`/`:443` still
 * count as explicit), never from the raw string, where WHATWG trimming would
 * misread shapes like `host:port ` as port-less.
 */
function canonicalAuthority(value, url) {
  let port = url.port
  if (port === '') {
    try {
      port = new URL(`${url.protocol === 'http:' ? 'https:' : 'http:'}//${value}`).port
    } catch {
      return null
    }
  }
  return port === '' ? url.hostname : `${url.hostname}:${port}`
}

/**
 * Parse one configured `host[:port]` authority. Anything WHATWG parsing would
 * rewrite (`host/path`, `user@host`, whitespace, dangling colon, `0x7f.0.0.1`)
 * is a typo, not a grant, and is dropped instead of being silently
 * reinterpreted as some other authority.
 */
function parseTrustedAuthority(entry) {
  const value = String(entry ?? '').trim().toLowerCase()
  if (!value || value.length > 255) return null
  let url
  try {
    url = new URL(`http://${value}`)
  } catch {
    return null
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
  const canonical = canonicalAuthority(value, url)
  if (canonical === null || canonical !== value) return null
  const parsed = parseAuthority(canonical)
  if (!parsed || !parsed.hostname) return null
  return { hostname: parsed.hostname, port: parsed.port, text: canonical }
}

/** Split a trusted-host configuration value (comma string from env, or array from config). */
function trustedHostEntries(value) {
  if (Array.isArray(value)) return value.filter((entry) => typeof entry === 'string')
  return String(value ?? '').split(',')
}

/** Normalize trusted hosts; malformed entries are counted so the caller can warn. */
function collectTrustedAuthorities(value) {
  const hosts = new Set()
  let invalid = 0
  for (const entry of trustedHostEntries(value)) {
    const text = String(entry ?? '').trim()
    if (!text) continue
    const authority = parseTrustedAuthority(text)
    if (authority) hosts.add(authority.text)
    else invalid += 1
  }
  return { hosts: [...hosts], invalid }
}

/**
 * Normalize `DSH_SSH_TRUSTED_HOSTS` (bare `host` / `host:port`, comma-separated;
 * or an array from plugin config) into canonical authorities. Exported for the
 * gate; malformed entries are dropped.
 */
export function parseTrustedHosts(raw) {
  return collectTrustedAuthorities(raw).hosts
}

/** The trusted-host list supplied through `options`; unknown shapes are ignored. */
function trustedHostsOf(options) {
  const value = options?.trustedHosts
  return Array.isArray(value) ? value : EMPTY_TRUSTED_HOSTS
}

/** Whether a request Host matches one of the deployment-declared authorities. */
function trustedAuthorityMatches(hostHeader, trustedHosts) {
  if (trustedHosts.length === 0) return false
  const host = parseAuthority(hostHeader)
  if (!host || !host.hostname) return false
  return trustedHosts.some((entry) => {
    const authority = parseTrustedAuthority(entry)
    if (!authority) return false
    if (!authority.port) return authority.hostname === host.hostname
    return authority.hostname === host.hostname && authority.port === host.port
  })
}

/** Decide whether the request's Host authority is one this deployment serves. */
function evaluateHostAuthority(hostHeader, trustedHosts) {
  const host = parseAuthority(hostHeader)
  if (!host || !host.hostname) return { allowed: false, reason: 'bad-host' }
  if (isLoopbackHostname(host.hostname)) return { allowed: true, reason: 'loopback-host' }
  if (isIpLiteralHostname(host.hostname)) return { allowed: true, reason: 'ip-literal-host' }
  if (trustedAuthorityMatches(hostHeader, trustedHosts)) return { allowed: true, reason: 'trusted-host' }
  return { allowed: false, reason: 'host-not-local' }
}

/** Whether this request must prove it comes from the local UI (SEC-10). */
export function requiresLocalOrigin(req, path) {
  const method = String(req?.method || 'GET').toUpperCase()
  if (WRITE_METHODS.has(method)) return true
  if (method === 'GET' || method === 'HEAD') return SIDE_EFFECT_GETS.has(path)
  return true
}

/**
 * DNS-rebinding fence alone: is the request aimed at a Host this deployment
 * serves? Exported so the carrier can bind every request, read-only GETs
 * included (a rebound page reads those through the browser's same-origin
 * shortcut, so only guarding writes would leave the read routes exposed).
 */
export function evaluateHostOwnership(req, options = {}) {
  const headers = req?.headers
  if (!headers || typeof headers !== 'object') return { allowed: true, reason: 'no-headers' }
  const host = headerOf(headers, 'host') || headerOf(headers, 'x-forwarded-host')
  if (!host) return { allowed: true, reason: 'no-host' }
  return evaluateHostAuthority(host, trustedHostsOf(options))
}

/**
 * Decide whether a request may touch a state-changing route. Exported so the
 * gate can drive every branch without booting a carrier.
 */
export function evaluateLocalOrigin(req, options = {}) {
  const headers = req?.headers
  // The Desktop carrier adapts a web Request to a bare node-ish req without
  // forwarding headers; it is in-process IPC, not a browser entry point.
  if (!headers || typeof headers !== 'object') return { allowed: true, reason: 'no-headers' }
  const trustedHosts = trustedHostsOf(options)
  const host = headerOf(headers, 'host') || headerOf(headers, 'x-forwarded-host')
  // F-01 (DNS rebinding): Origin === Host holds for the attacker too, so the
  // Host has to name this machine (or a declared authority) before any Origin
  // comparison can mean anything.
  if (host) {
    const owned = evaluateHostAuthority(host, trustedHosts)
    if (!owned.allowed) return owned
  }
  const origin = headerOf(headers, 'origin')
  const site = headerOf(headers, 'sec-fetch-site').toLowerCase()
  if (origin) {
    if (origin === 'null') return { allowed: false, reason: 'opaque-origin' }
    let url
    try {
      url = new URL(origin)
    } catch {
      return { allowed: false, reason: 'bad-origin' }
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { allowed: false, reason: 'bad-protocol' }
    if (!host) return isLoopbackHostname(url.hostname) ? { allowed: true, reason: 'loopback-origin' } : { allowed: false, reason: 'unknown-host' }
    return sameAuthority(url, host) ? { allowed: true, reason: 'same-origin' } : { allowed: false, reason: 'cross-origin' }
  }
  // No Origin: a browser navigation can still say where it came from.
  if (site && site !== 'same-origin' && site !== 'none') return { allowed: false, reason: 'cross-site' }
  return { allowed: true, reason: 'no-origin' }
}

/** 403 body for a blocked request; never touches state or echoes input. */
function rejectCrossOrigin(res) {
  try {
    res.statusCode = 403
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify({
      ok: false,
      error: '已拒绝跨站请求：本地接口只接受同源页面或本机调用。',
      code: 'origin-rejected',
      hint: '从 SSH 远程面板重新发起这个操作。'
    }))
  } catch {
    // The carrier may already have torn the response down; nothing to send.
  }
}

export function createRoutes({
  ctx,
  store,
  pool,
  manager,
  jobs,
  bridge,
  terminal = null,
  forwards = null,
  editor = null,
  transfer = null,
  log,
  ready = Promise.resolve(),
  homeDir = homedir()
}) {
  const routes = []
  // The third argument is the exact HTTP surface a route module declares. Web
  // carrier items keep the historical "no methods" shape when the module does
  // not declare any, so old routes answer every verb exactly as before.
  const route = (path, handler, methods) => {
    const item = {
      kind: 'exact',
      path,
      handler: async (req, res) => {
        await ready
        return handler(req, res)
      }
    }
    if (Array.isArray(methods) && methods.length) item.methods = methods.map((method) => String(method).toUpperCase())
    routes.push(item)
  }

  const register = { route, ctx, store, pool, manager, jobs, bridge, terminal, forwards, editor, transfer, log, homeDir }
  // Order is significant: the carriers match a path exactly, but the broad
  // `/ssh-remote/hosts` and `/ssh-remote/ssh-config` entries must stay behind
  // the specific ones they could otherwise shadow if matching ever widens.
  registerMetricsRoutes(register)
  registerRouteRoutes(register)
  registerTerminalRoutes(register)
  registerForwardsRoutes(register)
  registerKnownHostsRoutes(register)
  registerSshConfigRoutes(register)
  registerHostRoutes(register)
  registerHostExtraRoutes(register)
  registerWorkspaceRoutes(register)
  registerFileRoutes(register)
  // 0.6.0 (W4a): `/ssh-remote/transfer/*` sits next to the file panel it starts
  // from; the four transfer paths share no prefix with the `/files/*` group, so
  // the order between them is documentation rather than precedence.
  registerTransferRoutes(register)
  registerFileExtraRoutes(register)
  registerPluginRoutes(register)
  registerMiscRoutes(register)

  return routes
}

export function registerTransports(ctx, routes, log = () => {}, options = {}) {
  const disposers = []
  // F-01: authorities this deployment declared beyond loopback. `options` is the
  // programmatic-integration/test seam only — `lib/index.js apply(ctx)` takes no
  // config, so a profile's plugin options are NOT a user-facing source today.
  // Users declare authorities with the `DSH_SSH_TRUSTED_HOSTS` env var or the
  // host's `dsh web --trusted-host`; both are read once at registration, and the
  // host's own `connection.trustedHosts` is read per request (the service may
  // mount after the plugin) and merged in, so `--trusted-host <name>` keeps
  // plugin routes as reachable as /api.
  const configuredTrusted = collectTrustedAuthorities(options?.trustedHosts)
  const envTrusted = collectTrustedAuthorities(process.env[TRUSTED_HOSTS_ENV])
  const configuredTrustedHosts = [...new Set([...configuredTrusted.hosts, ...envTrusted.hosts])]
  const invalidTrustedHosts = configuredTrusted.invalid + envTrusted.invalid
  if (invalidTrustedHosts > 0) {
    log('warn', `[ssh-remote] ignored ${invalidTrustedHosts} malformed trusted-host entr${invalidTrustedHosts === 1 ? 'y' : 'ies'} (${TRUSTED_HOSTS_ENV} / plugin config)`)
  }
  let hostConnection = null
  const trustedHostsForRequest = () => {
    const declared = Array.isArray(hostConnection?.trustedHosts)
      ? hostConnection.trustedHosts.filter((entry) => typeof entry === 'string' && entry.trim() !== '')
      : []
    return declared.length ? configuredTrustedHosts.concat(declared) : configuredTrustedHosts
  }
  // SEC-10: every carrier gets the same guard. Wrapping here (not in `route()`)
  // also covers entries pushed straight into the table, e.g. the visibility
  // heartbeat route registered from lib/index.js.
  const guarded = routes.map((item) => {
    const original = item.handler
    return {
      ...item,
      handler: async (req, res) => {
        const trustedHosts = trustedHostsForRequest()
        // F-01: the Host fence binds every request. A rebound page reads plugin
        // data through the browser's same-origin shortcut, so guarding only
        // writes would leave the read routes exposed.
        const host = evaluateHostOwnership(req, { trustedHosts })
        if (!host.allowed) {
          log('warn', `[ssh-remote] blocked a ${host.reason} request to ${item.path}`)
          rejectCrossOrigin(res)
          return undefined
        }
        if (requiresLocalOrigin(req, item.path)) {
          const verdict = evaluateLocalOrigin(req, { trustedHosts })
          if (!verdict.allowed) {
            log('warn', `[ssh-remote] blocked a ${verdict.reason} request to ${item.path}`)
            rejectCrossOrigin(res)
            return undefined
          }
        }
        return original(req, res)
      }
    }
  })
  try {
    ctx.inject(['webServer'], (inner) => {
      const server = inner.get('webServer')
      const own = guarded.map((item) => server.register(item))
      disposers.push(...own)
    })
  } catch (error) {
    log('warn', `[ssh-remote] webServer unavailable: ${errorText(error)}`)
  }
  try {
    ctx.inject(['connection'], (inner) => {
      let connection = null
      try {
        connection = inner.get('connection')
      } catch {
        connection = null
      }
      // F-01: mirror the host's declared `trustedHosts` (dsh web --trusted-host).
      if (connection) hostConnection = connection
      if (!connection?.fetch || typeof connection.fetch.register !== 'function') return
      for (const item of guarded) disposers.push(connection.fetch.register(connectionRoute(item)))
    })
  } catch (error) {
    log('warn', `[ssh-remote] connection carrier unavailable: ${errorText(error)}`)
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // ignore
      }
    }
  }
}
