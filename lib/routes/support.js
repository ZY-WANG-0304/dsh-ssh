// Part of lib/routes.js. Route bodies moved verbatim; this module registers
// one group and shares the request helpers through ./support.js.

import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { resolveRuntimeTarget } from '../dsh-version.js'
import { isDockerAvailable, isWslAvailable, listDockerContainers, listWslDistros } from '../local.js'
import { validateTarget } from '../targets.js'
import { forgetNativeWorkspace, reconcileNativeWorkspaces, renameNativeWorkspace } from '../native.js'
import { SSH_TRANSPORT_REVISION } from '../ssh.js'
import { viaView } from '../ssh-routes.js'
import { errorText, redactText } from '../util.js'

// The neutral request/response helpers live in `../http-routes.js` so split
// feature routes can reuse them without pulling in this module's heavy
// native/local/targets/SSH/route concerns. Re-exported here so the existing
// `./support.js` imports in the legacy route modules stay source-compatible.
export { MAX_BODY_BYTES, readBody, sendJson, sendError } from '../http-routes.js'

/**
 * W7B (H-4): the object half of `sendRedactedError` (./transfer.js), for the
 * failure outlets that must append fields of their own (`forward`/`forwards`
 * rows, `outcome`) to a `sendError` body. The masking itself is the shared
 * `redactText`; this only names the payload fields `sendError`/`describeError`
 * read, so a caller writes
 * `sendError(res, status, redactError(error, { store }), extra)` instead of
 * hand-assembling a second, drifting failure body. `./transfer.js` keeps the
 * response-writing helper (`sendRedactedError`) for plain bodies; the split
 * core's `redactError` returns the same five-field DTO (§18.4).
 */
export function redactError(error, context) {
  return {
    message: redactText(errorText(error), context),
    code: error?.code,
    hint: redactText(error?.hint, context),
    hintEn: redactText(error?.hintEn, context),
    retryable: error?.retryable,
    stage: error?.stage,
    action: error?.action
  }
}

// Reported by GET /ssh-remote/bridge. The plugin runs from a junction to this
// checkout, so a reload cannot be observed from outside the process unless the
// served value names the code it is running: bump this with the bridge itself.
export const BRIDGE_REVISION = '2026-11-10 compact-selfcheck'

// Reported by GET /ssh-remote/health; names the sidebar projection behaviour.
export const NATIVE_REVISION = '2026-11-25 native-hidden'

// Watchdogs for long jobs. Every remote command is bounded on its own, so
// these only catch a job that stops making progress for an unknown reason —
// the dialog must never stay at 「执行中…」 forever.
export const RUNTIME_JOB_LIMITS = { timeoutMs: 60 * 60 * 1000, idleMs: 20 * 60 * 1000 }
export const WORKSPACE_JOB_LIMITS = { timeoutMs: 60 * 60 * 1000, idleMs: 20 * 60 * 1000 }

/**
 * `settings.dshVersion`/`nodeVersion` use '' for "follow this computer". The
 * renderer cannot inspect the Host build, so the resolved values travel next
 * to the raw settings instead of being written into state.
 */
export function publicSettings(settings = {}) {
  const target = resolveRuntimeTarget(settings)
  return {
    ...settings,
    // '' = system default handler. Kept explicit so an older state file still
    // yields the field the client reads.
    localEditor: typeof settings.localEditor === 'string' ? settings.localEditor : '',
    resolvedDshVersion: target.version,
    resolvedNodeVersion: target.nodeMinimum,
    resolvedBy: target.source
  }
}

/**
 * One line of a device's route list, without credentials: a route only names
 * host/port/user and health counters, so it can travel to the renderer.
 *
 * 0.6.0 B-02: `via` names the saved SSH device this line jumps through. Only the
 * two opaque ids travel — the jump device's own address and credentials stay on
 * that device's record, and the renderer resolves the name from the host list it
 * already has. A line without a jump reference keeps the pre-0.6.0 shape.
 */
function publicRoute(route = {}) {
  const view = {
    id: String(route.id || ''),
    name: String(route.name || ''),
    host: String(route.host || ''),
    port: Number(route.port) || 22,
    username: String(route.username || ''),
    priority: Number(route.priority) || 0,
    lastOkAt: String(route.lastOkAt || ''),
    lastErrorAt: String(route.lastErrorAt || ''),
    failCount: Number(route.failCount) || 0,
    source: String(route.source || 'manual'),
    sourceAlias: String(route.sourceAlias || '')
  }
  const via = viaView(route.via)
  if (via) view.via = via
  return view
}

/**
 * The frozen wire shape of one port-forward rule (spec F.1). Only these eight
 * fields belong to a renderer: `host.forwards` is host-side state, so the
 * F.5 autostart evidence (`lastActive`, written by real start/stop) and the
 * 0.4.1 leftovers (`bindHost`/`bindPort`/`targetHost`/`targetPort`) must never
 * travel. Unknown future fields are dropped the same way, which is why this is
 * an allowlist and not a spread.
 */
export const PUBLIC_FORWARD_FIELDS = Object.freeze([
  'id',
  'direction',
  'localPort',
  'remoteHost',
  'remotePort',
  'autoStart',
  'label',
  'createdAt'
])

function publicForward(forward = {}) {
  const rule = forward && typeof forward === 'object' ? forward : {}
  return {
    id: String(rule.id || ''),
    direction: rule.direction === 'remote' ? 'remote' : 'local',
    localPort: Number(rule.localPort) || 0,
    remoteHost: String(rule.remoteHost || '127.0.0.1'),
    remotePort: Number(rule.remotePort) || 0,
    autoStart: rule.autoStart === true,
    label: String(rule.label || ''),
    createdAt: String(rule.createdAt || '')
  }
}

export function publicHost(host, { isDefault = false, lastOnlineAt = '', projectCount = 0, updating = null, includeLogs = false } = {}) {
  if (!host) return null
  const kind = host.kind === 'wsl' || host.kind === 'docker' ? host.kind : 'ssh'
  return {
    id: host.id,
    kind,
    name: host.name,
    host: host.host,
    port: host.port,
    username: host.username,
    distro: host.distro || '',
    user: host.user || '',
    container: host.container || '',
    image: host.image || '',
    auth: {
      kind: host.auth?.kind || 'password',
      // Secrets live in the OS store; the in-memory record is hydrated on load.
      // The marker also answers when hydration failed (locked keychain), so the
      // form still shows that a credential exists.
      hasPassword: Boolean(host.auth?.password || (host.auth?.secretBackend && host.auth?.kind !== 'key')),
      privateKeyPath: host.auth?.privateKeyPath || '',
      hasPassphrase: Boolean(host.auth?.passphrase || (host.auth?.secretBackend && host.auth?.kind === 'key')),
      // 0.6.0 (W7-1): an agent-authenticated device has no password at all --
      // the key lives in ssh-agent. Falling back to `'file'` told the reader its
      // credential was stored in a plaintext file, which is simply not true.
      // The OS-store marker still wins for the devices that do store a secret.
      secretStorage: host.auth?.kind === 'agent' ? 'agent' : (host.auth?.secretBackend || 'file')
    },
    hostKeyMode: host.hostKeyMode || 'accept-new',
    assetInstallMode: host.assetInstallMode || 'local-download-upload',
    defaultPath: host.defaultPath || '~',
    // 多线路: the device's SSH lines plus the one currently in use. `routes`
    // never carries credentials; the transport reads auth from the device.
    routes: Array.isArray(host.routes) ? host.routes.map(publicRoute) : [],
    activeRouteId: String(host.activeRouteId || ''),
    // 端口转发: forwards configured for this device (again, no secrets).
    forwards: Array.isArray(host.forwards) ? host.forwards.map(publicForward) : [],
    source: host.source || '',
    createdAt: host.createdAt,
    updatedAt: host.updatedAt,
    lastSuccessAt: host.lastSuccessAt || '',
    lastOnlineAt: lastOnlineAt || host.lastOnlineAt || '',
    isDefault,
    // 更新中: a runtime install for this device is in flight (this app,
    // or any desktop holding the remote install lock when the probe sees it).
    updating: Boolean(updating),
    updatingVersion: String(updating?.version || ''),
    updatingSince: updating?.startedAt ? new Date(updating.startedAt).toISOString() : '',
    // Metadata read once from the device and cached (`版本/主机名/系统用户/设备 ID`).
    deviceId: host.deviceId || host.id,
    hostname: host.hostname || '',
    osUser: host.osUser || '',
    runtimeVersion: host.runtimeVersion || '',
    serviceState: host.serviceState || 'running',
    stoppedAt: host.stoppedAt || '',
    disconnectedAt: host.disconnectedAt || '',
    // Live SSH reachability, refreshed by the background poll even when the
    // device has no projects yet.
    connState: host.connState || '',
    connCheckedAt: host.connCheckedAt || '',
    connError: host.connError || '',
    projectCount,
    // PERF-07: the recent-log ring is ~40% of a list payload and the sidebar does
    // not render it. It now travels only when a caller asks (`?logs=1`) or from
    // the on-demand device route, so the 5 s `/overview` poll drops it entirely.
    ...(includeLogs ? { logs: Array.isArray(host.serviceLogs) ? host.serviceLogs.slice(-20) : [] } : {})
  }
}

/**
 * The device list shared by `/ssh-remote/hosts` and `/ssh-remote/overview`.
 *
 * `lastOnlineAt` is the last time a project on this device reported running;
 * it is derived per request so status polls stay cheap and never touch state.
 */
export function publicHostList(store, manager, { includeLogs = false } = {}) {
  const defaultHostId = store.settings?.defaultHostId || ''
  const onlineAt = new Map()
  const counts = new Map()
  for (const workspace of store.workspaces) {
    counts.set(workspace.hostId, (counts.get(workspace.hostId) || 0) + 1)
    const checkedAt = workspace.lastStatus?.checkedAt
    if (workspace.lastStatus?.state !== 'running' || !checkedAt) continue
    const current = onlineAt.get(workspace.hostId)
    if (!current || String(checkedAt) > String(current)) onlineAt.set(workspace.hostId, checkedAt)
  }
  return store.hosts.map((host) => publicHost(host, {
    isDefault: host.id === defaultHostId,
    lastOnlineAt: onlineAt.get(host.id) || '',
    projectCount: counts.get(host.id) || 0,
    updating: manager.installing?.get(host.id) || null,
    includeLogs
  }))
}

export function publicWorkspace(workspace, { includeLog = false } = {}) {
  if (!workspace) return null
  const status = workspace.lastStatus ? { ...workspace.lastStatus } : null
  if (status) {
    if (!includeLog) delete status.logTail
    // The remote Web token is only needed by the (removed) console proxy.
    delete status.tokenUrl
  }
  return {
    id: workspace.id,
    name: workspace.name,
    hostId: workspace.hostId,
    targetKind: workspace.targetKind || 'ssh',
    targetPort: workspace.targetPort || 22,
    hostName: workspace.hostName,
    host: workspace.host,
    username: workspace.username,
    port: workspace.port,
    remotePath: workspace.remotePath,
    dshVersion: workspace.dshVersion,
    unit: workspace.unit,
    serviceKind: workspace.serviceKind,
    desiredState: workspace.desiredState,
    syncedCredentials: workspace.syncedCredentials,
    nativeWorkspaceId: workspace.nativeWorkspaceId || '',
    // 从侧栏隐藏: the record keeps its remote service and tasks, but the sidebar
    // must not show (or re-create) a row for it until 在侧栏显示 is used.
    nativeHidden: workspace.nativeHidden === true,
    lastOpenedAt: workspace.lastOpenedAt || '',
    // 置顶 survives restarts with the project entry.
    pinned: workspace.pinned === true,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    status
  }
}

export function expandLocal(input) {
  const text = String(input || '').trim()
  if (!text) return homedir()
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return join(homedir(), text.slice(2))
  return resolve(text)
}

export async function localListing(input) {  const target = expandLocal(input)
  const rows = await readdir(target, { withFileTypes: true })
  const entries = rows
    .filter((row) => row.isDirectory())
    .map((row) => ({
      name: row.name,
      path: join(target, row.name),
      dir: true,
      hidden: row.name.startsWith('.')
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return {
    path: target,
    home: homedir(),
    parent: dirname(target) === target ? null : dirname(target),
    entries
  }
}

/** Adapt one Node-style route handler to the Desktop/Web Fetch carrier. */

