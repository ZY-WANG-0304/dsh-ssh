// Private optional-carrier hub; no live service discovery or Host entry wiring.
import { connectionRoute } from './vendor/connection-route.js'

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

export function createCarrierMount() {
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
    return () => {
      if (!carrier.active) return
      return transaction(() => {
        carrier.active = false
        carriers.delete(kind)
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
