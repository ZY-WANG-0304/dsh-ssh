// Transfer queue (uploads and downloads), ported into the split `files` package.
//
// This is a faithful port of the legacy `lib/transfer.js` TransferManager
// (analysis/0.6.0-sftp-design.md §2.1–§2.8): the same queue gates, the same
// `.part`-then-commit protocol, the same resume keys, the same byte watchdog and
// rate ring, the same cancel/retry state machine and the same frozen snapshot
// shape. Everything that decides *how* a transfer behaves is unchanged.
//
// `TransferManager` is deliberately **not** a `JobManager`: transfer progress is
// bytes, a total, a rate and an ETA, its watchdog watches *bytes* (a slow but
// healthy transfer must not be killed), and a queued task has to be cancellable
// before it ever starts. What it does share with `JobManager` is the id scheme
// and the terminal word list, so the client can poll one snapshot shape.
//
// Three rules make the failure story safe:
//
//   1. Every file is written to `<name>.dsh-part-<resumeKey>` first and only
//      renamed into place after the byte stream ended *and* its size was
//      checked. A failed or cancelled transfer therefore never replaces the
//      target path.
//   2. The `.part` suffix is derived from the source identity and its expected
//      size (plus mtime when the source can report one), so a retry of the same
//      source lands on the same `.part` and appends to it instead of re-sending
//      the bytes already there. A changed source gets a new key, so an old
//      `.part` is never spliced onto new data. Failed and cancelled parts are
//      kept for that retry and only removed by `sweep()` (or by the next
//      attempt that finds them stale).
//   3. Uploads never carry bytes over HTTP: the caller passes a local path, the
//      Host stats it, streams it through the remote channel and commits with an
//      atomic move.
//
// The only change is the seam. The legacy manager took `{ ssh, targets }` and
// built its own SFTP/shell seam with `createSshRemote(...)`; this manager takes
// `{ core }` — the frozen core service from `docs/core-service-contract.md` §18 —
// and uses only:
//
//   core.files.stat({ hostId, path })                          -> { path, dir, size, mtimeMs, mode }
//   core.files.openReadStream({ hostId, path, start })         -> { stream, size, close }
//   core.files.openWriteStream({ hostId, path, mode, flags })  -> { stream, close }
//   core.files.moveIntoPlace({ hostId, from, to })             // carries `definitive: true`
//   core.files.unlink({ hostId, path })
//
// Deliberate seam differences (the only ones):
// 1. Every call is addressed by `hostId: string` (§18.1: a feature locates a
//    target by id and never hands core a host record). The task record keeps
//    `hostId` and no longer keeps a host copy, so `enqueueUpload` /
//    `enqueueDownload` / `createTask` take `hostId` instead of `host`.
// 2. `createSshRemote`, `posixQuote` and `psQuote` are gone: the SFTP session,
//    the per-host platform probe and the `mv -f` / `Move-Item -Force` command
//    text now live in core (§18.3 keeps that decision out of the feature). The
//    legacy `platform()` seam existed only for `moveIntoPlace`.
// 3. `exists()` has no core method (§18.2 last bullet). `remoteExists()` asks
//    `core.files.stat` and reads "file-missing" as `false`, which is exactly
//    what the legacy SFTP `exists` did with a failed `stat`.
// 4. Stream shape: `openReadStream` returns `{ stream, size, close }` (one extra
//    `size`, unused here because the plan already stat'ed the file), while
//    `openWriteStream` returns `{ stream, close }` like the legacy `openWrite`.
//    The write DTO's `stream` is the one core channel that also carries
//    `write`/`end`, so it is a legal `pipeline()` destination; the read DTO's is
//    not, which is why a download keeps piping into a local `fs.WriteStream`.
//    `close()` is idempotent in core, so it is called once per open and never
//    twice (see `uploadItem` / `downloadItem`).
// 5. WSL/Docker targets have no byte-stream channel: core rejects both stream
//    methods with `file-missing` and the message `这个通道不支持流式读取` /
//    `这个通道不支持流式写入`. A transfer to such a target therefore fails with
//    that code instead of a transport error — the same shape the legacy
//    SFTP-only seam had, with the wording owned by core.
// 6. `moveIntoPlace` always carries `definitive: true` on a rejected command
//    (§18.3). Legacy transfer never branched on that flag, so it is kept as it
//    arrives and never stripped.
//
// Like the split terminal manager and `packages/files/editor.js` this file is
// deliberately self-contained: `randomId` and `errorText` are reproduced locally
// instead of importing `lib/util.js`, and `isTransientTransportError` is
// reproduced locally instead of importing `lib/ssh/helpers.js`, because a
// feature package may only reach into the legacy tree for the shared error
// catalog. It must never import `lib/transfer.js`, `lib/ssh.js`,
// `lib/targets.js`, `lib/store.js`, `lib/index.js` or `lib/routes/*`.
//
// Every outside dependency is still a constructor argument — `core` (the
// remote seam), `fs`, `now`, `limits`, `log`, `onProgress` — so the unit tests
// drive in-memory streams and a fake clock without a real machine.

import { createHash, randomBytes } from 'node:crypto'
import { createReadStream as nodeCreateReadStream, createWriteStream as nodeCreateWriteStream } from 'node:fs'
import {
  mkdir as nodeMkdir,
  rename as nodeRename,
  stat as nodeStat,
  unlink as nodeUnlink
} from 'node:fs/promises'
import { resolve as resolveLocalPath } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ERROR_CATALOG } from './vendor/errors.js'

/** Terminal words, shared with `JobManager` so one poller serves both. */
export const TRANSFER_STATES = Object.freeze(['queued', 'running', 'done', 'failed', 'cancelled'])
/** The two directions a transfer can run in. */
export const TRANSFER_OPS = Object.freeze(['upload', 'download'])
/** How to answer "the target already exists". */
export const TRANSFER_CONFLICTS = Object.freeze(['rename', 'overwrite', 'skip'])
/** The marker every in-flight temp file carries; a committed file drops it. */
export const TRANSFER_PART_TAG = '.dsh-part-'
export const TRANSFER_PART_RE = /\.dsh-part-[a-z0-9]{4,16}$/u

/**
 * The deterministic `.part` suffix (8 lowercase hex). A retry of the same source
 * has to land on the same name, so this is a digest and never a random value:
 *
 *   sha1(`${identity}\0${size}\0${mtimeMs}`).slice(0, 8)
 *
 * `identity` is the local absolute path for an upload and `hostId|remotePath`
 * for a download; `mtimeMs` is the local mtime for an upload (a touched source
 * must not be resumed) and empty for a download, whose SFTP stat carries no
 * mtime. A change to identity, size or mtime therefore yields a new part, and a
 * stale `.part` can never be spliced onto a different source.
 */
export function transferResumeKey(identity, size, mtimeMs) {
  const stamp = Number(mtimeMs) > 0 ? String(Math.floor(Number(mtimeMs))) : ''
  return createHash('sha1')
    .update(`${String(identity ?? '')}\0${Number(size) || 0}\0${stamp}`)
    .digest('hex')
    .slice(0, 8)
}

/**
 * The one place the queue limits live. Tests pass small values through
 * `new TransferManager({ limits })`; the plugin passes none.
 *
 * `perHost` is 1 because one device's channel is the bottleneck (§2.4) and a
 * second concurrent upload to the same host only halves both. `maxTasks` is the
 * backpressure that answers `transfer-busy` instead of growing without bound.
 */
export const DEFAULT_TRANSFER_LIMITS = Object.freeze({
  perHost: 1,
  global: 2,
  maxTasks: 64,
  totalTimeoutMs: 6 * 60 * 60 * 1000,
  idleTimeoutMs: 180 * 1000,
  terminalRetentionMs: 10 * 60 * 1000,
  rateSlots: 8,
  rateSlotMs: 1000
})

// A fixed, path-free message per code. Local absolute paths must never reach a
// failure body (spec S.8 / plan §九), so a classified failure always uses one of
// these instead of echoing the raw fs text that carried the path.
const TRANSFER_MESSAGES = Object.freeze({
  'transfer-remote-disk-full': '远端磁盘空间不足',
  'transfer-local-disk-full': '本机磁盘空间不足',
  'transfer-permission-denied': '没有权限读写这个路径',
  'transfer-connection-lost': '传输过程中连接中断',
  'transfer-target-changed': '源文件或目标文件已变化',
  'transfer-verify-failed': '传输后大小校验不一致',
  'transfer-cancelled': '传输已取消',
  'transfer-busy': '传输队列已满',
  'transfer-source-missing': '本机源文件不存在或不可读',
  'file-missing': '远端源文件不存在'
})

function codedError(code, message) {
  const error = new Error(message || TRANSFER_MESSAGES[code] || code)
  error.code = code
  return error
}

/** Local copy of `lib/util.js` randomId: the package must not import lib/util. */
function randomId(prefix = 'ws') {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

/** Local copy of `lib/util.js` errorText: one useful line, never a stack. */
function errorText(error) {
  if (error instanceof Error) return error.message || String(error)
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/**
 * Local copy of `lib/ssh/helpers.js` isTransientTransportError, verbatim.
 *
 * Provenance: the legacy transfer imported it from `lib/ssh/helpers.js`, but a
 * feature package may not import the legacy SSH tree (§12 dependency direction).
 * The predicate only reads a `code` and a message text, so it is transport
 * knowledge that belongs with the classifier that uses it. Keep the body
 * identical to `lib/ssh/helpers.js` so both halves classify a dropped channel
 * the same way.
 */
function isTransientTransportError(error) {
  const code = String(error?.code || '')
  if (code === 'remote-connection-timeout' || code === 'remote-connection-closed') return true
  if (['ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT'].includes(code)) return true
  return /no response from server|connection lost|not connected|channel open failure/iu.test(errorText(error))
}

/**
 * The one answer for "this retry cannot start right now" (W4c-2). Both reasons
 * reuse `transfer-busy`: a retry needs a free slot, so inventing a second code
 * would only split one user decision ("wait for the queue") in two. Only the
 * hint differs, because the next step differs: wait for the running task (or
 * cancel it), versus wait for *any* slot to open.
 */
function retryBusyError(reason) {
  if (reason === 'queue') {
    const error = codedError('transfer-busy')
    error.hint = '队列已满：等当前任务结束后再重试，或者先取消一个任务。'
    error.hintEn = 'The queue is full: retry after a running task ends, or cancel one first.'
    return error
  }
  const error = codedError('transfer-busy', '这个传输任务还没结束')
  error.hint = '任务还在跑：等它结束，或者先取消它再重试。'
  error.hintEn = 'The task is still running: wait for it to finish, or cancel it and retry.'
  return error
}

/** The basename either way round: remote paths use `/`, local may use `\`. */
export function baseNameOf(path) {
  const text = String(path ?? '').replace(/\\/gu, '/')
  return text.split('/').filter(Boolean).pop() || ''
}

/** Join a remote directory and a file name. Remote paths are always `/`. */
export function joinRemotePath(dir, name) {
  const trimmed = String(dir ?? '').trim().replace(/[\\/]+$/u, '')
  if (!trimmed) return String(name ?? '')
  return `${trimmed}/${name}`
}

/** `dsh.log` + 1 → `dsh (1).log`: the rename conflict strategy. */
export function suffixedName(name, index) {
  const text = String(name ?? '')
  const dot = text.lastIndexOf('.')
  if (dot <= 0) return `${text} (${index})`
  return `${text.slice(0, dot)} (${index})${text.slice(dot)}`
}

/** Is this SFTP (or fs) failure "the path does not exist"? */
export function isMissingError(error) {
  const code = error?.code
  if (code === 'ENOENT' || code === 2) return true
  return /no such file|not found|cannot stat|不存在/u.test(errorText(error))
}

function isPermissionError(error) {
  const code = String(error?.code || '')
  if (code === 'EACCES' || code === 'EPERM') return true
  return /permission denied|read-only|operation not permitted|access denied/iu.test(errorText(error))
}

function isDiskFullError(error) {
  const code = String(error?.code || '')
  if (code === 'ENOSPC' || code === 'EDQUOT') return true
  return /no space left|disk quota|disk full|not enough space/iu.test(errorText(error))
}

/**
 * Map one raw failure onto the nine `transfer-*` codes. `side` decides which
 * disk is full: a local ENOSPC is the user's folder, a remote `Failure` is the
 * host's. Transport loss wins only after the concrete refusals, because a
 * dropped channel reports nothing about space.
 */
export function classifyTransferError(error, side = 'remote') {
  if (String(error?.code || '').startsWith('transfer-')) return error
  if (String(error?.code || '') === 'file-missing') return error
  if (isPermissionError(error)) return codedError('transfer-permission-denied')
  if (isDiskFullError(error)) {
    return codedError(side === 'local' ? 'transfer-local-disk-full' : 'transfer-remote-disk-full')
  }
  // A path that does not exist mid-stream is the destination directory the
  // transfer was told to write into: it was never created, or it is not the
  // directory the plan named. Reporting the bare `ENOENT` would leave the
  // snapshot without a code (and therefore without a hint), so it joins the
  // permission family — the user's next action is to check that directory.
  if (isMissingError(error)) return codedError('transfer-permission-denied')
  if (isTransientTransportError(error)) return codedError('transfer-connection-lost')
  return error
}

/** One snapshot `error` object, always with the catalog hint attached. */
function failureOf(error) {
  const code = String(error?.code || '')
  const entry = code ? ERROR_CATALOG[code] : null
  const fallback = TRANSFER_MESSAGES[code] || ''
  const message = fallback || errorText(error)
  return {
    code,
    message,
    hint: String(error?.hint || entry?.hint || ''),
    hintEn: String(error?.hintEn || entry?.hintEn || ''),
    retryable: error?.retryable === true || entry?.retryable === true
  }
}

/**
 * In-memory transfer queue plus the two directions of streaming.
 *
 * `core` is the only remote seam. Injectable seams (all optional): `fs`
 * (`createReadStream`/`createWriteStream`/`mkdir`/`rename`/`stat`/`unlink`),
 * `now`, `limits`, `log`, `onProgress`. The plugin passes only `{ core, log }`.
 */
export class TransferManager {
  constructor({ core, fs, now, limits, log, onProgress } = {}) {
    // The remote seam is the core service, so a missing surface is a wiring bug:
    // fail here instead of inside the first transfer that needs the method.
    if (!core || typeof core !== 'object') throw new TypeError('TransferManager requires the core service')
    for (const method of ['stat', 'openReadStream', 'openWriteStream', 'moveIntoPlace', 'unlink']) {
      if (typeof core.files?.[method] !== 'function') throw new TypeError(`Expected core.files.${method}`)
    }
    this.core = core
    this.fs = {
      createReadStream: nodeCreateReadStream,
      createWriteStream: nodeCreateWriteStream,
      mkdir: nodeMkdir,
      rename: nodeRename,
      stat: nodeStat,
      unlink: nodeUnlink,
      ...(fs || {})
    }
    this.now = typeof now === 'function' ? now : () => Date.now()
    this.log = typeof log === 'function' ? log : () => {}
    this.onProgress = typeof onProgress === 'function' ? onProgress : () => {}
    this.limits = { ...DEFAULT_TRANSFER_LIMITS, ...(limits || {}) }
    this.tasks = new Map()
    this.disposed = false
  }

  // ── public API ─────────────────────────────────────────────────────────

  /**
   * Plan and enqueue an upload: only local *paths* come in, the sizes are read
   * here, and every file gets its own target + `.part` path before queueing.
   */
  async enqueueUpload({ hostId, localPaths, remoteDir, conflict = 'rename' } = {}) {
    const paths = asPathList(localPaths)
    if (paths.length === 0) throw codedError('transfer-source-missing')
    const dir = String(remoteDir ?? '').trim()
    if (!dir) throw codedError('transfer-source-missing')
    const items = []
    let totalBytes = 0
    let transferredBytes = 0
    for (const localPath of paths) {
      let stats = null
      try {
        stats = await this.fs.stat(localPath)
      } catch {
        throw codedError('transfer-source-missing')
      }
      if (!stats || stats.isDirectory?.() === true) throw codedError('transfer-source-missing')
      const size = Number(stats.size) || 0
      const name = baseNameOf(localPath)
      // The resume key is fixed here, at plan time: a retry of this same file
      // (same absolute path, same size, same mtime) must find this same `.part`
      // again, while a touched or resized file must not.
      const resumeKey = transferResumeKey(resolveLocalPath(localPath), size, stats.mtimeMs)
      const planned = await this.planRemoteTarget(hostId, dir, name, conflict, size)
      totalBytes += size
      if (planned.skipped) transferredBytes += size
      items.push({
        sourcePath: localPath,
        targetPath: planned.targetPath,
        targetDir: planned.targetDir,
        partPath: this.remotePartPath(planned.targetDir, planned.targetPath, resumeKey),
        resumeKey,
        name,
        size,
        transferredBytes: 0,
        skipped: planned.skipped,
        // Internal, and deliberately absent from `project()`: "this item still
        // has bytes to send", which is what `retry()` clones (W4c-2).
        committed: false
      })
    }
    return await this.createTask({ op: 'upload', hostId, items, totalBytes, transferredBytes })
  }

  /**
   * Plan and enqueue a download: the remote files are stat'ed here (so a typo
   * fails at the request instead of mid-queue) and committed into `localDir`.
   */
  async enqueueDownload({ hostId, remotePaths, localDir, conflict = 'rename' } = {}) {
    const paths = asPathList(remotePaths)
    if (paths.length === 0) throw codedError('file-missing')
    const dir = String(localDir ?? '').trim()
    if (!dir) throw codedError('file-missing')
    await this.fs.mkdir(dir, { recursive: true }).catch(() => {})
    const hostKey = String(hostId || '')
    const items = []
    let totalBytes = 0
    let transferredBytes = 0
    for (const remotePath of paths) {
      let attrs = null
      try {
        attrs = await this.core.files.stat({ hostId: hostKey, path: String(remotePath) })
      } catch (error) {
        throw isMissingError(error) ? codedError('file-missing') : classifyTransferError(error)
      }
      if (attrs?.dir) throw codedError('file-missing')
      const size = Number(attrs?.size) || 0
      const name = baseNameOf(remotePath)
      // A download has no mtime to trust (SFTP stat carries none), so identity
      // and size are the whole key: `hostId|remotePath`.
      const resumeKey = transferResumeKey(`${hostKey}|${remotePath}`, size)
      const planned = await this.planLocalTarget(dir, name, conflict)
      totalBytes += size
      if (planned.skipped) transferredBytes += size
      items.push({
        sourcePath: remotePath,
        targetPath: planned.targetPath,
        targetDir: planned.targetDir,
        partPath: this.localPartPath(planned.targetDir, planned.targetPath, resumeKey),
        resumeKey,
        name,
        size,
        transferredBytes: 0,
        skipped: planned.skipped,
        committed: false
      })
    }
    return await this.createTask({ op: 'download', hostId, items, totalBytes, transferredBytes })
  }

  /** The frozen snapshot, or null for an unknown/expired id. */
  snapshot(id) {
    this.sweep()
    const record = this.tasks.get(String(id || ''))
    return record ? this.project(record) : null
  }

  /** Every live task, oldest first (the panel's list view). */
  list() {
    this.sweep()
    return [...this.tasks.values()].map((record) => this.project(record))
  }

  /**
   * Cancel a queued or running task. The target path was never opened for
   * writing, so a cancelled task leaves nothing at the target. Its `.part` is
   * deliberately kept: a retry of the same source resumes from those bytes, and
   * `sweep()` removes the part once the terminal record expires. A task that
   * already committed stays committed.
   */
  cancel(id) {
    const record = this.tasks.get(String(id || ''))
    if (!record) return null
    if (!this.settle(record, 'cancelled', { error: codedError('transfer-cancelled') })) {
      return this.project(record)
    }
    record.cancelRequested = true
    try {
      record.controller.abort()
    } catch {
      // nothing to abort
    }
    for (const stream of record.streams) {
      try {
        stream.destroy()
      } catch {
        // already closed
      }
    }
    return this.project(record)
  }

  /**
   * Re-queue the items of a task that ended without committing them (W4c-2).
   *
   * This is a *resume*, not a re-send. Every cloned item keeps the identity the
   * original plan fixed — `sourcePath`, `targetDir`, `targetPath`, `resumeKey`
   * and `partPath` — so the direction functions find the `.part` that is already
   * on the destination (same resume key), append only the missing tail and move
   * it into the *same* target. Nothing is re-planned: a second conflict pass
   * could pick `dsh (1).log` for a retry of `dsh.log`, which is not what the
   * user asked for.
   *
   * The four answers:
   *   * unknown or expired id -> `null`; the route turns that into
   *     `transfer-not-found` (same 404 as `status`/`cancel`);
   *   * `queued`/`running` -> throw `transfer-busy`, because the live task may
   *     still commit its items and a clone would race it for the same `.part`;
   *   * `done` (or nothing left uncommitted) -> the original snapshot and no new
   *     record: a no-op, matching "cancel on a terminal task answers the
   *     snapshot";
   *   * `failed`/`cancelled` with work left -> a new record; a full queue answers
   *     `transfer-busy` through `createTask()`.
   *
   * Only `committed: false` items are cloned, and `files.total` /
   * `progress.totalBytes` describe exactly those: a file that already landed
   * must not be counted (or sent) a second time.
   *
   * A terminal record is listed for ten minutes, so a panel row can be clicked
   * twice. Two retries would fork two new tasks over the *same* deterministic
   * `.part`: the second one finds the part already moved away, re-sends
   * everything from byte 0 and overwrites the target a second time. `retriedTaskId`
   * (an internal field, never in `project()`) makes one click mean one task: as
   * long as the task the first click created is still in the queue, a repeat
   * answers *that* task's snapshot, and only a swept-away link lets a fresh
   * retry through.
   */
  async retry(id) {
    this.sweep()
    const record = this.tasks.get(String(id || ''))
    if (!record) return null
    if (record.state === 'queued' || record.state === 'running') throw retryBusyError('running')
    if (record.state === 'done') return this.project(record)
    // One retry per source record: a second click is answered with the task the
    // first click created instead of forking a twin over the same `.part`. If
    // that task was swept (`sweep()` does not prune the reverse link) the stale
    // id is dropped and the request proceeds as a fresh retry.
    if (record.retriedTaskId) {
      const created = this.tasks.get(record.retriedTaskId)
      if (created) return this.project(created)
      record.retriedTaskId = ''
    }
    const pending = (record.items || []).filter((item) => item?.committed !== true)
    // Every item committed (a later item failed, or the record was cleared):
    // there is nothing to resume, so the original snapshot is the answer.
    if (pending.length === 0) return this.project(record)
    // The spread is the whole point: it carries the planned `.part` name and
    // resume key into the new attempt, and it also carries any field a later
    // plan adds. Only the per-attempt counters are reset.
    const items = pending.map((item) => ({ ...item, transferredBytes: 0, committed: false }))
    const totalBytes = items.reduce((sum, item) => sum + (Number(item.size) || 0), 0)
    try {
      const created = await this.createTask({
        op: record.op,
        hostId: record.hostId,
        items,
        totalBytes,
        transferredBytes: 0
      })
      // Record the link only after the queue accepted the task: a refused retry
      // (full queue) must not leave a dangling id behind. The new record itself
      // starts with an empty link (see `createTask`), so a retry of a retry is a
      // normal retry and never walks a chain back to the original.
      record.retriedTaskId = created.id
      return created
    } catch (error) {
      // The only failure `createTask` can raise here is the `maxTasks` gate;
      // keep the busy code but give it the retry hint (the enqueue wording
      // answers "queue full", which is exactly this case).
      if (String(error?.code) === 'transfer-busy') throw retryBusyError('queue')
      throw error
    }
  }

  /** The promise a route awaits when it wants the final snapshot. */
  whenSettled(id) {
    const record = this.tasks.get(String(id || ''))
    if (!record) return Promise.resolve(null)
    return record.settled.promise.then(() => this.project(record))
  }

  /**
   * Shut the manager down for good.
   *
   * Deliberately synchronous: the plugin's disposer chain (`lib/index.js`) does
   * not await it, so an `async dispose()` would only look safe. That is also why
   * the `.part` cleanup below is a dropped promise (see `dropParts`).
   *
   * Every in-flight task is settled as `cancelled` here. `cancel()` keeps a
   * cancelled part on purpose, because a retry of the same source appends to it,
   * but *this* manager is going away for good and `tasks` is cleared: no record
   * is left that could ever resume those bytes, so they are a pure leftover.
   * A task that already settled (`done`/`failed`) is not touched — `done` moved
   * its part into the target, and `failed` is exactly the state whose part a
   * user-initiated retry is meant to resume.
   *
   * The cleanup is local-only. A download's `.part` lives on this machine
   * (`localPartPath`), an upload's lives on the remote host; disposal often
   * happens *because* the connection is going away, so a remote unlink would
   * only queue work against a dead channel. The remote `.part` is intentionally
   * kept (BACKLOG B-39): the next attempt with the same resume key appends to it.
   */
  dispose() {
    this.disposed = true
    for (const record of this.tasks.values()) {
      if (record.state === 'queued' || record.state === 'running') {
        this.settle(record, 'cancelled', { error: codedError('transfer-cancelled') })
        try {
          record.controller.abort()
        } catch {
          // nothing to abort
        }
        for (const stream of record.streams) {
          try {
            stream.destroy()
          } catch {
            // already closed
          }
        }
        // After the streams are destroyed, so nothing can still be writing the
        // file we are about to unlink. `sweep()` has the same job for terminal
        // records; this is the shutdown half of it (`localOnly`).
        this.dropParts(record, new Set(), { localOnly: true })
      }
      this.clearWatchdogs(record)
    }
    this.tasks.clear()
  }

  // ── queue ──────────────────────────────────────────────────────────────

  async createTask({ op, hostId, items, totalBytes, transferredBytes }) {
    this.sweep()
    // Legacy guard was `!host && !this.remote`; the core seam is always present
    // now, so the equivalent "there is no target to talk to" case is a task with
    // no host id. Same code, so callers see the same failure.
    if (!String(hostId || '').trim()) throw codedError('transfer-source-missing')
    if (this.tasks.size >= this.limits.maxTasks) throw codedError('transfer-busy')
    const id = randomId('transfer')
    let resolveSettled = () => {}
    const settled = new Promise((resolvePromise) => {
      resolveSettled = resolvePromise
    })
    const record = {
      id,
      op,
      // The only target identity the record keeps: the core seam is addressed by
      // id, so a host record would be dead weight (and a second source of truth).
      hostId: String(hostId || ''),
      state: 'queued',
      createdAt: this.iso(),
      createdAtMs: this.now(),
      startedAt: null,
      startedAtMs: 0,
      endedAt: null,
      expireAt: 0,
      files: { total: items.length, done: 0 },
      progress: {
        totalBytes,
        transferredBytes,
        currentFile: ''
      },
      error: { code: '', message: '', hint: '', hintEn: '', retryable: false },
      attempts: 0,
      items,
      // The retry that this record came from (W4c-2, see `retry`). Every record
      // is born with an empty link, so a cloned task never inherits the reverse
      // pointer of the record it was cloned from. Internal: `project()` does not
      // publish it.
      retriedTaskId: '',
      buckets: Array.from({ length: this.limits.rateSlots }, () => ({ slot: -1, bytes: 0 })),
      firstByteSlot: null,
      lastByteMs: this.now(),
      controller: new AbortController(),
      streams: new Set(),
      watchdog: null,
      cancelRequested: false,
      settled: { promise: settled, resolve: resolveSettled }
    }
    this.tasks.set(id, record)
    this.log('info', `[ssh-remote] transfer ${id} queued op=${op} hostId=${record.hostId} files=${items.length} bytes=${totalBytes}`)
    this.pump()
    return this.project(record)
  }

  /** Start every queued task the gates allow. */
  pump() {
    if (this.disposed) return
    let running = 0
    const busyHosts = new Set()
    for (const record of this.tasks.values()) {
      if (record.state !== 'running') continue
      running += 1
      busyHosts.add(record.hostId)
    }
    for (const record of this.tasks.values()) {
      if (record.state !== 'queued') continue
      if (running >= this.limits.global) return
      if (busyHosts.has(record.hostId)) continue
      running += 1
      busyHosts.add(record.hostId)
      void this.runTask(record).catch((error) => {
        // runTask handles its own transfer failures; this only catches the
        // synchronous/arming faults that escape before its try block.
        this.log('warn', `[ssh-remote] transfer ${record.id} failed to start: ${errorText(error)}`)
      })
    }
  }

  async runTask(record) {
    if (record.state !== 'queued') return
    record.state = 'running'
    record.startedAt = this.iso()
    record.startedAtMs = this.now()
    record.lastByteMs = this.now()
    record.attempts += 1
    this.armWatchdogs(record)
    try {
      for (const item of record.items) {
        if (record.cancelRequested) throw codedError('transfer-cancelled')
        record.progress.currentFile = item.name
        // `committed` is the per-item "nothing left to send" marker `retry()`
        // reads (W4c-2). It is set here, at the only point where an item is
        // provably finished — a skip, or a direction function that returned,
        // which happens after its commit *and* its size verify. A failure never
        // reaches these lines, so its item stays cloneable.
        if (item.skipped) {
          item.committed = true
          record.files.done += 1
          continue
        }
        if (record.op === 'upload') await this.uploadItem(record, item)
        else await this.downloadItem(record, item)
        item.committed = true
        record.files.done += 1
        this.emitProgress(record)
      }
      this.settle(record, 'done')
      this.log('info', `[ssh-remote] transfer ${record.id} done files=${record.files.done}/${record.files.total} bytes=${record.progress.transferredBytes}`)
    } catch (error) {
      // A watchdog or `cancel()` already settled the record; its verdict stands.
      if (record.state !== 'running') return
      const mapped = record.cancelRequested ? codedError('transfer-cancelled') : classifyTransferError(error)
      this.settle(record, record.cancelRequested ? 'cancelled' : 'failed', { error: mapped })
      this.log('warn', `[ssh-remote] transfer ${record.id} ${record.state} code=${record.error.code || 'none'} files=${record.files.done}/${record.files.total}`)
    }
  }

  // ── the two directions ─────────────────────────────────────────────────

  /**
   * An upload: probe the planned `.part`, append only the missing tail, verify
   * the whole part and move it over the target. A failed or cancelled attempt
   * leaves the `.part` in place — the next attempt on the same source finds it
   * (same resume key) and continues from its size instead of starting at 0.
   */
  async uploadItem(record, item) {
    // The plan already knows the target directory; slicing it back out of
    // `targetPath` breaks under a `rename` conflict, where the basename
    // differs from `item.name`.
    const partPath = item.partPath
      || this.remotePartPath(item.targetDir, item.targetPath, item.resumeKey)
    item.partPath = partPath
    const resumedFrom = await this.remoteResumeOffset(record, partPath, item.size)
    this.noteResume(record, item, resumedFrom)
    const sink = await this.core.files.openWriteStream({
      hostId: record.hostId,
      path: partPath,
      mode: 0o644,
      // `flags: 'a'` appends a resumed `.part`; the default `'w'` truncates.
      flags: resumedFrom > 0 ? 'a' : 'w'
    })
    record.streams.add(sink.stream)
    try {
      const source = resumedFrom > 0
        ? this.fs.createReadStream(item.sourcePath, { start: resumedFrom })
        : this.fs.createReadStream(item.sourcePath)
      record.streams.add(source)
      await this.pipeCounted(record, source, sink.stream)
    } finally {
      record.streams.delete(sink.stream)
      sink.close()
    }
    this.assertNotCancelled(record)
    // A resumed `.part` is the concatenation that is about to replace the
    // target, so its total is checked *before* the move: a mismatch must leave
    // the old target alone. A fresh upload keeps W4a's post-commit check, which
    // is the state `transfer-verify-failed` promises (the target may already be
    // replaced — docs/errors.md). Either way this is the one verify stat.
    if (resumedFrom > 0) await this.assertRemoteSize(record.hostId, partPath, item.size)
    // Commit only after the byte stream ended: until this line the target
    // path has not been opened at all.
    await this.core.files.moveIntoPlace({ hostId: record.hostId, from: partPath, to: item.targetPath })
    if (resumedFrom <= 0) await this.assertRemoteSize(record.hostId, item.targetPath, item.size)
  }

  async downloadItem(record, item) {
    const partPath = item.partPath
      || this.localPartPath(item.targetDir, item.targetPath, item.resumeKey)
    item.partPath = partPath
    const resumedFrom = await this.localResumeOffset(partPath, item.size)
    this.noteResume(record, item, resumedFrom)
    const read = await this.core.files.openReadStream({
      hostId: record.hostId,
      path: item.sourcePath,
      // `start` is the resume offset: core reads from there instead of byte 0.
      ...(resumedFrom > 0 ? { start: resumedFrom } : {})
    })
    record.streams.add(read.stream)
    const sink = resumedFrom > 0
      ? this.fs.createWriteStream(partPath, { flags: 'a' })
      : this.fs.createWriteStream(partPath)
    record.streams.add(sink)
    try {
      await this.pipeCounted(record, read.stream, sink)
    } finally {
      record.streams.delete(read.stream)
      record.streams.delete(sink)
      read.close()
    }
    this.assertNotCancelled(record)
    // Verify before the rename: a short `.part` must never become the target.
    await this.assertLocalSize(partPath, item.size)
    await this.fs.rename(partPath, item.targetPath)
  }

  /** How many bytes of the remote `.part` are reusable; stale parts are dropped. */
  async remoteResumeOffset(record, partPath, expectedSize) {
    let size = 0
    try {
      const attrs = await this.core.files.stat({ hostId: record.hostId, path: String(partPath) })
      size = Number(attrs?.size) || 0
    } catch (error) {
      if (isMissingError(error)) return 0
      // A `.part` we cannot measure is never trusted: drop it, start over.
      await this.remoteUnlink(record.hostId, partPath)
      return 0
    }
    return await this.resumeOffsetOrStale(size, expectedSize, () =>
      this.remoteUnlink(record.hostId, partPath))
  }

  /** The local half of the same probe. */
  async localResumeOffset(partPath, expectedSize) {
    let size = 0
    try {
      const stats = await this.fs.stat(partPath)
      size = Number(stats?.size) || 0
    } catch (error) {
      if (isMissingError(error)) return 0
      await this.unlinkLocal(partPath)
      return 0
    }
    return await this.resumeOffsetOrStale(size, expectedSize, () => this.unlinkLocal(partPath))
  }

  /**
   * `0 < size < expected` is a resumable tail. Zero is a fresh start (the open
   * truncates it), and a part at or beyond the expected size is stale: a
   * finished part is re-sent rather than trusted, and an over-long one can
   * never pass the size check.
   */
  async resumeOffsetOrStale(size, expectedSize, drop) {
    if (size <= 0) return 0
    if (size >= (Number(expectedSize) || 0)) {
      await drop()
      return 0
    }
    return size
  }

  /**
   * Count bytes that are already on disk before the first new chunk arrives,
   * so a resumed transfer never reports 0% again. Deliberately not fed through
   * `noteBytes`: those bytes were never on the wire, so they must not inflate
   * the rate ring.
   */
  noteResume(record, item, resumedFrom) {
    if (!(resumedFrom > 0)) return
    record.progress.transferredBytes += resumedFrom
    item.transferredBytes = resumedFrom
    this.emitProgress(record)
  }

  /** The size check on the committed (or about-to-be-committed) remote file. */
  async assertRemoteSize(hostId, path, expected) {
    const attrs = await this.core.files.stat({ hostId, path: String(path) })
    if (Number(attrs?.size) !== expected) throw codedError('transfer-verify-failed')
  }

  /** The same check on the local `.part` before its rename. */
  async assertLocalSize(path, expected) {
    const stats = await this.fs.stat(path)
    if (Number(stats?.size) !== expected) throw codedError('transfer-verify-failed')
  }

  /**
   * Count bytes through the pipe; `pipeline` destroys both ends on abort.
   *
   * The destination differs per direction: a download pipes into a local
   * `fs.WriteStream`, an upload into the `stream` of the core write-stream DTO.
   * `pipeline` needs a real writable on that end (`write`/`end`/`emit`/
   * `removeListener`), which is exactly what core's `openWriteStream` wrapper
   * provides. A destination that cannot take bytes is refused here with the same
   * code and wording core uses for a target with no stream channel at all,
   * instead of letting Node surface a bare `dest.emit is not a function` from
   * inside `pipeline`.
   */
  async pipeCounted(record, source, sink) {
    if (typeof sink?.write !== 'function' || typeof sink?.end !== 'function') {
      throw codedError('file-missing', '这个通道不支持流式写入')
    }
    const counter = new Transform()
    // The counter needs the live manager (clock + buckets), so it is bound per
    // pipe instead of at construction: this `_transform` below is the only
    // counting implementation, because a constructor-time transform has no
    // manager to reach.
    counter._transform = (chunk, _encoding, callback) => {
      const size = Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk))
      record.progress.transferredBytes += size
      this.noteBytes(record, size)
      callback(null, chunk)
    }
    await pipeline(source, counter, sink, { signal: record.controller.signal })
  }

  // ── progress ───────────────────────────────────────────────────────────

  /** O(1) progress bookkeeping: one counter plus one 1s slot in a ring. */
  noteBytes(record, bytes) {
    const size = Number(bytes) || 0
    if (size <= 0) return
    const slotMs = Math.max(1, Number(this.limits.rateSlotMs) || 1000)
    const slot = Math.floor(this.now() / slotMs)
    if (record.firstByteSlot == null) record.firstByteSlot = slot
    const bucket = record.buckets[((slot % record.buckets.length) + record.buckets.length) % record.buckets.length]
    if (bucket.slot === slot) bucket.bytes += size
    else {
      bucket.slot = slot
      bucket.bytes = size
    }
    record.lastByteMs = this.now()
    this.emitProgress(record)
  }

  /** Bytes per second over the sliding window (never negative, never NaN). */
  bytesPerSec(record) {
    const slotMs = Math.max(1, Number(this.limits.rateSlotMs) || 1000)
    const slots = record.buckets.length
    const slot = Math.floor(this.now() / slotMs)
    let sum = 0
    for (const bucket of record.buckets) {
      if (bucket.slot < 0) continue
      if (slot - bucket.slot >= slots) continue
      sum += bucket.bytes
    }
    const from = record.firstByteSlot == null ? slot : Math.max(record.firstByteSlot, slot - slots + 1)
    const span = Math.max(1, slot - from + 1)
    return Math.round(sum / ((span * slotMs) / 1000))
  }

  /** Seconds left, or null while the total or the rate is still unknown. */
  etaSec(record) {
    const rate = this.bytesPerSec(record)
    const total = Number(record.progress.totalBytes) || 0
    if (total <= 0 || rate <= 0) return null
    const left = total - (Number(record.progress.transferredBytes) || 0)
    if (left <= 0) return 0
    return Math.round(left / rate)
  }

  emitProgress(record) {
    if (record.state !== 'running') return
    try {
      this.onProgress(this.project(record))
    } catch {
      // a listener must never break the transfer
    }
  }

  // ── watchdogs ──────────────────────────────────────────────────────────

  armWatchdogs(record) {
    const idleMs = Number(this.limits.idleTimeoutMs) || 0
    const totalMs = Number(this.limits.totalTimeoutMs) || 0
    if (idleMs <= 0 && totalMs <= 0) return
    const tick = Math.max(15, Math.min(1000, Math.floor((idleMs || 1000) / 4) || 15))
    record.watchdog = setInterval(() => {
      if (record.state !== 'running') {
        this.clearWatchdogs(record)
        return
      }
      const now = this.now()
      if (idleMs > 0 && now - record.lastByteMs >= idleMs) {
        this.failByWatchdog(record, 'transfer-connection-lost')
        return
      }
      if (totalMs > 0 && record.startedAtMs > 0 && now - record.startedAtMs >= totalMs) {
        this.failByWatchdog(record, 'transfer-connection-lost')
      }
    }, tick)
    if (typeof record.watchdog.unref === 'function') record.watchdog.unref()
  }

  /** A wedged channel: the transfer itself is gone, so fail with the evidence. */
  failByWatchdog(record, code) {
    if (!this.settle(record, 'failed', { error: codedError(code) })) return
    record.cancelRequested = true
    try {
      record.controller.abort()
    } catch {
      // nothing to abort
    }
    for (const stream of record.streams) {
      try {
        stream.destroy()
      } catch {
        // already closed
      }
    }
    this.log('warn', `[ssh-remote] transfer ${record.id} failed code=${code}`)
  }

  clearWatchdogs(record) {
    if (record.watchdog) clearInterval(record.watchdog)
    record.watchdog = null
  }

  // ── settling + snapshots ───────────────────────────────────────────────

  assertNotCancelled(record) {
    if (record.cancelRequested || record.state !== 'running') throw codedError('transfer-cancelled')
  }

  settle(record, state, { error } = {}) {
    if (record.state === 'done' || record.state === 'failed' || record.state === 'cancelled') return false
    record.state = state
    record.endedAt = this.iso()
    record.expireAt = this.now() + (Number(this.limits.terminalRetentionMs) || 0)
    this.clearWatchdogs(record)
    if (error) record.error = failureOf(error)
    if (state !== 'done') record.progress.currentFile = ''
    this.emitProgress(record)
    try {
      record.settled.resolve()
    } catch {
      // already resolved
    }
    this.pump()
    return true
  }

  /**
   * Drop terminal records once their retention window passed, and with each of
   * them the `.part` files they left behind. A part that a live task still owns
   * is spared: the same source retried after a failure reuses exactly that path,
   * and the old record must not pull it out from under the newer task. Cleanup
   * is best effort and never blocks or throws (a part may be gone already).
   */
  sweep() {
    const retention = Number(this.limits.terminalRetentionMs) || 0
    const now = this.now()
    const liveParts = new Set()
    for (const record of this.tasks.values()) {
      if (this.isTerminal(record)) continue
      for (const item of record.items || []) {
        if (item?.partPath) liveParts.add(item.partPath)
      }
    }
    for (const [id, record] of this.tasks) {
      if (!this.isTerminal(record)) continue
      if (retention > 0 && record.expireAt > now) continue
      this.tasks.delete(id)
      this.dropParts(record, liveParts)
    }
  }

  isTerminal(record) {
    return record.state === 'done' || record.state === 'failed' || record.state === 'cancelled'
  }

  /**
   * Best-effort removal of the `.part` files a record named.
   *
   * Shared by `sweep()` (terminal records that outlived their retention) and
   * `dispose()` (a record cancelled by the shutdown). `liveParts` protects a part
   * that a still-live task owns; `localOnly` is what `dispose()` passes, because
   * a shutdown may be the moment the connection dies and must never touch the
   * remote side (see `dispose`).
   */
  dropParts(record, liveParts = new Set(), { localOnly = false } = {}) {
    // A committed transfer renamed its part away, so there is nothing to delete.
    if (record.state === 'done') return
    for (const item of record.items || []) {
      const partPath = String(item?.partPath || '')
      if (!partPath || liveParts.has(partPath)) continue
      // The defensive guard: only a real `.part` temp file may be unlinked here.
      // `partPath` is re-checked rather than trusted, so a record whose path lost
      // its marker (a later plan change, a hand-edited clone) can never make this
      // delete the user's committed file or any other path.
      if (!TRANSFER_PART_RE.test(partPath)) continue
      // Direction is `record.op`, the same field `runTask` branches on (see
      // `createTask`). An unknown direction is skipped on purpose: the path could
      // be a remote one, and guessing wrong deletes somebody else's real file.
      if (record.op === 'upload') {
        if (localOnly) continue
        void Promise.resolve(this.remoteUnlink(record.hostId, partPath)).catch(() => {})
      } else if (record.op === 'download') {
        if (localOnly) {
          // `dispose()`: the promise is dropped (a synchronous shutdown cannot
          // await), so it carries a `.catch` — a `.part` that refuses to go must
          // not become the unhandled rejection that takes the host down.
          void this.unlinkLocal(partPath).catch((error) => {
            this.log('warn', `[ssh-remote] transfer ${record.id} .part cleanup failed: ${errorText(error)}`)
          })
        } else {
          // `sweep()`: `unlinkLocal` swallows its own fs error, so this dropped
          // promise cannot reject; the fire-and-forget gate whitelists this exact
          // statement for that reason (scripts/check-fire-and-forget.mjs).
          void this.unlinkLocal(partPath)
        }
      }
    }
  }

  /** The frozen W4a snapshot. Field set is a contract; do not reorder-by-accident. */
  project(record) {
    return {
      id: record.id,
      op: record.op,
      hostId: record.hostId,
      state: record.state,
      createdAt: record.createdAt,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      files: {
        total: record.files.total,
        done: record.files.done
      },
      progress: {
        totalBytes: record.progress.totalBytes,
        transferredBytes: record.progress.transferredBytes,
        bytesPerSec: this.bytesPerSec(record),
        etaSec: this.etaSec(record),
        filesDone: record.files.done,
        filesTotal: record.files.total,
        currentFile: record.progress.currentFile || ''
      },
      error: {
        code: record.error.code || '',
        message: record.error.message || '',
        hint: record.error.hint || '',
        hintEn: record.error.hintEn || '',
        retryable: record.error.retryable === true
      },
      attempts: record.attempts
    }
  }

  // ── planning helpers ───────────────────────────────────────────────────

  async planRemoteTarget(hostId, dir, name, conflict, size) {
    const strategy = normalizeConflict(conflict)
    const first = joinRemotePath(dir, name)
    if (strategy === 'overwrite') return { targetPath: first, targetDir: dir, skipped: false }
    let exists = false
    try {
      exists = await this.remoteExists(hostId, first)
    } catch (error) {
      throw classifyTransferError(error)
    }
    if (!exists) return { targetPath: first, targetDir: dir, skipped: false }
    if (strategy === 'skip') return { targetPath: first, targetDir: dir, skipped: true }
    for (let index = 1; index <= 99; index += 1) {
      const candidate = joinRemotePath(dir, suffixedName(name, index))
      // eslint-disable-next-line no-await-in-loop
      const taken = await this.remoteExists(hostId, candidate).catch(() => true)
      if (!taken) return { targetPath: candidate, targetDir: dir, skipped: false }
    }
    // 99 same-named files in one folder: overwriting is the only honest answer
    // left, and `size` is unused here on purpose (kept for the W4c resume plan).
    void size
    return { targetPath: first, targetDir: dir, skipped: false }
  }

  /**
   * The `exists()` replacement: core has no such method (§18.2), so it is
   * `stat` plus the "missing" read. A `file-missing` code means "not there";
   * anything else (a dropped channel, a permission problem) must stay an error,
   * because answering `false` would plan an `overwrite` onto a path we could not
   * even look at.
   */
  async remoteExists(hostId, remotePath) {
    try {
      await this.core.files.stat({ hostId, path: String(remotePath) })
      return true
    } catch (error) {
      if (isMissingError(error)) return false
      throw error
    }
  }

  /** Best-effort remote unlink; a `.part` that refuses to go must not fail a task. */
  async remoteUnlink(hostId, remotePath) {
    try {
      await this.core.files.unlink({ hostId, path: String(remotePath) })
    } catch {
      // best effort: core's `unlink` already swallows "not there", and this
      // catch covers the remaining transport/permission cases (legacy did the
      // same, because a leftover `.part` never blocks the next attempt).
    }
  }

  async planLocalTarget(dir, name, conflict) {
    const strategy = normalizeConflict(conflict)
    const first = this.localJoin(dir, name)
    if (strategy === 'overwrite') return { targetPath: first, targetDir: dir, skipped: false }
    const exists = await this.fs.stat(first).then(() => true).catch(() => false)
    if (!exists) return { targetPath: first, targetDir: dir, skipped: false }
    if (strategy === 'skip') return { targetPath: first, targetDir: dir, skipped: true }
    for (let index = 1; index <= 99; index += 1) {
      const candidate = this.localJoin(dir, suffixedName(name, index))
      // eslint-disable-next-line no-await-in-loop
      const taken = await this.fs.stat(candidate).then(() => true).catch(() => false)
      if (!taken) return { targetPath: candidate, targetDir: dir, skipped: false }
    }
    return { targetPath: first, targetDir: dir, skipped: false }
  }

  localJoin(dir, name) {
    const base = String(dir ?? '').replace(/[\\/]+$/u, '')
    const separator = /\\/u.test(base) || /^[A-Za-z]:$/u.test(base) ? '\\' : '/'
    return `${base}${separator}${name}`
  }

  /**
   * The `.part` sibling of a target, named after the target *and* the resume
   * key so two attempts at the same source share it. The directory comes from
   * the plan (`item.targetDir`), never from slicing `targetPath`: a `rename`
   * conflict gives the target a different basename (`report (1).txt`), and
   * deriving the directory from that name silently wrote the temp file into a
   * sibling folder that does not exist.
   */
  remotePartPath(targetDir, targetPath, resumeKey) {
    return joinRemotePath(targetDir, `${baseNameOf(targetPath)}${TRANSFER_PART_TAG}${resumeKey}`)
  }

  localPartPath(targetDir, targetPath, resumeKey) {
    return this.localJoin(targetDir, `${baseNameOf(targetPath)}${TRANSFER_PART_TAG}${resumeKey}`)
  }

  async unlinkLocal(path) {
    if (!path) return
    try {
      await this.fs.unlink(path)
    } catch {
      // best effort: the `.part` may never have been created
    }
  }

  iso() {
    return new Date(this.now()).toISOString()
  }
}

function asPathList(value) {
  if (Array.isArray(value)) return value.map((row) => String(row ?? '').trim()).filter(Boolean)
  const single = String(value ?? '').trim()
  return single ? [single] : []
}

function normalizeConflict(value) {
  const text = String(value ?? '').trim()
  return TRANSFER_CONFLICTS.includes(text) ? text : 'rename'
}
