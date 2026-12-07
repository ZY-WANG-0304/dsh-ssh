// 0.6.0 W4a — transfer jobs (analysis/0.6.0-sftp-design.md §2.1–§2.8).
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
//      Host stats it, streams it through SFTP and commits with an atomic move.
//
// Every outside dependency is a constructor argument — `ssh`/`targets` (the
// real remote), `remote` (an SFTP-shaped seam), `fs`, `now` — so the unit tests
// drive in-memory streams and a fake clock without a real machine.

import { createHash } from 'node:crypto'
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
import { ERROR_CATALOG } from './errors.js'
// 0.6.0 W1：传输也走共享 SFTP 通道 + 流水线读写（PERF-02/PERF-01）。
import {
  SFTP_CHUNK_BYTES,
  SFTP_WINDOW,
  acquireSftp,
  closeSftpSession,
  createSftpReadStream,
  createSftpWriteStream,
  withSftp
} from './sftp-io.js'
import { isTransientTransportError } from './ssh/helpers.js'
import { errorText, joinRemote, randomId } from './util.js'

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

/**
 * PERF-04：上传提交阶段一次 `mv -f` 批最多带多少个文件。文件已完整写进
 * `.part` 并校验过大小，批量只是把「一条 shell 往返」摊到多个文件上；
 * 批量失败会回退逐文件提交，所以正确性不依赖这个数字。
 */
export const UPLOAD_COMMIT_BATCH = 32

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
 * The real remote seam: SFTP through the shared pool for bytes and `stat`, and
 * the target's shell for the atomic move (SFTP `rename` is not available on
 * every Win32-OpenSSH build, and `mv -f`/`Move-Item -Force` is what
 * `lib/editor.js` already uses for the same commit).
 *
 * 0.6.0 W1（PERF-02/PERF-04）：stat/读/写都复用连接池里这台设备的一条共享
 * SFTP 通道；批量规划时用一次 shell 探测代替每文件一次 `exists`。
 */
export function createSshRemote({ ssh, targets } = {}) {
  const platformByHost = new Map()
  // 这个 remote 用过的连接：dispose() 时只回收自己引用过的共享通道。
  const usedClients = new Set()

  const sftpCall = (target, method, ...args) =>
    new Promise((resolvePromise, reject) => {
      target[method](...args, (error, value) => {
        if (error) reject(error)
        else resolvePromise(value)
      })
    })
  const destroyQuietly = (stream) => {
    try {
      stream?.destroy?.()
    } catch {
      // stream already closed
    }
  }

  const track = (lease) => {
    if (lease?.client) usedClients.add(lease.client)
    return lease
  }

  const remote = {
    async stat(host, remotePath) {
      return await withSftp(ssh, host, async (sftp, client) => {
        if (client) usedClients.add(client)
        const attrs = await sftpCall(sftp, 'stat', String(remotePath))
        const size = Number(attrs?.size)
        return {
          size: Number.isFinite(size) ? size : 0,
          dir: attrs?.isDirectory?.() === true,
          mode: Number(attrs?.mode) || 0
        }
      })
    },

    async exists(host, remotePath) {
      try {
        await remote.stat(host, remotePath)
        return true
      } catch (error) {
        if (isMissingError(error)) return false
        throw error
      }
    },

    async openRead(host, remotePath, { start = 0 } = {}) {
      const lease = track(await acquireSftp(ssh, host))
      try {
        const offset = Number(start) > 0 ? Number(start) : 0
        // `start` is the resume offset: SFTP reads from there instead of byte 0.
        // 真实 ssh2 用窗口流式预取（PERF-01），fake 通道退回 ssh2 原语。
        const stream = createSftpReadStream(lease.sftp, String(remotePath), { start: offset, window: SFTP_WINDOW, chunkBytes: SFTP_CHUNK_BYTES })
          || (offset > 0
            ? lease.sftp.createReadStream(String(remotePath), { start: offset })
            : lease.sftp.createReadStream(String(remotePath)))
        let released = false
        const release = () => {
          if (released) return
          released = true
          lease.release()
        }
        const close = () => {
          destroyQuietly(stream)
          release()
        }
        stream.once('close', release)
        stream.once('error', release)
        return { stream, close }
      } catch (error) {
        lease.release()
        throw error
      }
    },

    async openWrite(host, remotePath, { mode = 0o644, flags = 'w' } = {}) {
      const lease = track(await acquireSftp(ssh, host))
      try {
        // `flags: 'a'` appends a resumed `.part`; the default `'w'` truncates。
        const stream = createSftpWriteStream(lease.sftp, String(remotePath), { mode, flags })
          || lease.sftp.createWriteStream(String(remotePath), { mode, flags })
        let released = false
        const release = () => {
          if (released) return
          released = true
          lease.release()
        }
        const close = () => {
          destroyQuietly(stream)
          release()
        }
        stream.once('close', release)
        stream.once('error', release)
        return { stream, close }
      } catch (error) {
        lease.release()
        throw error
      }
    },

    async moveIntoPlace(host, from, to) {
      const platform = await remote.platform(host)
      const command = platform === 'windows'
        ? `powershell -NoProfile -NonInteractive -Command "Move-Item -Force -LiteralPath ${psQuote(from)} -Destination ${psQuote(to)}"`
        : `mv -f ${posixQuote(from)} ${posixQuote(to)}`
      const result = await targets.exec(host, command, { timeoutMs: 20000 })
      if (result?.code !== 0) {
        const detail = String(result?.stderr || result?.stdout || '').trim()
        throw new Error(detail || `远端文件替换失败（exit ${result?.code ?? '?'}）`)
      }
    },

    /**
     * PERF-04：一次 exec 提交多条 `mv -f`。每条命令自己打印 Y/N，输出长度和
     * 字符集就是完整性校验；只有 POSIX 目标可批量（Windows 的 PowerShell 逐条
     * 提交更稳妥）。返回 `Map<from, boolean>`；返回 null 表示不可批量/不可信，
     * 调用方退回逐文件 `moveIntoPlace`。
     */
    async moveIntoPlaceMany(host, pairs) {
      const list = (Array.isArray(pairs) ? pairs : [])
        .map((pair) => ({ from: String(pair?.from ?? ''), to: String(pair?.to ?? '') }))
        .filter((pair) => pair.from && pair.to)
      if (list.length === 0) return new Map()
      if (typeof targets?.exec !== 'function') return null
      let platform = 'posix'
      try {
        platform = await remote.platform(host)
      } catch {
        return null
      }
      if (platform !== 'posix') return null
      const answers = new Map()
      const chunkSize = UPLOAD_COMMIT_BATCH
      for (let start = 0; start < list.length; start += chunkSize) {
        const chunk = list.slice(start, start + chunkSize)
        const script = chunk
          .map(({ from, to }) => `if mv -f ${posixQuote(from)} ${posixQuote(to)} 2>/dev/null; then printf Y; else printf N; fi`)
          .join('; ')
        let result = null
        try {
          result = await targets.exec(host, script, { timeoutMs: 20000 + chunk.length * 1000 })
        } catch {
          return null
        }
        const out = String(result?.stdout || '')
        if (!result || result.code !== 0 || out.length !== chunk.length || /[^YN]/u.test(out)) return null
        for (let index = 0; index < chunk.length; index += 1) {
          answers.set(chunk[index].from, out[index] === 'Y')
        }
      }
      return answers
    },

    async unlink(host, remotePath) {
      try {
        await withSftp(ssh, host, async (sftp, client) => {
          if (client) usedClients.add(client)
          await sftpCall(sftp, 'unlink', String(remotePath))
        })
      } catch {
        // best effort: a leftover `.part` never blocks the next attempt
      }
    },

    /**
     * PERF-04: one shell round-trip for the whole batch instead of one SFTP
     * `stat` per file. Returns `Map<remotePath, boolean>` on a POSIX target and
     * `null` whenever batching cannot be trusted (Windows target, no `exec`
     * seam, odd output) — the caller then falls back to per-file `exists`, so
     * correctness never depends on this optimisation.
     */
    async existsMany(host, remotePaths) {
      const paths = (Array.isArray(remotePaths) ? remotePaths : []).map((row) => String(row))
      if (paths.length < 2 || typeof targets?.exec !== 'function') return null
      let platform = 'posix'
      try {
        platform = await remote.platform(host)
      } catch {
        return null
      }
      if (platform !== 'posix') return null
      const answers = new Map()
      const chunkSize = 64
      for (let start = 0; start < paths.length; start += chunkSize) {
        const chunk = paths.slice(start, start + chunkSize)
        // `printf Y/N` per path: the output length is the integrity check.
        const script = chunk
          .map((path) => `if [ -e ${posixQuote(path)} ]; then printf Y; else printf N; fi`)
          .join('; ')
        let result = null
        try {
          result = await targets.exec(host, script, { timeoutMs: 15000 })
        } catch {
          return null
        }
        const out = String(result?.stdout || '')
        if (!result || result.code !== 0 || out.length !== chunk.length || /[^YN]/u.test(out)) return null
        for (let index = 0; index < chunk.length; index += 1) answers.set(chunk[index], out[index] === 'Y')
      }
      return answers
    },

    async platform(host) {
      const key = String(host?.id || host?.host || '') || 'host'
      if (platformByHost.has(key)) return platformByHost.get(key)
      let platform = 'posix'
      try {
        const uname = await targets.exec(host, 'uname -s', { timeoutMs: 5000 })
        if (/mingw|msys|windows|cygwin/iu.test(String(uname?.stdout || ''))) platform = 'windows'
      } catch {
        // keep posix: `mv -f` exists on every real POSIX target
      }
      platformByHost.set(key, platform)
      return platform
    },

    /** Release every shared SFTP session this seam opened. */
    async dispose() {
      for (const client of usedClients) closeSftpSession(client)
      usedClients.clear()
      platformByHost.clear()
    }
  }

  return remote
}

function posixQuote(value) {
  return `'${String(value).replace(/'/gu, `'\\''`)}'`
}

function psQuote(value) {
  return `'${String(value).replace(/'/gu, "''")}'`
}

/**
 * In-memory transfer queue plus the two directions of streaming.
 *
 * Injectable seams (all optional): `remote` (see `createSshRemote`), `fs`
 * (`createReadStream`/`createWriteStream`/`mkdir`/`rename`/`stat`/`unlink`),
 * `now`, `limits`, `log`, `onProgress`. The plugin passes only
 * `{ ssh, targets, log }`.
 */
export class TransferManager {
  constructor({ ssh, targets, remote, fs, now, limits, log, onProgress } = {}) {
    this.ssh = ssh || targets?.ssh || null
    this.targets = targets || null
    this.remote = remote || createSshRemote({ ssh: this.ssh, targets: this.targets })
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
  async enqueueUpload({ host, hostId, localPaths, remoteDir, conflict = 'rename' } = {}) {
    const paths = asPathList(localPaths)
    if (paths.length === 0) throw codedError('transfer-source-missing')
    const dir = String(remoteDir ?? '').trim()
    if (!dir) throw codedError('transfer-source-missing')
    const items = []
    let totalBytes = 0
    let transferredBytes = 0
    // PERF-04：先把整批「目标是否已存在」用一个 shell 往返问出来（POSIX 且同名
    // 互不重复时）。拿不到答案就退回逐文件 exists，规划语义完全不变。
    const preflight = await this.preflightRemoteTargets(host, dir, paths.map((row) => baseNameOf(row)), conflict)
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
      const planned = await this.planRemoteTarget(host, dir, name, conflict, size, preflight?.get(name))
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
    return await this.createTask({ op: 'upload', host, hostId, items, totalBytes, transferredBytes })
  }

  /**
   * Plan and enqueue a download: the remote files are stat'ed here (so a typo
   * fails at the request instead of mid-queue) and committed into `localDir`.
   */
  async enqueueDownload({ host, hostId, remotePaths, localDir, conflict = 'rename' } = {}) {
    const paths = asPathList(remotePaths)
    if (paths.length === 0) throw codedError('file-missing')
    const dir = String(localDir ?? '').trim()
    if (!dir) throw codedError('file-missing')
    await this.fs.mkdir(dir, { recursive: true }).catch(() => {})
    const hostKey = String(hostId || host?.id || '')
    const items = []
    let totalBytes = 0
    let transferredBytes = 0
    for (const remotePath of paths) {
      let attrs = null
      try {
        attrs = await this.remote.stat(host, remotePath)
      } catch (error) {
        throw isMissingError(error) ? codedError('file-missing') : classifyTransferError(error)
      }
      if (attrs?.dir) throw codedError('file-missing')
      const size = Number(attrs?.size) || 0
      const name = baseNameOf(remotePath)
      // A download has no mtime to trust (SFTP stat carries none), so identity
      // and size are the whole key: `host.id|remotePath`.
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
    return await this.createTask({ op: 'download', host, hostId, items, totalBytes, transferredBytes })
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
        host: record.host,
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
    // 共享 SFTP 通道属于连接池；这里只释放本 manager 自己引用过的会话。
    void Promise.resolve(this.remote?.dispose?.()).catch(() => {})
  }

  // ── queue ──────────────────────────────────────────────────────────────

  async createTask({ op, host, hostId, items, totalBytes, transferredBytes }) {
    this.sweep()
    if (!host && !this.remote) throw codedError('transfer-source-missing')
    if (this.tasks.size >= this.limits.maxTasks) throw codedError('transfer-busy')
    const id = randomId('transfer')
    let resolveSettled = () => {}
    const settled = new Promise((resolvePromise) => {
      resolveSettled = resolvePromise
    })
    const record = {
      id,
      op,
      hostId: String(hostId || host?.id || ''),
      host,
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
    // PERF-04：远端 seam 支持批量改名时，把「全部上传成功后的提交」攒成一批
    // （最多 UPLOAD_COMMIT_BATCH 个文件一条 exec）。规划、写字节、大小校验、
    // 断点续传、进度回调都保持原语义；批量提交失败会回退逐文件。
    // 少于 2 个文件不值得攒批，继续走旧的逐文件提交路径。规划阶段的覆盖/重名/
    // 不确定分支仍在 preflightRemoteTargets 里保持旧路径（existsMany 返回 null）。
    const uploadCount = record.items.filter((item) => !item.skipped).length
    const batching = record.op === 'upload' && uploadCount >= 2 && typeof this.remote?.moveIntoPlaceMany === 'function'
    const staged = []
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
        if (batching) {
          await this.stageUploadItem(record, item)
          staged.push(item)
          if (staged.length >= UPLOAD_COMMIT_BATCH) await this.commitStagedUploads(record, staged.splice(0))
          continue
        }
        if (record.op === 'upload') await this.uploadItem(record, item)
        else await this.downloadItem(record, item)
        item.committed = true
        record.files.done += 1
        this.emitProgress(record)
      }
      if (staged.length > 0) await this.commitStagedUploads(record, staged.splice(0))
      this.settle(record, 'done')
      this.log('info', `[ssh-remote] transfer ${record.id} done files=${record.files.done}/${record.files.total} bytes=${record.progress.transferredBytes}`)
    } catch (error) {
      // 失败/取消前已经完整上传并校验通过的文件仍应落位：旧实现里它们早就
      // 逐个提交过了，攒批不能改变「已完成文件留在目标路径」的语义。
      // dispose 明确不做远端工作（见 dispose 注释），所以关闭路径只保留 .part。
      if (staged.length > 0 && !this.disposed) {
        try {
          await this.commitStagedUploads(record, staged.splice(0))
        } catch (commitError) {
          this.log('warn', `[ssh-remote] transfer ${record.id} pending commit failed: ${errorText(commitError)}`)
        }
      }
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
    const sink = await this.remote.openWrite(record.host, partPath, {
      mode: 0o644,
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
    if (resumedFrom > 0) await this.assertRemoteSize(record.host, partPath, item.size)
    // Commit only after the byte stream ended: until this line the target
    // path has not been opened at all.
    await this.remote.moveIntoPlace(record.host, partPath, item.targetPath)
    if (resumedFrom <= 0) await this.assertRemoteSize(record.host, item.targetPath, item.size)
  }

  /**
   * PERF-04 的第一阶段（仅批量提交模式）：把字节写进 `.part`，续传时按旧规则
   * 在改名 *之前* 校验拼接后的大小；改名不由这里做，交给
   * `commitStagedUploads()` 攒批发一条 exec。
   */
  async stageUploadItem(record, item) {
    const partPath = item.partPath
      || this.remotePartPath(item.targetDir, item.targetPath, item.resumeKey)
    item.partPath = partPath
    const resumedFrom = await this.remoteResumeOffset(record, partPath, item.size)
    this.noteResume(record, item, resumedFrom)
    const sink = await this.remote.openWrite(record.host, partPath, {
      mode: 0o644,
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
    // target, so its total is checked *before* the move.
    if (resumedFrom > 0) await this.assertRemoteSize(record.host, partPath, item.size)
    item.resumedFrom = resumedFrom
    return item
  }

  /**
   * PERF-04 的第二阶段：把一批已完成写入的 `.part` 改名到目标。
   *
   * 先尝试一次 `moveIntoPlaceMany`；返回 null/抛错就退回逐文件
   * `moveIntoPlace`（每个文件自己的错误细节因此不会丢）。提交后新上传仍按
   * W4a 的语义校验目标大小，续传则已在 stage 阶段校验过。
   */
  async commitStagedUploads(record, items) {
    if (!items || items.length === 0) return
    let answers = null
    try {
      answers = await this.remote.moveIntoPlaceMany(
        record.host,
        items.map((item) => ({ from: item.partPath, to: item.targetPath }))
      )
    } catch {
      answers = null
    }
    const committed = []
    const pending = []
    if (answers && typeof answers.get === 'function') {
      for (const item of items) {
        if (answers.get(item.partPath) === true) committed.push(item)
        else pending.push(item)
      }
    } else {
      pending.push(...items)
    }
    const failures = []
    for (const item of pending) {
      try {
        await this.moveStagedItem(record, item)
        committed.push(item)
      } catch (error) {
        failures.push({ item, error })
      }
    }
    // Two passes: verify every moved file before failing the batch, so a single
    // bad size cannot leave later files' `committed` flag unset (they already
    // landed and a retry should not re-send them).
    for (const item of committed) {
      try {
        if (!(Number(item.resumedFrom) > 0)) {
          await this.assertRemoteSize(record.host, item.targetPath, item.size)
        }
        item.committed = true
        record.files.done += 1
      } catch (error) {
        failures.push({ item, error })
      }
    }
    this.emitProgress(record)
    if (failures.length > 0) {
      for (const extra of failures.slice(1)) {
        this.log('warn', `[ssh-remote] transfer ${record.id} commit failed for ${extra.item.name}: ${errorText(extra.error)}`)
      }
      throw failures[0].error
    }
  }

  /** 逐文件提交；批量 exec 中途报错时容忍「其实已经搬走」的那一个。 */
  async moveStagedItem(record, item) {
    try {
      await this.remote.moveIntoPlace(record.host, item.partPath, item.targetPath)
      return
    } catch (error) {
      const landed = await this.stagedAlreadyLanded(record.host, item).catch(() => false)
      if (landed) return
      throw error
    }
  }

  /** 源 `.part` 已消失且目标大小正确：批量脚本的 mv 已经生效，只是回包坏了。 */
  async stagedAlreadyLanded(host, item) {
    const partGone = await this.remote.stat(host, item.partPath)
      .then(() => false, (error) => isMissingError(error))
    if (!partGone) return false
    const target = await this.remote.stat(host, item.targetPath).catch(() => null)
    return Number(target?.size) === Number(item.size)
  }

  async downloadItem(record, item) {
    const partPath = item.partPath
      || this.localPartPath(item.targetDir, item.targetPath, item.resumeKey)
    item.partPath = partPath
    const resumedFrom = await this.localResumeOffset(partPath, item.size)
    this.noteResume(record, item, resumedFrom)
    const read = resumedFrom > 0
      ? await this.remote.openRead(record.host, item.sourcePath, { start: resumedFrom })
      : await this.remote.openRead(record.host, item.sourcePath)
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
      const attrs = await this.remote.stat(record.host, partPath)
      size = Number(attrs?.size) || 0
    } catch (error) {
      if (isMissingError(error)) return 0
      // A `.part` we cannot measure is never trusted: drop it, start over.
      await this.remote.unlink(record.host, partPath)
      return 0
    }
    return await this.resumeOffsetOrStale(size, expectedSize, () =>
      this.remote.unlink(record.host, partPath))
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
  async assertRemoteSize(host, path, expected) {
    const attrs = await this.remote.stat(host, path)
    if (Number(attrs?.size) !== expected) throw codedError('transfer-verify-failed')
  }

  /** The same check on the local `.part` before its rename. */
  async assertLocalSize(path, expected) {
    const stats = await this.fs.stat(path)
    if (Number(stats?.size) !== expected) throw codedError('transfer-verify-failed')
  }

  /** Count bytes through the pipe; `pipeline` destroys both ends on abort. */
  async pipeCounted(record, source, sink) {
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
        void Promise.resolve(this.remote.unlink(record.host, partPath)).catch(() => {})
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

  /**
   * PERF-04 batch preflight: which of these first-choice targets already exist?
   *
   * Returns `Map<basename, boolean>` or `null` when batching is not worth it /
   * not trustworthy. Only `rename`/`skip` need the answer (`overwrite` never
   * looks), and duplicate basenames are skipped: one map slot cannot describe
   * two files that the planner would have to probe separately anyway.
   */
  async preflightRemoteTargets(host, dir, names, conflict) {
    if (normalizeConflict(conflict) === 'overwrite') return null
    if (names.length < 2 || typeof this.remote?.existsMany !== 'function') return null
    if (new Set(names).size !== names.length) return null
    const wanted = new Map(names.map((name) => [joinRemotePath(dir, name), name]))
    let answers = null
    try {
      answers = await this.remote.existsMany(host, [...wanted.keys()])
    } catch {
      return null
    }
    if (!answers || typeof answers.get !== 'function') return null
    const byName = new Map()
    for (const [path, name] of wanted) {
      const found = answers.get(path)
      // A batch that did not answer for one path is not a batch answer at all.
      if (typeof found !== 'boolean') return null
      byName.set(name, found)
    }
    return byName
  }

  async planRemoteTarget(host, dir, name, conflict, size, knownExists) {
    const strategy = normalizeConflict(conflict)
    const first = joinRemotePath(dir, name)
    if (strategy === 'overwrite') return { targetPath: first, targetDir: dir, skipped: false }
    let exists = knownExists
    if (typeof exists !== 'boolean') {
      exists = false
      try {
        exists = await this.remote.exists(host, first)
      } catch (error) {
        throw classifyTransferError(error)
      }
    }
    if (!exists) return { targetPath: first, targetDir: dir, skipped: false }
    if (strategy === 'skip') return { targetPath: first, targetDir: dir, skipped: true }
    for (let index = 1; index <= 99; index += 1) {
      const candidate = joinRemotePath(dir, suffixedName(name, index))
      // eslint-disable-next-line no-await-in-loop
      const taken = await this.remote.exists(host, candidate).catch(() => true)
      if (!taken) return { targetPath: candidate, targetDir: dir, skipped: false }
    }
    // 99 same-named files in one folder: overwriting is the only honest answer
    // left, and `size` is unused here on purpose (kept for the W4c resume plan).
    void size
    return { targetPath: first, targetDir: dir, skipped: false }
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
