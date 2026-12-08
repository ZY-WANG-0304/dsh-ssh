// Part of lib/routes.js. Route bodies moved verbatim; this module registers
// one group and shares the request helpers through ./support.js.
// ssh-config parsing, runtime check, discover, rename, prepare
import { rename } from 'node:fs/promises'
import {
  errorText,
  nowIso,
  redactText,
  redactValue
} from '../util.js'
import {
  isDockerAvailable,
  isWslAvailable,
  listDockerContainers,
  listWslDistros
} from '../local.js'
import {
  RUNTIME_JOB_LIMITS,
  publicHost,
  publicWorkspace,
  readBody,
  sendError,
  sendJson
} from './support.js'
import { handleSshConfigRead } from './ssh-config-routes.js'
import { sendRedactedError } from './transfer.js'
import { resolveRuntimeTarget } from '../dsh-version.js'

export function registerHostExtraRoutes({ route, ctx, store, pool, manager, jobs, bridge, log, homeDir }) {
  // 0.5.0 moved SSH-config parsing to lib/routes/ssh-config-routes.js. This path
  // stays registered here (it predates the split) and delegates to the shared
  // handler, so the exact route is only mounted once and the 0.4.x response
  // fields still reach older clients.
  route('/ssh-remote/ssh-config', async (req, res) => {
    return await handleSshConfigRead({ store, log, homeDir }, req, res)
  })

  // Environment checks for one device, before anything is installed. Accepts a
  // saved `hostId` or an unsaved draft `host`, so the wizard can run the same
  // checks it will show on the diagnostics page before it saves a device.
  route('/ssh-remote/hosts/preflight', async (req, res) => {
    if (req.method !== 'POST') return sendError(res, 405, new Error('method not allowed'))
    try {
      const body = await readBody(req)
      let host = store.host(String(body.hostId || body.id || body.host?.id || ''))
      if (body.host) {
        const base = host || {}
        host = {
          ...base,
          ...body.host,
          id: base.id || String(body.host.id || `preflight-${Date.now()}`),
          createdAt: base.createdAt || new Date().toISOString(),
          auth: { ...(base.auth || {}), ...(body.host.auth || {}) }
        }
      }
      if (!host) throw new Error('host not found')
      const result = await manager.preflight(host, {})
      return sendJson(res, 200, { ok: true, preflight: result })
    } catch (error) {
      return sendRedactedError(res, 400, error, store)
    }
  })

  // Preview shown before an install starts: is a runtime already there, which
// version, install path and the npm package size when an install is due.
  route('/ssh-remote/hosts/runtime-check', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const host = body.hostId ? store.host(body.hostId) : null
      if (!host) throw new Error('hostId is required')
      const settingsData = manager.store.settings
      const target = resolveRuntimeTarget(settingsData)
      const result = await manager.runtimeCheck(host, { version: target.version, settings: settingsData })
      return sendJson(res, 200, { ok: true, runtime: result })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: redactText(errorText(error), store), code: error?.code || '', reason: error?.reason || '' })
    }
  })

  // Local target discovery: WSL availability and distros, Docker availability
  // and containers, each behind the pool in ./local.js.
  route('/ssh-remote/discover', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    const url = new URL(req.url || '/', 'http://localhost')
    const only = String(url.searchParams.get('kind') || '').trim()
    const wantsWsl = !only || only === 'wsl'
    const wantsDocker = !only || only === 'docker'
    const result = {
      // The available kinds are decided by the machine running the app,
      // not by the renderer UA: WSL only exists on Windows desktops.
      platform: process.platform,
      wsl: { available: false, distros: [], error: '' },
      docker: { available: false, containers: [], error: '' }
    }
    if (wantsWsl) {
      try {
        result.wsl.available = await isWslAvailable()
        if (result.wsl.available) result.wsl.distros = await listWslDistros()
      } catch (error) {
        result.wsl.available = false
        result.wsl.error = redactText(errorText(error), store)
      }
    }
    if (wantsDocker) {
      try {
        result.docker.available = await isDockerAvailable()
        if (result.docker.available) result.docker.containers = await listDockerContainers()
      } catch (error) {
        result.docker.available = false
        result.docker.error = redactText(errorText(error), store)
      }
    }
    return sendJson(res, 200, { ok: true, ...result })
  })

  route('/ssh-remote/hosts/rename', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const host = store.host(String(body.id || ''))
      if (!host) throw new Error('host not found')
      const name = String(body.name || '').trim()
      if (!name) throw new Error('连接名称不能为空')
      // H-1/F6: this route edits the record and persists it itself, so a refused
      // write used to answer 400 while memory kept the new name (and the next
      // successful save flushed it). `store.patchHost` already owns the
      // snapshot/restore rule (lib/store.js), so reuse it instead of adding a
      // third copyRecord/saveHostOrRollback copy in this module.
      const patched = await store.patchHost(host.id, { name: name.slice(0, 80) })
      if (!patched) throw new Error('host not found')
      return sendJson(res, 200, { ok: true, host: publicHost(patched) })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: redactText(errorText(error), store) })
    }
  })

  /**
   * Install or reuse the shared dsh runtime on the host before the directory
   * step. The wizard does this during "connect" rather than after the folder is
   * picked, so the final "open workspace" click is near-instant.
   */
  route('/ssh-remote/hosts/prepare', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const host = store.host(String(body.hostId || ''))
      if (!host) throw new Error('host not found')
      const job = jobs.start(`准备远程环境 ${host.name}`, async (append) => {
        append(`主机: ${host.username}@${host.host}:${host.port}`)
        append(`检查远程 dsh 运行时 ${resolveRuntimeTarget(store.settings).version}`)
        const runtime = await manager.ensureRuntime(host, { onLog: append })
        append(`运行时已就绪: dsh ${runtime.dshVersion}`)
        return { version: runtime.dshVersion, node: runtime.nodeBin, dsh: runtime.dshBin }
      }, RUNTIME_JOB_LIMITS)
      return sendJson(res, 202, { ok: true, jobId: job.id })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: redactText(errorText(error), store) })
    }
  })

  /**
   * One report for the diagnostics page: environment checks, the deployed
   * runtime, the service state and the tail of the service log. Read-only —
   * it never installs or restarts anything.
   */
  route('/ssh-remote/diagnostics', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const url = new URL(req.url, 'http://localhost')
      const host = store.host(String(url.searchParams.get('id') || ''))
      if (!host) throw new Error('host not found')
      const workspace = store.workspaces.find((row) => row.hostId === host.id) || null
      const preflight = await manager.preflight(host, {})
        .catch((error) => ({ ok: false, degraded: true, checks: [], error: redactText(errorText(error), store) }))
      const status = workspace
        ? await manager.status(host, workspace, { fresh: true, skipLog: true }).catch(() => null)
        : null
      const logs = workspace ? await manager.logs(host, workspace, 40).catch(() => '') : ''
      return sendJson(res, 200, {
        ok: true,
        diagnostics: redactValue({
          host: publicHost(host),
          target: resolveRuntimeTarget(store.settings),
          preflight,
          workspace: workspace ? publicWorkspace(workspace) : null,
          status,
          hostKey: pool.hostKeyFor(host),
          logs: String(logs || '').split(/\r?\n/u).filter(Boolean).slice(-40),
          at: nowIso()
        }, store)
      })
    } catch (error) {
      return sendRedactedError(res, 400, error, store)
    }
  })

}
