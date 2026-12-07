// AUTO-GENERATED from lib/store.js by scripts/vendor-packages.mjs - do not edit by hand.
// Local persistence for hosts and remote workspaces. Everything lives under
// $DSH_HOME/ssh-remote and is written atomically with mode 0600. SSH secrets
// live in the OS credential store when one is available (see lib/secrets.js);
// the in-memory host record keeps them so the UI and SSH transport read a
// single shape, while save() strips them from the file.

import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { nowIso, randomId } from './util.js'
import { SecretStore, secretLabel } from './secrets.js'
import { isLegacyAutoWorkspaceName, workspaceDisplayFields } from './native.js'

const STORE_VERSION = 3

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

async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temp, path)
  try {
    await chmod(path, 0o600)
  } catch {
    // Windows chmod is a no-op; the profile directory itself is user-private.
  }
}

/**
 * Import a host list left behind by an older installation, once.
 *
 * The file locations (`$ZCODE_HOME`, `~/.zcode`) and the `zcodeImportDone`
 * flag are kept verbatim: they are another program's on-disk format, and
 * renaming them would silently start refusing to migrate a real device list.
 */
async function importLegacyHosts(state) {
  // Persist the "already imported" fact: deleting every host must not make the
  // next start re-import machines the user deliberately removed.
  if (state.settings?.zcodeImportDone) return
  if (state.hosts.length > 0) {
    state.settings.zcodeImportDone = true
    return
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
}

export class RemoteStore {
  constructor({ dshHome, secrets = null, secretWrites = true, log = null }) {
    this.root = join(dshHome, 'ssh-remote')
    this.statePath = join(this.root, 'state.json')
    this.state = emptyState()
    this.loaded = false
    this.loadError = null
    this.recoveredFrom = ''
    this.writeChain = Promise.resolve()
    this.log = log || ((level, message) => {
      if (level === 'error') console.error(`[ssh-remote] ${message}`)
      else if (level === 'warn') console.warn(`[ssh-remote] ${message}`)
      else console.log(`[ssh-remote] ${message}`)
    })
    // `secrets: false` keeps a throwaway DSH home from touching the user's
    // credential store (tests, sandboxes). An object is an injected store.
    this.secretStore = secrets === false
      ? null
      : (secrets && typeof secrets === 'object' ? secrets : new SecretStore({ log: this.log }))
    // Test harnesses read the real store to clone hosts; they must not write
    // into the user's credential store as a side effect.
    this.secretWrites = secretWrites !== false
    this.secretBackend = ''
    this.secretMigrated = 0
  }

  /**
   * Move plaintext secrets into the OS store once, and hydrate the in-memory
   * record from it on every later start. A failed write leaves the plaintext
   * alone: losing a password is worse than keeping today's behaviour.
   */
  async migrateSecrets() {
    if (!this.secretStore) return
    const interested = this.state.hosts.filter((host) => {
      const auth = host.auth || {}
      return Boolean(auth.secretBackend || auth.password || auth.passphrase)
    })
    if (interested.length === 0) return
    const backend = await this.secretStore.backend()
    this.secretBackend = backend
    if (!backend) {
      if (interested.some((host) => host.auth?.secretBackend)) {
        this.log('warn', `系统凭据库不可用，${interested.length} 个设备的凭据无法读取；请重新输入密码`)
      }
      return
    }
    const keychainOnly = []
    for (const host of interested) {
      const auth = host.auth || (host.auth = { kind: 'password' })
      const password = String(auth.password || '')
      const passphrase = String(auth.passphrase || '')
      if (password || passphrase) {
        // Read-only mode (e2e) leaves today's file untouched.
        if (!this.secretWrites) continue
        if (await this.secretStore.write(host.id, { password, passphrase })) {
          auth.secretBackend = backend
          this.secretMigrated += 1
          this.log('info', `${host.name || host.id} 的凭据已迁移到${secretLabel(backend)}`)
        } else {
          this.log('warn', `${host.name || host.id} 的凭据无法写入${secretLabel(backend)}，继续保存在 state.json（0600）`)
        }
        continue
      }
      keychainOnly.push(host)
    }
    if (keychainOnly.length === 0) return
    // One read for all marker-only hosts: on Windows that is one PowerShell
    // process instead of one per device, which matters at every app start.
    let values = new Map()
    try {
      if (typeof this.secretStore.readMany === 'function') {
        values = await this.secretStore.readMany(keychainOnly.map((host) => host.id))
      } else {
        for (const host of keychainOnly) {
          const value = await this.secretStore.read(host.id)
          if (value) values.set(host.id, value)
        }
      }
    } catch (error) {
      this.log('warn', `读取系统凭据库失败: ${error?.message || error}`)
    }
    for (const host of keychainOnly) {
      const value = values.get(host.id)
      if (!value) {
        this.log('warn', `无法从${secretLabel(backend)}读取 ${host.name || host.id} 的凭据，请在设备设置里重新输入密码`)
        continue
      }
      const auth = host.auth || (host.auth = { kind: 'password' })
      auth.password = value.password || ''
      auth.passphrase = value.passphrase || ''
    }
  }

  /** A file-safe copy: hosts whose secrets live in the OS store lose them. */
  stateForDisk() {
    if (!this.secretStore) return this.state
    let hosts = null
    this.state.hosts.forEach((host, index) => {
      if (!host.auth?.secretBackend) return
      if (!host.auth.password && !host.auth.passphrase) return
      if (!hosts) hosts = this.state.hosts.slice()
      hosts[index] = { ...host, auth: { ...host.auth, password: '', passphrase: '' } }
    })
    return hosts ? { ...this.state, hosts } : this.state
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

  /** secretStatus with a one-time backend probe, for diagnostics. */
  async secretStatusAsync() {
    if (this.secretStore && !this.secretBackend) {
      try {
        this.secretBackend = await this.secretStore.backend()
      } catch {
        // Reported as "no backend": the file remains the fallback.
      }
    }
    return this.secretStatus()
  }

  async load() {
    if (this.loaded) return this.state
    try {
      await mkdir(this.root, { recursive: true })
      const result = await readStateFile(this.statePath)
      if (result.kind === 'ok') {
        const loaded = result.value
        this.state = {
          ...emptyState(),
          ...loaded,
          settings: { ...emptyState().settings, ...(loaded.settings || {}) },
          hosts: Array.isArray(loaded.hosts) ? loaded.hosts : [],
          workspaces: Array.isArray(loaded.workspaces) ? loaded.workspaces : []
        }
      } else if (result.kind === 'corrupt') {
        // Keep the broken file as evidence instead of silently replacing it.
        const backup = `${this.statePath}.corrupt-${new Date().toISOString().replace(/[:.]/gu, '-')}`
        try {
          await rename(this.statePath, backup)
          this.recoveredFrom = backup
          console.warn(`[ssh-remote] state.json 无法解析（${result.reason}），已备份到 ${backup}`)
        } catch (error) {
          this.loadError = error
          throw new Error(`state.json 损坏且无法备份，已拒绝写入: ${error?.message || error}`)
        }
      }
      await importLegacyHosts(this.state)
      const migration = migrateState(this.state)
      if (migration.from !== migration.to) {
        console.log(`[ssh-remote] state.json 已从 v${migration.from} 迁移到 v${migration.to}`)
      }
      const displayMigrated = migrateWorkspaceDisplay(this.state)
      if (displayMigrated.length) {
        console.log(`[ssh-remote] 已补齐 ${displayMigrated.length} 个工作区的显示字段`)
      }
      // Older builds cached the remote Web token for the console proxy. The
      // console feature is gone, so drop the secret from existing state files.
      for (const workspace of this.state.workspaces) {
        delete workspace.tokenUrl
        if (workspace.lastStatus) delete workspace.lastStatus.tokenUrl
      }
      // Must run before the first save: it is what makes the file safe.
      await this.migrateSecrets()
      this.loaded = true
      await this.save()
      return this.state
    } catch (error) {
      this.loadError = error
      throw error
    }
  }

  async save() {
    if (this.loadError) {
      throw new Error(`state.json 不可用，已拒绝覆盖: ${this.loadError?.message || this.loadError}`)
    }
    const snapshot = this.stateForDisk()
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(() => writeJsonAtomic(this.statePath, snapshot))
    return this.writeChain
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

  host(id) {
    return this.state.hosts.find((row) => row.id === id) || null
  }

  workspace(id) {
    return this.state.workspaces.find((row) => row.id === id) || null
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
    const now = nowIso()
    const id = input.id || randomId('host')
    const existing = this.host(id)
    const kind = input.kind === 'wsl' || input.kind === 'docker' ? input.kind : 'ssh'
    // `agent` keeps no credential of its own: the ssh-agent already holds the
    // key. It must survive normalize instead of collapsing to `password`.
    const authKind = input.auth?.kind === 'key' || input.auth?.kind === 'agent' ? input.auth.kind : 'password'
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
            password: authKind === 'key' ? '' : String(input.auth?.password ?? existing?.auth?.password ?? ''),
            privateKeyPath: authKind === 'key' ? String(input.auth?.privateKeyPath ?? '') : '',
            passphrase: authKind === 'key' ? String(input.auth?.passphrase ?? existing?.auth?.passphrase ?? '') : ''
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
    // Routes survive device edits (0.4.x forms only know host/port/username).
    // A brand-new device starts with the same implicit single line migration
    // gives older records, so every device always has at least one route.
    const previousRoutes = Array.isArray(existing?.routes) && existing.routes.length > 0
      ? existing.routes
      : null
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
    await this.persistSecrets(record, existing)
    if (existing) {
      Object.assign(existing, record)
    } else {
      this.state.hosts.push(record)
    }
    await this.save()
    return record
  }

  async removeHost(id, { cascade = false } = {}) {
    const used = this.state.workspaces.filter((row) => row.hostId === id)
    if (used.length > 0 && !cascade) {
      throw new Error(`host still owns ${used.length} remote workspace(s); delete them first`)
    }
    const removedHost = this.host(id)
    if (cascade) {
      // 移除设备: drop this computer's connections, credentials and
      // project records. Remote services and project data are untouched.
      this.state.workspaces = this.state.workspaces.filter((row) => row.hostId !== id)
    }
    this.state.hosts = this.state.hosts.filter((row) => row.id !== id)
    // 0.6.0 B-02: other devices' lines may name this one as their jump host.
    // A dangling `via` would fail only at connect time, so clear it here —
    // dropping the field is exactly "direct again" and the user is told why.
    const cleared = this.clearJumpReferences(id)
    if (cleared.length > 0) {
      const routes = cleared.map((row) => `${row.hostName || row.hostId} 的线路 ${row.routeId}`).join('、')
      this.log('info', `已清除 ${cleared.length} 条指向已删除设备的跳板设置：${routes}`)
    }
    if (removedHost?.auth?.secretBackend) await this.secretStore?.remove(id)
    if (this.state.settings?.defaultHostId === id) this.state.settings.defaultHostId = ''
    await this.save()
    return used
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
    const host = this.host(id)
    if (!host) return null
    Object.assign(host, patch, { updatedAt: nowIso() })
    await this.save()
    return host
  }

  /** Ring of real device-level events shown by 查看最近日志 (newest last). */
  appendHostLog(host, level, message) {
    if (!host || !message) return
    const list = Array.isArray(host.serviceLogs) ? host.serviceLogs : []
    list.push({ timestamp: nowIso(), level: level === 'error' || level === 'warn' ? level : 'info', message: String(message).slice(0, 500) })
    host.serviceLogs = list.slice(-60)
  }

  async upsertWorkspace(input) {
    const now = nowIso()
    const id = input.id || randomId('ws')
    const existing = this.workspace(id)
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
    if (existing) Object.assign(existing, record)
    else this.state.workspaces.push(record)
    await this.save()
    return record
  }

  async patchWorkspace(id, patch) {
    const record = this.workspace(id)
    if (!record) return null
    Object.assign(record, patch, { updatedAt: nowIso() })
    await this.save()
    return record
  }

  async removeWorkspace(id) {
    this.state.workspaces = this.state.workspaces.filter((row) => row.id !== id)
    await this.save()
  }
}
