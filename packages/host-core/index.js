// Minimal Host provider; legacy features remain in the compatibility package.
// Core owns one route of its own — `/ssh-remote/jobs` (§18 decision 1) — plus
// the private shared runtime and the optional carrier hub.
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createSharedRuntime } from './shared-runtime.js'
import { createCarrierMount } from './route-carriers.js'
import { provideCore } from './provider.js'
import { createJobsRoutes } from './jobs-route.js'

const name = '@looooong/dsh-ssh-core'
const desktop = Boolean(process.versions.electron)
const inject = [desktop ? 'connection' : 'webServer']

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
  const runtime = createSharedRuntime({ dshHome })
  const hub = createCarrierMount()
  try {
    // Reverse unwinding: provision/consumers -> facade/routes -> hub -> runtime.
    ctx.effect(() => () => runtime.dispose())
    ctx.effect(() => () => hub.dispose())
    if (desktop) {
      hub.attachConnection(platform)
      ctx.inject(['webServer'], (inner) => hub.attachWebServer(inner.get('webServer')))
    } else {
      hub.attachWebServer(platform)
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
