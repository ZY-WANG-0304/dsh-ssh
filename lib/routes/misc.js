// Part of lib/routes.js. Route bodies moved verbatim; this module registers
// one group and shares the request helpers through ./support.js.
// settings, live bridge snapshot, native sync, health
import {
  clampPollInterval,
  errorText,
  redactText,
  redactValue
} from '../util.js'
import { reconcileNativeWorkspaces } from '../native.js'
import { buildHealth } from '../health.js'
import { PLUGIN_SYNC_REVISION } from '../sync/plugins.js'
import { SSH_TRANSPORT_REVISION } from '../ssh.js'
import {
  BRIDGE_REVISION,
  NATIVE_REVISION,
  publicSettings,
  readBody,
  sendJson
} from './support.js'

// 0.6.0 (W7-1): every failure body in this module runs through `redactText`
// before it leaves the process. A body-read failure is mostly JSON/size text,
// but a `store.save()` failure can carry the raw fs message that `lib/store.js`
// embeds (`state.json 损坏且无法备份…: EPERM … 'C:\…\state.json'`), which names
// this machine's layout. Only the path/secret is masked: the reason stays.

// SEC-01：npmRegistry 会进入本机 `npm install --registry` 的参数。旧校验只看
// 开头是不是 http(s)://，于是 `https://x & echo INJECTED` 能存进设置并被拼进
// Windows 命令行。这里在输入边界按 URL 形状校验；lib/remote/shared.js 再把每个
// 参数当 argv 转义（第二层防御），已存的坏值在下次保存时归一到默认镜像。
const NPM_REGISTRY_MAX = 500
// 允许端口/路径/查询串（私有镜像），但拒绝 userinfo、空白、控制字符与 shell 元字符。
const NPM_REGISTRY_FORBIDDEN = /[\s"'`&|<>^%\\;$]/u
const DEFAULT_NPM_REGISTRY = 'https://registry.npmmirror.com'
const NPM_REGISTRY_INVALID = 'npmRegistry 必须是 http(s) 镜像地址，不能带用户名密码，也不能包含空格、引号或 & | % \\ 等特殊字符。'

/**
 * 合法时返回 trim 后的地址，否则返回 null。保留端口、路径与查询串，
 * 这样私有 registry（含子路径）照常可用。
 */
export function normalizeNpmRegistry(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > NPM_REGISTRY_MAX) return null
  if (NPM_REGISTRY_FORBIDDEN.test(text)) return null
  let url
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (!url.hostname || url.username || url.password) return null
  return text
}

export function registerMiscRoutes({ route, ctx, store, pool, manager, jobs, bridge, log }) {
  const loadedAt = Date.now()
  route('/ssh-remote/settings', async (req, res) => {
    if (req.method === 'GET') {
      const settings = publicSettings(store.settings)
      // 坏值（旧版本写入或手工改过 state）不原样回给渲染层，按默认镜像显示。
      if (settings.npmRegistry !== undefined && normalizeNpmRegistry(settings.npmRegistry) === null) {
        settings.npmRegistry = DEFAULT_NPM_REGISTRY
      }
      return sendJson(res, 200, { ok: true, settings })
    }
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const incoming = body.settings || {}
      // W7C/F7: building the next settings bag, saving it and putting the old bag
      // back on a refused write is one critical section of the store's mutation
      // queue. Without it a failing request could restore its own pre-request bag
      // over a settings update another request already committed (200 with the
      // value silently gone). The current bag is read inside the section as well,
      // so two overlapping updates chain instead of basing on a stale copy.
      const exclusive = typeof store?.runExclusive === 'function'
        ? (fn) => store.runExclusive(fn)
        : (fn) => Promise.resolve().then(fn)
      return await exclusive(async () => {
        const next = { ...store.settings }
        // '' means "follow this computer"; a concrete build pins the runtime.
        if (incoming.dshVersion === '') next.dshVersion = ''
        else if (typeof incoming.dshVersion === 'string' && /^\d+\.\d+\.\d+(?:-[\w.]+)?$/u.test(incoming.dshVersion)) next.dshVersion = incoming.dshVersion
        if (incoming.nodeVersion === '') next.nodeVersion = ''
        else if (typeof incoming.nodeVersion === 'string' && /^\d+\.\d+\.\d+$/u.test(incoming.nodeVersion)) next.nodeVersion = incoming.nodeVersion
        if (incoming.npmRegistry !== undefined && incoming.npmRegistry !== '') {
          const registry = normalizeNpmRegistry(incoming.npmRegistry)
          if (!registry) return sendJson(res, 400, { ok: false, error: NPM_REGISTRY_INVALID })
          next.npmRegistry = registry
        }
        const pollIntervalMs = Number(incoming.pollIntervalMs)
        if (Number.isFinite(pollIntervalMs)) next.pollIntervalMs = clampPollInterval(pollIntervalMs)
        if (typeof incoming.syncCredentials === 'boolean') next.syncCredentials = incoming.syncCredentials
        if (typeof incoming.createIfMissing === 'boolean') next.createIfMissing = incoming.createIfMissing
        if (typeof incoming.bridgeEnabled === 'boolean') next.bridgeEnabled = incoming.bridgeEnabled
        if (typeof incoming.hideProjectDeviceNames === 'boolean') next.hideProjectDeviceNames = incoming.hideProjectDeviceNames
        if (typeof incoming.startupAutoReconnect === 'boolean') next.startupAutoReconnect = incoming.startupAutoReconnect
        if (['off', 'check', 'apply'].includes(incoming.pluginSync)) next.pluginSync = incoming.pluginSync
        if (incoming.remotePermissionMode === 'danger-full-access') next.remotePermissionMode = incoming.remotePermissionMode
        if (typeof incoming.onboarded === 'boolean') next.onboarded = incoming.onboarded
        if (typeof incoming.localEditor === 'string' && incoming.localEditor.length <= 1024) next.localEditor = incoming.localEditor
        // 旧 state 里的坏 registry 不阻断其它设置保存，直接回到默认镜像。
        if (next.npmRegistry !== undefined && normalizeNpmRegistry(next.npmRegistry) === null) {
          next.npmRegistry = DEFAULT_NPM_REGISTRY
        }
        // H-1/F7-style request-level rollback: remember the bag identity so a
        // refused write can put the exact pre-request object back.
        const previous = store.state.settings
        store.state.settings = next
        try {
          await store.save()
        } catch (error) {
          // H-1/F7: `settings` is store state, and runtime consumers (polling,
          // bridge, resolveRuntimeTarget) read it directly. A refused write must
          // answer 400 with the old bag put back, otherwise the next successful
          // save of *any* route would flush a value the user was told failed.
          store.state.settings = previous
          throw error
        }
        return sendJson(res, 200, { ok: true, settings: publicSettings(next) })
      })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: redactText(errorText(error), store) })
    }
  })

  route('/ssh-remote/bridge', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    // The renderer polls this. Re-register a `/compact` that a recomposed
    // command layer dropped, so the slash menu heals itself without a restart.
    for (const state of bridge?.sessions?.values?.() || []) {
      try {
        bridge.ensureCompactCommand?.(state)
      } catch {
        // never fail the status call
      }
    }
    return sendJson(res, 200, { ok: true, revision: BRIDGE_REVISION, sessions: bridge?.status?.() || [], enabled: store.settings.bridgeEnabled !== false })
  })

  // Bring one bridged chat up to the point where a command can run: retarget
  // the runner, resolve the model route, launch/attach the SDK runtime and shake
  // hands. This is what `/compact` does before it sends anything, so it proves a
  // chat can accept commands without compacting (or sending) a single message.
  route('/ssh-remote/bridge/probe', async (req, res) => {
    let sessionId = ''
    if (req.method === 'POST') {
      try {
        const body = await readBody(req)
        sessionId = String(body.sessionId || '')
      } catch (error) {
        return sendJson(res, 400, { ok: false, error: redactText(errorText(error), store) })
      }
    } else if (req.method === 'GET') {
      sessionId = new URL(req.url, 'http://127.0.0.1').searchParams.get('sessionId') || ''
    } else {
      return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    }
    const state = bridge?.sessions?.get?.(sessionId)
    if (!state) return sendJson(res, 404, { ok: false, error: `no bridged session ${sessionId || '(missing sessionId)'}` })
    try {
      await bridge.prepareRemoteCommands(state)
      await bridge.bootSdk(state)
      return sendJson(res, 200, {
        ok: true,
        revision: BRIDGE_REVISION,
        sessionId,
        remoteSessionId: state.remoteSessionId || '',
        model: state.model?.key || '',
        provider: state.model?.provider || '',
        sdkReady: Boolean(state.sdk?.ready),
        sdkLocalReady: Boolean(state.sdk?.localReady),
        running: Boolean(state.running)
      })
    } catch (error) {
      return sendJson(res, 500, { ok: false, revision: BRIDGE_REVISION, sessionId, error: redactText(errorText(error), store) })
    }
  })

  // Self-check for the scoped `/compact` of a bridged chat. Without `run` it
  // only reports whether the command is registered (and re-registers it when
  // it is not); with `run:true` it executes the very handler the slash command
  // calls, so the remote path is provable without touching the renderer.
  route('/ssh-remote/bridge/compact', async (req, res) => {
    let sessionId = ''
    let run = false
    if (req.method === 'POST') {
      try {
        const body = await readBody(req)
        sessionId = String(body.sessionId || '')
        run = body.run === true
      } catch (error) {
        return sendJson(res, 400, { ok: false, error: redactText(errorText(error), store) })
      }
    } else if (req.method === 'GET') {
      const params = new URL(req.url, 'http://127.0.0.1').searchParams
      sessionId = params.get('sessionId') || ''
      run = params.get('run') === 'true'
    } else {
      return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    }
    const state = bridge?.sessions?.get?.(sessionId)
    if (!state) return sendJson(res, 404, { ok: false, error: `no bridged session ${sessionId || '(missing sessionId)'}` })
    const installed = bridge.ensureCompactCommand(state)
    const base = {
      revision: BRIDGE_REVISION,
      sessionId,
      installed: Boolean(state.compactCommand?.disposer),
      stock: Boolean(state.compactCommand?.stock),
      reInstalled: Boolean(installed) && !run
    }
    if (!run) return sendJson(res, 200, { ok: true, ...base })
    try {
      const result = await bridge.handleCompactInvocation(state, {
        agent: state.agent,
        rawInput: '',
        commandId: 'compact'
      }, state.compactCommand?.stock || null)
      return sendJson(res, 200, { ok: true, ...base, result })
    } catch (error) {
      return sendJson(res, 500, { ok: false, ...base, error: redactText(errorText(error), store) })
    }
  })

  route('/ssh-remote/native/sync', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const result = await reconcileNativeWorkspaces({ ctx, store, log })
      if (!result.available) return sendJson(res, 503, { ok: false, error: 'workspaceRegistry unavailable' })
      return sendJson(res, 200, { ok: true, revision: NATIVE_REVISION, attached: result.attached || 0, rows: result.rows })
    } catch (error) {
      return sendJson(res, 500, { ok: false, error: redactText(errorText(error), store) })
    }
  })

  route('/ssh-remote/health', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    const url = new URL(req.url || '/', 'http://localhost')
    // `deep=1` probes every workspace through its host; the plain call stays
    // local and cheap enough for a status bar.
    const deep = url.searchParams.get('deep') === '1'
    const report = await buildHealth({ store, bridge, ctx, pool, manager, deep })
    // Spec S.8: `/ssh-remote/health` is a user-visible surface, so the payload
    // is an explicit field list instead of a spread of whatever the report
    // carries. Internal spellings (anchor paths, the store root) can never leak
    // through a future field added to lib/health.js; growing the contract is a
    // deliberate edit here.
    //
    // 0.6.0 (B-14): the list alone is not enough once a field's *value* can
    // carry this machine's layout (a probe error, a workspace name written by a
    // plugin, a future check detail). The whole payload goes through the same
    // redaction every other surface uses, so `deep=1` is redacted too -- it may
    // keep more detail, never a local path or a credential. Identity fields
    // (`workspaceId`, `sessionId`) are not text, and they stay: the client
    // matches sidebar rows by them.
    const payload = {
      ok: report.ok,
      plugin: '@looooong/dsh-ssh',
      uptimeSec: Math.max(0, Math.round((Date.now() - loadedAt) / 1000)),
      revisions: {
        transport: SSH_TRANSPORT_REVISION,
        bridge: BRIDGE_REVISION,
        native: NATIVE_REVISION,
        plugins: PLUGIN_SYNC_REVISION
      },
      counts: report.counts,
      checks: report.checks,
      anchors: report.anchors,
      bridge: report.bridge,
      generatedAt: report.generatedAt
    }
    return sendJson(res, 200, redactValue(payload, store))
  })

}
