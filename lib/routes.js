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
// 0.6.0 SEC-10：本地 JSON 接口的跨站请求防护。
//
// 插件接口挂在 DSH 的 webServer 上；浏览器里任何第三方页面都能向
// 127.0.0.1:<port> 发一个「简单请求」POST（表单或文本，不触发预检）或一个
// 导航式 GET。只读 GET 泄露不了什么（跨站读不到响应体），但写方法与会写状态
// 的 GET 一旦被跨站触发，副作用就发生了。这里做最小校验：
//   - 没有 Origin（桌面 connection 载体、curl、宿主进程自己的调用）→ 放行；
//   - Origin 与 Host 是同一个 host:port（同源页面）→ 放行；
//   - Origin: null、跨站 Origin、Sec-Fetch-Site: cross-site/same-site → 403。
// 桌面载体的适配层不转发请求头（进程内 IPC，不是浏览器入口），因此天然放行。
// 只校验写方法与下面这组有副作用的 GET：只读 GET 保持原样，不改变既有语义。
// 这些 GET 是 0.5.0 契约留下的（`/bridge/compact?run=true` 会真的执行压缩），
// 本轮不改方法（客户端调用点不在本任务范围），由这里的守卫兜住：跨站来源不能
// 再借它们触发副作用。新增路由若声明 POST/PUT/PATCH/DELETE 自动受保护；新增
// 有副作用的 GET 需要加进这个集合（`test/0.6.0-security-csrf.test.mjs` 会检查）。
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

function isLoopbackHost(hostname) {
  const name = String(hostname || '').toLowerCase()
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || name === '::1'
}

/** Whether this request must prove it comes from the local UI (SEC-10). */
export function requiresLocalOrigin(req, path) {
  const method = String(req?.method || 'GET').toUpperCase()
  if (WRITE_METHODS.has(method)) return true
  if (method === 'GET' || method === 'HEAD') return SIDE_EFFECT_GETS.has(path)
  return true
}

/**
 * Decide whether a request may touch a state-changing route. Exported so the
 * gate can drive every branch without booting a carrier.
 */
export function evaluateLocalOrigin(req) {
  const headers = req?.headers
  // The Desktop carrier adapts a web Request to a bare node-ish req without
  // forwarding headers; it is in-process IPC, not a browser entry point.
  if (!headers || typeof headers !== 'object') return { allowed: true, reason: 'no-headers' }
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
    const host = headerOf(headers, 'host') || headerOf(headers, 'x-forwarded-host')
    if (!host) return isLoopbackHost(url.hostname) ? { allowed: true, reason: 'loopback-origin' } : { allowed: false, reason: 'unknown-host' }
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

export function registerTransports(ctx, routes, log = () => {}) {
  const disposers = []
  // SEC-10: every carrier gets the same guard. Wrapping here (not in `route()`)
  // also covers entries pushed straight into the table, e.g. the visibility
  // heartbeat route registered from lib/index.js.
  const guarded = routes.map((item) => {
    const original = item.handler
    return {
      ...item,
      handler: async (req, res) => {
        if (requiresLocalOrigin(req, item.path)) {
          const verdict = evaluateLocalOrigin(req)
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
      const connection = inner.get('connection')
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
