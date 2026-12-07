// Isolated lifecycle adapter; the live package entry does not use this yet.
import { createRouteRegistry } from './route-registry.js'
import { createCoreFacade } from './facade.js'

export function provideCore(ctx, { state, mount, ready, terminal, files } = {}) {
  if (typeof ctx?.effect !== 'function' || typeof ctx?.reflect?.provide !== 'function') {
    throw new TypeError('Expected ctx.effect and ctx.reflect.provide')
  }
  const registry = createRouteRegistry({ mount, ready })
  const facade = createCoreFacade({ state, routes: registry, terminal, files })
  let closed = false
  const cleanup = () => {
    if (closed) return
    closed = true
    const errors = []
    try { facade.dispose() } catch (error) { errors.push(error) }
    try { registry.dispose() } catch (error) { errors.push(error) }
    if (errors.length) throw new AggregateError(errors, 'Core resource cleanup failed')
  }
  try {
    // Effects unwind in reverse order. Cordis releases the later provision and
    // awaits its dependents before this earlier resource cleanup may run.
    ctx.effect(() => cleanup)
    ctx.reflect.provide(facade.service.contract.name, facade.service)
  } catch (error) {
    try { cleanup() } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Core provision and cleanup failed')
    }
    throw error
  }
  // Cordis owns service release. Exposing cleanup here could close resources
  // while consumers still depend on the service.
  return facade.service
}
