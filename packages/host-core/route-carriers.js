// Private optional-carrier hub; no live service discovery or Host entry wiring.
import { connectionRoute } from './vendor/connection-route.js'

// ---------------------------------------------------------------------------
// SEC-10 + DNS-rebinding fence (0.6.0 Wave 4B, audit F-02).
//
// The legacy aggregator guards every route in `lib/routes.js`; the split
// packages mount their routes through this hub instead, so without the fence
// here a split-only profile would expose `/ssh-remote/terminal/*` and
// `/ssh-remote/{remote,local,files,transfer}/*` to cross-site writes and to a
// rebound page the browser considers same-origin. The rules, reason strings and
// the 403 body are the same as `lib/routes.js` (W4B F-01):
//   * every request: the Host must name this machine (loopback / IP literal) or
//     a deployment-declared trusted authority — a rebound page reads split GETs
//     through the browser's same-origin shortcut, so the Host fence binds reads
//     too;
//   * writes and side-effect GETs additionally prove Origin / Sec-Fetch-Site.
//
// Why an equivalent copy instead of a shared import: a split package may only
// import its own files plus generated `vendor/` copies of `lib/`, and the guard
// lives in `lib/routes.js`, which is not in the host-core vendor closure
// (`scripts/vendor-packages.mjs` entries). `test/0.6.0-w4-splitsec.test.mjs`
// imports both implementations and fails on any verdict, reason, set or parser
// divergence, so this mirror cannot drift silently. When the guard is extracted
// into a vendorable module (`lib/route-guard.js` + a host-core vendor entry),
// delete this section and import that module instead.
// ---------------------------------------------------------------------------

/**
 * Paths whose GET is state-changing, mirrored from `lib/routes.js`. The split
 * packages mount none of them today; the list is copied so the parity gate can
 * compare both sides and a legacy set change cannot silently leave the split
 * carrier weaker. New split GET routes with side effects must be added to both.
 */
export const SIDE_EFFECT_GETS = new Set([
  '/ssh-remote/bridge',
  '/ssh-remote/bridge/compact',
  '/ssh-remote/bridge/probe',
  '/ssh-remote/hosts/info',
  '/ssh-remote/hosts/metrics',
  '/ssh-remote/workspaces',
  '/ssh-remote/workspaces/status',
  '/ssh-remote/forwards/ports',
  '/ssh-remote/health',
  '/ssh-remote/diagnostics'
])

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Deployment-declared non-local authorities (`lib/routes.js` mirror). */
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
 * verbatim in Host. Accepting literals keeps LAN serving working.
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
 * under both special schemes, never from the raw string.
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
 * is a typo, not a grant, and is dropped instead of being reinterpreted.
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
 * Normalize `DSH_SSH_TRUSTED_HOSTS` / plugin config into canonical authorities.
 * Exported for the split-carrier parity gate; malformed entries are dropped.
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

/** DNS-rebinding fence alone: is the request aimed at a Host this deployment serves? */
export function evaluateHostOwnership(req, options = {}) {
  const headers = req?.headers
  if (!headers || typeof headers !== 'object') return { allowed: true, reason: 'no-headers' }
  const host = headerOf(headers, 'host') || headerOf(headers, 'x-forwarded-host')
  if (!host) return { allowed: true, reason: 'no-host' }
  return evaluateHostAuthority(host, trustedHostsOf(options))
}

/** Whether a request may touch a state-changing route (legacy SEC-10 rule). */
export function evaluateLocalOrigin(req, options = {}) {
  const headers = req?.headers
  // The Desktop carrier adapts a web Request to a bare node-ish req without
  // forwarding headers; it is in-process IPC, not a browser entry point.
  if (!headers || typeof headers !== 'object') return { allowed: true, reason: 'no-headers' }
  const trustedHosts = trustedHostsOf(options)
  const host = headerOf(headers, 'host') || headerOf(headers, 'x-forwarded-host')
  // Origin === Host holds for a rebinding attacker too, so the Host has to name
  // this machine (or a declared authority) before any Origin comparison runs.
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

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
function validate(definition) {
  if (definition?.kind !== 'exact' || typeof definition.handler !== 'function') throw new TypeError('Expected an approved exact route with a handler')
  const { path, methods, handler } = definition
  if (typeof path !== 'string' || !path.startsWith('/ssh-remote/') ||
    path.slice(1).split('/').some((part) => !/^[A-Za-z0-9._~-]+$/.test(part) || part === '.' || part === '..')) {
    throw new TypeError('Expected a canonical literal plugin route path')
  }
  if (!Array.isArray(methods) || !methods.length || new Set(methods).size !== methods.length ||
    Array.from(methods).some((method) => !METHODS.has(method))) throw new TypeError('Expected explicit unique uppercase route methods')
  return { kind: 'exact', path, methods: [...methods], handler }
}
function cleanup(bindings) {
  const errors = []
  for (const binding of [...bindings].reverse()) {
    binding.active = false
    binding.route.bindings.delete(binding)
    binding.carrier.bindings.delete(binding)
    try { binding.unmount() } catch (error) { errors.push(error) }
  }
  if (errors.length) throw new AggregateError(errors, 'Carrier route cleanup failed')
}

export function createCarrierMount({ trustedHosts = [], log = () => {} } = {}) {
  // Same configuration sources and timing as `lib/routes.js` `registerTransports`:
  // programmatic config + the deployment env var are read once at creation; the
  // host's `connection.trustedHosts` is read per request (that service may mount
  // after the plugin). Malformed entries are dropped with one warning and are
  // never treated as a grant.
  const configured = collectTrustedAuthorities(trustedHosts)
  const fromEnv = collectTrustedAuthorities(process.env[TRUSTED_HOSTS_ENV])
  const configuredTrustedHosts = [...new Set([...configured.hosts, ...fromEnv.hosts])]
  const invalidTrustedHosts = configured.invalid + fromEnv.invalid
  if (invalidTrustedHosts > 0) {
    log('warn', `[ssh-remote] ignored ${invalidTrustedHosts} malformed trusted-host entr${invalidTrustedHosts === 1 ? 'y' : 'ies'} (${TRUSTED_HOSTS_ENV} / plugin config)`)
  }
  let connectionService = null
  const trustedHostsForRequest = () => {
    const declared = Array.isArray(connectionService?.trustedHosts)
      ? connectionService.trustedHosts.filter((entry) => typeof entry === 'string' && entry.trim() !== '')
      : []
    return declared.length ? configuredTrustedHosts.concat(declared) : configuredTrustedHosts
  }
  const rejectBlocked = (res, reason, path) => {
    log('warn', `[ssh-remote] blocked a ${reason} request to ${path}`)
    rejectCrossOrigin(res)
    return undefined
  }
  const carriers = new Map(), routes = new Set()
  let closed = false, busy = false
  const transaction = (callback) => {
    if (closed) throw new Error('Carrier hub is disposed')
    if (busy) throw new Error('Carrier hub mutation is already in progress')
    busy = true
    try { return callback() } finally { busy = false }
  }
  const mountOn = (route, carrier) => {
    const binding = { route, carrier, active: true, unmount: null }
    const definition = { ...route.definition, methods: [...route.definition.methods], async handler(req, res) {
      if (closed || !route.active || !carrier.active || !binding.active) throw new Error('Carrier route is disposed')
      // F-02: same order as `registerTransports` — the Host fence binds every
      // request (a rebound page reads GETs through the browser's same-origin
      // shortcut), then writes and side-effect GETs prove Origin.
      const trustedHosts = trustedHostsForRequest()
      const ownership = evaluateHostOwnership(req, { trustedHosts })
      if (!ownership.allowed) return rejectBlocked(res, ownership.reason, route.definition.path)
      if (requiresLocalOrigin(req, route.definition.path)) {
        const verdict = evaluateLocalOrigin(req, { trustedHosts })
        if (!verdict.allowed) return rejectBlocked(res, verdict.reason, route.definition.path)
      }
      return route.definition.handler(req, res)
    } }
    binding.unmount = carrier.register(carrier.kind === 'web' ? definition : connectionRoute(definition))
    if (typeof binding.unmount !== 'function') {
      binding.active = false
      throw new TypeError('Carrier registration must return a synchronous disposer')
    }
    route.bindings.add(binding)
    carrier.bindings.add(binding)
  }
  const rollback = (error, bindings) => {
    try { cleanup(bindings) } catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Carrier registration and rollback failed') }
    throw error
  }
  const attach = (kind, object) => transaction(() => {
    const receiver = kind === 'web' ? object : object?.fetch
    if (typeof receiver?.register !== 'function') throw new TypeError(`Expected ${kind === 'web' ? 'webServer.register' : 'connection.fetch.register'}`)
    if (carriers.has(kind)) throw new Error('Carrier kind is already attached')
    const carrier = { kind, register: receiver.register.bind(receiver), active: true, bindings: new Set() }
    try { for (const route of routes) mountOn(route, carrier) } catch (error) {
      carrier.active = false
      return rollback(error, carrier.bindings)
    }
    carriers.set(kind, carrier)
    // The host's `dsh web --trusted-host` declarations live on the connection
    // service; keep the reference and read the field per request (mirrors the
    // legacy carrier's "service may mount later" handling).
    if (kind === 'connection') connectionService = object
    return () => {
      if (!carrier.active) return
      return transaction(() => {
        carrier.active = false
        carriers.delete(kind)
        // F6 (W5B): detaching the connection service must also drop its
        // `trustedHosts` grant. Otherwise the web carrier keeps reading the
        // stale service and keeps admitting a deployment authority the host no
        // longer publishes. A replacement service publishes fresh declarations
        // on its own attach.
        if (kind === 'connection' && connectionService === object) connectionService = null
        cleanup(carrier.bindings)
      })
    }
  })
  return Object.freeze({
    mount(definition) { return transaction(() => {
      const normalized = validate(definition)
      if (!carriers.size) throw new Error('No carrier is attached')
      for (const route of routes) {
        if (route.definition.path === normalized.path && route.definition.methods.some((method) => normalized.methods.includes(method))) throw new Error('Duplicate carrier route')
      }
      const route = { definition: normalized, active: true, bindings: new Set() }
      try { for (const carrier of carriers.values()) mountOn(route, carrier) } catch (error) {
        route.active = false
        return rollback(error, route.bindings)
      }
      routes.add(route)
      return () => {
        if (!route.active) return
        return transaction(() => {
          route.active = false
          routes.delete(route)
          cleanup(route.bindings)
        })
      }
    }) },
    attachWebServer: (webServer) => attach('web', webServer),
    attachConnection: (connection) => attach('connection', connection),
    dispose() {
      if (closed) return
      return transaction(() => {
        closed = true
        for (const route of routes) route.active = false
        for (const carrier of carriers.values()) carrier.active = false
        const bindings = [...carriers.values()].flatMap((carrier) => [...carrier.bindings])
        carriers.clear(); routes.clear()
        cleanup(bindings)
      })
    }
  })
}
