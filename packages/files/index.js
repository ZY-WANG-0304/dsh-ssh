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
import { redactText } from './vendor/util.js'

const CORE_SERVICE = '@looooong/dsh-ssh-core'
const PACKAGE_NAME = '@looooong/dsh-ssh-files'
const CORE_CONTRACT_VERSION = 1
// Frozen route-owner id: the core registry allocates the five files prefixes to it.
const ROUTE_OWNER = PACKAGE_NAME

// ---------------------------------------------------------------------------
// 0.6.0 Wave 7A H-2：拆分包唯一的日志出口也必须脱敏。
//
// 单体插件的日志只有一个出口 `lib/index.js` 的 createPluginLog：每条消息先过
// `redactText`（store 就绪前是本机 home + 盘符/UNC 路径 + 密钥形状，之后就绪的
// store 再带上 store root/anchor/workspace 本机路径）再打给控制台。这个拆分包是
// 独立入口、拿不到 legacy 的 store，之前的 createLog 把 manager 拼好的原文直接
// 交给宿主 logger：一次本机侧失败（上传源不存在、本机编辑器拉不起、私钥文件
// 不存在）就会把 `C:\Users\<用户名>\...` 原样写进 DSH 控制台日志（审计 H-2）。
//
// 现在两个入口共用同一份 `redactText`（vendor 的 `lib/util.js` 生成副本，不是
// 第三份脱敏实现）；没有 store 上下文时默认清单仍覆盖本机 home、盘符/UNC 绝对
// 路径与密钥片段 —— 这正是 root 对 H-2 的决定。脱敏永不抛：一行诊断不能把请求
// 带崩（与 legacy createPluginLog 同一约定）。
// ---------------------------------------------------------------------------

/**
 * Mask one diagnostic line before it reaches the Host logger. Never throws.
 * @param {unknown} message
 * @returns {string}
 */
function redactLogLine(message) {
  const raw = String(message ?? '')
  if (!raw) return raw
  try {
    return redactText(raw)
  } catch {
    return raw
  }
}

/** Mask the string values of a diagnostic payload (`error` is raw error text). */
function redactDetails(details) {
  const out = {}
  for (const [key, value] of Object.entries(details)) {
    out[key] = typeof value === 'string' ? redactLogLine(value) : value
  }
  return out
}

function report(ctx, message, details = {}) {
  const logger = ctx?.logger || ctx?.log
  const payload = { package: PACKAGE_NAME, ...redactDetails(details) }
  const text = redactLogLine(message)
  try {
    if (typeof logger?.warn === 'function') logger.warn(text, payload)
    else if (typeof logger === 'function') logger('warn', text, payload)
  } catch {
    // Diagnostics must never prevent the optional package from loading.
  }
}

/** Adapt the Host logger to the managers' `(level, message)` call shape. */
export function createLog(ctx) {
  const logger = ctx?.logger || ctx?.log
  return (level, message) => {
    const payload = { package: PACKAGE_NAME }
    const text = redactLogLine(message)
    try {
      // Host logger shapes differ. A real DSH Host publishes cordis'
      // LoggerService: a *callable* service whose per-level methods do the
      // printing (`ctx.logger.warn(...)`); calling the service itself only
      // creates a named logger and drops the message. So the per-level method
      // comes first, and the legacy `(level, message)` function shape stays as
      // the fallback for integrations that pass one.
      if (typeof logger?.[level] === 'function') logger[level](text, payload)
      else if (typeof logger === 'function') logger(level, text, payload)
      else if (typeof logger?.log === 'function') logger.log(text, payload)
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
