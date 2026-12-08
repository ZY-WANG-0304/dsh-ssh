// AUTO-GENERATED from lib/store.js by scripts/vendor-packages.mjs - do not edit by hand.
// Local persistence for hosts and remote workspaces. Everything lives under
// $DSH_HOME/ssh-remote and is written atomically with mode 0600. SSH secrets
// live in the OS credential store when one is available (see lib/secrets.js);
// the in-memory host record keeps them so the UI and SSH transport read a
// single shape, while save() strips them from the file.

import { AsyncLocalStorage } from 'node:async_hooks'
import { chmod, copyFile, mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { nowIso, randomId, redactText } from './util.js'
import { SecretStore, secretLabel } from './secrets.js'
import { isLegacyAutoWorkspaceName, workspaceDisplayFields } from './native.js'

const STORE_VERSION = 3
// Migration backup ring: a migration that goes wrong must leave the original
// file recoverable, but old backups must not accumulate forever.
const BACKUP_PREFIX = 'state.json.bak-v'
const BACKUP_KEEP = 3
// Windows antivirus/indexers briefly lock a file right after it is written; an
// atomic rename over it fails with EPERM/EACCES/EBUSY and succeeds on retry.
// Every wait is short, so a save never stalls for more than ~200 ms.
const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RENAME_RETRY_DELAYS = [20, 50, 100]
// A debounced save coalesces bursts of small updates (open time, titles, route
// health) into one whole-file write. 400 ms keeps the loss window tiny while
// catching the startup storm of per-device/per-workspace patches.
const SAVE_SOON_MS = 400

// W7C/F1: which store's mutation critical section the current async execution
// belongs to. Every store serialises its own writes; the token is propagated by
// AsyncLocalStorage so a write method called from inside runExclusive() runs
// inline instead of queueing behind itself (which would deadlock). A timer that
// fires after its mutation finished keeps a stale token: `active` is false by
// then, so its save() still takes a normal queue slot.
const mutationContext = new AsyncLocalStorage()

const sleep = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms)
  if (typeof timer.unref === 'function') timer.unref()
})

// Older builds pinned the remote runtime (and its Node) to the version of the
// day. New settings store '' = "follow this computer", resolved by
// lib/dsh-version.js; only the exact old defaults are rewritten, so a version
// the user chose deliberately is left alone.
const LEGACY_SETTING_DEFAULTS = {
  dshVersion: ['0.2.1-rc.5', '0.2.2-rc.1'],
  nodeVersion: ['22.23.2']
}

// The one implicit line every pre-v3 device used. Migration materialises it so
// the route list, failover and health code can treat every device the same way
// instead of special-casing "no routes yet" forever.
const DEFAULT_ROUTE_ID = 'r1'

/** The line a pre-v3 record implied by its own address. */
function defaultRoute(host = {}) {
  return {
    id: DEFAULT_ROUTE_ID,
    name: '默认',
    host: String(host.host || ''),
    port: Number(host.port) || 22,
    username: String(host.username || ''),
    priority: 0,
    lastOkAt: String(host.lastSuccessAt || host.lastOnlineAt || ''),
    lastErrorAt: '',
    failCount: 0,
    source: 'manual',
    sourceAlias: ''
  }
}

/**
 * Copy the optional 0.6.0 jump reference (`route.via`) without validating it.
 *
 * `via` is optional and absent means "direct", so a record that never used one
 * keeps the exact pre-0.6.0 shape. v3 files are loaded as-is (migration only
 * runs `from < 3`), which is intended: a hand-edited v3 file is not rewritten
 * behind the user's back, and the transport re-checks the reference at connect
 * time. This copy only matters for the v2→v3 rebuild below.
 */
function routeVia(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const deviceId = String(value.deviceId ?? '').trim()
  if (!deviceId) return null
  const routeId = String(value.routeId ?? '').trim()
  return routeId ? { deviceId, routeId } : { deviceId }
}

/**
 * Fill in the fields a hand-written or older route may lack. Values default to
 * the device address, which is what the implicit single line used to mean.
 */
function normalizeRoute(route, host, index) {
  const source = route && typeof route === 'object' ? route : {}
  const priority = Number(source.priority)
  const record = {
    id: String(source.id || `r${index + 1}`),
    name: String(source.name || (index === 0 ? '默认' : `线路 ${index + 1}`)),
    host: String(source.host || host.host || ''),
    port: Number(source.port) || 22,
    username: String(source.username || host.username || ''),
    priority: Number.isFinite(priority) ? priority : index,
    lastOkAt: String(source.lastOkAt || ''),
    lastErrorAt: String(source.lastErrorAt || ''),
    failCount: Number(source.failCount) || 0,
    source: String(source.source || 'manual'),
    sourceAlias: String(source.sourceAlias || '')
  }
  const via = routeVia(source.via)
  if (via) record.via = via
  return record
}

/**
 * v3: per-device routes (multi-line failover), the selected line and persisted
 * port forwards. A device without routes gets the implicit line it always had;
 * existing routes are completed field by field, never duplicated.
 */
function migrateHostRoutes(host) {
  if (!host || typeof host !== 'object') return
  const hasRoutes = Array.isArray(host.routes) && host.routes.length > 0
  if (!hasRoutes) {
    host.routes = [defaultRoute(host)]
  } else {
    host.routes = host.routes.map((route, index) => normalizeRoute(route, host, index))
  }
  const ids = new Set(host.routes.map((route) => route.id))
  if (!ids.has(String(host.activeRouteId || ''))) host.activeRouteId = host.routes[0].id
  if (!Array.isArray(host.forwards)) host.forwards = []
}

/**
 * Display identity migration (spec S.1/S.2, 0.5.0 M2b).
 *
 * A remote workspace's `name` is the title the sidebar row shows, but it used
 * to be a derived handle (`remote-<safeId>`) or the bare directory name. The
 * user-facing identity is `(deviceName, remotePath)` and the default title is
 * `<设备> · <目录名>`. This pass:
 *
 * - persists `deviceName`/`displayName` so every surface reads one shape;
 * - rewrites a title that is still the legacy derived name exactly once;
 * - leaves a title the user chose alone.
 *
 * Display-only by contract: the anchor path, `nativePath`/`nativeWorkspaceId`,
 * grouping and remote sessions are untouched, and the pass is idempotent, so it
 * runs on every load instead of needing a new STORE_VERSION (no version bump).
 */
function migrateWorkspaceDisplay(state) {
  const hosts = Array.isArray(state.hosts) ? state.hosts : []
  const changed = []
  for (const workspace of Array.isArray(state.workspaces) ? state.workspaces : []) {
    if (!workspace || typeof workspace !== 'object') continue
    const host = hosts.find((row) => row && row.id === workspace.hostId) || null
    const fields = workspaceDisplayFields(host, workspace)
    let dirty = false
    if (fields.deviceName && workspace.deviceName !== fields.deviceName) {
      workspace.deviceName = fields.deviceName
      dirty = true
    }
    if (fields.displayName && workspace.displayName !== fields.displayName) {
      workspace.displayName = fields.displayName
      dirty = true
    }
    if (fields.displayName && isLegacyAutoWorkspaceName(workspace) && workspace.name !== fields.displayName) {
      // Only the title changes: the workspace keeps its id, anchor and native
      // registration, so no session is rebuilt and no row moves.
      workspace.name = fields.displayName
      dirty = true
    }
    if (dirty) changed.push(workspace.id)
  }
  return changed
}

function emptyState() {
  return {
    version: STORE_VERSION,
    settings: {
      // '' = use the dsh build this desktop runs (lib/dsh-version.js).
      dshVersion: '',
      // '' = download the Node line that build requires.
      nodeVersion: '',
      npmRegistry: 'https://registry.npmmirror.com',
      pollIntervalMs: 5000,
      syncCredentials: true,
      createIfMissing: true,
      bridgeEnabled: true,
      remotePermissionMode: 'danger-full-access',
      // 设为默认连接: the device preselected in project creation.
      defaultHostId: '',
      // 远程设备 → 偏好设置. `hideProjectDeviceNames` hides the device
      // suffix on task-list project rows; `startupAutoReconnect` reconnects
      // devices seen online in the last 7 days on the next app start.
      hideProjectDeviceNames: false,
      startupAutoReconnect: true,
      // Bundles installed here are not automatically present in the remote
      // profile. `off` skips the check, `check` (default) logs the drift, and
      // `apply` lets a start install it — the panel can always sync by hand.
      pluginSync: 'check',
      // The three-step getting-started card is dismissed once.
      onboarded: false,
      // Local editor used by the file panel's 「用本机编辑器打开」. '' means the
      // system default handler; a concrete path runs that executable.
      localEditor: ''
    },
    hosts: [],
    workspaces: []
  }
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * Forward-migrate a loaded state file in place, one version at a time, so a
 * state written by 0.2.x is readable by 0.4.x without losing hosts, projects
 * or the user's explicit runtime pin.
 */
function migrateState(state) {
  const from = Number(state.version) || 1
  if (from < 2) {
    for (const [key, legacy] of Object.entries(LEGACY_SETTING_DEFAULTS)) {
      if (legacy.includes(String(state.settings?.[key] || ''))) state.settings[key] = ''
    }
  }
  if (from < STORE_VERSION) {
    // v3: every device gains its implicit single line, the selected line and an
    // (empty) port-forward list. Idempotent: a device that already has routes is
    // only completed, never given a second default line.
    for (const host of state.hosts || []) migrateHostRoutes(host)
    if (!state.settings || typeof state.settings !== 'object') state.settings = {}
    if (typeof state.settings.localEditor !== 'string') state.settings.localEditor = ''
  }
  state.version = STORE_VERSION
  return { from, to: STORE_VERSION }
}

/**
 * Read state.json without hiding real failures. `readJson` above is for
 * best-effort legacy imports; losing the user's host/workspace list is not an
 * acceptable fallback. Only ENOENT means "new install".
 */
async function readStateFile(path) {
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { kind: 'missing' }
    throw error
  }
  try {
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { kind: 'corrupt', reason: 'state.json is not a JSON object' }
    }
    return { kind: 'ok', value }
  } catch (error) {
    return { kind: 'corrupt', reason: error?.message || 'invalid JSON' }
  }
}

/**
 * Resolve a parsed state.json into the in-memory shape: one known schema
 * version, complete settings, arrays for both record lists.
 *
 * Shared by `load()` and the cross-process merge (ST-10) so a file written by
 * another host is normalized exactly like a startup file.
 */
function normalizeLoadedState(loaded) {
  return {
    ...emptyState(),
    ...loaded,
    settings: { ...emptyState().settings, ...(loaded.settings || {}) },
    hosts: Array.isArray(loaded.hosts) ? loaded.hosts : [],
    workspaces: Array.isArray(loaded.workspaces) ? loaded.workspaces : []
  }
}

/** `updatedAt` order is ISO-8601, so a plain string compare is chronological. */
function recordUpdatedAt(row) {
  return String(row?.updatedAt || '')
}

function newerRecord(candidate, reference) {
  return recordUpdatedAt(candidate) > recordUpdatedAt(reference)
}

/**
 * ST-10: merge one record list (hosts or workspaces) after another process
 * wrote state.json behind our back.
 *
 * The rule is per record id, using what this process last saw on disk as the
 * baseline: a record both sides know is won by the newer `updatedAt`; a record
 * only one side knows is kept unless the missing side's absence is explained by
 * a deletion that happened after our last save (then the deletion wins).
 *
 * Records are never lost to "last writer overwrites everything" again: a device
 * added in the other window survives even when this process was the last writer.
 */
function mergeRecordLists(memoryRows, diskRows, baseline) {
  const disk = new Map()
  for (const row of diskRows) {
    const id = String(row?.id ?? '')
    if (id) disk.set(id, row)
  }
  const rows = []
  const seen = new Set()
  const stats = { added: 0, removed: 0, updated: 0 }
  for (const row of memoryRows) {
    const id = String(row?.id ?? '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    const other = disk.get(id)
    if (other) {
      if (newerRecord(other, row)) {
        stats.updated += 1
        rows.push(other)
      } else {
        rows.push(row)
      }
      continue
    }
    const base = baseline?.get(id)
    if (base === undefined) {
      // Added here after we last trusted the file; the other instance has never
      // seen it, so keep it.
      rows.push(row)
      continue
    }
    if (newerRecord(row, { updatedAt: base })) rows.push(row)
    else stats.removed += 1 // removed in the other window after our baseline
  }
  for (const row of diskRows) {
    const id = String(row?.id ?? '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    const base = baseline?.get(id)
    if (base === undefined) {
      // New in the other window: keep it even though this process's memory is
      // about to be written over.
      stats.added += 1
      rows.push(row)
      continue
    }
    if (newerRecord(row, { updatedAt: base })) {
      stats.added += 1
      rows.push(row)
    } else {
      stats.removed += 1 // deleted here after our baseline; do not resurrect
    }
  }
  return { rows, stats }
}

/**
 * ST-10: three-way merge for `settings`, which has no per-key timestamp.
 *
 * A key only one side changed since our baseline takes that side. A key both
 * sides changed takes this process's value: it is the save the user is waiting
 * on, while the other window's write is already on disk and will be retried.
 * Values in this schema are primitives; an object-valued setting would compare
 * by reference and should get explicit handling if one is ever added.
 */
function mergeSettingsBag(memorySettings, diskSettings, baseline = {}) {
  const memory = memorySettings || {}
  const disk = diskSettings || {}
  const keys = new Set([...Object.keys(memory), ...Object.keys(disk), ...Object.keys(baseline || {})])
  const merged = {}
  for (const key of keys) {
    const hasMemory = Object.hasOwn(memory, key)
    const hasDisk = Object.hasOwn(disk, key)
    const memoryValue = hasMemory ? memory[key] : undefined
    const diskValue = hasDisk ? disk[key] : undefined
    const base = baseline?.[key]
    const memoryChanged = !Object.is(memoryValue, base)
    const diskChanged = !Object.is(diskValue, base)
    if (memoryChanged) {
      if (hasMemory) merged[key] = memoryValue
    } else if (diskChanged) {
      if (hasDisk) merged[key] = diskValue
    } else if (hasMemory) {
      merged[key] = memoryValue
    }
  }
  return merged
}

/**
 * Copy a JSON-shaped record for an H-1 rollback snapshot.
 *
 * The write methods (`upsertHost`, `removeHost`, `patchHost`, …) commit the
 * in-memory state before `save()` resolves. When that write fails the caller
 * gets a failure response, so memory must be put back exactly as it was — this
 * copy is what the catch block restores. Object identity is deliberately not
 * kept here: records are plain JSON data, and a fresh copy cannot be mutated
 * through a reference someone else still holds.
 */
function cloneRecord(value) {
  if (Array.isArray(value)) return value.map((item) => cloneRecord(item))
  if (value && typeof value === 'object') {
    const copy = {}
    for (const [key, item] of Object.entries(value)) copy[key] = cloneRecord(item)
    return copy
  }
  return value
}

/**
 * Restore one record in place from its snapshot. The object identity is kept on
 * purpose (routes, the id index and the UI cache hold references to it), and
 * keys that did not exist before are removed, so a failed edit cannot leave a
 * new field behind.
 */
function restoreRecord(target, snapshot) {
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(snapshot, key)) delete target[key]
  }
  for (const [key, value] of Object.entries(snapshot)) target[key] = cloneRecord(value)
  return target
}

/**
 * Write one JSON file atomically.
 *
 * temp file -> fsync -> rename with a short retry loop -> chmod. The rename is
 * the commit point: a reader never sees a half-written state.json, and the
 * retry loop is what makes an antivirus/indexer lock on Windows a delay instead
 * of a failed save. Every failure path removes the temp file, so repeated
 * failures cannot leave `state.json.<pid>.<ts>.tmp` litter behind.
 *
 * The write is compact JSON on purpose (ST-04): the only reader is
 * `JSON.parse`, and indentation added ~6.6% bytes to every save. fsync is
 * best-effort: a filesystem that refuses it (or a test double) must not turn a
 * successful rename into a failed save.
 */
export async function writeJsonAtomic(path, value, options = {}) {
  const mkdirFn = options.mkdir || mkdir
  const openFn = options.open || open
  const renameFn = options.rename || rename
  const unlinkFn = options.unlink || unlink
  const chmodFn = options.chmod || chmod
  const sleepFn = options.sleep || sleep
  const retries = Number.isInteger(options.retries) ? options.retries : RENAME_RETRY_DELAYS.length
  await mkdirFn(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  let handle = null
  try {
    handle = await openFn(temp, 'w', 0o600)
    await handle.writeFile(text, 'utf8')
    try {
      await handle.sync()
    } catch {
      // Best effort: the rename still commits the bytes, just without a fsync.
    }
    await handle.close()
    handle = null
    for (let attempt = 0; ; attempt += 1) {
      try {
        await renameFn(temp, path)
        break
      } catch (error) {
        const code = String(error?.code || '')
        if (!RENAME_RETRY_CODES.has(code) || attempt >= retries) throw error
        await sleepFn(RENAME_RETRY_DELAYS[Math.min(attempt, RENAME_RETRY_DELAYS.length - 1)])
      }
    }
  } catch (error) {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // already closed
      }
    }
    try {
      await unlinkFn(temp)
    } catch {
      // the temp file may never have been created
    }
    throw error
  }
  try {
    await chmodFn(path, 0o600)
  } catch {
    // Windows chmod is a no-op; the profile directory itself is user-private.
  }
}

/**
 * Import a host list left behind by an older installation, once. Returns
 * whether the in-memory state changed (the caller decides if that is worth a
 * disk write; a clean start must not rewrite state.json).
 *
 * The file locations (`$ZCODE_HOME`, `~/.zcode`) and the `zcodeImportDone`
 * flag are kept verbatim: they are another program's on-disk format, and
 * renaming them would silently start refusing to migrate a real device list.
 */
async function importLegacyHosts(state) {
  // Persist the "already imported" fact: deleting every host must not make the
  // next start re-import machines the user deliberately removed.
  if (state.settings?.zcodeImportDone) return false
  if (state.hosts.length > 0) {
    state.settings.zcodeImportDone = true
    return true
  }
  const candidates = [
    join(process.env.ZCODE_HOME || '', 'dsh-ssh.json'),
    join(homedir(), '.dsh', 'dsh-ssh.json'),
    join(homedir(), '.zcode', 'dsh-ssh.json')
  ].filter((path) => path && existsSync(path))
  for (const path of candidates) {
    const legacy = await readJson(path, null)
    if (!legacy || !Array.isArray(legacy.hosts)) continue
    for (const row of legacy.hosts) {
      if (!row?.host) continue
      const auth = row.auth?.kind === 'password'
        ? { kind: 'password', password: String(row.auth.password ?? '') }
        : { kind: 'key', privateKeyPath: String(row.auth?.privateKeyPath ?? row.privateKeyPath ?? ''), passphrase: '' }
      state.hosts.push({
        id: randomId('host'),
        kind: 'ssh',
        name: String(row.alias || row.name || row.host),
        host: String(row.host),
        port: Number(row.port) || 22,
        username: String(row.user || row.username || 'root'),
        auth,
        hostKeyMode: 'accept-new',
        assetInstallMode: 'local-download-upload',
        defaultPath: String(row.workspace || '~'),
        source: 'zcode-import',
        createdAt: nowIso(),
        updatedAt: nowIso()
      })
    }
    if (state.hosts.length > 0) break
  }
  state.settings.zcodeImportDone = true
  return true
}

export class RemoteStore {
  constructor({
    dshHome,
    secrets = null,
    secretWrites = true,
    log = null,
    // 'background' restores stored credentials with one batched read after
    // load() has already resolved (pre-0.6.0 behaviour, never blocking startup).
    // 'lazy' reads a device only when ensureSecrets() asks for it; the connect
    // path must call ensureSecrets() before that mode is safe (see w1 report).
    secretsMode = 'background',
    // Test seams: count writes, or redirect the whole-file write.
    writeJson = null,
    onWrite = null,
    saveDelayMs = SAVE_SOON_MS
  }) {
    this.root = join(dshHome, 'ssh-remote')
    this.statePath = join(this.root, 'state.json')
    this.state = emptyState()
    this.loaded = false
    this.loadError = null
    this.recoveredFrom = ''
    this.backedUpTo = ''
    this.versionAhead = 0
    // ST-10: cross-process state.json coordination. `diskStamp` is the
    // mtime+size of the file version this process last read or wrote; a save
    // whose pre-write stat differs means another DSH host wrote it and the
    // records must be merged instead of overwritten. The baselines are the
    // per-record `updatedAt` values at that same point, which is what lets the
    // merge tell an edit from a deletion.
    this.diskStamp = null
    this.baselineHosts = new Map()
    this.baselineWorkspaces = new Map()
    this.baselineSettings = {}
    this.conflictCount = 0
    this.lastConflict = null
    // Writes are serialised through one chain; the debounce coalesces bursts
    // into one whole-file save (ST-03).
    this.writeChain = Promise.resolve()
    // W7C/F1: one queue for every mutating write. `writeChain` above only
    // serialises the file writes; this queue turns "snapshot -> change memory ->
    // save() -> (restore on failure)" into one critical section, so a failed
    // rollback can no longer overwrite a concurrent write that already
    // committed. See runExclusive().
    this.mutationQueue = Promise.resolve()
    this.writeJson = typeof writeJson === 'function' ? writeJson : writeJsonAtomic
    this.onWrite = typeof onWrite === 'function' ? onWrite : null
    this.saveDelayMs = Number.isFinite(Number(saveDelayMs)) ? Math.max(0, Number(saveDelayMs)) : SAVE_SOON_MS
    this.saveTimer = null
    this.savePending = false
    this.batchDepth = 0
    this.batchDirty = false
    // W7C/F8: the open batch transaction (snapshots + queue barrier + deferred
    // side effects). See beginBatch()/endBatch().
    this.batchTxn = null
    // O(1) id lookups (ST-12). Rebuilt on load and kept in sync by the upsert /
    // remove methods; host()/workspace() fall back to a linear scan (and repair
    // the index) if a caller edits the arrays directly.
    this.hostIndex = new Map()
    this.workspaceIndex = new Map()
    // SEC-08 fallback: the plugin normally injects its redacting sink
    // (`createPluginLog` in lib/index.js). Hosts that construct a store without
    // one (tests, sandboxes, split packages) still must not print this machine's
    // layout: a corrupt state.json names the absolute backup path, whose
    // directory contains the user name. `redactText` is the same mask the sink
    // uses, so the fallback is redacted before it reaches the console.
    //
    // W5B P3: this is the SEC-08 exit of last resort, so it must not throw
    // either. `redactText` reads the store's getters (`state.workspaces` …), so
    // a store whose state half is already corrupt would throw from the mask
    // itself and `load()` would reject instead of warning. The degraded line
    // keeps the level and drops the message — never scroll back to the raw
    // message, which is exactly the leak this mask exists to stop.
    this.log = log || ((level, message) => {
      const print = (line) => {
        if (level === 'error') console.error(line)
        else if (level === 'warn') console.warn(line)
        else console.log(line)
      }
      try {
        print(`[ssh-remote] ${redactText(String(message ?? ''), this)}`)
      } catch {
        print(`[ssh-remote] ${level}: log redaction failed`)
      }
    })
    // /SEC-08 fallback
    // `secrets: false` keeps a throwaway DSH home from touching the user's
    // credential store (tests, sandboxes). An object is an injected store.
    this.secretStore = secrets === false
      ? null
      : (secrets && typeof secrets === 'object' ? secrets : new SecretStore({ log: this.log }))
    // Test harnesses read the real store to clone hosts; they must not write
    // into the user's credential store as a side effect.
    this.secretWrites = secretWrites !== false
    this.secretMode = secretsMode === 'lazy' ? 'lazy' : 'background'
    this.secretBackend = ''
    this.secretMigrated = 0
    // Device id -> Promise<boolean>: one credential-store read per device, shared
    // by every concurrent caller and cached for the process lifetime.
    this.secretReads = new Map()
    this.secretHydration = null
    this.secretsReady = null
  }

  /**
   * Move plaintext secrets into the OS store once (ST-01).
   *
   * This is the only credential work `load()` may wait for: it is a one-time
   * migration and it writes all devices in one batch (one credential-store
   * round trip instead of one per device on Windows). A failed write keeps the
   * plaintext, because losing a password is worse than leaving the file as it
   * was. Reading the stored secrets back is deliberately NOT done here.
   */
  async migrateSecrets() {
    if (!this.secretStore || !this.secretWrites) return 0
    const plaintext = this.state.hosts.filter((host) => {
      const auth = host.auth || {}
      return Boolean(auth.password || auth.passphrase)
    })
    if (plaintext.length === 0) return 0
    const backend = await this.secretStore.backend().catch(() => '')
    if (!backend) {
      this.log('warn', `系统凭据库不可用，${plaintext.length} 个设备的凭据继续保存在 state.json（0600）`)
      return 0
    }
    this.secretBackend = backend
    const entries = plaintext.map((host) => [String(host.id || ''), {
      password: String(host.auth?.password || ''),
      passphrase: String(host.auth?.passphrase || '')
    }])
    let written = new Set()
    try {
      if (typeof this.secretStore.writeMany === 'function') {
        written = await this.secretStore.writeMany(entries)
      } else {
        for (const [id, value] of entries) {
          if (id && await this.secretStore.write(id, value)) written.add(id)
        }
      }
    } catch (error) {
      this.log('warn', `写入系统凭据库失败: ${error?.message || error}`)
    }
    let migrated = 0
    for (const host of plaintext) {
      const id = String(host.id || '')
      if (!id || !written.has(id)) {
        this.log('warn', `${host.name || host.id} 的凭据无法写入${secretLabel(backend)}，继续保存在 state.json（0600）`)
        continue
      }
      const auth = host.auth || (host.auth = { kind: 'password' })
      auth.secretBackend = backend
      this.secretReads.delete(id)
      this.secretMigrated += 1
      migrated += 1
      this.log('info', `${host.name || host.id} 的凭据已迁移到${secretLabel(backend)}`)
    }
    return migrated
  }

  /** Devices whose credential is in the OS store but not in memory yet. */
  secretsPending() {
    return this.state.hosts.filter((host) => {
      const auth = host.auth
      if (!auth?.secretBackend) return false
      if (auth.kind === 'agent') return false
      return !auth.password && !auth.passphrase
    })
  }

  /**
   * Read one device's credential from the OS store (ST-01).
   *
   * The result is stored on the in-memory record (save() still strips it from
   * the file) and the promise itself is cached, so concurrent callers and later
   * reconnects in this process never spawn a second credential-store round
   * trip. A *failed* read drops the cache so the next call can retry; a missing
   * entry is cached as "no value" so a dead device cannot spawn one process per
   * poll — re-entering the password clears the cache.
   */
  readHostSecret(host) {
    const key = String(host?.id || '')
    if (!key) return Promise.resolve(false)
    const cached = this.secretReads.get(key)
    if (cached) return cached
    const pending = (async () => {
      if (!this.secretStore) return false
      try {
        let value = null
        if (typeof this.secretStore.readMany === 'function') {
          value = (await this.secretStore.readMany([key])).get(key) || null
        } else {
          value = await this.secretStore.read(key)
        }
        if (!value) {
          this.log('warn', `无法从${secretLabel(host.auth?.secretBackend || '')}读取 ${host.name || key} 的凭据，请在设备设置里重新输入密码`)
          return false
        }
        const auth = host.auth || (host.auth = { kind: 'password' })
        auth.password = String(value.password || '')
        auth.passphrase = String(value.passphrase || '')
        if (!this.secretBackend) this.secretBackend = String(auth.secretBackend || '')
        return true
      } catch (error) {
        this.log('warn', `读取系统凭据库失败: ${error?.message || error}`)
        this.secretReads.delete(key)
        return false
      }
    })()
    this.secretReads.set(key, pending)
    return pending
  }

  /**
   * On-demand credential hydration (ST-01): read this device's secret only when
   * a connection (or a connection-testing route) actually needs it. Returns the
   * host record; an unmarked device is a no-op. A background batch that is
   * already running is joined instead of starting a second store process.
   */
  async ensureSecrets(hostOrId) {
    const host = hostOrId && typeof hostOrId === 'object'
      ? hostOrId
      : this.host(String(hostOrId || ''))
    if (!host?.auth?.secretBackend || host.auth.kind === 'agent') return host || null
    if (host.auth.password || host.auth.passphrase) return host
    if (this.secretHydration) {
      try {
        await this.secretHydration
      } catch {
        // the batch reports its own failures; fall through to a single read
      }
    }
    if (host.auth.password || host.auth.passphrase) return host
    await this.readHostSecret(host)
    return host
  }

  /**
   * Restore the pre-0.6.0 behaviour without blocking startup: one batched read
   * for every stored credential, started after `load()` has already resolved.
   * This is the safety net that keeps the background poll and any connect path
   * working even before the connect-time lazy read is wired in. `secretsMode:
   * 'lazy'` turns it off.
   */
  hydrateSecretsInBackground() {
    if (!this.secretStore || this.secretMode !== 'background') return null
    const pending = this.secretsPending()
    if (pending.length === 0) return null
    this.secretHydration = new Promise((resolve) => {
      const timer = setTimeout(() => {
        void this.hydrateSecretsBatch(pending).then(resolve).catch(() => resolve(0))
      }, 0)
      if (typeof timer.unref === 'function') timer.unref()
    })
    return this.secretHydration
  }

  /** The batched read behind hydrateSecretsInBackground(); also the test seam. */
  async hydrateSecretsBatch(pending = this.secretsPending()) {
    if (!this.secretStore || pending.length === 0) return 0
    const ids = pending.map((host) => String(host.id || '')).filter(Boolean)
    if (ids.length === 0) return 0
    let values = new Map()
    let failed = false
    try {
      if (typeof this.secretStore.readMany === 'function') {
        values = await this.secretStore.readMany(ids)
      } else {
        for (const id of ids) {
          const value = await this.secretStore.read(id)
          if (value) values.set(id, value)
        }
      }
    } catch (error) {
      failed = true
      this.log('warn', `读取系统凭据库失败: ${error?.message || error}`)
    }
    let restored = 0
    for (const host of pending) {
      const id = String(host.id || '')
      if (!id) continue
      const value = values.get(id)
      if (value) {
        const auth = host.auth || (host.auth = { kind: 'password' })
        auth.password = String(value.password || '')
        auth.passphrase = String(value.passphrase || '')
        this.secretReads.set(id, Promise.resolve(true))
        restored += 1
        if (!this.secretBackend) this.secretBackend = String(auth.secretBackend || '')
      } else if (!failed) {
        // A missing entry is cached: it will not appear by itself, and retrying
        // it every poll would spawn a credential-store process every 5 s.
        this.secretReads.set(id, Promise.resolve(false))
        this.log('warn', `无法从${secretLabel(host.auth?.secretBackend || '')}读取 ${host.name || id} 的凭据，请在设备设置里重新输入密码`)
      }
    }
    this.secretHydration = null
    return restored
  }

  /**
   * A file-safe copy for save(): secrets that live in the OS store are stripped,
   * and per-process probe results (`lastStatus`/`lastStatusAt` on workspaces,
   * `connState`/`connCheckedAt`/`connError` on hosts) are not written at all.
   *
   * Those fields are rebuilt by the next probe after every start; persisting
   * them made state.json huge (a status log tail is up to 80 lines per
   * workspace) and made a restarted panel show stale "running" rows (ST-04).
   */
  stateForDisk() {
    const state = this.state
    const hosts = this.diskHosts(state.hosts)
    const workspaces = this.diskWorkspaces(state.workspaces)
    if (hosts === state.hosts && workspaces === state.workspaces) return state
    return { ...state, hosts, workspaces }
  }

  diskHosts(hosts) {
    let rows = null
    hosts.forEach((host, index) => {
      const auth = host?.auth
      const secret = Boolean(this.secretStore) && Boolean(auth?.secretBackend) &&
        Boolean(auth.password || auth.passphrase)
      const derived = host?.connState !== undefined || host?.connCheckedAt !== undefined || host?.connError !== undefined
      if (!secret && !derived) return
      if (!rows) rows = hosts.slice()
      const copy = { ...host }
      if (secret) copy.auth = { ...auth, password: '', passphrase: '' }
      if (derived) {
        delete copy.connState
        delete copy.connCheckedAt
        delete copy.connError
      }
      rows[index] = copy
    })
    return rows || hosts
  }

  diskWorkspaces(workspaces) {
    let rows = null
    workspaces.forEach((workspace, index) => {
      if (!workspace?.lastStatus && !workspace?.lastStatusAt) return
      if (!rows) rows = workspaces.slice()
      const copy = { ...workspace }
      delete copy.lastStatus
      delete copy.lastStatusAt
      rows[index] = copy
    })
    return rows || workspaces
  }

  /** Where each device's SSH secret lives; read by the health check. */
  secretStatus() {
    let keychain = 0
    let plaintext = 0
    for (const host of this.state.hosts) {
      if (host.auth?.secretBackend) keychain += 1
      else if (host.auth?.password || host.auth?.passphrase) plaintext += 1
    }
    return {
      enabled: Boolean(this.secretStore),
      backend: this.secretBackend,
      keychain,
      plaintext,
      migrated: this.secretMigrated
    }
  }

  /**
   * secretStatus with a one-time backend probe, for diagnostics.
   *
   * The probe is skipped when nothing on disk points at the OS store: on
   * Windows it is a multi-second PowerShell start, and a fresh install (no
   * stored credentials) must not pay it just to answer /health.
   */
  async secretStatusAsync() {
    const needsBackend = this.state.hosts.some((host) => host.auth?.secretBackend)
    if (this.secretStore && !this.secretBackend && needsBackend) {
      try {
        this.secretBackend = await this.secretStore.backend()
      } catch {
        // Reported as "no backend": the file remains the fallback.
      }
    }
    return this.secretStatus()
  }

  /**
   * Load state.json.
   *
   * Startup must not be held hostage by the credential store (ST-01), so:
   *   - plaintext secrets are migrated into the OS store here (one-time, one
   *     batched round trip — it has to finish before the file becomes safe);
   *   - stored secrets are NOT read here. `ensureSecrets()` reads one device on
   *     demand, and with the default `secretsMode='background'` one batched read
   *     runs after load() has already resolved (the pre-0.6.0 safety net).
   *
   * A clean v3 file is not rewritten (ST-05): the store only writes when the
   * load actually changed something, and a real migration leaves a backup of
   * the original file first. A file from a newer release is left untouched and
   * every write is refused (never downgrade).
   */
  async load() {
    if (this.loaded) return this.state
    try {
      await mkdir(this.root, { recursive: true })
      const result = await readStateFile(this.statePath)
      let dirty = false
      let fromVersion = STORE_VERSION
      let fileExisted = false
      if (result.kind === 'ok') {
        fileExisted = true
        const loaded = result.value
        fromVersion = Number(loaded.version) || 1
        this.state = normalizeLoadedState(loaded)
        if (fromVersion > STORE_VERSION) {
          // A newer release wrote this file. Read it as-is, keep it byte for
          // byte, and refuse to write: opening an older app must never
          // downgrade the data shape a newer app depends on.
          this.versionAhead = fromVersion
          this.loaded = true
          this.rebuildIndexes()
          this.log('warn', `state.json 来自更新版本（v${fromVersion} > v${STORE_VERSION}），本版只读，不会覆盖它`)
          return this.state
        }
      } else if (result.kind === 'corrupt') {
        // Keep the broken file as evidence instead of silently replacing it.
        const backup = `${this.statePath}.corrupt-${new Date().toISOString().replace(/[:.]/gu, '-')}`
        try {
          await rename(this.statePath, backup)
          this.recoveredFrom = backup
          this.log('warn', `state.json 无法解析（${result.reason}），已备份到 ${backup}`)
        } catch (error) {
          this.loadError = error
          throw new Error(`state.json 损坏且无法备份，已拒绝写入: ${error?.message || error}`)
        }
        // The unreadable file is gone; a fresh state replaces it below.
        dirty = true
      } else {
        // No state file: a new install writes the defaults once.
        dirty = true
      }
      if (await importLegacyHosts(this.state)) dirty = true
      const migration = migrateState(this.state)
      if (migration.from !== migration.to) {
        this.log('info', `state.json 已从 v${migration.from} 迁移到 v${migration.to}`)
        dirty = true
      }
      const displayMigrated = migrateWorkspaceDisplay(this.state)
      if (displayMigrated.length) {
        this.log('info', `已补齐 ${displayMigrated.length} 个工作区的显示字段`)
        dirty = true
      }
      // Older builds cached the remote Web token for the console proxy. The
      // console feature is gone, so drop the secret from existing state files.
      for (const workspace of this.state.workspaces) {
        if (Object.hasOwn(workspace, 'tokenUrl')) {
          delete workspace.tokenUrl
          dirty = true
        }
        if (workspace.lastStatus && Object.hasOwn(workspace.lastStatus, 'tokenUrl')) {
          delete workspace.lastStatus.tokenUrl
          dirty = true
        }
      }
      // Must run before the first save: it is what makes the file safe. It only
      // waits when plaintext secrets are still on disk.
      if (await this.migrateSecrets()) dirty = true
      this.rebuildIndexes()
      // ST-10: remember the exact file version we loaded, so the first save can
      // tell a concurrent external write from our own file.
      await this.noteLoadedDiskStamp()
      if (dirty && fileExisted) await this.backupStateFile(fromVersion)
      this.loaded = true
      if (dirty) await this.save()
      // Never awaited: startup must not wait for the credential store. The
      // promise is exposed so callers/tests can join the background restore.
      this.secretsReady = this.hydrateSecretsInBackground()
      return this.state
    } catch (error) {
      this.loadError = error
      throw error
    }
  }

  /** Copy the file we are about to migrate; keep the newest BACKUP_KEEP. */
  async backupStateFile(fromVersion = 1) {
    const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
    const backup = `${this.statePath}.bak-v${fromVersion}-${stamp}`
    try {
      await copyFile(this.statePath, backup)
      this.backedUpTo = backup
    } catch (error) {
      // A backup is a safety net, not a precondition: refusing to start because
      // the disk cannot hold one more copy would be worse than the risk it
      // removes. The warning carries the errno only (no local path).
      this.log('warn', `迁移前备份 state.json 失败（${error?.code || 'unknown'}），继续迁移`)
      return ''
    }
    try {
      const names = (await readdir(this.root))
        .filter((name) => name.startsWith(BACKUP_PREFIX))
        .sort()
      for (const name of names.slice(0, Math.max(0, names.length - BACKUP_KEEP))) {
        await unlink(join(this.root, name)).catch(() => {})
      }
    } catch {
      // Pruning old backups is best effort.
    }
    return backup
  }

  /**
   * W7C/F1: run one in-memory mutation inside this store's serialised critical
   * section.
   *
   * Why: the H-1 rollback restores a snapshot taken before the change. When two
   * writes overlap, the earlier failure could roll the later, already committed
   * change back — the user sees a 200 answer whose data silently disappears.
   * Every mutating write method (and the route-level direct edits in
   * `lib/routes/hosts.js`) therefore runs here, so "snapshot -> change memory ->
   * save() -> rollback" cannot interleave: the next queued write starts only
   * after the previous one committed or rolled back.
   *
   * - A failed mutation rejects its caller but never blocks the queue.
   * - A nested call made from inside the same critical section runs inline: a
   *   route helper or a future `runExclusive(() => store.patchHost(...))` must
   *   not wait for itself (that would deadlock). The AsyncLocalStorage context
   *   makes this re-entrancy explicit.
   * - Reads never enter this queue.
   *
   * The callback must perform its memory change and its `save()` call inside the
   * same critical section; `save()` detects this context and writes immediately
   * instead of taking a second queue slot.
   */
  runExclusive(fn) {
    const current = mutationContext.getStore()
    if (current && current.store === this && current.active) {
      // W7C/F8: the first writes of a batch have to wait until the mutations
      // that were already queued when the batch opened finish — the batch's
      // first snapshot must not be taken over a half-applied state. After the
      // batch holds the queue `ready` is resolved and batch writes run inline.
      if (current.batch) return current.batch.ready.then(() => fn())
      return Promise.resolve().then(fn)
    }
    const run = this.mutationQueue.then(() => {
      const token = { store: this, active: true }
      return mutationContext.run(token, async () => {
        try {
          return await fn()
        } finally {
          token.active = false
        }
      })
    })
    // The queue tail never rejects: one failed write must not block the rest.
    this.mutationQueue = run.then(() => undefined, () => undefined)
    return run
  }

  /** True when the current execution already holds this store's write queue. */
  inMutation() {
    const current = mutationContext.getStore()
    return Boolean(current && current.store === this && current.active)
  }

  async save() {
    this.assertWritable()
    // Inside beginBatch()/endBatch() the write is deferred to the batch end.
    // This only marks the batch dirty: the caller has no way to observe when the
    // write really happens, and `batchDirty` does not mean memory already is a
    // committable state (a pre-batch mutation may still be half-applied).
    // endBatch() is responsible for waiting for the queue barrier before flushing.
    if (this.batchDepth > 0) {
      this.batchDirty = true
      return undefined
    }
    this.cancelScheduledSave()
    // W7C/F1: inside a mutation the caller already holds the queue, so write
    // inline; outside, take a queue slot first. Without that slot a debounced or
    // explicit save could slip between another mutation's snapshot and its
    // commit/rollback and write that refused change to disk before it is
    // rolled back (making "save failed" and "disk content" disagree).
    if (this.inMutation()) return this.writeStateNow()
    return this.runExclusive(() => this.writeStateNow())
  }

  /**
   * Reject a write this store may not perform (unreadable or newer state.json).
   * Shared by `save()` and the batch flush so both keep the same error contract.
   */
  assertWritable() {
    if (this.loadError) {
      throw new Error(`state.json 不可用，已拒绝覆盖: ${this.loadError?.message || this.loadError}`)
    }
    if (this.versionAhead) {
      throw Object.assign(
        new Error(`state.json 来自更新版本（v${this.versionAhead}），本版不会覆盖它；请升级插件后再修改设备`),
        { code: 'store-version-ahead', retryable: false }
      )
    }
  }

  /**
   * W7C/F8: the one whole-file write `endBatch()` performs while it owns the
   * mutation queue barrier. Cannot go through `save()`: a save issued outside a
   * mutation context would take a new queue slot, and that slot can only run
   * after this batch releases the barrier — waiting for itself would deadlock.
   */
  async flushBatchWrite() {
    this.assertWritable()
    this.cancelScheduledSave()
    return this.writeStateNow()
  }

  /**
   * The actual whole-file write behind `save()` and `flushBatchWrite()`. Must
   * only be called while the caller holds the mutation queue (directly or
   * through runExclusive/batch barrier) and therefore sees a stable memory state.
   */
  async writeStateNow() {
    const write = this.writeJson
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(async () => {
        // ST-10: another DSH host sharing this DSH_HOME (desktop + `dsh web`, or
        // the reload overlap) may have written state.json since our last save.
        // Merge record-by-record before overwriting it; otherwise the later save
        // would silently drop the devices/projects the other window added.
        await this.reconcileExternalWrite()
        // Snapshot at write time, so the newest in-memory state wins even when
        // the write had to queue behind an earlier one.
        const snapshot = this.stateForDisk()
        // Serialize once: the exact byte length is needed to verify the file
        // really is ours after the rename (see recordDiskStamp).
        const text = JSON.stringify(snapshot)
        if (this.onWrite) {
          try {
            this.onWrite(this.statePath)
          } catch {
            // A test counter must never break persistence.
          }
        }
        await write(this.statePath, text)
        await this.recordDiskStamp(text)
      })
    return this.writeChain
  }

  /**
   * Debounced whole-file save (ST-03): a burst of small updates — open time,
   * native titles, route health — coalesces into one write instead of one per
   * change. Explicit user actions keep using `save()`, which also cancels a
   * pending debounced write so nothing is written twice.
   */
  saveSoon(delayMs = this.saveDelayMs) {
    if (this.loadError || this.versionAhead) return
    if (this.batchDepth > 0) {
      this.batchDirty = true
      return
    }
    this.savePending = true
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      if (!this.savePending) return
      this.savePending = false
      void this.save().catch((error) => this.log('warn', `state.json 保存失败: ${error?.message || error}`))
    }, delayMs)
    if (typeof this.saveTimer.unref === 'function') this.saveTimer.unref()
  }

  cancelScheduledSave() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.savePending = false
  }

  /** Flush a pending debounced save now (explicit save / dispose path). */
  async flushSave() {
    if (this.saveTimer || this.savePending) {
      this.cancelScheduledSave()
      return await this.save()
    }
    return await this.writeChain
  }

  /**
   * Coalesce every save inside a batch into one write; nested batches are safe.
   *
   * W7C/F8: a batch is a real transaction now. It changes several records and
   * writes only at the end, so it must not share the window with other writes
   * (their commit could land in memory/disk between batch steps, and a failure
   * rollback of either side could erase the other). The first `beginBatch()`
   * therefore puts a hold on the mutation queue: every write that was queued
   * before it drains first, and every write issued while the batch is open waits
   * until `endBatch()` commits or rolls back. Batch writes themselves bypass the
   * hold through the AsyncLocalStorage token below (`runExclusive()` waits for
   * `txn.ready` and then runs inline).
   *
   * `beginBatch()` from inside a store mutation already owns the queue, so it
   * skips the hold (waiting for a queue it owns would deadlock). Overlapping
   * batches opened by different async chains join the open transaction: they
   * commit or roll back together, matching the old shared `batchDepth` shape.
   */
  beginBatch() {
    const current = mutationContext.getStore()
    const open = this.batchDepth > 0 ? this.batchTxn : null
    const inContext = Boolean(current && current.store === this && current.active && current.batch === open)
    if (open && inContext) {
      // Nested batch inside the same critical section: one level deeper.
      this.batchDepth += 1
      return
    }
    if (open) {
      // A second batch started from another async chain while one is open: join
      // it instead of queuing behind a barrier only that transaction releases.
      // Both callers then share one flush/rollback (documented: overlapping
      // batches commit or fail together). Inside a mutation there is no barrier
      // to bypass — the mutation already owns the queue — so no token is added.
      if (!this.inMutation()) {
        const token = { store: this, active: true, batch: open }
        open.tokens.push(token)
        mutationContext.enterWith(token)
      }
      this.batchDepth += 1
      return
    }
    const txn = {
      // kind:id -> { kind, id, snapshot } for every record the batch changes
      records: new Map(),
      // Whole-list snapshot, only taken when the batch removes a record
      state: null,
      // Side effects that may only run after the batch write really commits
      afterCommit: [],
      // AsyncLocalStorage tokens of every context that joined this batch
      tokens: [],
      // True when this transaction put the hold on the mutation queue
      barrier: false,
      // Resolves once the batch owns the mutation queue
      ready: Promise.resolve(),
      release: null
    }
    this.batchTxn = txn
    // A batch opened from inside a store mutation already owns the queue: holding
    // it again would wait for itself, and the token below would be left on the
    // surrounding mutation's context after endBatch(), so a later save() would
    // queue behind a slot that is waiting for itself. In that shape the mutation
    // itself provides the serialisation.
    if (!this.inMutation()) {
      txn.barrier = true
      let markReady
      txn.ready = new Promise((resolve) => { markReady = resolve })
      const hold = this.mutationQueue.then(() => new Promise((resolve) => {
        txn.release = resolve
        markReady()
      }))
      this.mutationQueue = hold.then(() => undefined, () => undefined)
      const token = { store: this, active: true, batch: txn }
      txn.tokens.push(token)
      mutationContext.enterWith(token)
    }
    this.batchDepth += 1
  }

  /**
   * Close one batch level; the outermost close writes once and, if that write is
   * refused, restores every record the batch changed before rethrowing.
   *
   * The restore runs while the batch still owns the mutation queue, so the
   * writes that were waiting behind the batch start from the rolled-back state
   * (never from a state the user was told failed).
   */
  async endBatch() {
    if (this.batchDepth > 0) this.batchDepth -= 1
    if (this.batchDepth > 0) return undefined
    const txn = this.batchTxn
    const dirty = this.batchDirty
    this.batchTxn = null
    this.batchDirty = false
    if (!txn) return undefined
    let failure = null
    const flush = () => this.flushBatchWrite()
    try {
      // W7D/F-A: an external `save()`/`saveSoon()` issued while the batch was
      // open only marks `batchDirty` (see save()); unlike the batch's own writes
      // it never waited for the queue barrier, so the mutations that were queued
      // when the batch opened may still be half-applied. Flushing now would
      // serialize that in-flight memory and a later rollback would leave disk
      // holding a state the user was told failed. The hold resolves only after
      // those mutations settled (commit or rollback), so wait for it first.
      // A batch opened inside a mutation has no barrier (`ready` is already
      // resolved) and the mutation itself already provides the serialisation.
      if (dirty && txn.barrier) await txn.ready
      // With a barrier the flush must run inline: a queue slot could only start
      // after this batch releases the hold it is waiting for. A batch opened
      // inside a mutation has no hold, so its flush takes the queue slot like any
      // other write (it runs inline when the caller still owns that mutation).
      if (dirty) await (txn.barrier ? flush() : this.runExclusive(flush))
    } catch (error) {
      failure = error
      try {
        this.restoreBatch(txn)
      } catch (restoreError) {
        // Never mask the write failure: the caller must still answer 400.
        this.log('warn', `批处理回滚失败（${restoreError?.code || 'unknown'}）`)
      }
    } finally {
      for (const token of txn.tokens) token.active = false
      if (typeof txn.release === 'function') txn.release()
    }
    if (failure) throw failure
    // The batch write committed: now the deferred cleanups may run.
    for (const task of txn.afterCommit) {
      try {
        await task()
      } catch (error) {
        this.log('warn', `批处理提交后的清理失败（${error?.code || 'unknown'}）`)
      }
    }
    return undefined
  }

  /**
   * W7C/F8: remember what one record looked like before a batch changed it, so
   * a refused `endBatch()` can put memory back exactly as it was. The first
   * snapshot of a record wins: later batch steps build on the earlier change and
   * the rollback target is always the pre-batch state. `record === null` means
   * "did not exist before the batch" (the rollback removes it again).
   */
  captureBatchRecord(kind, id, record) {
    const txn = this.batchTxn
    if (!txn || this.batchDepth <= 0) return
    const key = `${kind}:${String(id ?? '')}`
    if (txn.records.has(key)) return
    txn.records.set(key, { kind, id: String(id ?? ''), snapshot: record ? cloneRecord(record) : null })
  }

  /**
   * W7C/F8: `removeHost`/`removeWorkspace` replace whole lists and indexes, so a
   * single record snapshot cannot undo them. Capture those references instead; a
   * refused `endBatch()` restores the lists first and then reapplies the
   * per-record snapshots taken earlier in the same batch.
   */
  captureBatchState() {
    const txn = this.batchTxn
    if (!txn || this.batchDepth <= 0 || txn.state) return
    txn.state = {
      hosts: this.state.hosts,
      workspaces: this.state.workspaces,
      settings: cloneRecord(this.state.settings),
      secretReads: new Map(this.secretReads)
    }
  }

  /** Undo every in-memory change a failed batch made (see captureBatchRecord). */
  restoreBatch(txn) {
    if (txn.state) {
      this.state.hosts = txn.state.hosts
      this.state.workspaces = txn.state.workspaces
      this.state.settings = txn.state.settings
      this.secretReads = txn.state.secretReads
    }
    for (const entry of txn.records.values()) {
      const list = entry.kind === 'host' ? this.state.hosts : this.state.workspaces
      const target = list.find((row) => String(row?.id) === entry.id) || null
      if (entry.snapshot === null) {
        if (entry.kind === 'host') this.state.hosts = this.state.hosts.filter((row) => String(row?.id) !== entry.id)
        else this.state.workspaces = this.state.workspaces.filter((row) => String(row?.id) !== entry.id)
      } else if (target) {
        restoreRecord(target, entry.snapshot)
      }
    }
    this.rebuildIndexes()
  }

  /**
   * W7C/F8: defer a side effect that must describe a committed write (credential
   * removal, a "removed" log line) until `endBatch()` really writes. Returns true
   * when it was deferred; the caller runs it immediately outside a batch.
   */
  deferBatchCommit(task) {
    const txn = this.batchTxn
    if (!txn || this.batchDepth <= 0 || typeof task !== 'function') return false
    txn.afterCommit.push(task)
    return true
  }

  /** Flush and release timers (plugin dispose hook; see w1 report wiring note). */
  async dispose() {
    try {
      await this.flushSave()
    } catch {
      // dispose must not throw
    }
  }

  /** Current mtime+size of state.json, or null when the file does not exist. */
  async stampOfFile() {
    try {
      const info = await stat(this.statePath)
      return { mtimeMs: info.mtimeMs, size: info.size }
    } catch {
      return null
    }
  }

  /**
   * ST-10: remember the exact file version this process loaded.
   *
   * Runs after `load()` has applied its in-memory fixes but before the first
   * write, so the first save can tell "our own file" from "a file the other
   * window wrote while we were starting up".
   */
  async noteLoadedDiskStamp() {
    this.diskStamp = await this.stampOfFile()
    this.captureBaseline()
  }

  /**
   * ST-10: refresh `diskStamp` after this process committed a write, and make
   * the next save merge when someone replaced the file in between.
   *
   * `text` is the exact payload; a size mismatch proves the file now on disk is
   * not the one this process renamed into place.
   */
  async recordDiskStamp(text) {
    const expected = Buffer.byteLength(text, 'utf8')
    try {
      const info = await stat(this.statePath)
      if (info.size !== expected) {
        this.diskStamp = null
        this.noteConflict({ kind: 'post-write' })
        this.captureBaseline()
        return
      }
      this.diskStamp = { mtimeMs: info.mtimeMs, size: info.size }
    } catch {
      // stat failed: treat the next save as "unknown disk version" so it merges
      // instead of trusting a stamp we could not verify.
      this.diskStamp = null
      this.noteConflict({ kind: 'post-write-stat-failed' })
    }
    this.captureBaseline()
  }

  /**
   * ST-10: the per-record `updatedAt` snapshot that the merge uses to tell an
   * edit from a deletion. Taken after load and after every successful write.
   */
  captureBaseline() {
    this.baselineHosts = new Map()
    for (const host of this.state.hosts) {
      if (host?.id) this.baselineHosts.set(String(host.id), String(host.updatedAt || ''))
    }
    this.baselineWorkspaces = new Map()
    for (const workspace of this.state.workspaces) {
      if (workspace?.id) this.baselineWorkspaces.set(String(workspace.id), String(workspace.updatedAt || ''))
    }
    this.baselineSettings = { ...this.state.settings }
  }

  /** ST-10 diagnostics shown by the device list and the logs (never blocks a save). */
  conflictStatus() {
    return {
      count: this.conflictCount,
      last: this.lastConflict ? { ...this.lastConflict } : null,
      versionAhead: this.versionAhead
    }
  }

  noteConflict(detail = {}) {
    this.conflictCount += 1
    this.lastConflict = { at: nowIso(), ...detail }
    return this.lastConflict
  }

  /**
   * ST-10: detect that another process wrote state.json since our last read or
   * write, and merge its records into memory before this save overwrites them.
   *
   * Returns whether a merge happened. When the file is unreadable, or from a
   * newer schema, the save is refused/aborted rather than silently repaired:
   * both are data-safety decisions a plain overwrite would get wrong.
   */
  async reconcileExternalWrite() {
    if (!this.loaded) return false
    const current = await this.stampOfFile()
    const expected = this.diskStamp
    const same = (!current && !expected) ||
      Boolean(current && expected && current.mtimeMs === expected.mtimeMs && current.size === expected.size)
    if (same) return false
    let result
    try {
      result = await readStateFile(this.statePath)
    } catch (error) {
      // A transient read failure (antivirus handle, permissions) must not turn a
      // normal save into a lost update; the next save retries the check.
      this.log('warn', `state.json 变化后无法读取（${error?.code || 'unknown'}），本次保存不合并`)
      return false
    }
    if (result.kind === 'missing') {
      // The other host removed or moved the file; our write recreates it.
      this.diskStamp = null
      return false
    }
    if (result.kind === 'corrupt') {
      // Another process left an unparseable file. Keep it as evidence, exactly
      // like load() does; refuse to write when even the backup fails.
      const backup = `${this.statePath}.corrupt-${new Date().toISOString().replace(/[:.]/gu, '-')}`
      try {
        await rename(this.statePath, backup)
      } catch (error) {
        throw new Error(`state.json 无法解析且备份失败（${error?.code || 'unknown'}），已拒绝覆盖`)
      }
      this.noteConflict({ kind: 'corrupt', backupCreated: true })
      this.log('warn', '另一个 DSH 实例写的 state.json 无法解析，已保留原文件后继续保存')
      return false
    }
    const diskVersion = Number(result.value.version) || 1
    if (diskVersion > STORE_VERSION) {
      // Never downgrade a file written by a newer plugin version.
      this.versionAhead = diskVersion
      throw Object.assign(
        new Error(`state.json 来自更新版本（v${diskVersion}），本版不会覆盖它；请升级插件后再修改设备`),
        { code: 'store-version-ahead', retryable: false }
      )
    }
    const stats = this.mergeExternalState(result.value)
    this.noteConflict({ kind: 'merged', diskVersion, ...stats })
    this.log('warn', `state.json 被另一个 DSH 实例修改，已按记录合并（新增 ${stats.hostsAdded} 台设备、${stats.workspacesAdded} 个项目，删除 ${stats.hostsRemoved} 台设备、${stats.workspacesRemoved} 个项目）`)
    return true
  }

  /**
   * ST-10: fold the file on disk into memory. The state object identity is kept
   * because route handlers and UI caches hold references to `this.state`.
   */
  mergeExternalState(diskValue) {
    const disk = normalizeLoadedState(diskValue)
    const hostMerge = mergeRecordLists(this.state.hosts, disk.hosts, this.baselineHosts)
    const workspaceMerge = mergeRecordLists(this.state.workspaces, disk.workspaces, this.baselineWorkspaces)
    this.state.settings = mergeSettingsBag(this.state.settings, disk.settings, this.baselineSettings)
    this.state.hosts = hostMerge.rows
    this.state.workspaces = workspaceMerge.rows
    this.state.version = STORE_VERSION
    this.rebuildIndexes()
    return {
      hostsAdded: hostMerge.stats.added,
      hostsRemoved: hostMerge.stats.removed,
      hostsUpdated: hostMerge.stats.updated,
      workspacesAdded: workspaceMerge.stats.added,
      workspacesRemoved: workspaceMerge.stats.removed,
      workspacesUpdated: workspaceMerge.stats.updated
    }
  }

  get settings() {
    return this.state.settings
  }

  get hosts() {
    return this.state.hosts
  }

  get workspaces() {
    return this.state.workspaces
  }

  /** Rebuild the id indexes after the arrays were replaced (load). */
  rebuildIndexes() {
    this.rebuildHostIndex()
    this.rebuildWorkspaceIndex()
  }

  rebuildHostIndex() {
    this.hostIndex = new Map()
    for (const host of this.state.hosts) {
      if (host?.id) this.hostIndex.set(String(host.id), host)
    }
  }

  rebuildWorkspaceIndex() {
    this.workspaceIndex = new Map()
    for (const workspace of this.state.workspaces) {
      if (workspace?.id) this.workspaceIndex.set(String(workspace.id), workspace)
    }
  }

  /** O(1) device lookup (ST-12); repairs the index if the array was edited. */
  host(id) {
    const key = String(id ?? '')
    if (!key) return null
    // A direct array edit (test driver, a migration) can make the index stale;
    // a size difference is a cheap O(1) signal that repopulates it.
    if (this.hostIndex.size !== this.state.hosts.length) this.rebuildHostIndex()
    const indexed = this.hostIndex.get(key)
    if (indexed && String(indexed.id) === key) return indexed
    const found = this.state.hosts.find((row) => String(row?.id) === key) || null
    if (found) this.hostIndex.set(key, found)
    return found
  }

  /** O(1) workspace lookup (ST-12); same repair rule as host(). */
  workspace(id) {
    const key = String(id ?? '')
    if (!key) return null
    if (this.workspaceIndex.size !== this.state.workspaces.length) this.rebuildWorkspaceIndex()
    const indexed = this.workspaceIndex.get(key)
    if (indexed && String(indexed.id) === key) return indexed
    const found = this.state.workspaces.find((row) => String(row?.id) === key) || null
    if (found) this.workspaceIndex.set(key, found)
    return found
  }

  findWorkspace({ hostId, remotePath }) {
    return this.state.workspaces.find((row) => row.hostId === hostId && row.remotePath === remotePath) || null
  }

  /**
   * Write a new password/passphrase to the OS store and mark the record so
   * save() strips it. If the write fails the record keeps the plaintext and
   * no marker, which is exactly the pre-keychain behaviour.
   */
  async persistSecrets(record, existing) {
    if (!this.secretStore || !this.secretWrites || record.kind !== 'ssh') return
    const backend = await this.secretStore.backend().catch(() => '')
    const previous = existing?.auth?.secretBackend || ''
    const password = String(record.auth.password || '')
    const passphrase = String(record.auth.passphrase || '')
    if (backend && (password || passphrase)) {
      if (await this.secretStore.write(record.id, { password, passphrase })) {
        record.auth.secretBackend = backend
        this.secretBackend = backend
        // A new stored value makes the "read once" cache stale.
        this.secretReads.delete(String(record.id || ''))
        return
      }
      this.log('warn', `${record.name || record.id} 的凭据无法写入${secretLabel(backend)}，继续保存在 state.json（0600）`)
      return
    }
    if (!password && !passphrase && previous) {
      if (record.auth.kind === 'agent') {
        // Switching to agent auth: any password/passphrase kept for the old
        // method is now dead weight, so forget it in the OS store too.
        await this.secretStore.remove(record.id)
      } else if (record.auth.kind === 'key' && existing?.auth?.kind === 'password') {
        // Switching to key auth: the stored password is now dead weight.
        await this.secretStore.remove(record.id)
      } else {
        record.auth.secretBackend = previous
      }
    }
  }

  async upsertHost(input) {
    return this.runExclusive(async () => {
      const now = nowIso()
      const id = input.id || randomId('host')
      const existing = this.host(id)
      // H-1: an edit mutates the record (and, in place, its routes) before save().
      // A refused write means the request failed, so every field of the old
      // record is snapshotted here and restored below.
      const previousRecord = existing ? cloneRecord(existing) : null
      const hadSecretRead = this.secretReads.has(String(id))
      const previousSecretRead = this.secretReads.get(String(id))
      const kind = input.kind === 'wsl' || input.kind === 'docker' ? input.kind : 'ssh'
      // `agent` keeps no credential of its own: the ssh-agent already holds the
      // key. It must survive normalize instead of collapsing to `password`.
      const authKind = input.auth?.kind === 'key' || input.auth?.kind === 'agent' ? input.auth.kind : 'password'
      // A blank password/passphrase in the form means "keep the saved one": with
      // on-demand hydration the record may already hold the value read from the
      // OS store, and dropping it here would force another (slow) store read.
      const inputPassword = String(input.auth?.password ?? '')
      const inputPassphrase = String(input.auth?.passphrase ?? '')
      const existingPassword = String(existing?.auth?.password ?? '')
      const existingPassphrase = String(existing?.auth?.passphrase ?? '')
      const record = {
        id,
        kind,
        name: String(input.name || input.host || input.distro || input.container || id).trim(),
        host: String(input.host || '').trim(),
        port: Number(input.port) || 22,
        username: String(input.username || 'root').trim(),
        auth: authKind === 'agent'
          ? { kind: 'agent' }
          : {
              kind: authKind,
              password: authKind === 'key' ? '' : (inputPassword || existingPassword),
              privateKeyPath: authKind === 'key' ? String(input.auth?.privateKeyPath ?? '') : '',
              passphrase: authKind === 'key' ? (inputPassphrase || existingPassphrase) : ''
            },
        hostKeyMode: ['accept-new', 'verify', 'off'].includes(input.hostKeyMode) ? input.hostKeyMode : 'accept-new',
        assetInstallMode: ['local-download-upload', 'remote-download'].includes(input.assetInstallMode)
          ? input.assetInstallMode
          : (existing?.assetInstallMode || 'local-download-upload'),
        defaultPath: String(input.defaultPath || '~').trim() || '~',
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        // Device metadata is discovered from the host, not edited in the form.
        // Keep it across edits and save cycles.
        deviceId: String(input.deviceId ?? existing?.deviceId ?? ''),
        hostname: String(input.hostname ?? existing?.hostname ?? ''),
        osUser: String(input.osUser ?? existing?.osUser ?? ''),
        runtimeVersion: String(input.runtimeVersion ?? existing?.runtimeVersion ?? ''),
        infoCheckedAt: String(input.infoCheckedAt ?? existing?.infoCheckedAt ?? ''),
        serviceState: input.serviceState || existing?.serviceState || 'running',
        serviceLogs: Array.isArray(input.serviceLogs)
          ? input.serviceLogs.slice(-60)
          : (Array.isArray(existing?.serviceLogs) ? existing.serviceLogs : []),
        stoppedAt: String(input.stoppedAt ?? existing?.stoppedAt ?? ''),
        disconnectedAt: String(input.disconnectedAt ?? existing?.disconnectedAt ?? ''),
        lastOnlineAt: String(input.lastOnlineAt ?? existing?.lastOnlineAt ?? '')
      }
      if (kind === 'wsl') {
        record.distro = String(input.distro || '').trim()
        record.user = String(input.user || '').trim()
        record.host = record.distro || 'WSL'
        record.username = record.user
      } else if (kind === 'docker') {
        record.container = String(input.container || '').trim()
        record.image = String(input.image || existing?.image || '').trim()
        record.host = record.container
        record.username = String(input.user || '').trim()
      }
      if (kind === 'ssh' && !record.host) throw new Error('host is required')
      if (kind === 'docker' && !record.container) throw new Error('容器名或 ID 不能为空')
      // The credential store is written before the record is touched: if it
      // throws, memory still holds the old record (no rollback needed here).
      await this.persistSecrets(record, existing)
      // Routes survive device edits (0.4.x forms only know host/port/username).
      // A brand-new device starts with the same implicit single line migration
      // gives older records, so every device always has at least one route.
      const previousRoutes = Array.isArray(existing?.routes) && existing.routes.length > 0
        ? existing.routes
        : null
      // W7C/F8: when this upsert is part of a batch, remember the record before
      // the edit so a refused endBatch() can restore it (null = it is new).
      this.captureBatchRecord('host', id, existing)
      try {
        if (previousRoutes) {
          // Editing the device address used to be enough to move the connection.
          // Keep that true: routes that pointed at the old address follow it.
          const oldHost = String(existing.host || '')
          const oldPort = Number(existing.port) || 22
          const oldUser = String(existing.username || '')
          const newPort = Number(record.port) || 22
          for (const route of previousRoutes) {
            if (String(route.host || '') !== oldHost) continue
            if ((Number(route.port) || 22) !== oldPort) continue
            if (String(route.username || '') !== oldUser) continue
            route.host = record.host
            route.port = newPort
            route.username = record.username
          }
          record.routes = previousRoutes
          const activeId = String(existing.activeRouteId || '')
          record.activeRouteId = previousRoutes.some((route) => String(route.id) === activeId)
            ? activeId
            : previousRoutes[0].id
        } else {
          const route = defaultRoute(record)
          record.routes = [route]
          record.activeRouteId = route.id
        }
        record.forwards = Array.isArray(existing?.forwards) ? existing.forwards : []
        if (existing) {
          Object.assign(existing, record)
          this.hostIndex.set(String(existing.id), existing)
        } else {
          this.state.hosts.push(record)
          this.hostIndex.set(String(record.id), record)
        }
        await this.save()
      } catch (error) {
        if (existing) {
          restoreRecord(existing, previousRecord)
          this.hostIndex.set(String(existing.id), existing)
        } else {
          this.state.hosts = this.state.hosts.filter((row) => row !== record)
          this.hostIndex.delete(String(id))
        }
        // persistSecrets may have dropped the "credential already read" cache;
        // after the rollback the old in-memory record is authoritative again.
        if (hadSecretRead) this.secretReads.set(String(id), previousSecretRead)
        else this.secretReads.delete(String(id))
        throw error
      }
      return record
    })
  }

  async removeHost(id, { cascade = false } = {}) {
    return this.runExclusive(async () => {
      const used = this.state.workspaces.filter((row) => row.hostId === id)
      if (used.length > 0 && !cascade) {
        throw new Error(`host still owns ${used.length} remote workspace(s); delete them first`)
      }
      const removedHost = this.host(id)
      // H-1: the removal edits both record lists, both id indexes, the deleted
      // device's credential cache, other devices' `route.via` and the default
      // setting. Snapshot all of it so a refused write leaves no trace.
      const previousHosts = this.state.hosts
      const previousWorkspaces = this.state.workspaces
      const previousHostIndex = new Map(this.hostIndex)
      const previousWorkspaceIndex = new Map(this.workspaceIndex)
      const previousDefaultHostId = this.state.settings?.defaultHostId
      const hadSecretRead = this.secretReads.has(String(id))
      const previousSecretRead = this.secretReads.get(String(id))
      const jumpReferences = []
      for (const host of this.state.hosts) {
        if (!Array.isArray(host?.routes)) continue
        for (const route of host.routes) {
          if (route && Object.hasOwn(route, 'via')) jumpReferences.push([route, cloneRecord(route.via)])
        }
      }
      let cleared = []
      // W7C/F8: a batch defers the write, so the arrays/indexes this removal
      // replaces need a whole-state snapshot for the batch rollback.
      this.captureBatchState()
      try {
        if (cascade) {
          // 移除设备: drop this computer's connections, credentials and
          // project records. Remote services and project data are untouched.
          for (const row of this.state.workspaces) {
            if (row.hostId === id) this.workspaceIndex.delete(String(row.id))
          }
          this.state.workspaces = this.state.workspaces.filter((row) => row.hostId !== id)
        }
        this.state.hosts = this.state.hosts.filter((row) => row.id !== id)
        this.hostIndex.delete(String(id))
        this.secretReads.delete(String(id))
        // 0.6.0 B-02: other devices' lines may name this one as their jump host.
        // A dangling `via` would fail only at connect time, so clear it here —
        // dropping the field is exactly "direct again" and the user is told why.
        cleared = this.clearJumpReferences(id)
        if (this.state.settings?.defaultHostId === id) this.state.settings.defaultHostId = ''
        await this.save()
      } catch (error) {
        this.state.hosts = previousHosts
        this.state.workspaces = previousWorkspaces
        this.hostIndex = previousHostIndex
        this.workspaceIndex = previousWorkspaceIndex
        if (this.state.settings) this.state.settings.defaultHostId = previousDefaultHostId
        for (const [route, via] of jumpReferences) route.via = cloneRecord(via)
        if (hadSecretRead) this.secretReads.set(String(id), previousSecretRead)
        else this.secretReads.delete(String(id))
        throw error
      }
      // Only after the write committed: the credential-store removal and the
      // user-facing log line must describe a removal that really happened (H-1).
      // Inside a batch the write is only deferred, so both wait for endBatch()
      // to commit; otherwise a refused batch would delete the credential of a
      // device it just restored.
      const commitSideEffects = async () => {
        if (removedHost?.auth?.secretBackend) {
          try {
            await this.secretStore?.remove(id)
          } catch (error) {
            this.log('warn', `删除系统凭据失败（${error?.code || 'unknown'}）`)
          }
        }
        if (cleared.length > 0) {
          const routes = cleared.map((row) => `${row.hostName || row.hostId} 的线路 ${row.routeId}`).join('、')
          this.log('info', `已清除 ${cleared.length} 条指向已删除设备的跳板设置：${routes}`)
        }
      }
      if (!this.deferBatchCommit(commitSideEffects)) await commitSideEffects()
      return used
    })
  }

  /**
   * Drop every `route.via` that points at `deviceId` and report what changed.
   *
   * Called when a device is removed. The reference is deleted instead of being
   * replaced by a placeholder: `via` absent is the "direct connection" shape, so
   * the persisted record never carries a dangling id (design §3.6).
   */
  clearJumpReferences(deviceId) {
    const target = String(deviceId || '').trim()
    if (!target) return []
    const cleared = []
    for (const host of this.state.hosts) {
      if (!host || host.id === target || !Array.isArray(host.routes)) continue
      for (const route of host.routes) {
        if (!route || String(route.via?.deviceId || '') !== target) continue
        delete route.via
        cleared.push({
          hostId: String(host.id || ''),
          hostName: String(host.name || ''),
          routeId: String(route.id || '')
        })
      }
    }
    return cleared
  }

  async patchHost(id, patch) {
    return this.runExclusive(async () => {
      const host = this.host(id)
      if (!host) return null
      // W7C/F8: a batch defers the write, so its rollback needs the pre-batch
      // record (also for patches that only mark the batch dirty).
      this.captureBatchRecord('host', id, host)
      // H-1: a 400 for a refused write must not keep the patch in memory.
      const previous = cloneRecord(host)
      Object.assign(host, patch, { updatedAt: nowIso() })
      try {
        await this.save()
      } catch (error) {
        restoreRecord(host, previous)
        throw error
      }
      return host
    })
  }

  /** Ring of real device-level events shown by 查看最近日志 (newest last). */
  appendHostLog(host, level, message) {
    if (!host || !message) return
    const list = Array.isArray(host.serviceLogs) ? host.serviceLogs : []
    list.push({ timestamp: nowIso(), level: level === 'error' || level === 'warn' ? level : 'info', message: String(message).slice(0, 500) })
    host.serviceLogs = list.slice(-60)
  }

  async upsertWorkspace(input) {
    return this.runExclusive(async () => {
      const now = nowIso()
      const id = input.id || randomId('ws')
      const existing = this.workspace(id)
      // H-1: same snapshot rule as upsertHost -- a refused write restores the
      // record (or removes the new one) before the error reaches the route.
      const previous = existing ? cloneRecord(existing) : null
      const record = {
        ...(existing || {}),
        ...input,
        id,
        name: String(input.name || existing?.name || '').trim(),
        createdAt: existing?.createdAt || now,
        updatedAt: now
      }
      // Spec S.1/S.2: a new record carries its display identity, and the default
      // title is `<设备> · <目录名>` instead of the old derived `remote-<safeId>`.
      // An upsert that passes a name keeps it (user titles are never rewritten).
      const display = workspaceDisplayFields(this.host(record.hostId), record)
      record.deviceName = display.deviceName
      record.displayName = display.displayName
      if (!record.name) record.name = display.displayName
      // W7C/F8: a batch defers the write; remember the pre-batch record so its
      // refused flush can restore it (null = the record is new).
      this.captureBatchRecord('workspace', id, existing)
      try {
        if (existing) {
          Object.assign(existing, record)
          this.workspaceIndex.set(String(existing.id), existing)
        } else {
          this.state.workspaces.push(record)
          this.workspaceIndex.set(String(record.id), record)
        }
        await this.save()
      } catch (error) {
        if (existing) {
          restoreRecord(existing, previous)
          this.workspaceIndex.set(String(existing.id), existing)
        } else {
          this.state.workspaces = this.state.workspaces.filter((row) => row !== record)
          this.workspaceIndex.delete(String(id))
        }
        throw error
      }
      return record
    })
  }

  /**
   * Patch one workspace. `save: false` leaves the write to the caller — used by
   * batch paths (`beginBatch`) and the debounced `saveSoon()` (ST-03) so a
   * reconcile pass does not write the whole file once per workspace.
   */
  async patchWorkspace(id, patch, { save = true } = {}) {
    return this.runExclusive(async () => {
      const record = this.workspace(id)
      if (!record) return null
      // W7C/F8: a batch defers the write; remember the pre-batch record for its
      // rollback (also for `save: false`, whose only commit is the batch flush).
      this.captureBatchRecord('workspace', id, record)
      // H-1: deferring the write (`save: false`) has no failure to roll back; an
      // immediate save that fails must leave the record exactly as it was.
      const previous = save ? cloneRecord(record) : null
      Object.assign(record, patch, { updatedAt: nowIso() })
      if (save) {
        try {
          await this.save()
        } catch (error) {
          restoreRecord(record, previous)
          throw error
        }
      }
      return record
    })
  }

  async removeWorkspace(id) {
    return this.runExclusive(async () => {
      // H-1: keep the list and the id index so a refused write can restore both.
      const previousWorkspaces = this.state.workspaces
      const previousIndex = new Map(this.workspaceIndex)
      // W7C/F8: an array-shaped change also needs the whole-state snapshot for a
      // batch rollback (the per-record snapshots cannot restore the list).
      this.captureBatchState()
      this.state.workspaces = this.state.workspaces.filter((row) => row.id !== id)
      this.workspaceIndex.delete(String(id))
      try {
        await this.save()
      } catch (error) {
        this.state.workspaces = previousWorkspaces
        this.workspaceIndex = previousIndex
        throw error
      }
    })
  }
}
