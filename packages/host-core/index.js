// Minimal Host provider; legacy features remain in the compatibility package.
// Core owns one route of its own — `/ssh-remote/jobs` (§18 decision 1) — plus
// the private shared runtime and the optional carrier hub.
import { join } from 'node:path'
import { homedir } from 'node:os'
import { errorText, redactText } from './vendor/util.js'
import { createSharedRuntime } from './shared-runtime.js'
import { createCarrierMount } from './route-carriers.js'
import { provideCore } from './provider.js'
import { createJobsRoutes } from './jobs-route.js'

const name = '@looooong/dsh-ssh-core'
const desktop = Boolean(process.versions.electron)
const inject = [desktop ? 'connection' : 'webServer']

/**
 * Build the anchored "this text already carries our prefix" matcher.
 *
 * W7A H-3: this sink and legacy `createPluginLog` both add `[ssh-remote] `, while
 * 52 call sites (legacy and split) also wrote it into the message, producing
 * `[ssh-remote] [ssh-remote] …`. Both sinks canonicalise an already-prefixed
 * message instead of deleting the literals; the parity contract is pinned by
 * `test/0.6.0-w7a-log-prefix.test.mjs`. Leading indentation, case
 * (`[SSH-Remote]`) and repeated prefixes collapse to one; the token must be
 * followed by whitespace or the end of the line so a bracketless custom prefix
 * (`LOG`) does not match `LOGIN failed`. Returns `null` for an empty prefix.
 *
 * This package must stay self-contained (it cannot import the legacy Host), so
 * the helper is deliberately duplicated in `lib/index.js`.
 */
function leadingPrefixMatcher(prefix) {
  if (!prefix) return null
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`^[ \\t]*${escaped}(?:\\s+|$)`, 'iu')
}

/** Strip every leading copy of the sink prefix (the sink re-adds exactly one). */
function stripLeadingPrefixes(text, matcher) {
  if (!matcher) return text
  let body = text
  for (;;) {
    const match = matcher.exec(body)
    if (!match) return body
    body = body.slice(match[0].length)
  }
}

/**
 * Split-mode console sink: the same shape as the legacy `createPluginLog`
 * (one `[ssh-remote]`-prefixed line per level, redacted before printing) without
 * dragging the legacy Host in. W5B F8: before this the split packages passed no
 * `log` at all, so a blocked request or a corrupt `state.json` was silent in a
 * split-only profile. W7A H-3: an already-prefixed message keeps exactly one
 * prefix (same rule as legacy). A logger must never take the runtime down:
 * redaction and the console write are both best-effort.
 */
export function createCoreLog({ context = () => null, out = console, prefix = '[ssh-remote]' } = {}) {
  const prefixText = String(prefix)
  const matcher = leadingPrefixMatcher(prefixText)
  return (level, message) => {
    const raw = String(message ?? '')
    let text = raw
    try {
      text = redactText(raw, context())
    } catch {
      text = raw
    }
    const line = `${prefixText} ${stripLeadingPrefixes(text, matcher)}`
    try {
      if (level === 'error' && typeof out.error === 'function') out.error(line)
      else if (level === 'warn' && typeof out.warn === 'function') out.warn(line)
      else if (typeof out.log === 'function') out.log(line)
    } catch {
      // A broken console sink is not a reason to fail a request.
    }
  }
}

async function apply(ctx) {
  if (typeof ctx?.effect !== 'function' || typeof ctx?.get !== 'function' ||
    typeof ctx?.reflect?.provide !== 'function' || (desktop && typeof ctx.inject !== 'function')) {
    throw new TypeError('Expected core Host context lifecycle and service APIs')
  }
  const platform = ctx.get(inject[0])
  if (typeof (desktop ? platform?.fetch?.register : platform?.register) !== 'function') {
    throw new TypeError(`Required ${inject[0]} carrier is unavailable`)
  }
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  // The store and the carrier hub own the shared runtime. `logContext` starts as
  // the deployment's DSH home; every runtime-owned path lives under it, so a
  // corrupt `state.json` backup path is masked as `[local path]` even before the
  // store finishes loading.
  const logContext = { paths: [dshHome] }
  const log = createCoreLog({ context: () => logContext })
  const runtime = createSharedRuntime({ dshHome, log })
  const hub = createCarrierMount({ log })
  try {
    // Reverse unwinding: provision/consumers -> facade/routes -> hub -> runtime.
    ctx.effect(() => () => runtime.dispose())
    ctx.effect(() => () => hub.dispose())
    if (desktop) {
      hub.attachConnection(platform)
      ctx.inject(['webServer'], (inner) => hub.attachWebServer(inner.get('webServer')))
    } else {
      hub.attachWebServer(platform)
      // W5B F1: the Web profile does not *require* the host's `connection`
      // service, but when the host publishes one (`dsh web --trusted-host`) the
      // carrier hub must see its `trustedHosts` exactly like the legacy
      // `registerTransports` path; otherwise a domain/reverse-proxy deployment
      // keeps `/api` reachable while split `/ssh-remote/{files,terminal,jobs}`
      // routes answer 403. Optional by contract: an unavailable service, a
      // context without the inject seam, or a service that never mounts must not
      // block core startup; a late mount replays the already-registered routes;
      // and the returned disposer releases the carrier when the service detaches
      // (the hub also drops the stale reference, see route-carriers.js F6).
      if (typeof ctx.inject === 'function') {
        try {
          ctx.inject(['connection'], (inner) => {
            let connection = null
            try {
              connection = inner.get('connection')
            } catch {
              connection = null
            }
            if (!connection?.fetch || typeof connection.fetch.register !== 'function') return undefined
            return hub.attachConnection(connection)
          })
        } catch (error) {
          log('warn', `[ssh-remote] connection carrier unavailable: ${errorText(error)}`)
        }
      }
    }
    // §18 decision 1: `/ssh-remote/jobs` is core infrastructure, not a files
    // endpoint. The registry already allocates that path to this package id, so
    // core registers through its own frozen `routes.register` seam. The
    // registration is owned by the registry, whose disposal runs inside the
    // provider cleanup effect registered above — routes therefore unmount before
    // the carrier hub and the shared runtime (and its JobManager) go away.
    const core = provideCore(ctx, { state: runtime.state, mount: hub.mount, ready: runtime.ready, terminal: runtime.terminal, files: runtime.files })
    core.routes.register(name, createJobsRoutes({ jobs: runtime.jobs }))
  } catch (error) {
    const errors = [error]
    try { hub.dispose() } catch (cleanupError) { errors.push(cleanupError) }
    try { await runtime.dispose() } catch (cleanupError) { errors.push(cleanupError) }
    if (errors.length > 1) throw new AggregateError(errors, 'Core Host setup and rollback failed')
    throw error
  }
}

export { name, inject, apply }
export default { name, inject, apply }
