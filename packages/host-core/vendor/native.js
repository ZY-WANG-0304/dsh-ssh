// AUTO-GENERATED from lib/native.js by scripts/vendor-packages.mjs - do not edit by hand.
// Native workspace projection.
//
// DSH's workspace registry only owns local directories, so a remote workspace
// is projected into the native sidebar with a local "anchor" directory. The
// anchor holds no project files: it is the handle the registry (and therefore
// the left sidebar) needs in order to show the remote workspace as a
// first-class row. The local agent for an anchor session is bridged to the
// remote dsh by lib/bridge.js, so all work still happens on the server.

import { realpathSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { errorText, redactText, safeId } from './util.js'

// Store workspace id -> the native workspace id this process created or saw.
//
// The registry only reports what exists *now*; it cannot say why a row is
// missing. Remembering what this process projected is what makes "the user
// deleted the row in the sidebar" a distinguishable event: the row was there
// when it was created, and now it is gone while the store record is not.
const projected = new Map()

export function anchorRoot(store) {
  return join(store.root, 'anchors')
}

export function anchorPath(store, workspace) {
  return join(anchorRoot(store), safeId(workspace.id))
}

// ---- anchor directory self-heal (0.6.0 W5b, B-29) --------------------------
//
// The anchor directory is plugin-owned state, but it lives in the user's DSH
// data directory: a cleanup script, a sync tool or a plain "delete this folder"
// can remove it while the store record survives. DSH then keeps a project whose
// directory is gone, and the phone's next session request fails one layer below
// this plugin as a bare validation error -- nothing the user can act on.
//
// The heal below only ever *creates*. A missing anchor root or `ws-<id>`
// directory is rebuilt with `mkdir -p` and the caller's flow continues; a
// directory that is still there is returned untouched (no mtime, no mode
// change), so running the check on every attach costs nothing. Nothing is
// deleted, renamed or overwritten: a heal must not resurrect a project the user
// meant to remove, and it must never eat a file that sits at the anchor path.

/** Actionable next step for a workspace folder that cannot be rebuilt. */
const ANCHOR_HEAL_HINT = '工作区目录缺失且无法重建。确认本机数据目录可写（磁盘空间、权限），或在侧栏重新挂接这个项目。'
const ANCHOR_HEAL_HINT_EN = 'The workspace folder is missing and could not be rebuilt. Check that the local data directory is writable (space, permissions), or re-attach this project from the sidebar.'

/**
 * Structured, actionable failure for "the workspace folder is gone and the
 * plugin could not rebuild it".
 *
 * The raw fs error stays in `cause` for logs, never in the message: it spells
 * the anchor path, and a user-visible surface may not carry this machine's
 * layout (spec S.8). Only the errno code survives into the text, which is the
 * evidence a support reply needs and no path at all.
 *
 * `code` reuses the catalog's local-write failure (`config-write-failed`: a
 * `mkdir` on this machine failed, not a remote one) because the anchor heal
 * cannot add a code without lib/errors.js; the spec T stage that names the
 * condition (`workspace/anchor-missing`) travels instead, so the client keeps
 * its own 「工作区目录」 label. `hint`/`hintEn` are this error's own copy -- the
 * catalog entry talks about the config file, which is not what to fix here.
 */
export function anchorMissingError(cause) {
  const reason = String(cause?.code || '').trim()
  const error = new Error(reason ? `工作区目录缺失且无法重建（${reason}）` : '工作区目录缺失且无法重建')
  error.code = 'config-write-failed'
  error.stage = 'workspace/anchor-missing'
  error.hint = ANCHOR_HEAL_HINT
  error.hintEn = ANCHOR_HEAL_HINT_EN
  error.retryable = true
  if (cause) error.cause = cause
  return error
}

/** `directory` | `other` | `missing` | `unknown` for one local path. */
async function anchorState(path) {
  try {
    return (await stat(path)).isDirectory() ? 'directory' : 'other'
  } catch (error) {
    const code = String(error?.code || '')
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unknown'
  }
}

/**
 * Make sure one workspace's anchor directory exists, healing it when it is
 * missing. Returns `{ path, created }`: `created` is true only when this call
 * made the directory, which is exactly the case that logs one line.
 *
 * Creating is the whole contract. An existing directory is returned untouched
 * (`created: false`, no fs call that could touch it), and a path occupied by a
 * file -- or one that cannot be written -- is a structured failure, never
 * something to clear out of the way.
 */
export async function ensureAnchorDirectory({ store, workspace, log = () => {} } = {}) {
  if (!workspace?.id) throw new TypeError('ensureAnchorDirectory needs a workspace')
  const path = anchorPath(store, workspace)
  const state = await anchorState(path)
  if (state === 'directory') return { path, created: false }
  if (state === 'other') throw anchorMissingError({ code: 'ENOTDIR' })
  try {
    // `recursive` heals both halves of the path in one call: the anchor root
    // itself (`<store root>/anchors`) and the `ws-<id>` directory below it.
    await mkdir(path, { recursive: true })
  } catch (error) {
    throw anchorMissingError(error)
  }
  if ((await anchorState(path)) !== 'directory') throw anchorMissingError()
  // The label is the project name only: the record id spells the anchor
  // directory (`ws-<id>`), so it must never reach a log line either.
  const label = String(workspace.name || '').trim()
  log('info', redactText(`workspace folder was missing and has been recreated${label ? ` for ${label}` : ''}`, store))
  return { path, created: true }
}

// DSH identifies a workspace by `fs.realpath(path)`, not by the spelling a
// caller happens to use: `~/.dsh` reached through a junction, a symlink, a
// subst drive or an 8.3 short name (TEMP's `ADMINI~1` vs `Administrator`)
// yields two strings for one directory. That mismatch makes the plugin store a
// `nativePath` the registry never reports again, so anchor sessions stop
// grouping, the bridge does not attach and the hover patch misses its row.
//
// Resolve to the real path first and fall back to the absolute spelling only
// when resolution is impossible (the anchor directory has not been created
// yet, the path is gone or access is denied). The fallback keeps `resolve`
// semantics for paths that cannot be canonicalised.
//
// ST-02: `realpathSync` is a synchronous system call, and /overview used to do
// it twice per workspace on every 5 s poll while reconcile did it per workspace
// × per session header. The resolved spelling is cached in-process instead:
//   - keyed by the *resolved* spelling, so two spellings of one directory share
//     one entry;
//   - short TTL (30 s) so a junction that is retargeted at runtime heals on its
//     own without a restart;
//   - bounded (4096 entries, cleared as a whole on overflow) so a huge workspace
//     list cannot grow it without limit;
//   - explicit `clearLocalPathCache()` for a reload/dispose hook, and exported
//     stats for the regression tests.
// Trade-off: a look-up within the TTL can be stale (a path that did not exist
// while reconcile created it, or a retargeted junction). Both are rare,
// operator-driven changes, and the cost of a miss is exactly the old behaviour
// (a fresh realpath), so the cache only shortens a window that was previously
// not cached at all across calls.
const LOCAL_PATH_CACHE_TTL_MS = 30 * 1000
const LOCAL_PATH_CACHE_LIMIT = 4096
const localPathCache = new Map()
const localPathStats = { hits: 0, misses: 0, realpathCalls: 0, cleared: 0 }

function canonicalLocal(path) {
  const value = resolve(String(path ?? ''))
  const now = Date.now()
  const cached = localPathCache.get(value)
  if (cached && now - cached.at < LOCAL_PATH_CACHE_TTL_MS) {
    localPathStats.hits += 1
    return cached.value
  }
  localPathStats.misses += 1
  let resolved
  try {
    localPathStats.realpathCalls += 1
    resolved = realpathSync.native(value)
  } catch {
    try {
      localPathStats.realpathCalls += 1
      resolved = realpathSync(value)
    } catch {
      resolved = value
    }
  }
  if (localPathCache.size >= LOCAL_PATH_CACHE_LIMIT) {
    localPathCache.clear()
    localPathStats.cleared += 1
  }
  localPathCache.set(value, { value: resolved, at: now })
  return resolved
}

/**
 * Drop every cached canonical spelling. Call from a reload/dispose path: a
 * process that keeps running must not answer from a cache built before a
 * junction, symlink or mount point was retargeted.
 */
export function clearLocalPathCache() {
  localPathCache.clear()
  localPathStats.cleared += 1
}

/** Cache counters for the regression tests (never behaviour). */
export function localPathCacheStats() {
  return { ...localPathStats, size: localPathCache.size }
}

/**
 * Display spelling of a local anchor path: the realpath form DSH itself uses
 * when the directory exists, otherwise the absolute path as entered.
 */
export function canonicalLocalPath(path) {
  return canonicalLocal(path)
}

/**
 * Equality key for local paths: realpath, case-insensitive on Windows. Always
 * use this (never `===`) when comparing one spelling against another.
 */
export function normalizeLocal(path) {
  const value = canonicalLocal(path)
  return process.platform === 'win32' ? value.toLowerCase() : value
}

// ---- display identity (spec S.1/S.2) ---------------------------------------
//
// The anchor path is the workspace's *identity* and never changes; what the
// user reads is a separate display identity, `(deviceName, remotePath)`. These
// helpers are pure, so the store migration, the /overview projection and the
// sidebar title all derive the same strings from the same inputs: no store
// version bump, no duplicated naming rules in the client.

/** Last segment of a remote path, POSIX or Windows spelling. */
export function remoteDirectoryName(path) {
  const text = String(path == null ? '' : path).trim()
  if (!text || /^[\\/]+$/u.test(text)) return ''
  const parts = text.replace(/[\\/]+$/u, '').split(/[\\/]+/u).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}

/**
 * Device display identity of a workspace: the device name the user chose,
 * then the device name saved with the workspace (a record whose host was
 * removed still renders), then the address.
 */
export function workspaceDeviceName(host, workspace) {
  // Internal ids (`host-…`) are deliberately not candidates: this string is
  // user-visible, and an id tells the user nothing about the device.
  const candidates = [
    host?.name,
    workspace?.hostName,
    host?.hostname,
    host?.host,
    workspace?.host
  ]
  for (const candidate of candidates) {
    const text = String(candidate == null ? '' : candidate).trim()
    if (text) return text
  }
  return ''
}

/**
 * Display fields of a workspace record (spec S.2): `deviceName`, `remotePath`
 * and the default title `<device> · <directory>`. Idempotent by construction, so
 * a store load can apply it every time instead of bumping STORE_VERSION.
 */
export function workspaceDisplayFields(host, workspace) {
  const record = workspace && typeof workspace === 'object' ? workspace : {}
  const deviceName = workspaceDeviceName(host, record)
  const remotePath = String(record.remotePath || '').trim()
  const directory = remoteDirectoryName(remotePath)
  const fallback = String(record.name || '').trim() || String(record.id || '').trim()
  const displayName = deviceName && directory
    ? `${deviceName} · ${directory}`
    : (deviceName || directory || fallback)
  return { deviceName, remotePath, displayName }
}

/**
 * True only for the old derived title `remote-<safeId(remotePath)>`. A title
 * the user chose is never rewritten, even if it happens to look similar.
 */
export function isLegacyAutoWorkspaceName(workspace) {
  const name = String(workspace?.name || '').trim()
  if (!name) return false
  return name === `remote-${safeId(workspace?.remotePath)}`
}

/**
 * Title a sidebar row shows: the user's title if there is one, otherwise (or
 * for a legacy auto name) the display identity `<device> · <directory>`.
 */
export function workspaceDisplayTitle(workspace, host) {
  const name = String(workspace?.name || '').trim()
  if (name && !isLegacyAutoWorkspaceName(workspace)) return name
  const fields = workspaceDisplayFields(host, workspace)
  return fields.displayName || name || String(workspace?.id || '')
}

function hostFor(store, workspace) {
  try {
    return typeof store?.host === 'function' ? store.host(workspace?.hostId) : null
  } catch {
    return null
  }
}

/** Title a projected row uses; see workspaceDisplayTitle(). */
function nativeWorkspaceTitle(store, workspace) {
  return workspaceDisplayTitle(workspace, hostFor(store, workspace))
}

/**
 * Keep the store display title and the native row title in sync without ever
 * moving the anchor or touching sessions.
 *
 * `nativeTitle` records the title this process last wrote to the registry. A
 * registry title that differs from both the desired title and that record is a
 * rename the user performed in the native sidebar menu, so it wins and is
 * copied into the store display fields. A legacy `remote-<safeId>` handle is
 * never adopted: it is a stale auto name from an older release and is replaced
 * with the migrated display title. Without the `nativeTitle` marker this loop
 * could not tell a user edit from its own previous write, and every 8 s pass
 * would silently revert the user's rename.
 */
async function reconcileNativeWorkspaceTitle({ store, workspace, entity, desired, log }) {
  const current = String(entity?.title == null ? '' : entity.title).trim()
  const lastPushed = String(workspace?.nativeTitle == null ? '' : workspace.nativeTitle).trim()
  if (current && current !== desired) {
    const legacyAuto = isLegacyAutoWorkspaceName({ remotePath: workspace?.remotePath, name: current })
    const userRenamed = !legacyAuto && lastPushed !== '' && current !== lastPushed
    if (userRenamed) {
      await store.patchWorkspace(workspace.id, {
        name: current,
        displayName: current,
        nativeTitle: current
      })
      log('info', `native workspace ${workspace.id} was renamed in the sidebar: ${current}`)
      return current
    }
    if (typeof entity?.setTitle === 'function') {
      try {
        await entity.setTitle(desired)
      } catch (error) {
        log('warn', redactText(`native workspace retitle failed for ${workspace.id}: ${errorText(error)}`, store))
        // Keep the marker at what the registry really shows; a failed write
        // must not look like a user rename on the next pass.
        return current
      }
    } else {
      return current
    }
  }
  if (lastPushed !== desired) {
    await store.patchWorkspace(workspace.id, { nativeTitle: desired })
  }
  return desired
}

/** Resolve the remote workspace whose native anchor owns this session cwd. */
export function workspaceForAnchor(store, cwd) {
  const target = normalizeLocal(cwd)
  for (const workspace of store.workspaces) {
    const anchor = workspace.nativePath || anchorPath(store, workspace)
    if (normalizeLocal(anchor) === target) return workspace
  }
  return null
}

async function registryOf(ctx, log, store, timeoutMs = 8000) {
  const current = ctx.get?.('workspaceRegistry')
  if (current) return current
  return await new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const timer = setTimeout(() => {
      log('warn', 'workspaceRegistry did not become available; native projection skipped')
      finish(null)
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    try {
      ctx.inject(['workspaceRegistry'], (inner) => {
        clearTimeout(timer)
        finish(inner.get('workspaceRegistry') || null)
      })
    } catch (error) {
      clearTimeout(timer)
      log('warn', redactText(`workspaceRegistry injection failed: ${errorText(error)}`, store))
      finish(null)
    }
  })
}

async function exists(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Resolve a native row that this process projected earlier.
 *
 * `known: false` means the registry could not answer (no synchronous accessor,
 * or one that throws while the workspace service reloads). The caller must not
 * read that as a deletion; only an authoritative "this id is not there" is
 * evidence that the row was removed on purpose.
 */
function lookUpNativeRow(registry, id) {
  const target = String(id || '')
  if (!target) return { known: false, row: null }
  if (typeof registry.get === 'function') {
    try {
      return { known: true, row: registry.get(target) || null }
    } catch {
      return { known: false, row: null }
    }
  }
  if (typeof registry.list === 'function') {
    try {
      const row = (registry.list() || []).find((item) => String(item?.id || '') === target) || null
      return { known: true, row }
    } catch {
      return { known: false, row: null }
    }
  }
  return { known: false, row: null }
}

const SESSION_TIME_KEYS = ['createdAt', 'startedAt', 'time', 'updatedAt']

function sessionStamp(header) {
  for (const key of SESSION_TIME_KEYS) {
    const value = header?.[key]
    if (typeof value === 'string' && value) return value
    if (typeof value === 'number' && Number.isFinite(value)) return String(value).padStart(20, '0')
  }
  return ''
}

/** Every session header dsh knows about: stored artifacts plus live sessions. */
async function sessionHeaders({ registry, ctx, log, store }) {
  const headers = new Map()
  try {
    for (const header of (await registry.listStoredHeaders?.()) || []) {
      if (header && header.id !== undefined) headers.set(String(header.id), header)
    }
  } catch (error) {
    log('warn', redactText(`stored session headers unavailable: ${errorText(error)}`, store))
  }
  try {
    for (const session of ctx.get?.('sessions')?.list?.() || []) {
      const header = session?.header
      if (header && header.id !== undefined) headers.set(String(header.id), header)
    }
  } catch (error) {
    log('warn', redactText(`live session headers unavailable: ${errorText(error)}`, store))
  }
  return [...headers.values()]
}

/**
 * ST-02: one canonical spelling per distinct `cwd` for a whole pass. Header
 * paths are compared against every anchor, so without this map a reconcile
 * costs one realpath per header per workspace; the map (and the realpath cache
 * behind normalizeLocal) reduces it to one syscall set per distinct directory.
 */
function normalizedCwdIndex(headers) {
  const index = new Map()
  for (const header of headers || []) {
    const cwd = typeof header?.cwd === 'string' ? header.cwd : ''
    if (!cwd || index.has(cwd)) continue
    index.set(cwd, normalizeLocal(cwd))
  }
  return index
}

/**
 * Put anchor sessions back into their projection row.
 *
 * The registry treats a record's `sessionIds` as a cache it re-validates: a
 * session whose header cannot be read at that moment is filtered out of the
 * projection and pruned from the record by the next write, which is how an
 * anchor session ends up under "Ungrouped" with its log still on disk. Anchor
 * directories are plugin-owned, so the membership can always be rebuilt from
 * the cwd each session header carries. Attaching oldest first keeps the
 * sidebar's newest-first order.
 *
 * `normalizedCwds` is the reconcile pass's shared map (see normalizedCwdIndex);
 * a header whose cwd is not in it is normalized here and memoized for the rest
 * of the call.
 */
export async function attachAnchorSessions({ registry, ctx, entity, path, headers, store, log = () => {}, normalizedCwds = null }) {
  if (typeof entity?.attachSession !== 'function') return { attached: 0, wanted: 0 }
  const rows = headers ?? (await sessionHeaders({ registry, ctx, log, store }))
  // The store is the primary redaction context; a caller that does not carry
  // one (older tests, the bridge's own attach) still knows the anchor it is
  // working on, so its spelling is masked instead.
  const context = store || { paths: [path] }
  const target = normalizeLocal(path)
  const cwdIndex = normalizedCwds || new Map()
  const normalizedCwd = (cwd) => {
    const key = String(cwd)
    const cached = cwdIndex.get(key)
    if (cached !== undefined) return cached
    const value = normalizeLocal(key)
    cwdIndex.set(key, value)
    return value
  }
  const wanted = rows
    .filter((header) => typeof header?.cwd === 'string' && header.cwd && normalizedCwd(header.cwd) === target)
    .map((header) => ({ id: String(header.id), stamp: sessionStamp(header) }))
    .sort((left, right) => left.stamp.localeCompare(right.stamp))
  if (!wanted.length) return { attached: 0, wanted: 0 }
  // `mutate` prunes every id it cannot place, so the path index must know all of
  // these headers before the first write; `indexHeaders` only ever adds.
  try {
    await registry.indexHeaders?.(rows)
  } catch (error) {
    log('warn', redactText(`session path index refresh failed: ${errorText(error)}`, context))
  }
  const have = new Set(entity.sessionIds || [])
  let attached = 0
  for (const { id } of wanted) {
    if (have.has(id)) continue
    try {
      await entity.attachSession(id)
      have.add(id)
      attached += 1
      // SEC-08: the anchor path is this machine's layout; the session id is
      // the diagnosis.
      log('info', redactText(`re-attached anchor session ${id} to ${path}`, context))
    } catch (error) {
      log('warn', redactText(`anchor session re-attach failed for ${id}: ${errorText(error)}`, context))
    }
  }
  return { attached, wanted: wanted.length }
}

/**
 * Ensure every remote workspace has a native workspace row.
 * Idempotent: the registry reuses a workspace for the same canonical path.
 *
 * A row this process created is also tracked (`projected`): if it disappears
 * from the registry while the store record still exists, the user deleted it in
 * the sidebar. That is persisted as `nativeHidden` so the row stays gone.
 */
export async function reconcileNativeWorkspaces({ ctx, store, log = () => {} }) {
  const registry = await registryOf(ctx, log, store)
  if (!registry) return { available: false, rows: [] }
  const rows = []
  // 从侧栏隐藏 keeps the store record (remote service, tasks) but must not own
  // a row. Excluding hidden records from `known` also lets the stale scan below
  // delete a row that survived a failed hide, so the sidebar agrees with the
  // flag instead of keeping a ghost project.
  const visible = store.workspaces.filter((workspace) => workspace.nativeHidden !== true)
  const known = new Set(visible.map((workspace) => normalizeLocal(anchorPath(store, workspace))))
  // Anchors are plugin-owned handles. Drop rows whose store record is gone
  // (state reset, workspace removed on another machine) so the sidebar never
  // keeps a ghost remote project.
  const root = `${normalizeLocal(anchorRoot(store))}${sep}`
  try {
    for (const entity of registry.list?.() || []) {
      const path = normalizeLocal(String(entity?.path || ''))
      if (!path.startsWith(root) || known.has(path)) continue
      try {
        await registry.delete(String(entity.id))
        // SEC-08: mask the anchor path, keep the native row id.
        log('info', redactText(`removed stale native workspace ${entity.id} (${entity.path})`, store))
      } catch (error) {
        log('warn', redactText(`stale native workspace delete failed for ${entity.id}: ${errorText(error)}`, store))
      }
    }
  } catch (error) {
    log('warn', redactText(`native workspace scan failed: ${errorText(error)}`, store))
  }
  // A record removed through the plugin (op:'remove', cascade device removal)
  // cannot be a user deletion: forget its id so the tracking map never keeps a
  // row alive for a project that no longer exists.
  for (const id of projected.keys()) {
    if (!store.workspace(id)) projected.delete(id)
  }
  let headers
  try {
    headers = await sessionHeaders({ registry, ctx, log, store })
  } catch (error) {
    log('warn', redactText(`session header listing failed: ${errorText(error)}`, store))
  }
  // ST-02: canonicalise every distinct session cwd once for the whole pass and
  // hand the map to each attach, so a header costs one realpath, not one per
  // workspace.
  const normalizedCwds = normalizedCwdIndex(headers)
  // ST-03: a pass can patch several records (hide tombstones, nativePath
  // refresh). Run them inside one store batch so the pass writes state.json at
  // most once instead of once per changed workspace.
  const batched = typeof store.beginBatch === 'function'
  if (batched) store.beginBatch()
  let reattached = 0
  try {
    reattached = await projectWorkspaceRows({ registry, ctx, store, log, headers, normalizedCwds, rows })
  } finally {
    if (batched && typeof store.endBatch === 'function') await store.endBatch()
  }
  return { available: true, rows, attached: reattached }
}

/**
 * The per-workspace half of reconcileNativeWorkspaces, run inside the store
 * save batch: it creates/heals anchors, re-attaches sessions, adopts native
 * titles and refreshes `nativePath` when (and only when) it changed.
 */
async function projectWorkspaceRows({ registry, ctx, store, log, headers, normalizedCwds, rows }) {
  let reattached = 0
  for (const workspace of store.workspaces) {
    const path = anchorPath(store, workspace)
    if (workspace.nativeHidden === true) {
      // Hidden once, hidden forever (until 在侧栏显示 is used): the record must
      // never be projected again, so skip before `mkdir` as well -- a hidden
      // project leaves no anchor directory behind for a later pass to find.
      projected.delete(workspace.id)
      continue
    }
    const tracked = projected.get(workspace.id)
    if (tracked) {
      // The row is gone although this process put it there and the record is
      // still in the store: the user deleted it in the sidebar. Persist that as
      // a tombstone instead of re-creating the row on this or any later pass.
      //
      // The *first* pass of a process must never take this branch: `projected`
      // starts empty, and a registry reset (new DSH profile, workspace service
      // reload) leaves every persisted `nativeWorkspaceId` pointing at nothing.
      // Reading that absence as a deletion would hide every project instead of
      // rebuilding the rows a restart is supposed to rebuild.
      const lookup = lookUpNativeRow(registry, tracked)
      if (lookup.known && !lookup.row) {
        projected.delete(workspace.id)
        await store.patchWorkspace(workspace.id, { nativeHidden: true, nativeWorkspaceId: '' })
        log('info', `native workspace ${tracked} was deleted in the sidebar; hiding ${workspace.name || workspace.id} until 在侧栏显示 is used`)
        continue
      }
    }
    try {
      // 0.6.0 (W5b, B-29): a projection pass is also a heal pass. The anchor
      // directory is plugin-owned but lives in the user's DSH data directory, so
      // an external cleanup can remove it while the record survives; rebuilding
      // it here is what keeps the sidebar row (and the phone's session path)
      // working. Present directories are left exactly as they are.
      await ensureAnchorDirectory({ store, workspace, log })
      // Spec S.1: the row title is the display identity (`<device> · <dir>`)
      // unless the user renamed the project. The anchor path is untouched.
      const title = nativeWorkspaceTitle(store, workspace)
      const entity = await registry.create(path, title)
      // Remember what this process projected: the next pass uses the id to tell
      // a user deletion from a registry that simply does not know the row yet.
      projected.set(workspace.id, entity.id)
      // `create` keeps the title of an already-registered path, so a renamed
      // remote project would otherwise keep its old sidebar label forever. The
      // helper also adopts a title the user changed through the native menu.
      const effectiveTitle = await reconcileNativeWorkspaceTitle({
        store,
        workspace,
        entity,
        desired: title,
        log
      })
      let members = entity.sessionIds?.length || 0
      let attached = 0
      try {
        const sessions = await attachAnchorSessions({ registry, ctx, entity, path, headers, store, log, normalizedCwds })
        attached = sessions.attached
        reattached += attached
        members = entity.sessionIds?.length || members
      } catch (error) {
        log('warn', redactText(`anchor session re-attach failed for ${workspace.name || workspace.id}: ${errorText(error)}`, store))
      }
      // Persist the path the registry actually uses (`entity.path`, already
      // canonicalised to DSH's `fs.realpath` form) instead of the spelling fed
      // to `create`: on the next pass the store value compares equal to what
      // DSH reports, and /overview hands the hover patch the same spelling DSH
      // renders. Old records with a non-canonical `nativePath` stay readable;
      // the first reconciliation that sees their row refreshes the value.
      const nativePath = String(entity?.path || '') || canonicalLocalPath(path)
      const changed = workspace.nativeWorkspaceId !== entity.id || workspace.nativePath !== nativePath
      if (changed) {
        await store.patchWorkspace(workspace.id, {
          nativeWorkspaceId: entity.id,
          nativePath
        })
      }
      rows.push({
        id: workspace.id,
        name: workspace.name,
        displayName: effectiveTitle,
        nativeId: entity.id,
        nativePath,
        sessions: members,
        attached
      })
      if (changed) log('info', redactText(`native workspace ${entity.id} <- ${workspace.name} (${path})`, store))
    } catch (error) {
      // The row keeps the actionable half (spec T): the code, both hints and the
      // stage that name the condition. `error` is the readable half and a row is
      // a user-visible surface just like the log line, so it goes through the
      // same `redactText` mask: a future producer that stops building its
      // message from `error.code` must not leak this machine's layout to the
      // sidebar. `code`/`hint`/`hintEn`/`stage` stay verbatim on purpose — the
      // producers (`anchorMissingError` and friends) build them path-free, and
      // masking them would mask text the user needs to act on.
      log('warn', redactText(`native projection failed for ${workspace.name || workspace.id}: ${errorText(error)}`, store))
      const row = { id: workspace.id, name: workspace.name, error: redactText(errorText(error), store) }
      if (error?.code) row.code = String(error.code)
      if (error?.hint) row.hint = String(error.hint)
      if (error?.hintEn) row.hintEn = String(error.hintEn)
      if (error?.stage) row.stage = String(error.stage)
      rows.push(row)
    }
  }
  return reattached
}

/** Retitle a projected row in place without touching its registration. */
export async function renameNativeWorkspace({ ctx, store, workspace, log = () => {} }) {
  const registry = await registryOf(ctx, log, store)
  if (!registry) return false
  const desired = nativeWorkspaceTitle(store, workspace)
  let entity = workspace.nativeWorkspaceId ? registry.get?.(String(workspace.nativeWorkspaceId)) : undefined
  if (!entity) {
    const target = normalizeLocal(workspace.nativePath || anchorPath(store, workspace))
    entity = (registry.list?.() || []).find((row) => normalizeLocal(String(row?.path || '')) === target)
  }
  if (!entity) return false
  if (entity.title === desired) {
    if (workspace.nativeTitle !== desired) await store.patchWorkspace(workspace.id, { nativeTitle: desired })
    return true
  }
  try {
    if (typeof entity.setTitle !== 'function') return false
    await entity.setTitle(desired)
    await store.patchWorkspace(workspace.id, { nativeTitle: desired })
    return true
  } catch (error) {
    log('warn', redactText(`native workspace rename failed for ${workspace.id}: ${errorText(error)}`, store))
    return false
  }
}

/** Remove a projection without touching the remote side. */
export async function forgetNativeWorkspace({ ctx, store, workspace, log = () => {} }) {
  const registry = await registryOf(ctx, log, store)
  if (!registry) return false
  let removed = false
  if (workspace.nativeWorkspaceId) {
    try {
      removed = Boolean(await registry.delete(workspace.nativeWorkspaceId))
    } catch (error) {
      log('warn', redactText(`native workspace delete failed: ${errorText(error)}`, store))
    }
  }
  const path = workspace.nativePath || anchorPath(store, workspace)
  if (!removed && (await exists(path))) {
    try {
      const entity = await registry.resolveByPath(path)
      if (entity) removed = Boolean(await registry.delete(entity.id))
    } catch {
      // best effort
    }
  }
  // The row was removed on purpose by this process (hide, remove, cascade). If
  // the id stayed tracked, the next pass would see its absence and treat it as
  // a deletion in the sidebar -- which would immediately hide a project that
  // `op:'reveal'` is trying to bring back.
  projected.delete(workspace.id)
  return removed
}
