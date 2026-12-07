// Part of lib/routes.js. Route bodies moved verbatim; this module registers
// one group and shares the request helpers through ./support.js.
// workspace list/open/rename/pin/status/logs/create/action
import { rename } from 'node:fs/promises'
import {
  assertSingleLine,
  errorText,
  nowIso,
  redactText
} from '../util.js'
import {
  forgetNativeWorkspace,
  reconcileNativeWorkspaces,
  renameNativeWorkspace,
  workspaceDisplayFields
} from '../native.js'
import {
  WORKSPACE_JOB_LIMITS,
  publicWorkspace,
  readBody,
  sendJson
} from './support.js'

/**
 * S.8/SEC-03: a failure body is a user-visible surface, so the actionable half
 * (code/hint) stays while every local path in the readable half is masked.
 */
function failureMessage(store, error) {
  return redactText(errorText(error), { store })
}

/** ST-01: read this device's stored credential before it is used by a connect. */
async function hydrateSecrets(store, host) {
  if (!host || typeof store?.ensureSecrets !== 'function') return host
  try {
    await store.ensureSecrets(host)
  } catch {
    // The connect path reports the missing-credential error itself; a failed
    // hydration must never turn a route into a 500.
  }
  return host
}

export function registerWorkspaceRoutes({ route, ctx, store, pool, manager, jobs, bridge, log }) {
  route('/ssh-remote/workspaces/open', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const workspace = store.workspace(String(body.id || ''))
      if (!workspace) throw new Error('workspace not found')
      // ST-03: opening a project is a burst of updates (lastOpenedAt plus the
      // reconcile patches); the response must not wait for the whole-file write,
      // so the debounced save persists it right after.
      await store.patchWorkspace(workspace.id, { lastOpenedAt: nowIso() }, { save: false })
      if (typeof store.saveSoon === 'function') store.saveSoon()
      else await store.save?.()
      const native = await reconcileNativeWorkspaces({ ctx, store, log })
      return sendJson(res, 200, { ok: true, workspace: publicWorkspace(workspace), native: Boolean(native.available) })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  route('/ssh-remote/workspaces/rename', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const workspace = store.workspace(String(body.id || ''))
      if (!workspace) throw new Error('workspace not found')
      const name = String(body.name || '').trim()
      if (!name) throw new Error('项目名称不能为空')
      if (name.length > 120) throw new Error('项目名称过长')
      // SEC-02：名称会写进 systemd unit 的 Description 与日志行，换行即第二条
      // 记录；改名边界与创建边界用同一条单行规则。
      assertSingleLine(name, { max: 120, label: '项目名称' })
      await store.patchWorkspace(workspace.id, { name })
      await renameNativeWorkspace({ ctx, store, workspace, log }).catch(() => {})
      return sendJson(res, 200, { ok: true, workspace: publicWorkspace(workspace) })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  route('/ssh-remote/workspaces/pin', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const workspace = store.workspace(String(body.id || ''))
      if (!workspace) throw new Error('workspace not found')
      const pinned = body.pinned !== false
      // Ordering itself belongs to the DSH sidebar (`insertBefore`); this flag
      // only lets the row menu offer 置顶 or 取消置顶.
      await store.patchWorkspace(workspace.id, { pinned, pinnedAt: pinned ? nowIso() : '' })
      return sendJson(res, 200, { ok: true, workspace: publicWorkspace(workspace) })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  route('/ssh-remote/workspaces', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    const url = new URL(req.url, 'http://localhost')
    // Status is sampled by the background poller; an explicit refresh=1 is the
    // only path that pays for a fresh SSH probe. This keeps the sidebar row
    // decoration and the status panel from competing with an active turn.
    const refresh = url.searchParams.get('refresh') === '1'
    if (refresh) {
      // One exec per device, not per project; statusMany records each
      // workspace's lastStatus and the device's reachability.
      const byHost = new Map()
      for (const workspace of store.workspaces) {
        const list = byHost.get(workspace.hostId) || []
        list.push(workspace)
        byHost.set(workspace.hostId, list)
      }
      for (const [hostId, list] of byHost) {
        const host = store.host(hostId)
        if (!host) continue
        await hydrateSecrets(store, host)
        await manager.statusMany(host, list, { fresh: true, skipLog: true })
      }
    }
    const rows = store.workspaces.map((workspace) => publicWorkspace(workspace))
    return sendJson(res, 200, { ok: true, workspaces: rows })
  })

  route('/ssh-remote/workspaces/status', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    const url = new URL(req.url, 'http://localhost')
    const workspace = store.workspace(url.searchParams.get('id') || '')
    if (!workspace) return sendJson(res, 404, { ok: false, error: 'workspace not found' })
    const host = store.host(workspace.hostId)
    if (!host) return sendJson(res, 404, { ok: false, error: 'host not found' })
    try {
      await hydrateSecrets(store, host)
      const status = await manager.status(host, workspace, { fresh: true, includeMetrics: true })
      return sendJson(res, 200, { ok: true, status, workspace: publicWorkspace(workspace) })
    } catch (error) {
      return sendJson(res, 200, { ok: false, error: failureMessage(store, error), workspace: publicWorkspace(workspace) })
    }
  })

  route('/ssh-remote/workspaces/logs', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    const url = new URL(req.url, 'http://localhost')
    const workspace = store.workspace(url.searchParams.get('id') || '')
    if (!workspace) return sendJson(res, 404, { ok: false, error: 'workspace not found' })
    const host = store.host(workspace.hostId)
    if (!host) return sendJson(res, 404, { ok: false, error: 'host not found' })
    try {
      await hydrateSecrets(store, host)
      const lines = Math.min(2000, Math.max(20, Number(url.searchParams.get('lines')) || 300))
      const text = await manager.logs(host, workspace, lines)
      return sendJson(res, 200, { ok: true, lines: text })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  route('/ssh-remote/workspaces/create', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const host = store.host(String(body.hostId || ''))
      if (!host) throw new Error('请选择一台 SSH 主机')
      const input = {
        remotePath: String(body.remotePath || host.defaultPath || '~'),
        name: String(body.name || '').trim(),
        port: body.port ? Number(body.port) : undefined,
        syncCredentials: body.syncCredentials !== false,
        createIfMissing: body.createIfMissing !== false
      }
      // SEC-02：名称与远端目录会进 systemd unit（Description / WorkingDirectory）
      // 和远端命令；在这里拒绝换行/控制字符，生成侧的单行化只是第二层。
      assertSingleLine(input.name, { max: 120, label: '项目名称' })
      assertSingleLine(input.remotePath, { max: 4096, label: '远端目录' })
      const duplicate = store.workspaces.find((row) => row.hostId === host.id && row.remotePath === input.remotePath)
      if (duplicate) throw new Error(`该主机上的远程目录已经是工作区: ${duplicate.name}`)
      const job = jobs.start(`创建远程工作区 ${input.name || input.remotePath}`, async (append) => {
        await hydrateSecrets(store, host)
        append(`主机: ${host.username}@${host.host}:${host.port}`)
        append(`目录: ${input.remotePath}`)
        const workspace = await manager.create(host, input, append)
        // The manager derives `name` before it resolves the remote path, so `~`
        // would still be the default-title directory. Persist the display
        // identity from the resolved record instead (spec S.1/S.2): default
        // title `<设备> · <目录名>`, or the title the user typed. Display-only;
        // the anchor and the remote service are already created and untouched.
        try {
          const display = workspaceDisplayFields(host, workspace)
          await store.patchWorkspace(workspace.id, {
            name: input.name || display.displayName,
            deviceName: display.deviceName,
            displayName: display.displayName
          })
        } catch (error) {
          append(`显示标题写入失败: ${failureMessage(store, error)}`)
        }
        try {
          const native = await reconcileNativeWorkspaces({ ctx, store, log })
          if (native.available) append('已加入 DSH 原生工作区列表')
        } catch (error) {
          append(`原生工作区注册失败: ${failureMessage(store, error)}`)
        }
        return publicWorkspace(workspace)
      }, WORKSPACE_JOB_LIMITS)
      return sendJson(res, 202, { ok: true, jobId: job.id })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  route('/ssh-remote/workspaces/action', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const op = String(body.op || '')
      const workspace = store.workspace(String(body.id || ''))
      if (!workspace) throw new Error('workspace not found')
      // 从侧栏隐藏 / 在侧栏显示 only change what this machine shows: they never
      // stop the remote service or touch the project directory, so both answer
      // immediately instead of starting a job.
      if (op === 'hide') {
        // Remove the row first: with the id still on the record,
        // `forgetNativeWorkspace` deletes by id instead of falling back to a
        // path lookup, which is the one that can miss after a store move.
        await forgetNativeWorkspace({ ctx, store, workspace, log }).catch(() => {})
        await store.patchWorkspace(workspace.id, { nativeHidden: true, nativeWorkspaceId: '' })
        return sendJson(res, 200, { ok: true, workspace: publicWorkspace(workspace) })
      }
      if (op === 'reveal') {
        await store.patchWorkspace(workspace.id, { nativeHidden: false })
        try {
          await reconcileNativeWorkspaces({ ctx, store, log })
        } catch (error) {
          // The projection timer rebuilds the row even if this pass fails;
          // revealing must not fail because the registry was mid-reload.
          log('warn', `native projection failed after reveal: ${failureMessage(store, error)}`)
        }
        return sendJson(res, 200, { ok: true, workspace: publicWorkspace(workspace) })
      }
      const host = store.host(workspace.hostId)
      if (!host) throw new Error('host not found')
      // ST-01: every op below opens a connection, so read the stored credential
      // on demand (no-op for a device without a marker / agent auth).
      await hydrateSecrets(store, host)
      if (op === 'stop') {
        await manager.stopWorkspace(host, workspace)
        const status = await manager.status(host, workspace, { fresh: true, includeMetrics: true })
        return sendJson(res, 200, { ok: true, status, workspace: publicWorkspace(workspace) })
      }
      if (op === 'start' || op === 'restart' || op === 'remove') {
        const job = jobs.start(`${op} ${workspace.name}`, async (append) => {
          if (op === 'remove') {
            await bridge?.cancelWorkspace?.(workspace.id)
            await forgetNativeWorkspace({ ctx, store, workspace, log }).catch(() => {})
            await manager.removeWorkspace(host, workspace, { onLog: append })
            return { removed: true }
          }
          const status = op === 'start'
            ? await manager.startWorkspace(host, workspace, { onLog: append })
            : await manager.restartWorkspace(host, workspace, { onLog: append })
          return { status, workspace: publicWorkspace(workspace) }
        }, WORKSPACE_JOB_LIMITS)
        return sendJson(res, 202, { ok: true, jobId: job.id })
      }
      throw new Error(`unknown op: ${op}`)
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

}
