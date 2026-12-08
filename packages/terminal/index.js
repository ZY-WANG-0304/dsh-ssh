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
import { redactText } from './vendor/util.js'

const CORE_SERVICE = '@looooong/dsh-ssh-core'
const PACKAGE_NAME = '@looooong/dsh-ssh-terminal'
const CORE_CONTRACT_VERSION = 1
// Frozen route-owner id: the core registry allocates `/ssh-remote/terminal` to it.
const ROUTE_OWNER = PACKAGE_NAME

// ---------------------------------------------------------------------------
// 0.6.0 Wave 7A H-2：拆分包唯一的日志出口也必须脱敏。
//
// 单体插件的日志只有一个出口 `lib/index.js` 的 createPluginLog：每条消息先过
// `redactText`（store 就绪前是本机 home + 盘符/UNC 路径 + 密钥形状，之后就绪的
// store 再带上 store root/anchor/workspace 本机路径）再打给控制台。这个拆分包是
// 独立入口、拿不到 legacy 的 store，之前的 createLog 把 manager 拼好的原文直接
// 交给宿主 logger：一次本机侧失败（私钥文件不存在、设备连不上）就会把
// `C:\Users\<用户名>\...` 原样写进 DSH 控制台日志（审计 H-2）。
//
// 现在两个入口共用同一份 `redactText`（vendor 的 `lib/util.js` 生成副本，不是
// 第三份脱敏实现）；没有 store 上下文时默认清单仍覆盖本机 home、盘符/UNC 绝对
// 路径与密钥片段 —— 这正是 root 对 H-2 的决定。脱敏永不抛：一行诊断不能把请求
// 带崩（与 legacy createPluginLog 同一约定）。
//
// 0.6.0 Wave 7C（W7B H-4 余留）：日志修好之后，**非日志出口**是同一类泄漏的下一
// 个落点 —— manager 的 `offlineError` 会把 ssh 原文（可能带 `C:\Users\…\.ssh\id_rsa`）
// 拼进 `terminal-offline` 消息，routes 的 `sendError` 再把它原样放进 HTTP 400
// 响应体；manager 记住的 `session.errorText` 是同一份原始错误文本。现在
// `redactLogLine` 就是本包唯一的脱敏入口，`apply()` 把它同时注入 manager 的
// `redact` 与 routes 的 `redact`。manager.js/routes.js 不能 import `vendor/util.js`
// （两者的 import 白名单都被测试冻结），所以这两处默认恒等、只由入口装配真脱敏。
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

/** Adapt the Host logger to the manager's `(level, message)` call shape. */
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
  //
  // Wave 7C: one redaction implementation for every sink. The same never-throw
  // wrapper as the log/report path is injected into the manager (failure text +
  // `session.errorText`) and the route table (HTTP failure body). Neither module
  // imports `vendor/util.js`: their import allowlists are frozen, so injection is
  // the only way to keep a single implementation.
  const redact = (value) => redactLogLine(value)
  let terminal = null
  let disposeRoutes = null
  try {
    terminal = new TerminalManager({ core, log: createLog(ctx), redact })
    const routes = createTerminalRoutes({ terminal, redact })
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
