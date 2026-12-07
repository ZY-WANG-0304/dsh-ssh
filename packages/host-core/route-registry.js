// Package-private route ownership and lifetime boundary; no live carrier wiring.
const OWNERS = new Map([
  // §18 决策 1: `/jobs` is infrastructure, so core owns it inside the registry
  // (keeping duplicate detection) instead of mounting it around the registry.
  ['@looooong/dsh-ssh-core', ['/ssh-remote/jobs']],
  ['@looooong/dsh-ssh-terminal', ['/ssh-remote/terminal']],
  // §18 决策 2 + 3: `/editor` stays allocated but reserved; no endpoint uses it
  // yet (all nine editor routes currently live under `/ssh-remote/files/*`).
  ['@looooong/dsh-ssh-files', ['/ssh-remote/files', '/ssh-remote/editor', '/ssh-remote/transfer', '/ssh-remote/remote', '/ssh-remote/local']]
])
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

function validateDefinition(definition, prefixes) {
  if (!definition || (definition.kind !== undefined && definition.kind !== 'exact') || typeof definition.handler !== 'function') {
    throw new TypeError('Expected an exact route with a handler function')
  }
  const { path, methods, handler } = definition
  // Accept literal canonical segments only: no escaping, patterns, URL suffixes,
  // empty segments or dot traversal that a carrier could interpret differently.
  if (typeof path !== 'string' || !path.startsWith('/') ||
      path.slice(1).split('/').some((part) => !/^[A-Za-z0-9._~-]+$/.test(part) || part === '.' || part === '..')) {
    throw new TypeError('Expected a canonical literal route path')
  }
  if (!prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
    throw new Error('Route path is not allocated to this feature')
  }
  if (!Array.isArray(methods) || !methods.length ||
      Array.from(methods).some((method) => !METHODS.has(method)) || new Set(methods).size !== methods.length) {
    throw new TypeError('Expected nonempty explicit unique HTTP methods')
  }
  return { kind: 'exact', path, methods: [...methods], handler }
}

export function createRouteRegistry({ mount, ready = Promise.resolve() }) {
  if (typeof mount !== 'function') throw new TypeError('Expected a synchronous mount function')
  const reservations = new Map()
  const registrations = new Set()
  let disposed = false

  function close(registration) {
    if (!registration.active) return
    registration.active = false
    registrations.delete(registration)
    const errors = []
    // Disable every handler before asking the carrier to release anything.
    for (const unmount of registration.unmounts.reverse()) {
      try { unmount() } catch (error) { errors.push(error) }
    }
    for (const key of registration.keys) {
      if (reservations.get(key) === registration) reservations.delete(key)
    }
    if (errors.length) throw new AggregateError(errors, 'Route cleanup failed')
  }

  function register(featureId, definitions) {
    if (disposed) throw new Error('Route registry is disposed')
    const prefixes = OWNERS.get(featureId)
    if (!prefixes) throw new Error('Unknown route owner')
    if (!Array.isArray(definitions) || !definitions.length) throw new TypeError('Expected nonempty route definitions')
    const routes = definitions.map((definition) => validateDefinition(definition, prefixes))
    const keys = new Set()
    for (const { path, methods } of routes) {
      for (const method of methods) {
        const key = `${method} ${path}`
        if (keys.has(key) || reservations.has(key)) throw new Error(`Duplicate route: ${key}`)
        keys.add(key)
      }
    }
    const registration = { active: true, keys, unmounts: [] }
    // Reserve the whole batch before mount: synchronous carrier callbacks cannot
    // reenter register and take an as-yet-unmounted path in this transaction.
    for (const key of keys) reservations.set(key, registration)
    registrations.add(registration)
    try {
      for (const { kind, path, methods, handler } of routes) {
        const unmount = mount({
          kind,
          path,
          methods,
          async handler(req, res) {
            if (!registration.active) throw new Error('Route registration is disposed')
            await ready
            if (!registration.active) throw new Error('Route registration is disposed')
            return handler(req, res)
          }
        })
        if (typeof unmount !== 'function') throw new TypeError('Mount must synchronously return a disposer')
        // dispose() may have been called reentrantly from mount itself.
        if (!registration.active) {
          unmount()
          throw new Error('Route registration is disposed')
        }
        registration.unmounts.push(unmount)
      }
    } catch (error) {
      try { close(registration) } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Route mount and rollback failed')
      }
      throw error
    }
    return () => close(registration)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    const errors = []
    for (const registration of [...registrations].reverse()) {
      try { close(registration) } catch (error) { errors.push(error) }
    }
    if (errors.length) throw new AggregateError(errors, 'Route registry cleanup failed')
  }

  return Object.freeze({ register, dispose })
}
