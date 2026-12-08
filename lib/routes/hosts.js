// Part of lib/routes.js. Route bodies moved verbatim; this module registers
// one group and shares the request helpers through ./support.js.
// host inventory, default host, save/delete/info/action/test
import { assertSingleLine, errorText, nowIso, redactText } from '../util.js'
import { validateTarget } from '../targets.js'
import { resolveRuntimeTarget } from '../dsh-version.js'
import { anchorPath, canonicalLocalPath, forgetNativeWorkspace, normalizeLocal, workspaceDisplayFields } from '../native.js'
import {
  publicHost,
  publicHostList,
  publicSettings,
  publicWorkspace,
  readBody,
  sendJson
} from './support.js'

/**
 * H-1 request-level rollback: a few host routes edit the record directly and
 * then call `store.save()` themselves (the store write methods snapshot only
 * their own patch). Copy the record before the edit and put it back when the
 * write is refused, so a failed request never leaves memory ahead of disk.
 */
function copyRecord(value) {
  if (Array.isArray(value)) return value.map((item) => copyRecord(item))
  if (value && typeof value === 'object') {
    const copy = {}
    for (const [key, item] of Object.entries(value)) copy[key] = copyRecord(item)
    return copy
  }
  return value
}

function restoreRecord(target, snapshot) {
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(snapshot, key)) delete target[key]
  }
  for (const [key, value] of Object.entries(snapshot)) target[key] = copyRecord(value)
  return target
}

/** Persist one in-place host change; on failure restore the record and rethrow. */
async function saveHostOrRollback(store, host, snapshot) {
  try {
    await store.save()
  } catch (error) {
    restoreRecord(host, snapshot)
    throw error
  }
}

/**
 * W7C/F1: run one direct record edit + its save inside the store's mutation
 * critical section.
 *
 * These routes edit `store.host()` in place and then call `store.save()`
 * themselves, so their rollback snapshot must be taken while no other write can
 * run: otherwise a concurrently committed change would be restored away together
 * with this request's failed edit. Kept as a helper (plus a fallback for the
 * lightweight fake stores older tests inject) so the routes keep working when
 * they are handed a store-like object instead of a real RemoteStore.
 */
function exclusive(store, fn) {
  if (typeof store?.runExclusive === 'function') return store.runExclusive(fn)
  return Promise.resolve().then(fn)
}

/**
 * S.8/SEC-03: a failure body is a user-visible surface too, so the actionable
 * half (code/hint from sendJson) stays while every local path in the readable
 * half is masked. `paths` adds request-scoped values (a key path typed into the
 * form) that the store does not know about yet.
 */
function failureMessage(store, error, paths = []) {
  return redactText(errorText(error), { store, paths })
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

/** Mask local paths in the free-text host fields the device page/sidebar render. */
function redactHostRow(store, row) {
  if (!row || typeof row !== 'object') return row
  const next = { ...row }
  if (typeof next.connError === 'string' && next.connError) next.connError = redactText(next.connError, { store })
  if (Array.isArray(next.logs)) {
    next.logs = next.logs.map((entry) => (entry && typeof entry.message === 'string'
      ? { ...entry, message: redactText(entry.message, { store }) }
      : entry))
  }
  return next
}

function publicHostsForUI(store, manager, options = {}) {
  return publicHostList(store, manager, options).map((row) => redactHostRow(store, row))
}

function publicHostForUI(store, host, extra) {
  return redactHostRow(store, publicHost(host, extra))
}

/**
 * PERF-07: the device page's 最近日志 lives on this on-demand route now; the
 * polled list payloads no longer carry the ring. Messages are free text (a
 * failed command can quote a local key path), so they go through the same
 * redaction as the rest of a user-visible surface.
 */
function publicHostLogs(store, host, limit = 20) {
  const rows = Array.isArray(host?.serviceLogs) ? host.serviceLogs.slice(-limit) : []
  return rows.map((entry) => (entry && typeof entry === 'object' && typeof entry.message === 'string'
    ? { ...entry, message: redactText(entry.message, { store }) }
    : entry))
}

/** Identity fields a device probe may discover and cache in state.json. */
const PROBED_HOST_FIELDS = ['hostname', 'osUser', 'deviceId', 'runtimeVersion']

/** `?logs=1` restores the pre-PERF-07 shape for an older consumer. */
function wantsLogs(req) {
  try {
    return new URL(req.url, 'http://localhost').searchParams.get('logs') === '1'
  } catch {
    return false
  }
}

/**
 * I.2.6: the sidebar projects one row per anchor directory. Store records are
 * keyed by id, so a stale record that resolves to the same native path as
 * another one would paint the same remote project twice. The projection keeps
 * the first record per normalized path; the store itself is untouched, so
 * nothing is lost and a later remove/reveal still operates on the real record.
 * Windows paths are case-insensitive, so comparison lowercases there; output
 * keeps the original record values.
 *
 * ST-02: the canonical spelling is computed once per record here and returned
 * with it, so /overview reuses the syscall-backed value for both the dedupe key
 * and the response instead of resolving the same path twice.
 */
function projectableWorkspaces(store) {
  const seen = new Set()
  const rows = []
  for (const workspace of store.workspaces) {
    const anchor = canonicalLocalPath(workspace.nativePath || anchorPath(store, workspace))
    // No anchor yet (the registry has not projected it): keep records apart by
    // id instead of collapsing every anchor-less record into one row. Two
    // records can spell the same anchor differently (junction/symlink/subst or
    // an 8.3 short name); `normalizeLocal` resolves both to DSH's realpath
    // canon, so the duplicate is one row rather than two.
    const key = anchor ? normalizeLocal(anchor) : `id:${workspace.id}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ workspace, anchor })
  }
  return rows
}

export function registerHostRoutes({ route, ctx, store, pool, manager, jobs, bridge, log }) {
  route('/ssh-remote/hosts', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    // PERF-07: no log ring by default; `?logs=1` is the compatibility escape.
    const body = { ok: true, hosts: publicHostsForUI(store, manager, { includeLogs: wantsLogs(req) }) }
    // ST-10: let a caller see that two DSH hosts shared this state file.
    if (typeof store.conflictStatus === 'function') body.stateFile = store.conflictStatus()
    return sendJson(res, 200, body)
  })

  // One request for the device page and the sidebar row decorator: they used
  // to fetch hosts, workspaces and settings separately every few seconds.
  route('/ssh-remote/overview', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    // ST-12: one id -> device map per request instead of a linear scan per
    // workspace; a large inventory otherwise makes this O(W*H) every 5 s.
    const hostsById = new Map()
    for (const host of Array.isArray(store.hosts) ? store.hosts : []) {
      if (host?.id) hostsById.set(String(host.id), host)
    }
    const hostFor = (id) => hostsById.get(String(id || '')) || store.host(id)
    return sendJson(res, 200, {
      ok: true,
      hosts: publicHostsForUI(store, manager, { includeLogs: wantsLogs(req) }),
      workspaces: projectableWorkspaces(store).map(({ workspace, anchor }) => {
        const display = workspaceDisplayFields(hostFor(workspace.hostId), workspace)
        return {
          ...publicWorkspace(workspace),
          // The local anchor directory this remote workspace is projected into.
          // Absolute on purpose: the client opens files and terminals there, and
          // nativePath (when the registry moved it) is the real path in use.
          // Report DSH's realpath spelling even for an old store value: the hover
          // patch matches this string against the DOM, which renders the path the
          // registry holds (realpath), not whatever spelling was saved earlier.
          anchorPath: anchor,
          // Spec S.2 display identity for plugin-owned UI: `displayPath` is the
          // remote absolute path (never the local anchor), `displayCwd` is the
          // directory a session on this workspace opens in (the same path for a
          // project row), `deviceLabel` names the device the path lives on.
          displayPath: display.remotePath,
          displayCwd: display.remotePath,
          deviceLabel: display.deviceName
        }
      }),
      settings: publicSettings(store.settings),
      generatedAt: nowIso()
    })
  })

  // Hovering a device row warms the pooled connection, so opening the wizard
  // or the folder picker does not pay for the SSH handshake. Idempotent and
  // deduped by probeConnection.
  route('/ssh-remote/hosts/warm', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const host = store.host(String(body.id || ''))
      if (!host) throw new Error('host not found')
      await hydrateSecrets(store, host)
      await manager.probeConnection(host)
      return sendJson(res, 200, { ok: true, connState: host.connState || '' })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  // 设备管理 → 设为默认连接.
  route('/ssh-remote/hosts/default', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const id = String(body.id || '')
      // H-1 + W7C: the setting is store state too; a failed write must keep the
      // old value. The snapshot is taken inside the store's mutation queue, so
      // it can never roll back a concurrent change that already committed.
      await exclusive(store, async () => {
        if (id && !store.host(id)) throw new Error('host not found')
        const previous = store.settings.defaultHostId
        store.settings.defaultHostId = id
        try {
          await store.save()
        } catch (error) {
          store.settings.defaultHostId = previous
          throw error
        }
      })
      return sendJson(res, 200, { ok: true, defaultHostId: id })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  route('/ssh-remote/hosts/save', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      validateTarget(body.host || {})
      // SEC-02：显示名、默认远端目录与私钥路径都会写进 UI/日志/远端命令行；
      // 换行和控制字符在这里一次拒绝（合法路径的空格/中文不受影响）。
      const incoming = body.host || {}
      assertSingleLine(incoming.name, { max: 120, label: '设备名称' })
      if (typeof incoming.defaultPath === 'string') {
        assertSingleLine(incoming.defaultPath, { max: 4096, label: '默认远端目录' })
      }
      if (typeof incoming.auth?.privateKeyPath === 'string') {
        assertSingleLine(incoming.auth.privateKeyPath, { max: 4096, label: '私钥路径' })
      }
      for (const route of Array.isArray(incoming.routes) ? incoming.routes : []) {
        if (route && typeof route === 'object') assertSingleLine(route.name, { max: 120, label: '线路名称' })
      }
      // Locked by test/0.6.0-sandbox-harness.test.mjs G9: hand `body.host` over
      // as-is (rebuilding the object drops fields such as `disconnectedAt`).
      const saved = await store.upsertHost(body.host || {})
      // H-1: the write has already committed; a failing cache invalidation must
      // not turn a successful save into a 400 answer (memory and disk agree, but
      // the client would be told the save failed).
      try {
        pool?.closeHost?.(saved.id)
      } catch {
        // pool cache only; the next dial re-reads the record anyway
      }
      // PERF-12: 保存可能改了 host/port/username（同一 id 换了目标）；缓存的
      // 远端 $HOME 必须作废，否则下一次文件/工作区操作会按旧账号的 home 解析。
      try {
        manager?.invalidateHostHome?.(saved.id)
      } catch {
        // home cache only; PERF-12 degrades to one stale probe
      }
      // Saving means "probe this device next": show 连接中 until the poll
      // reports a result instead of the previous device's stale state.
      saved.connState = 'connecting'
      saved.connCheckedAt = ''
      saved.connError = ''
      // ST-03: one write. The probe state above is process-local (save() strips
      // it), so a second whole-file write would persist nothing extra.
      return sendJson(res, 200, { ok: true, host: publicHostForUI(store, saved) })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  route('/ssh-remote/hosts/delete', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const id = String(body.id || '')
      const host = store.host(id)
      if (!host) throw new Error('host not found')
      const workspaces = store.workspaces.filter((row) => row.hostId === id)
      // Local-only removal: stop relaying, drop local project records, leave
      // the remote service and its data running.
      bridge?.forgetHost?.(id)
      for (const workspace of workspaces) {
        await forgetNativeWorkspace({ ctx, store, workspace, log }).catch(() => {})
      }
      const removed = await store.removeHost(id, { cascade: true })
      // H-1: the removal committed; cache-only failures below must not answer
      // 400 for a device that is already gone from state.json.
      try {
        pool?.closeHost?.(id)
      } catch {
        // pool cache only
      }
      // PERF-12: a removed device must not keep its cached remote $HOME alive
      // (a later re-add under the same id would otherwise reuse the old path).
      try {
        manager?.invalidateHostHome?.(id)
      } catch {
        // home cache only
      }
      log('info', `removed device ${host.name} with ${removed.length} local project record(s); remote data kept`)
      return sendJson(res, 200, { ok: true, removedWorkspaces: removed.map((row) => row.id) })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })
    }
  })

  // Device metadata: real values read from the device, cached on the host
  // record. A failed probe still answers 200 with the cached values.
  route('/ssh-remote/hosts/info', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    const url = new URL(req.url, 'http://localhost')
    const host = store.host(url.searchParams.get('id') || '')
    if (!host) return sendJson(res, 404, { ok: false, error: 'host not found' })
    let probeError = ''
    try {
      await hydrateSecrets(store, host)
      const script = [
        "printf 'hostname='; (hostname 2>/dev/null || uname -n 2>/dev/null || true); printf '\\n'",
        "printf 'osUser='; (id -un 2>/dev/null || whoami 2>/dev/null || true); printf '\\n'",
        "printf 'deviceId='; (cat /etc/machine-id 2>/dev/null || cat /var/lib/dbus/machine-id 2>/dev/null || true) | tr -d '\\r\\n'; printf '\\n'"
      ].join('\n')
      const result = await pool.exec(host, script, { timeoutMs: 15000 })
      const values = {}
      for (const line of String(result.stdout || '').split(/\r?\n/u)) {
        const index = line.indexOf('=')
        if (index > 0) values[line.slice(0, index)] = line.slice(index + 1).trim()
      }
      const workspace = store.workspaces.find((row) => row.hostId === host.id)
      const probed = {
        hostname: values.hostname || host.hostname || host.host || '',
        osUser: values.osUser || host.osUser || host.username || '',
        deviceId: values.deviceId || host.deviceId || host.id,
        runtimeVersion: workspace?.dshVersion || host.runtimeVersion || resolveRuntimeTarget(store.settings).version
      }
      // ST-09: this is a GET. Only a genuinely new cached identity is worth a
      // whole-file write (first probe after a reinstall, a new device); the rest
      // of the timestamps stay in memory, and the status poller persists
      // lastOnlineAt on its own whenever a real connection is observed.
      const identityChanged = PROBED_HOST_FIELDS.some((key) => String(host[key] || '') !== String(probed[key] || ''))
      // H-1 + W7C: this GET may write the discovered identity; a refused write
      // rolls back every field changed here (including the probe timestamps), so
      // the 200 answer describes the cached state that is really on disk. The
      // snapshot + edit + write run inside the store's mutation queue so the
      // rollback cannot restore away a concurrent committed change.
      await exclusive(store, async () => {
        const previous = copyRecord(host)
        Object.assign(host, probed)
        host.infoCheckedAt = nowIso()
        host.lastSuccessAt = nowIso()
        host.lastOnlineAt = nowIso()
        if (identityChanged) await saveHostOrRollback(store, host, previous)
      })
    } catch (error) {
      probeError = failureMessage(store, error)
    }
    return sendJson(res, 200, {
      ok: true,
      host: publicHostForUI(store, host, {
        projectCount: store.workspaces.filter((row) => row.hostId === host.id).length,
        updating: manager.installing?.get(host.id) || null
      }),
      // PERF-07: the device page's 最近日志 endpoint. The list pollers no longer
      // inline this ring; it is read once when the detail page opens.
      logs: publicHostLogs(store, host),
      error: probeError
    })
  })

  // 设备菜单的生命周期: 断开 / 重启远端服务 / 停止远端服务 /
  // 重新安装远端服务. Long operations run as the same job type the wizard uses.
  route('/ssh-remote/hosts/action', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const body = await readBody(req)
      const host = store.host(String(body.id || ''))
      if (!host) throw new Error('host not found')
      const op = String(body.op || '')
      const workspaces = store.workspaces.filter((row) => row.hostId === host.id)
      const record = (level, message) => store.appendHostLog(host, level, message)

      // A reinstall replaces program files and builds a remote install path from
      // the requested version, so the value is validated before any observable
      // side effect: no job, no service stop, no log line, and a rejected value
      // is never echoed. The validated value is captured once and reused inside
      // the job, so a later log cannot name a different version than the install.
      const reinstallVersion = op === 'reinstall'
        ? String(body.version || resolveRuntimeTarget(store.settings).version)
        : ''
      if (op === 'reinstall') manager.assertRuntimeVersion(reinstallVersion)
      // ST-01: read the stored credential only for an operation that will open
      // a connection; 断开 needs none, and a lazy read here keeps startup free
      // of credential-store round trips.
      if (['reconnect', 'connect', 'restart', 'stop', 'reinstall'].includes(op)) {
        await hydrateSecrets(store, host)
      }

      if (op === 'disconnect') {
        // H-1 + W7C: the persisted `disconnectedAt` and the attempt log line are
        // committed only when the write succeeds; the relay is told afterwards.
        // The snapshot/edit/write unit runs inside the store's mutation queue.
        await exclusive(store, async () => {
          const previous = copyRecord(host)
          host.disconnectedAt = nowIso()
          record('info', '已断开连接；远端任务继续运行。')
          await saveHostOrRollback(store, host, previous)
        })
        try {
          bridge?.disconnectHost?.(host.id)
        } catch (error) {
          log('warn', `本地中继断开通知失败: ${failureMessage(store, error)}`)
        }
        return sendJson(res, 200, { ok: true, host: publicHostForUI(store, host, { projectCount: workspaces.length }) })
      }

      if (op === 'reconnect') {
        // 启动时自动重连: reattach the local relay only. Remote tasks keep
        // running and must not be restarted by a desktop app launch.
        await exclusive(store, async () => {
          const previous = copyRecord(host)
          host.disconnectedAt = ''
          host.connState = 'connecting'
          host.connCheckedAt = ''
          host.connError = ''
          record('info', '已重新连接设备；远端任务继续运行。')
          await saveHostOrRollback(store, host, previous)
        })
        // Reattach in the background; a cold runner boot must not block the UI.
        void bridge?.bootHostServices?.(host.id)?.catch?.(() => {})
        return sendJson(res, 200, {
          ok: true,
          host: publicHostForUI(store, host, {
            projectCount: workspaces.length,
            lastOnlineAt: host.lastOnlineAt
          })
        })
      }

      if (op === 'connect') {
        // A plain reconnect (after 断开) must only rebuild the relay: remote
        // tasks are still running. Only a stopped service is restarted.
        const restartServices = host.serviceState === 'stopped'
        // H-1 + W7C: persist the pre-job state before any job starts; a refused
        // write answers 400 without queueing remote work, and rolls the state
        // back under the same mutation queue the rollback snapshot lives in.
        await exclusive(store, async () => {
          const previous = copyRecord(host)
          host.disconnectedAt = ''
          host.serviceState = 'running'
          host.stoppedAt = ''
          host.connState = 'connecting'
          host.connCheckedAt = ''
          host.connError = ''
          record('info', restartServices ? '正在启动远端服务…' : '正在连接设备…')
          await saveHostOrRollback(store, host, previous)
        })
        const job = jobs.start(`连接 ${host.name}`, async (append) => {
          await bridge?.bootHostServices?.(host.id)
          // W7C/F9: the job edits the live record between remote awaits. Buffer
          // those store changes and apply them together with the save in ONE
          // mutation-queue critical section. Otherwise a concurrently failing
          // request (which also snapshots the record) can roll its pre-request
          // snapshot over the job's committed log lines: the job reports success
          // and its traces disappear.
          const pendingLogs = []
          if (restartServices) {
            for (const workspace of workspaces) {
              try {
                await manager.startWorkspace(host, workspace, { onLog: append })
                pendingLogs.push(['info', `${workspace.name} 已启动`])
              } catch (error) {
                append(`${workspace.name} 启动失败: ${failureMessage(store, error)}`)
                pendingLogs.push(['error', `${workspace.name} 启动失败: ${failureMessage(store, error)}`])
              }
            }
          } else {
            append('已重新连接设备；远端任务继续运行。')
          }
          await exclusive(store, async () => {
            const previous = copyRecord(host)
            for (const [level, message] of pendingLogs) store.appendHostLog(host, level, message)
            await saveHostOrRollback(store, host, previous)
          })
          return { connected: true }
        })
        return sendJson(res, 202, { ok: true, jobId: job.id })
      }

      if (op === 'restart' || op === 'stop' || op === 'reinstall') {
        // H-1 + W7C: the attempt log and the pre-job state are persisted before
        // the job starts; a failed write must not leave a queued
        // restart/reinstall. The snapshot/edit/write unit runs inside the store's
        // mutation queue.
        await exclusive(store, async () => {
          const previous = copyRecord(host)
          if (op === 'reinstall' && host.serviceState === 'running') {
            // A reinstall replaces program files; the running service must stop
            // first, and the log says so before anything is touched.
            record('info', '重新安装前先停止远端服务。')
          }
          await saveHostOrRollback(store, host, previous)
        })
        const job = jobs.start(`${op} ${host.name}`, async (append) => {
          // W7C/F9: every store change this job makes is buffered and committed
          // in one mutation-queue critical section together with the save, so a
          // concurrently failing request's rollback cannot restore its old
          // snapshot over the job's log lines / serviceState (same reason as the
          // connect job above). Job output (`append`) still streams live.
          const pendingLogs = []
          const commit = async (patch) => {
            await exclusive(store, async () => {
              const previous = copyRecord(host)
              for (const [level, message] of pendingLogs) store.appendHostLog(host, level, message)
              Object.assign(host, patch)
              await saveHostOrRollback(store, host, previous)
            })
            pendingLogs.length = 0
          }
          await bridge?.stopHostServices?.(host.id)
          for (const workspace of workspaces) {
            await manager.stopWorkspace(host, workspace).catch((error) => append(`停止 ${workspace.name}: ${failureMessage(store, error)}`))
          }
          pendingLogs.push(['info', '远端服务已停止。'])
          if (op === 'stop') {
            await commit({ serviceState: 'stopped', stoppedAt: nowIso() })
            append('远端服务已停止；运行中的任务不会自动续跑。')
            return { stopped: true }
          }
          if (op === 'reinstall') {
            append(`用本机版本重新安装 dsh ${reinstallVersion}（保留项目与任务）…`)
            await manager.ensureRuntime(host, { version: reinstallVersion, force: true, onLog: append })
            pendingLogs.push(['info', `dsh ${reinstallVersion} 已重新安装`])
            bridge?.invalidateProfiles?.(host.id)
          }
          for (const workspace of workspaces) {
            try {
              await manager.startWorkspace(host, workspace, { onLog: append })
            } catch (error) {
              append(`启动 ${workspace.name} 失败: ${failureMessage(store, error)}`)
              pendingLogs.push(['error', `启动 ${workspace.name} 失败: ${failureMessage(store, error)}`])
            }
          }
          await bridge?.bootHostServices?.(host.id)
          pendingLogs.push(['info', op === 'reinstall' ? '重新安装完成，远端服务已启动。' : '远端服务已重启。'])
          await commit({
            serviceState: 'running',
            stoppedAt: '',
            disconnectedAt: '',
            connState: 'connecting',
            connCheckedAt: ''
          })
          append('远端服务已启动。')
          return { restarted: true }
        })
        return sendJson(res, 202, { ok: true, jobId: job.id })
      }

      throw new Error(`unknown op: ${op}`)
    } catch (error) {
      // A typed failure keeps its code so sendJson can attach the catalog hint and
      // retryable flag. An uncoded failure keeps the old body shape exactly.
      const code = error?.code || ''
      const message = failureMessage(store, error)
      return code
        ? sendJson(res, 400, { ok: false, error: message, code })
        : sendJson(res, 400, { ok: false, error: message })
    }
  })

  route('/ssh-remote/hosts/test', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    // A key path typed into the form is not in the store yet, so it has to ride
    // along as an extra redaction context for this request.
    let requestPaths = []
    try {
      const body = await readBody(req)
      requestPaths = [body.host?.auth?.privateKeyPath, body.host?.defaultPath]
        .filter((path) => typeof path === 'string' && path)
      const savedId = String(body.host?.id || '')
      // ST-01: testing a saved device reads its stored credential on demand.
      if (savedId) await hydrateSecrets(store, store.host(savedId))
      let host = savedId ? store.host(savedId) : null
      if (body.host) {
        const base = host || {}
        const auth = { ...(base.auth || {}), ...(body.host.auth || {}) }
        // A blank password/passphrase in the form means "use the saved one";
        // without this the probe would report a missing credential even though
        // the OS store holds it.
        if (!auth.password && base.auth?.password) auth.password = base.auth.password
        if (!auth.passphrase && base.auth?.passphrase) auth.passphrase = base.auth.passphrase
        host = {
          ...base,
          ...body.host,
          id: base.id || `test-${Date.now()}`,
          createdAt: base.createdAt || new Date().toISOString(),
          auth
        }
      }
      if (!host) throw new Error('host is required')
      if (host.auth?.kind === 'key' && host.auth.privateKeyPath) {
        // keep the key path as entered
      }
      const probe = await pool.probe(host)
      const savedHost = savedId ? store.host(savedId) : null
      if (savedHost) {
        // H-1 + W7C: the cached success state is a write; a refused save rolls
        // the probe result back so the 400 answer matches what is on disk. The
        // snapshot/edit/write unit runs inside the store's mutation queue.
        await exclusive(store, async () => {
          const previous = copyRecord(savedHost)
          savedHost.lastSuccessAt = nowIso()
          savedHost.lastOnlineAt = nowIso()
          savedHost.connState = 'connected'
          savedHost.connCheckedAt = nowIso()
          savedHost.connError = ''
          await saveHostOrRollback(store, savedHost, previous)
        })
      }
      return sendJson(res, 200, { ok: true, probe })
    } catch (error) {
      return sendJson(res, 400, {
        ok: false,
        error: failureMessage(store, error, requestPaths),
        code: error?.code || ''
      })
    }
  })

}
