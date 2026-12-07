/**
 * Optional remote-files capability package.
 *
 * This package deliberately does not import the legacy aggregate plugin. It
 * consumes the frozen `@looooong/dsh-ssh-core` service
 * (`docs/core-service-contract.md` §18): when the core contract is compatible and
 * advertises `capabilities.files`, the package constructs its own
 * EditorManager and TransferManager, mounts the 21 `/ssh-remote/{remote,local,
 * files,transfer}` routes through the core route registry, and owns their
 * lifetime. Missing or incompatible core data still reports a diagnostic and
 * stays dormant with a no-op disposer.
 *
 * `/ssh-remote/jobs` is not part of this package: §18.10 decision 1 moves the job
 * snapshot to the core, and `packages/host-core/route-registry.js` reserves that
 * path for the core owner.
 */

import { EditorManager } from './editor.js'
import { TransferManager } from './transfer.js'
import { createFilesRoutes } from './routes.js'

const CORE_SERVICE = '@looooong/dsh-ssh-core'
const PACKAGE_NAME = '@looooong/dsh-ssh-files'
const CORE_CONTRACT_VERSION = 1
// Frozen route-owner id: the core registry allocates the five files prefixes to it.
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

/** Adapt the Host logger to the managers' `(level, message)` call shape. */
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
    report(ctx, 'files capability is dormant because the core service lookup failed', {
      state: 'dormant',
      reason: 'core-service-lookup-failed',
      error: error instanceof Error ? error.message : String(error)
    })
    return () => {}
  }

  if (!core) {
    report(ctx, 'files capability is dormant until the core service is available', {
      state: 'dormant',
      reason: 'core-service-unavailable',
      requiredService: CORE_SERVICE
    })
    return () => {}
  }

  if (core.contract?.name !== CORE_SERVICE || core.contract?.version !== CORE_CONTRACT_VERSION) {
    report(ctx, 'files capability is dormant because the core service contract is incompatible', {
      state: 'dormant',
      reason: 'core-contract-incompatible',
      requiredService: CORE_SERVICE,
      requiredVersion: CORE_CONTRACT_VERSION
    })
    return () => {}
  }

  if (core.capabilities?.files !== true) {
    report(ctx, 'files capability is dormant because the core service does not provide files capability', {
      state: 'dormant',
      reason: 'files-capability-unavailable',
      requiredService: CORE_SERVICE,
      requiredCapability: 'files'
    })
    return () => {}
  }

  // Compatible core with the files capability: wire the real implementation.
  // Each manager owns its own state — the editor its edit sessions and temp
  // files, the transfer queue its tasks and `.part` files — and this entry owns
  // nothing beyond constructing them and mounting the routes.
  const log = createLog(ctx)
  let editor = null
  let transfer = null
  let disposeRoutes = null
  try {
    editor = new EditorManager({ core, log })
    transfer = new TransferManager({ core, log })
    const routes = createFilesRoutes({ core, editor, transfer, ctx, log })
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
      transfer?.dispose()
    } catch {
      // ignore: teardown of a half-built manager must not mask the cause
    }
    try {
      // `EditorManager.dispose()` is async because the scratch root comes from
      // the core (§18.4). Activation is synchronous, so the rejection is
      // reported instead of thrown into the Host's activation path.
      const pending = editor?.dispose()
      if (pending && typeof pending.catch === 'function') {
        pending.catch((failure) => {
          report(ctx, 'files editor disposal failed during activation rollback', {
            state: 'dormant',
            reason: 'files-editor-disposal-failed',
            error: errorText(failure)
          })
        })
      }
    } catch (error2) {
      // ignore: teardown of a half-built manager must not mask the cause
    }
    report(ctx, 'files capability is dormant because files wiring failed', {
      state: 'dormant',
      reason: 'files-wiring-failed',
      requiredService: CORE_SERVICE,
      error: errorText(error)
    })
    return () => {}
  }

  let disposed = false
  return function dispose() {
    if (disposed) return
    disposed = true
    // Route registration first, then the two managers. Each step is isolated:
    // core teardown may already have released one of them, and a failure must
    // not skip the others.
    try {
      disposeRoutes()
    } catch (error) {
      report(ctx, 'files route disposal failed', {
        state: 'disposed',
        reason: 'files-route-disposal-failed',
        error: errorText(error)
      })
    }
    try {
      transfer.dispose()
    } catch (error) {
      report(ctx, 'files transfer manager disposal failed', {
        state: 'disposed',
        reason: 'files-transfer-disposal-failed',
        error: errorText(error)
      })
    }
    try {
      // Async by contract (§18.4 scratch root). The disposer cannot await, so the
      // editor's temp-file cleanup is started here and its rejection is logged;
      // it does not depend on anything the Host tears down after this point.
      const pending = editor.dispose()
      if (pending && typeof pending.catch === 'function') {
        pending.catch((error) => {
          report(ctx, 'files editor manager disposal failed', {
            state: 'disposed',
            reason: 'files-editor-disposal-failed',
            error: errorText(error)
          })
        })
      }
    } catch (error) {
      report(ctx, 'files editor manager disposal failed', {
        state: 'disposed',
        reason: 'files-editor-disposal-failed',
        error: errorText(error)
      })
    }
  }
}

export { CORE_SERVICE }
