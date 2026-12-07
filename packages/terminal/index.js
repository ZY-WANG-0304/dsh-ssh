/**
 * Optional terminal capability package.
 *
 * This package deliberately does not import the legacy aggregate plugin. It
 * consumes the frozen `@looooong/dsh-ssh-core` service
 * (`docs/core-service-contract.md` §17.1/§17.2): when the core contract is
 * compatible and advertises `capabilities.terminal`, the package constructs its
 * own TerminalManager, mounts the seven `/ssh-remote/terminal` routes through
 * the core route registry, and owns their lifetime. Missing or incompatible
 * core data still reports a diagnostic and stays dormant with a no-op disposer.
 */

import { TerminalManager } from './manager.js'
import { createTerminalRoutes } from './routes.js'

const CORE_SERVICE = '@looooong/dsh-ssh-core'
const PACKAGE_NAME = '@looooong/dsh-ssh-terminal'
const CORE_CONTRACT_VERSION = 1
// Frozen route-owner id: the core registry allocates `/ssh-remote/terminal` to it.
const ROUTE_OWNER = PACKAGE_NAME

function report(ctx, message, details = {}) {
  const logger = ctx?.logger || ctx?.log
  const payload = { package: PACKAGE_NAME, ...details }
  try {
    if (typeof logger?.warn === 'function') logger.warn(message, payload)
    else if (typeof logger === 'function') logger('warn', message, payload)
  } catch {
    // Diagnostics must never prevent the optional package from loading.
  }
}

/** Adapt the Host logger to the manager's `(level, message)` call shape. */
function createLog(ctx) {
  const logger = ctx?.logger || ctx?.log
  return (level, message) => {
    const payload = { package: PACKAGE_NAME }
    try {
      if (typeof logger === 'function') logger(level, message, payload)
      else if (typeof logger?.[level] === 'function') logger[level](message, payload)
      else if (typeof logger?.log === 'function') logger.log(message, payload)
    } catch {
      // Diagnostics must never change runtime behaviour.
    }
  }
}

function errorText(error) {
  return error instanceof Error ? error.message || String(error) : String(error ?? '')
}

export function apply(ctx) {
  let core = null
  try {
    core = typeof ctx?.get === 'function' ? ctx.get(CORE_SERVICE) : null
  } catch (error) {
    report(ctx, 'terminal capability is dormant because the core service lookup failed', {
      state: 'dormant',
      reason: 'core-service-lookup-failed',
      error: error instanceof Error ? error.message : String(error)
    })
    return () => {}
  }

  if (!core) {
    report(ctx, 'terminal capability is dormant until the core service is available', {
      state: 'dormant',
      reason: 'core-service-unavailable',
      requiredService: CORE_SERVICE
    })
    return () => {}
  }

  if (core.contract?.name !== CORE_SERVICE || core.contract?.version !== CORE_CONTRACT_VERSION) {
    report(ctx, 'terminal capability is dormant because the core service contract is incompatible', {
      state: 'dormant',
      reason: 'core-contract-incompatible',
      requiredService: CORE_SERVICE,
      requiredVersion: CORE_CONTRACT_VERSION
    })
    return () => {}
  }

  if (core.capabilities?.terminal !== true) {
    report(ctx, 'terminal capability is dormant because the core service does not provide terminal capability', {
      state: 'dormant',
      reason: 'terminal-capability-unavailable',
      requiredService: CORE_SERVICE,
      requiredCapability: 'terminal'
    })
    return () => {}
  }

  // Compatible core with the terminal capability: wire the real implementation.
  // The manager owns its session table, PTY handles, ring, shadow xterm,
  // waiters, reconnect timers and idle sweeper; this entry adds nothing else.
  let terminal = null
  let disposeRoutes = null
  try {
    terminal = new TerminalManager({ core, log: createLog(ctx) })
    const routes = createTerminalRoutes({ terminal })
    disposeRoutes = core.routes.register(ROUTE_OWNER, routes)
    if (typeof disposeRoutes !== 'function') throw new TypeError('core route registry did not return a disposer')
  } catch (error) {
    // Roll back anything half-built and stay dormant rather than leaving a
    // manager without routes (or routes without a manager) behind.
    try {
      disposeRoutes?.()
    } catch {
      // ignore: the registry rolls its own partial mounts back
    }
    try {
      terminal?.dispose()
    } catch {
      // ignore: teardown of a half-built manager must not mask the cause
    }
    report(ctx, 'terminal capability is dormant because terminal wiring failed', {
      state: 'dormant',
      reason: 'terminal-wiring-failed',
      requiredService: CORE_SERVICE,
      error: errorText(error)
    })
    return () => {}
  }

  let disposed = false
  return function dispose() {
    if (disposed) return
    disposed = true
    // Route registration first, then the manager. Each step is isolated: core
    // teardown may already have released one of them, and a failure must not
    // skip the other.
    try {
      disposeRoutes()
    } catch (error) {
      report(ctx, 'terminal route disposal failed', {
        state: 'disposed',
        reason: 'terminal-route-disposal-failed',
        error: errorText(error)
      })
    }
    try {
      terminal.dispose()
    } catch (error) {
      report(ctx, 'terminal manager disposal failed', {
        state: 'disposed',
        reason: 'terminal-manager-disposal-failed',
        error: errorText(error)
      })
    }
  }
}

export { CORE_SERVICE }
