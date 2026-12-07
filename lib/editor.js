// Local editor bridge for remote files (0.5.0 E chapter).
//
// One session per open file: download the remote bytes into
// `<store.root>/edit/<editId>/<basename>`, hand that path to the user's local
// editor, and push changes back with a temp-file + rename so the remote never
// sees a half-written file. Conflict handling is explicit: when the remote
// moved past the baseline, the session reports `conflict` and only a forced
// upload overwrites it.
//
// The module also exports the SFTP helpers used by `routes/files-extra.js` for
// stat/download, so the file panel and the editor share one transport path.

import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, watch as nodeWatch } from 'node:fs'
import {
  chmod as nodeChmod,
  mkdir as nodeMkdir,
  readFile as nodeReadFile,
  readdir as nodeReaddir,
  rm as nodeRm,
  stat as nodeStat,
  writeFile as nodeWriteFile
} from 'node:fs/promises'
import { homedir as nodeHomedir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { ERROR_CATALOG, classifyMessage } from './errors.js'
// 0.6.0 W1 (PERF-02/PERF-01): 编辑器/文件面板共用连接池的一条 SFTP 通道，
// 读写走窗口流水线，不再每次 3 RTT 建链、每 64 KiB 等一个 RTT。
import {
  SFTP_CHUNK_BYTES,
  SFTP_WINDOW,
  acquireSftp,
  createSftpReadStream,
  sftpReadAll,
  sftpReadRange,
  sftpWriteBuffer,
  withSftp
} from './sftp-io.js'
import { errorText, nowIso, q, randomId } from './util.js'

export const MAX_EDIT_BYTES = 10 * 1024 * 1024
export const BINARY_SAMPLE_BYTES = 8192
export const EDIT_DIR = 'edit'
export const WATCH_DEBOUNCE_MS = 800
export const POLL_FALLBACK_MS = 1500
export const EDIT_TTL_MS = 7 * 24 * 60 * 60 * 1000
// 0.6.0 W1 (STAB-07)：客户端崩溃/直接关窗口不会调用 /stop-edit，会话、临时目录、
// 监听器和 1.5s 轮询会一直留着。30 分钟没有任何活动（状态轮询、文件改动、保存）
// 就自动回收；最长一小时内一定会被扫到一次。
export const EDIT_IDLE_MS = 30 * 60 * 1000
export const EDIT_IDLE_SWEEP_MAX_MS = 60 * 1000
// 0.6.0 W2（STAB-02）：插件卸载时 dispose 会等在途同步落定的预算。超过就
// 照常 stop（关 watcher/轮询并删临时目录），不能让卸载被一条慢链路卡死。
export const EDIT_DISPOSE_SYNC_MS = 2000
export const EDIT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
// The preview panel is a read of at most 256 KiB; the editor's 10 MiB cap does
// not apply to it. The extra byte detects truncation.
export const PREVIEW_MAX_BYTES = 256 * 1024
export const PREVIEW_MIN_BYTES = 1024
// B-06 conflict diff (0.6.0 W5a): both sides of a conflict are already in
// memory, so the only extra cost is one bounded text copy each. `MAX_DIFF_BYTES`
// is checked *before* any decode, so a 10 MiB edit session never keeps a second
// full copy around; larger files simply answer `too-large`.
export const MAX_DIFF_BYTES = 512 * 1024
export const MAX_DIFF_LINES = 5000
// Change blocks, not emitted lines: one block can be a whole run of del/add
// lines and the wire contract flattens every line into its own `hunks` entry.
export const MAX_DIFF_HUNKS = 200
export const DIFF_CONTEXT = 3
// LCS cells between the common prefix and suffix. A full table is needed to
// rebuild the edit script, so 2M Uint16 cells (4 MiB, and only while a real
// conflict is being diffed) is the ceiling; over budget the answer is an honest
// `too-large` instead of an O(n*m) freeze.
const MAX_DIFF_CELLS = 2_000_000
const DIFF_UTF8 = new TextDecoder('utf-8', { fatal: true })
const MAX_REMOTE_READ_BYTES = 25 * 1024 * 1024
const DETECT_BUDGET_MS = 2500
const DETECT_STEP_MS = 900
const OPEN_EDITOR_NAMES = [
  ['code', 'code', 'VS Code'],
  ['cursor', 'cursor', 'Cursor']
]

function codedError(code, message, hint = '') {
  const error = new Error(message)
  error.code = code
  if (hint) error.hint = hint
  return error
}

function missingFileError() {
  return codedError('file-missing', '文件不存在或不可读')
}

function directoryError() {
  return codedError('file-is-directory', '该路径是目录，不能当作文件打开')
}

function editMissingError() {
  return codedError('edit-not-found', '编辑会话不存在或已结束')
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function normalizeAttrs(attrs) {
  const size = Number(attrs?.size)
  const mtime = Number(attrs?.mtime)
  const mode = Number(attrs?.mode)
  return {
    size: Number.isFinite(size) ? size : null,
    mtimeMs: Number.isFinite(mtime) && mtime > 0 ? mtime * 1000 : null,
    mode: Number.isFinite(mode) ? mode & 0o777 : 0,
    dir: attrs?.isDirectory?.() === true
  }
}

function sftpCall(target, method, ...args) {
  return new Promise((resolvePromise, reject) => {
    target[method](...args, (error, value) => {
      if (error) reject(error)
      else resolvePromise(value)
    })
  })
}

/**
 * Read one whole remote file. 真实 ssh2 走窗口 4 的预取读（PERF-01）；已知大小
 * 时只分配一次 buffer，未知大小时由 sftp-io 退回逐块读并保留 25 MiB 上限。
 */
async function readAllSftp(sftp, remotePath, size) {
  return await sftpReadAll(sftp, String(remotePath), size, { maxBytes: MAX_REMOTE_READ_BYTES })
}

/** Remote file metadata over SFTP (used by the preview toolbar too). */
export async function statRemoteFile(ssh, host, remotePath) {
  return await withSftp(ssh, host, async (sftp) => {
    const attrs = await sftpCall(sftp, 'stat', String(remotePath))
    return normalizeAttrs(attrs)
  })
}

/** Read a remote file into memory with a hard byte cap for the JSON fallback. */
export async function readRemoteBuffer(ssh, host, remotePath, { maxBytes = MAX_REMOTE_READ_BYTES } = {}) {
  return await withSftp(ssh, host, async (sftp) => {
    let attrs = null
    try {
      attrs = normalizeAttrs(await sftpCall(sftp, 'stat', String(remotePath)))
    } catch (error) {
      throw missingFileError()
    }
    if (attrs.dir) throw directoryError()
    if (attrs.size != null && attrs.size > maxBytes) {
      throw codedError('file-too-large', '文件太大，无法通过这个通道下载')
    }
    const buffer = await readAllSftp(sftp, String(remotePath), attrs.size || 0)
    return { buffer, attrs }
  })
}

/**
 * Read only the first `maxBytes + 1` bytes of a remote file. The extra byte is
 * the truncation signal, so a huge file never loads into memory here.
 */
export async function readRemotePrefix(ssh, host, remotePath, { maxBytes = PREVIEW_MAX_BYTES } = {}) {
  const limit = Math.max(PREVIEW_MIN_BYTES, Math.min(Number(maxBytes) || PREVIEW_MAX_BYTES, PREVIEW_MAX_BYTES))
  const wanted = limit + 1
  return await withSftp(ssh, host, async (sftp) => {
    let attrs = null
    try {
      attrs = normalizeAttrs(await sftpCall(sftp, 'stat', String(remotePath)))
    } catch (error) {
      throw missingFileError()
    }
    if (attrs.dir) throw directoryError()
    // 窗口预取读前 wanted 字节；文件通常远大于预览上限，所以不会读多。
    const buffer = await sftpReadRange(sftp, String(remotePath), 0, wanted)
    return { buffer, attrs, limit }
  })
}

/**
 * Byte length of the longest complete UTF-8 sequence that starts at 0 and does
 * not cross `end`. Truncating at a fixed byte offset otherwise leaves half a
 * multibyte character, which `toString('utf8')` renders as U+FFFD mojibake.
 */
export function utf8PrefixEnd(buffer, end) {
  const length = Math.max(0, Math.min(Number(end) || 0, buffer.length))
  if (length <= 0) return 0
  let index = length - 1
  let continuation = 0
  while (index >= 0 && (buffer[index] & 0xc0) === 0x80) {
    index -= 1
    continuation += 1
  }
  if (index < 0) return 0
  const lead = buffer[index]
  let expected = 1
  if ((lead & 0x80) === 0) expected = 1
  else if ((lead & 0xe0) === 0xc0) expected = 2
  else if ((lead & 0xf0) === 0xe0) expected = 3
  else if ((lead & 0xf8) === 0xf0) expected = 4
  else return length
  return continuation + 1 < expected ? index : length
}

/** Decode a bounded UTF-8 prefix without a replacement character at the cut. */
export function decodeUtf8Prefix(buffer, limit = buffer.length) {
  const length = Math.max(0, Math.min(Number(limit) || 0, buffer.length))
  const truncated = buffer.length > length
  const end = truncated ? utf8PrefixEnd(buffer, length) : length
  const bytes = end > 0 ? buffer.subarray(0, end) : buffer.subarray(0, 0)
  return { text: bytes.toString('utf8'), truncated, bytes: end }
}

/** Open a streaming read for the raw download route; caller must pipe and close. */
export async function openRemoteReadStream(ssh, host, remotePath) {
  const lease = await acquireSftp(ssh, host)
  try {
    let attrs = null
    try {
      attrs = normalizeAttrs(await sftpCall(lease.sftp, 'stat', String(remotePath)))
    } catch (error) {
      throw missingFileError()
    }
    if (attrs.dir) throw directoryError()
    // PERF-01：窗口预取读；极简 fake 通道没有 open/read 能力时退回 ssh2 的
    // createReadStream（语义相同，只是逐块停等）。
    const stream = createSftpReadStream(lease.sftp, String(remotePath), {
      chunkBytes: SFTP_CHUNK_BYTES,
      window: SFTP_WINDOW
    }) || lease.sftp.createReadStream(String(remotePath))
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      try {
        stream.destroy()
      } catch {
        // ignore
      }
      lease.release()
    }
    stream.once('error', close)
    stream.once('close', close)
    return { stream, attrs, close }
  } catch (error) {
    lease.release()
    throw error
  }
}

function safeBaseName(remotePath) {
  const raw = String(remotePath || '').split('/').filter(Boolean).pop() || 'file'
  const cleaned = raw
    .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]/gu, '_')
    .replace(/^\.+/u, '')
    .slice(0, 96)
  return cleaned || 'file'
}

function randomSuffix(length = 5) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = []
  for (let index = 0; index < length; index += 1) {
    bytes.push(alphabet[Math.floor(Math.random() * alphabet.length)])
  }
  return bytes.join('')
}

function psQuote(value) {
  return `'${String(value).replace(/'/gu, "''")}'`
}

// ── conflict diff (0.6.0 W5a, B-06) ─────────────────────────────────────────
//
// The editor already holds both versions of a conflicted file: the bytes it
// downloaded at open (the baseline) and the bytes it re-read when the remote
// moved. A bounded text copy of each is what turns the bare sha/size summary
// into "here is what the remote changed". Everything below is self-contained
// (no dependency) and bounded, and an over-budget answer is always the honest
// `available:false, reason:'too-large'` rather than a slow request.

/**
 * Line-diffable copy of one buffer, or null when there is nothing to copy.
 * Order matters: the byte cap and the binary sample are decided before the
 * UTF-8 decode, so an oversized file is never decoded into a second string.
 */
function diffCopyOf(buffer) {
  if (!buffer || typeof buffer.length !== 'number') return null
  const binary = buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)
  if (buffer.length > MAX_DIFF_BYTES) return { text: '', truncated: true, binary }
  if (binary) return { text: '', truncated: false, binary: true }
  try {
    return { text: DIFF_UTF8.decode(buffer), truncated: false, binary: false }
  } catch {
    // Valid text files can still carry Latin-1 bytes; that is not a line diff.
    return { text: '', truncated: false, binary: true }
  }
}

/** Split into display lines: CRLF is normalised, a trailing newline adds none. */
function splitDiffLines(text) {
  const normalized = String(text).replace(/\r\n/gu, '\n')
  if (!normalized) return []
  const lines = normalized.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Drop the retained originals; the conflict they describe is over. */
function dropDiffCopies(record) {
  record.diffBase = null
  record.diffRemote = null
}

/**
 * Replace the retained baseline copy with the bytes that have just become the
 * agreed baseline (a successful push or a discard-local pull). This is a swap,
 * never an append: one baseline copy per session, plus one remote copy only while
 * a conflict is open -- that invariant is what keeps the feature from becoming a
 * second file cache. Bytes over MAX_DIFF_BYTES are not decoded or kept; the
 * `truncated`/`binary` flags survive so the answer stays `too-large`/`binary`.
 */
function reseedDiffBase(record, buffer) {
  record.diffBase = diffCopyOf(buffer)
  record.diffRemote = null
}

/**
 * LCS edit script for the lines between the common prefix and suffix. Returns
 * null when `(m+1)*(n+1)` exceeds `MAX_DIFF_CELLS` (caller answers `too-large`).
 * Entries are `{ op: 'ctx'|'del'|'add', a, b }` with 0-based middle indices.
 */
function lcsMiddle(a, b) {
  const m = a.length
  const n = b.length
  const cells = (m + 1) * (n + 1)
  if (cells > MAX_DIFF_CELLS) return null
  const stride = n + 1
  // LCS length is <= min(m, n) <= 5000, so Uint16 is enough and 4x smaller than
  // a normal array of numbers.
  const table = new Uint16Array(cells)
  for (let i = 1; i <= m; i += 1) {
    const row = i * stride
    const prev = row - stride
    for (let j = 1; j <= n; j += 1) {
      if (a[i - 1] === b[j - 1]) table[row + j] = table[prev + j - 1] + 1
      else table[row + j] = Math.max(table[prev + j], table[row + j - 1])
    }
  }
  const middle = []
  let i = m
  let j = n
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      middle.push({ op: 'ctx', a: i - 1, b: j - 1 })
      i -= 1
      j -= 1
      continue
    }
    // Tie goes to `del` so a replaced block reads as deletions first, whatever
    // order the table happens to make equivalent.
    if (table[(i - 1) * stride + j] >= table[i * stride + j - 1]) {
      middle.push({ op: 'del', a: i - 1, b: null })
      i -= 1
    } else {
      middle.push({ op: 'add', a: null, b: j - 1 })
      j -= 1
    }
  }
  while (i > 0) {
    middle.push({ op: 'del', a: i - 1, b: null })
    i -= 1
  }
  while (j > 0) {
    middle.push({ op: 'add', a: null, b: j - 1 })
    j -= 1
  }
  middle.reverse()
  return middle
}

/** Stable "all deletions before all additions" order inside one change run. */
function orderDeletionsFirst(middle) {
  let index = 0
  while (index < middle.length) {
    if (middle[index].op === 'ctx') {
      index += 1
      continue
    }
    let end = index
    while (end < middle.length && middle[end].op !== 'ctx') end += 1
    if (end - index > 1) {
      const run = middle.slice(index, end)
      const deletions = run.filter((item) => item.op === 'del')
      const additions = run.filter((item) => item.op === 'add')
      middle.splice(index, run.length, ...deletions, ...additions)
    }
    index = end
  }
}

/**
 * The whole-file op list as wire entries (`op`/`before`/`after`/`text`), or null
 * when the LCS budget is exceeded. Shared unchanged prefix/suffix lines are
 * still materialised: they are the context a change at line 1 or line N needs.
 */
function buildDiffOps(beforeLines, afterLines) {
  const beforeLen = beforeLines.length
  const afterLen = afterLines.length
  const limit = Math.min(beforeLen, afterLen)
  let prefix = 0
  while (prefix < limit && beforeLines[prefix] === afterLines[prefix]) prefix += 1
  let suffix = 0
  const suffixLimit = limit - prefix
  while (
    suffix < suffixLimit
    && beforeLines[beforeLen - 1 - suffix] === afterLines[afterLen - 1 - suffix]
  ) {
    suffix += 1
  }
  const beforeMiddle = beforeLines.slice(prefix, beforeLen - suffix)
  const afterMiddle = afterLines.slice(prefix, afterLen - suffix)
  let middle = []
  if (beforeMiddle.length > 0 && afterMiddle.length > 0) {
    const solved = lcsMiddle(beforeMiddle, afterMiddle)
    if (!solved) return null
    middle = solved
  } else {
    for (let index = 0; index < beforeMiddle.length; index += 1) {
      middle.push({ op: 'del', a: index, b: null })
    }
    for (let index = 0; index < afterMiddle.length; index += 1) {
      middle.push({ op: 'add', a: null, b: index })
    }
  }
  orderDeletionsFirst(middle)
  const ops = []
  for (let index = 0; index < prefix; index += 1) {
    ops.push({ op: 'ctx', before: index + 1, after: index + 1, text: beforeLines[index] })
  }
  for (const item of middle) {
    if (item.op === 'ctx') {
      const beforeIndex = prefix + item.a
      ops.push({
        op: 'ctx',
        before: beforeIndex + 1,
        after: prefix + item.b + 1,
        text: beforeLines[beforeIndex]
      })
    } else if (item.op === 'del') {
      const beforeIndex = prefix + item.a
      ops.push({ op: 'del', before: beforeIndex + 1, after: null, text: beforeLines[beforeIndex] })
    } else {
      const afterIndex = prefix + item.b
      ops.push({ op: 'add', before: null, after: afterIndex + 1, text: afterLines[afterIndex] })
    }
  }
  const beforeSuffixStart = prefix + beforeMiddle.length
  const afterSuffixStart = prefix + afterMiddle.length
  for (let index = 0; index < suffix; index += 1) {
    ops.push({
      op: 'ctx',
      before: beforeSuffixStart + index + 1,
      after: afterSuffixStart + index + 1,
      text: beforeLines[beforeSuffixStart + index]
    })
  }
  return ops
}

/**
 * Keep every change block plus at most `DIFF_CONTEXT` unchanged lines on each
 * side, merging blocks whose context would touch. Returns `{ tooLarge: true }`
 * when the block count alone exceeds `MAX_DIFF_HUNKS`.
 */
function collectDiffHunks(ops) {
  const blocks = []
  let start = -1
  let last = -1
  for (let index = 0; index < ops.length; index += 1) {
    if (ops[index].op === 'ctx') continue
    if (start < 0) {
      start = index
      last = index
      continue
    }
    // A gap of up to 2*context lines means the two windows touch: one block.
    if (index - last - 1 <= 2 * DIFF_CONTEXT) {
      last = index
      continue
    }
    blocks.push([start, last])
    start = index
    last = index
  }
  if (start >= 0) blocks.push([start, last])
  if (blocks.length > MAX_DIFF_HUNKS) return { tooLarge: true }
  const hunks = []
  for (const [blockStart, blockEnd] of blocks) {
    const from = Math.max(0, blockStart - DIFF_CONTEXT)
    const to = Math.min(ops.length - 1, blockEnd + DIFF_CONTEXT)
    for (let index = from; index <= to; index += 1) hunks.push(ops[index])
  }
  return { hunks }
}

/**
 * EditorManager owns the edit sessions and the temp files behind them.
 *
 * Injectable seams (all optional): `fs` (promise API + `existsSync`/`watch`),
 * `spawn`, `spawnSync`, `now`, `platform`, `env`, `homedir`. The plugin passes
 * none of them; tests pass fakes for the GUI and the clock.
 */
export class EditorManager {
  constructor({ store, targets, ssh, log = () => {}, fs, spawn, spawnSync, now, platform, env, homedir, idleMs, idleSweepMs, disposeSyncMs } = {}) {
    this.store = store
    this.targets = targets
    this.ssh = ssh || targets?.ssh
    this.log = typeof log === 'function' ? log : () => {}
    this.fs = {
      chmod: nodeChmod,
      existsSync,
      mkdir: nodeMkdir,
      readFile: nodeReadFile,
      readdir: nodeReaddir,
      rm: nodeRm,
      stat: nodeStat,
      watch: nodeWatch,
      writeFile: nodeWriteFile,
      ...(fs || {})
    }
    this.spawn = spawn || nodeSpawn
    this.spawnSync = spawnSync || nodeSpawnSync
    this.now = typeof now === 'function' ? now : () => Date.now()
    this.platform = platform || process.platform
    this.env = env || process.env
    this.homedir = typeof homedir === 'function' ? homedir : () => nodeHomedir()
    this.edits = new Map()
    this.platformByHost = new Map()
    this.detectedEditor = undefined
    this.detectedFor = ''
    this.disposed = false
    // STAB-02：dispose 的幂等 Promise，插件入口（lib/index.js）可以安全地 await。
    this.disposal = null
    // STAB-02：等在途同步落定的预算（测试可传很小的值）。
    this.disposeSyncMs = Number(disposeSyncMs) > 0 ? Number(disposeSyncMs) : EDIT_DISPOSE_SYNC_MS
    // STAB-07：空闲回收。测试可以传很短的 idleMs/idleSweepMs；产品用默认值。
    this.idleTtlMs = Number(idleMs) > 0 ? Number(idleMs) : EDIT_IDLE_MS
    this.idleSweepMs = Number(idleSweepMs) > 0
      ? Number(idleSweepMs)
      : Math.max(250, Math.min(EDIT_IDLE_SWEEP_MAX_MS, Math.floor(this.idleTtlMs / 4)))
    this.idleTimer = null
    if (this.idleTtlMs > 0) {
      this.idleTimer = setInterval(() => {
        // 扫描本身是后台工作，异常绝不能冒到进程顶层。
        void this.reclaimIdle().catch((error) => {
          this.log('warn', `editor: idle reclaim failed reason=${errorText(error).slice(0, 80)}`)
        })
      }, this.idleSweepMs)
      if (typeof this.idleTimer.unref === 'function') this.idleTimer.unref()
    }
    // Stale temp dirs are harmless but never cleaned otherwise (crashes leave
    // them behind), so startup does one pass. Best effort: constructor callers
    // may not have the dir yet.
    void this.cleanup()
  }

  /** Root of every local edit temp directory. */
  get editRoot() {
    return join(this.store.root, EDIT_DIR)
  }

  get settings() {
    return this.store.settings || {}
  }

  // ── public API ─────────────────────────────────────────────────────────

  /**
   * Download one remote file, open the local editor, and start watching.
   * Rejects with `editor-unavailable`/`file-too-large`/`file-binary` or the
   * internal `file-missing`/`file-is-directory` (routes map those to plain
   * 404/400 answers, per E.2).
   */
  async openLocal(host, inputPath) {
    if (this.disposed) throw codedError('editor-unavailable', '本机编辑器服务已停止')
    const remotePath = String(inputPath || '').trim()
    if (!host || !remotePath) throw missingFileError()
    if (this.targets?.kind?.(host) !== 'ssh') {
      throw codedError('editor-unavailable', '只有 SSH 设备支持用本机编辑器打开文件', '本机编辑器只适用于 SSH 设备；WSL/Docker 设备请直接下载文件。')
    }
    await this.cleanup()
    const source = await this.readRemoteForEdit(host, remotePath)
    const editId = randomId('edit')
    const localDir = join(this.editRoot, editId)
    const name = safeBaseName(remotePath)
    const localPath = join(localDir, name)
    let record = null
    try {
      await this.fs.mkdir(localDir, { recursive: true, mode: 0o700 })
      await this.chmodIgnore(localDir, 0o700)
      await this.fs.writeFile(localPath, source.buffer, { mode: 0o600 })
      await this.chmodIgnore(localPath, 0o600)
      const localStat = await this.fs.stat(localPath)
      const editor = this.detectEditor()
      const baseline = {
        sha256: sha256(source.buffer),
        localMtimeMs: Number(localStat.mtimeMs) || this.now(),
        localSize: source.buffer.length,
        remoteMtimeMs: source.attrs.mtimeMs,
        remoteSize: source.attrs.size != null ? source.attrs.size : source.buffer.length,
        remoteMode: source.attrs.mode || 0
      }
      record = {
        editId,
        hostId: String(host.id || ''),
        host,
        remotePath,
        localDir,
        localPath,
        name,
        editor,
        baseline,
        state: 'clean',
        message: '',
        outcome: '',
        code: '',
        hint: '',
        hintEn: '',
        lastError: null,
        lastSyncedAt: nowIso(),
        conflict: null,
        // B-06: the baseline bytes keep a bounded text copy so a later conflict
        // can be shown as real lines. `diffRemote` only exists while the record
        // is in (or is being judged as) a conflict; both are dropped on the way
        // out of that state, in stop(), and in discardLocal().
        diffBase: diffCopyOf(source.buffer),
        diffRemote: null,
        pending: Promise.resolve(),
        watcher: null,
        pollTimer: null,
        debounceTimer: null,
        suppress: null,
        // STAB-07：最近一次「有人在用这个会话」的时间，空闲回收据此判断。
        lastActivityAt: this.now(),
        closed: false
      }
    } catch (error) {
      await this.removeLocalDir(localDir)
      throw error
    }
    this.edits.set(editId, record)
    this.watchLocal(record)
    this.launch(record)
    this.log('info', `editor: open editId=${editId} hostId=${record.hostId} remotePath=${remotePath} size=${record.baseline.localSize} state=clean`)
    return this.openResult(record)
  }

  /** Read-only status snapshot; never touches the network. */
  status(editId) {
    const record = this.requireEdit(editId)
    return this.publicStatus(record)
  }
  /**
   * B-06 line diff between the baseline this session started from and the remote
   * bytes that conflicted with it. Read-only and offline: it only formats the two
   * copies the sync loop kept, so the route can answer on every poll cheaply.
   *
   * The answer is never an HTTP failure for "cannot diff": `available:false`
   * with one of four reasons keeps the client in control. An unknown edit id
   * still throws `edit-not-found`, exactly like `status()`.
   *
   * `truncated` is a reserved contract field and is always `false` (in both the
   * available and the unavailable body). Per the current contract an over-cap
   * diff is answered as `reason:'too-large'`; no partial hunk list is ever
   * emitted, so there is nothing to flag. Kept so the client sees one stable
   * shape today and the field can start meaning something later without a
   * protocol bump.
   */
  conflictDiff(editId) {
    const record = this.requireEdit(editId)
    const unavailable = (reason) => ({ available: false, reason, hunks: [], truncated: false })
    if (record.state !== 'conflict') return unavailable('not-in-conflict')
    const base = record.diffBase
    const remote = record.diffRemote
    // Binary wins over size: "not a text file" is the more useful statement.
    if ((base && base.binary === true) || (remote && remote.binary === true)) return unavailable('binary')
    if ((base && base.truncated === true) || (remote && remote.truncated === true)) return unavailable('too-large')
    if (!base || !remote || typeof base.text !== 'string' || typeof remote.text !== 'string') {
      return unavailable('no-baseline')
    }
    const beforeLines = splitDiffLines(base.text)
    const afterLines = splitDiffLines(remote.text)
    if (beforeLines.length > MAX_DIFF_LINES || afterLines.length > MAX_DIFF_LINES) {
      return unavailable('too-large')
    }
    const ops = buildDiffOps(beforeLines, afterLines)
    if (!ops) return unavailable('too-large')
    const collected = collectDiffHunks(ops)
    if (collected.tooLarge) return unavailable('too-large')
    // An empty `hunks` list is the honest line-level answer when the two copies
    // only differ in something that does not form a line (CRLF vs LF, a trailing
    // newline). `no-baseline` would misreport *why* there is nothing to show.
    return {
      available: true,
      reason: '',
      hunks: collected.hunks,
      truncated: false,
      baselineLines: beforeLines.length,
      remoteLines: afterLines.length
    }
  }

  /**
   * Push the local file to the remote. `force` overwrites a concurrently
   * changed remote; without it the call fails with `file-remote-changed`.
   */
  async upload(editId, force = false) {
    const record = this.requireEdit(editId)
    await this.runSync(record, { force: force === true })
    if (record.state === 'conflict') {
      const info = record.conflict || {}
      const error = codedError('file-remote-changed', '远端文件已变化，未覆盖')
      error.localSha256 = String(info.localSha256 || record.baseline.sha256 || '')
      error.localSize = info.localSize ?? record.baseline.localSize
      error.remoteSha256 = String(info.remoteSha256 || '')
      error.remoteMtimeMs = info.remoteMtimeMs ?? record.baseline.remoteMtimeMs
      error.remoteSize = info.remoteSize ?? record.baseline.remoteSize
      throw error
    }
    if (record.state === 'error') {
      const error = record.lastError instanceof Error ? record.lastError : codedError('', record.message)
      if (!error.code) error.code = record.code || ''
      // The route forwards this so the client can tell "nothing happened" from
      // "the write may have landed" without guessing from the message text.
      error.outcome = record.outcome || 'not-executed'
      if (!error.hint && record.hint) error.hint = record.hint
      if (!error.hintEn && record.hintEn) error.hintEn = record.hintEn
      throw error
    }
    return {
      sha256: record.baseline.sha256,
      bytes: record.baseline.localSize,
      savedAt: record.lastSyncedAt,
      remoteMtimeMs: record.baseline.remoteMtimeMs,
      state: record.state
    }
  }

  /**
   * Replace the local copy with the current remote bytes (conflict 放弃本地).
   * The resulting write is ignored once by the watcher so it does not count as
   * a local edit.
   */
  async discardLocal(editId) {
    const record = this.requireEdit(editId)
    let attrs = null
    let buffer = null
    try {
      const source = await this.readRemoteForEdit(record.host, record.remotePath)
      attrs = source.attrs
      buffer = source.buffer
      await this.fs.writeFile(record.localPath, buffer, { mode: 0o600 })
      await this.chmodIgnore(record.localPath, 0o600)
      const localStat = await this.fs.stat(record.localPath)
      record.baseline = {
        sha256: sha256(buffer),
        localMtimeMs: Number(localStat.mtimeMs) || this.now(),
        localSize: buffer.length,
        remoteMtimeMs: attrs.mtimeMs,
        remoteSize: attrs.size != null ? attrs.size : buffer.length,
        remoteMode: attrs.mode || record.baseline.remoteMode || 0
      }
      record.suppress = {
        mtimeMs: Number(localStat.mtimeMs) || this.now(),
        size: buffer.length
      }
      record.state = 'clean'
      record.conflict = null
      // The pulled bytes are now the baseline on both sides: seed from them so a
      // later conflict in this same session can still be diffed.
      reseedDiffBase(record, buffer)
      record.message = ''
      this.clearFailure(record)
      record.lastSyncedAt = nowIso()
      this.log('info', `editor: discard-local editId=${editId} hostId=${record.hostId} remotePath=${record.remotePath} size=${buffer.length} state=clean`)
      return this.publicStatus(record)
    } catch (error) {
      this.markError(record, error, 'not-executed')
      throw error
    }
  }

  /** Stop one session, close its watcher, and drop the temp directory. */
  async stop(editId) {
    const id = String(editId || '')
    if (!EDIT_ID_RE.test(id)) return { stopped: true }
    const record = this.edits.get(id)
    if (!record) return { stopped: true }
    // Release the retained originals before the record is dropped: a stopped
    // session must not keep a 512 KiB baseline around just because it was once in
    // conflict.
    dropDiffCopies(record)
    this.edits.delete(id)
    this.stopTimers(record)
    await this.removeLocalDir(record.localDir)
    this.log('info', `editor: stop editId=${id} hostId=${record.hostId} remotePath=${record.remotePath}`)
    return { stopped: true }
  }

  /** Delete edit directories older than the 7-day TTL; never touches other paths. */
  async cleanup() {
    const root = this.editRoot
    let rows = []
    try {
      rows = await this.fs.readdir(root, { withFileTypes: true })
    } catch {
      return { removed: 0 }
    }
    const cutoff = this.now() - EDIT_TTL_MS
    let removed = 0
    for (const row of rows) {
      if (row?.isDirectory?.() !== true) continue
      if (!EDIT_ID_RE.test(String(row.name))) continue
      if (this.edits.has(String(row.name))) continue
      const target = join(root, String(row.name))
      if (!this.isInsideEditRoot(target)) continue
      try {
        const info = await this.fs.stat(target)
        if (Number(info.mtimeMs) >= cutoff) continue
        await this.fs.rm(target, { recursive: true, force: true })
        removed += 1
      } catch {
        // racing writer or already gone; nothing to clean here
      }
    }
    if (removed > 0) this.log('info', `editor: cleanup removed ${removed} stale edit dir(s)`)
    return { removed }
  }

  /**
   * Stop every session (plugin dispose).
   *
   * STAB-02：卸载方可以 await 这个 Promise；它会在拆 timer/临时目录之前，先给
   * 每一条「在途的本地→远端同步」一个有限预算（EDIT_DISPOSE_SYNC_MS）落定，
   * 这样插件卸载后不会还有后台任务拿着已销毁的连接去写远端文件。
   */
  async dispose() {
    if (this.disposal) return this.disposal
    this.disposed = true
    // STAB-07：管理器自己的空闲扫描器也要停，否则 dispose 后还留着 timer。
    if (this.idleTimer) {
      clearInterval(this.idleTimer)
      this.idleTimer = null
    }
    this.disposal = (async () => {
      for (const record of [...this.edits.values()]) {
        await this.settlePendingSync(record)
        await this.stop(record.editId)
      }
    })()
    return this.disposal
  }

  /** 有界等待一条会话的在途同步；超时不抛错，交给 stop() 收尾。 */
  async settlePendingSync(record) {
    const pending = record?.pending
    if (!pending || typeof pending.then !== 'function') return
    let timer = null
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, this.disposeSyncMs)
    })
    try {
      await Promise.race([pending.then(() => undefined, () => undefined), timeout])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /**
   * STAB-07：回收空闲太久的编辑会话。客户端崩溃/关窗口不会调用 /stop-edit，
   * 这里按「最后一次活动」判断并走正常的 stop()（关 watcher、清轮询、删临时目录）。
   * 返回回收条数，测试可直接 await，不必等扫描周期。
   */
  async reclaimIdle() {
    if (this.disposed || !(this.idleTtlMs > 0)) return { stopped: 0 }
    const now = this.now()
    const stale = [...this.edits.values()].filter((record) => (
      !record.closed && now - (Number(record.lastActivityAt) || 0) >= this.idleTtlMs
    ))
    for (const record of stale) {
      await this.stop(record.editId)
      this.log('info', `editor: idle reclaim editId=${record.editId} hostId=${record.hostId} idleMs=${now - record.lastActivityAt} remotePath=${record.remotePath}`)
    }
    return { stopped: stale.length }
  }

  // ── remote reads ───────────────────────────────────────────────────────

  async readRemoteForEdit(host, remotePath, options = {}) {
    const binaryCheck = options.binaryCheck !== false
    const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_EDIT_BYTES
    return await withSftp(this.ssh, host, async (sftp) => {
      let attrs = null
      try {
        attrs = await sftpCall(sftp, 'stat', remotePath)
      } catch (error) {
        throw missingFileError()
      }
      const normalized = normalizeAttrs(attrs)
      if (normalized.dir) throw directoryError()
      const size = normalized.size != null ? normalized.size : 0
      if (size > maxBytes) {
        throw codedError('file-too-large', `文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB，无法完整读取`)
      }
      let buffer = null
      try {
        buffer = await readAllSftp(sftp, remotePath, size)
      } catch (error) {
        throw missingFileError()
      }
      if (binaryCheck && buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)) {
        throw codedError('file-binary', '这是二进制文件（含 NUL 字节），不能当文本编辑')
      }
      return { buffer, attrs: normalized }
    })
  }

  async statRemote(host, remotePath) {
    return await statRemoteFile(this.ssh, host, remotePath)
  }

  // ── editor detection + launch ──────────────────────────────────────────

  /**
   * Detection order: settings.localEditor (whole string is the command, no
   * argument splitting) → `code` → `cursor` → platform default. Bounded by a
   * small budget so a missing PATH tool cannot stall the request.
   */
  detectEditor() {
    const configured = String(this.settings.localEditor || '').trim()
    if (this.detectedEditor !== undefined && this.detectedFor === configured) return this.detectedEditor
    const editor = this.detectEditorUncached(configured)
    this.detectedFor = configured
    this.detectedEditor = editor
    return editor
  }

  detectEditorUncached(configured) {
    const deadline = this.now() + DETECT_BUDGET_MS
    if (configured) {
      if (this.commandExists(configured, deadline)) {
        return { kind: 'system', command: configured, name: basename(configured) || configured, custom: true }
      }
      throw codedError(
        'editor-unavailable',
        `设置里的本机编辑器不可用：${configured}`,
        '到设置里把本机编辑器改成一个可执行文件路径（例如 code 或 C:\\Program Files\\...\\cursor.exe），或清空这一项改用系统默认程序。'
      )
    }
    for (const [command, kind, name] of OPEN_EDITOR_NAMES) {
      if (this.commandExists(command, deadline)) return { kind, command, name, custom: false }
    }
    if (this.platform === 'win32') {
      if (this.commandExists('notepad', deadline)) return { kind: 'system', command: 'notepad', name: '记事本', custom: false }
    } else if (this.platform === 'darwin') {
      if (this.commandExists('open', deadline)) return { kind: 'system', command: 'open', name: '文本编辑', custom: false }
    } else if (this.commandExists('xdg-open', deadline)) {
      return { kind: 'system', command: 'xdg-open', name: '默认编辑器', custom: false }
    }
    throw codedError(
      'editor-unavailable',
      '没有找到可用的本机编辑器',
      '安装 VS Code/Cursor，或在设置里把本机编辑器填成一个可执行文件路径（例如 code）。'
    )
  }

  /** Existence probe for a whole command string (path or bare command name). */
  commandExists(command, deadline = 0) {
    const text = String(command || '').trim()
    if (!text) return false
    const pathLike = /[\\/]/u.test(text) || /^[A-Za-z]:/u.test(text) || text.startsWith('.')
    if (pathLike) {
      try {
        return this.fs.existsSync(text) === true
      } catch {
        return false
      }
    }
    if (deadline && this.now() >= deadline) return false
    return this.boundedProbe(this.platform === 'win32' ? 'where' : 'which', [text])
  }

  boundedProbe(command, args) {
    try {
      const result = this.spawnSync(command, args, {
        timeout: DETECT_STEP_MS,
        windowsHide: true,
        stdio: 'ignore'
      })
      if (result?.error) return false
      return result?.status === 0
    } catch {
      return false
    }
  }

  launch(record) {
    const editor = record.editor
    let args = [record.localPath]
    if (this.platform === 'darwin' && editor.command === 'open') args = ['-t', record.localPath]
    let child = null
    try {
      child = this.spawn(editor.command, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
    } catch (error) {
      this.abortOpen(record, codedError('editor-unavailable', `打开本机编辑器失败：${errorText(error)}`))
      return
    }
    if (child && typeof child.on === 'function') {
      child.on('error', (error) => {
        this.log('warn', `editor: launch error editId=${record.editId} hostId=${record.hostId} reason=${errorText(error).slice(0, 80)}`)
      })
    }
    if (child && typeof child.unref === 'function') child.unref()
    // A dead-on-arrival process (ENOENT raced the probe) surfaces asynchronously;
    // the session stays usable, the UI shows the sync bar and 停止编辑 works.
  }

  abortOpen(record, error) {
    this.edits.delete(record.editId)
    this.stopTimers(record)
    void this.removeLocalDir(record.localDir)
    throw error
  }

  // ── watching + sync ────────────────────────────────────────────────────

  watchLocal(record) {
    const startWatch = () => {
      if (this.disposed || record.closed) return
      try {
        const watcher = this.fs.watch(record.localDir, { persistent: false }, (_event, filename) => {
          if (filename && String(filename) !== record.name) return
          this.scheduleSync(record)
        })
        if (watcher && typeof watcher.on === 'function') {
          watcher.on('error', () => {
            // The poll fallback below still sees the change; drop the watcher.
            try {
              watcher.close()
            } catch {
              // ignore
            }
            record.watcher = null
          })
        }
        record.watcher = watcher
      } catch {
        record.watcher = null
      }
    }
    startWatch()
    const timer = setInterval(() => {
      // The fallback poll runs detached: a throw here would exit the process.
      void this.pollLocal(record).catch((error) => {
        this.log('warn', `editor: local poll failed editId=${record.editId} hostId=${record.hostId} reason=${errorText(error).slice(0, 80)}`)
      })
    }, POLL_FALLBACK_MS)
    if (typeof timer.unref === 'function') timer.unref()
    record.pollTimer = timer
  }

  async pollLocal(record) {
    if (record.closed || record.debounceTimer) return
    let info = null
    try {
      info = await this.fs.stat(record.localPath)
    } catch {
      return
    }
    const mtimeMs = Number(info.mtimeMs) || 0
    const size = Number(info.size) || 0
    if (mtimeMs === record.baseline.localMtimeMs && size === record.baseline.localSize) return
    this.scheduleSync(record)
  }

  scheduleSync(record) {
    if (record.closed || this.disposed) return
    // 本地文件一有动静就刷新活动时间：编辑中的会话不该被当成空闲。
    record.lastActivityAt = this.now()
    // After a write whose result could not be confirmed, never retry on our own:
    // the bytes may already be on the remote. The explicit "check again" action
    // (an upload pass) is the only way forward.
    if (record.outcome === 'unknown') return
    if (record.debounceTimer) clearTimeout(record.debounceTimer)
    const timer = setTimeout(() => {
      record.debounceTimer = null
      void this.runSync(record, { fromWatcher: true }).catch((error) => {
        this.markError(record, error)
      })
    }, WATCH_DEBOUNCE_MS)
    if (typeof timer.unref === 'function') timer.unref()
    record.debounceTimer = timer
  }

  runSync(record, options) {
    const run = record.pending.then(() => this.syncRecord(record, options))
    record.pending = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * One sync pass: local change detection, remote change detection, then either
   * a clean no-op, a conflict, or a temp-file + rename upload.
   */
  async syncRecord(record, { force = false, fromWatcher = false } = {}) {
    if (record.closed || !this.edits.has(record.editId)) return null
    if (fromWatcher && record.outcome === 'unknown') return record
    if (record.suppress && fromWatcher) {
      // The watcher/poll also fires for the write discardLocal just made. Only
      // that exact write is swallowed; a real edit that landed in between still
      // syncs normally.
      const expected = record.suppress
      record.suppress = null
      let current = null
      try {
        current = await this.fs.stat(record.localPath)
      } catch {
        current = null
      }
      if (current
        && Number(current.mtimeMs) === expected.mtimeMs
        && Number(current.size) === expected.size) {
        await this.refreshLocalBaseline(record)
        return record
      }
    }
    let local = null
    try {
      local = await this.readLocal(record)
    } catch (error) {
      this.markError(record, error)
      return record
    }
    if (local.sha256 === record.baseline.sha256 && !force && record.state !== 'error') {
      // Metadata drift only (touch/save without content change): adopt it, but
      // there is nothing to push.
      record.baseline.localMtimeMs = local.mtimeMs
      record.baseline.localSize = local.size
      if (record.state !== 'saved' && record.state !== 'conflict') {
        record.state = 'clean'
        record.message = ''
      }
      return record
    }
    let attrs = null
    try {
      attrs = await this.statRemote(record.host, record.remotePath)
    } catch (error) {
      this.markError(record, error)
      return record
    }
    const remoteMtimeMs = attrs.mtimeMs != null ? attrs.mtimeMs : null
    const remoteSize = attrs.size != null ? attrs.size : null
    const remoteChanged = remoteMtimeMs !== record.baseline.remoteMtimeMs || remoteSize !== record.baseline.remoteSize
    if (!remoteChanged) {
      if (local.sha256 === record.baseline.sha256) {
        record.baseline.localMtimeMs = local.mtimeMs
        record.baseline.localSize = local.size
        // A retry that reached the remote again and found no content to push
        // clears the transient failure instead of staying red forever.
        if (record.state === 'error') {
          record.state = 'clean'
          record.message = ''
          this.clearFailure(record)
        }
        return record
      }
      // Metadata says the remote did not move, but mtime+size is a weak guard:
      // same-size saves inside one mtime tick and `cp -p`/`rsync --times` both
      // keep it identical. Compare content before overwriting somebody else's
      // work, and reuse the answer if it already matches our local bytes.
      let guardSha = ''
      let guardBuffer = null
      try {
        const current = await this.readRemoteForEdit(record.host, record.remotePath, {
          maxBytes: MAX_REMOTE_READ_BYTES,
          binaryCheck: false
        })
        guardSha = sha256(current.buffer)
        guardBuffer = current.buffer
      } catch (error) {
        this.markError(record, error)
        return record
      }
      if (guardSha === local.sha256) {
        record.baseline = {
          ...record.baseline,
          sha256: local.sha256,
          localMtimeMs: local.mtimeMs,
          localSize: local.size,
          remoteMtimeMs,
          remoteSize,
          remoteMode: attrs.mode || record.baseline.remoteMode
        }
        record.state = 'clean'
        record.conflict = null
        // Local bytes now equal the remote: they are the agreed baseline. Seed
        // them so a later conflict in this session can still be diffed. When the
        // local copy never changed (`local.buffer === null`) the retained copy
        // is still exact, so only the conflict-side copy has to go.
        if (local.buffer) reseedDiffBase(record, local.buffer)
        else record.diffRemote = null
        record.message = ''
        this.clearFailure(record)
        return record
      }
      if (guardSha !== record.baseline.sha256) {
        record.conflict = {
          localSha256: local.sha256,
          localSize: local.size,
          remoteSha256: guardSha,
          remoteMtimeMs,
          remoteSize
        }
        // Only a real conflict keeps the remote copy: it is what the client
        // diffs against `diffBase` while the user decides.
        record.diffRemote = diffCopyOf(guardBuffer)
        if (!force) {
          record.state = 'conflict'
          record.message = '远端文件已变化，未覆盖'
          return record
        }
      }
      return await this.writeRemote(record, local)
    }
    // Remote moved: compare content sha before declaring a conflict.
    let remoteSha = ''
    let remoteBuffer = null
    try {
      const current = await this.readRemoteForEdit(record.host, record.remotePath, {
        maxBytes: MAX_REMOTE_READ_BYTES,
        binaryCheck: false
      })
      remoteSha = sha256(current.buffer)
      remoteBuffer = current.buffer
    } catch (error) {
      this.markError(record, error)
      return record
    }
    if (remoteSha === local.sha256) {
      // Someone wrote the same bytes (or the user's own earlier push landed).
      record.baseline = {
        ...record.baseline,
        sha256: local.sha256,
        localMtimeMs: local.mtimeMs,
        localSize: local.size,
        remoteMtimeMs: remoteMtimeMs,
        remoteSize: remoteSize,
        remoteMode: attrs.mode || record.baseline.remoteMode
      }
      record.state = 'clean'
      record.conflict = null
      // Same invariant as the metadata-guard branch above: the local bytes are
      // the new shared baseline, and a null `buffer` means the old copy still is.
      if (local.buffer) reseedDiffBase(record, local.buffer)
      else record.diffRemote = null
      record.message = ''
      this.clearFailure(record)
      return record
    }
    record.conflict = {
      localSha256: local.sha256,
      localSize: local.size,
      remoteSha256: remoteSha,
      remoteMtimeMs,
      remoteSize
    }
    record.diffRemote = diffCopyOf(remoteBuffer)
    if (!force) {
      record.state = 'conflict'
      record.message = '远端文件已变化，未覆盖'
      this.clearFailure(record)
      return record
    }
    return await this.writeRemote(record, local)
  }

  async refreshLocalBaseline(record) {
    try {
      const stat = await this.fs.stat(record.localPath)
      record.baseline.localMtimeMs = Number(stat.mtimeMs) || record.baseline.localMtimeMs
      record.baseline.localSize = Number(stat.size) || record.baseline.localSize
    } catch {
      // keep the previous baseline
    }
  }

  async readLocal(record) {
    let info = null
    try {
      info = await this.fs.stat(record.localPath)
    } catch {
      // Never echo the local temp path (or the underlying ENOENT text, which
      // contains it) into a status message: §S.8 keeps absolute local paths out
      // of every user-visible surface.
      throw codedError('editor-unavailable', '本地临时副本已不存在，请停止编辑后重新打开这个文件')
    }
    const mtimeMs = Number(info.mtimeMs) || 0
    const size = Number(info.size) || 0
    if (mtimeMs === record.baseline.localMtimeMs && size === record.baseline.localSize) {
      return { mtimeMs, size, sha256: record.baseline.sha256, buffer: null }
    }
    const buffer = await this.fs.readFile(record.localPath)
    return { mtimeMs, size: buffer.length, sha256: sha256(buffer), buffer }
  }

  /**
   * Temp file then rename. The ordering is what makes a failed save safe: until
   * the rename commits, the remote file is untouched. After it commits, the
   * write happened even if the follow-up chmod/stat fails — that case must be
   * reported as an unknown result, never retried behind the user's back.
   */
  async writeRemote(record, local) {
    const buffer = local.buffer || await this.fs.readFile(record.localPath)
    const tempPath = `${record.remotePath}.dsh-ssh-edit-${randomSuffix(5)}`
    let committed = false
    let phase = 'temp-write'
    try {
      await this.writeRemoteBuffer(record.host, tempPath, buffer, 0o600)
      phase = 'move'
      await this.moveRemoteIntoPlace(record.host, tempPath, record.remotePath)
      committed = true
      phase = 'mode'
      const mode = record.baseline.remoteMode
      if (mode > 0) await this.chmodRemote(record.host, record.remotePath, mode)
      phase = 'confirm'
      const attrs = await this.statRemote(record.host, record.remotePath)
      record.baseline = {
        ...record.baseline,
        sha256: local.sha256,
        localMtimeMs: local.mtimeMs,
        localSize: local.size,
        remoteMtimeMs: attrs.mtimeMs,
        remoteSize: attrs.size != null ? attrs.size : local.size,
        remoteMode: attrs.mode || mode || 0
      }
      record.state = 'saved'
      record.conflict = null
      // The bytes just renamed into place are the new baseline on both sides
      // (forced overwrite or an ordinary save). Seeding them keeps a *later*
      // conflict in this session diffable; it is a swap, never a second copy.
      reseedDiffBase(record, buffer)
      record.message = ''
      this.clearFailure(record)
      record.lastSyncedAt = nowIso()
      this.log('info', `editor: saved editId=${record.editId} hostId=${record.hostId} remotePath=${record.remotePath} size=${local.size} state=saved`)
      return record
    } catch (error) {
      const outcome = this.failureOutcome(phase, committed, error)
      if (!committed) await this.unlinkRemote(record.host, tempPath)
      this.markError(record, error, outcome)
      return record
    }
  }

  /**
   * `not-executed`: the remote file is provably untouched; retrying is safe.
   * `unknown`: the rename (or a later step) may have landed; retrying blindly
   * could clobber a concurrent edit, so the UI asks the user to check first.
   */
  failureOutcome(phase, committed, error) {
    if (committed) return 'unknown'
    if (phase !== 'move') return 'not-executed'
    return error?.definitive === true ? 'not-executed' : 'unknown'
  }

  clearFailure(record) {
    record.outcome = ''
    record.code = ''
    record.hint = ''
    record.hintEn = ''
    record.lastError = null
  }

  markError(record, error, outcome = 'not-executed') {
    record.state = 'error'
    record.lastError = error
    record.outcome = outcome
    const text = errorText(error)
    const code = String(error?.code || '') || classifyMessage(text)
    const catalog = code ? ERROR_CATALOG[code] : null
    record.code = code || ''
    record.hint = String(error?.hint || catalog?.hint || '')
    record.hintEn = String(error?.hintEn || catalog?.hintEn || '')
    record.message = code ? `${text}（${code}）` : text
    this.log('warn', `editor: sync failed editId=${record.editId} hostId=${record.hostId} remotePath=${record.remotePath} outcome=${record.outcome || 'none'} reason=${text.slice(0, 120)}`)
  }

  // ── SFTP writes + remote move ──────────────────────────────────────────

  async writeRemoteBuffer(host, remotePath, buffer, mode = 0o600) {
    // PERF-01/PERF-02：共享通道 + 窗口 4 的流水线写；fake 通道没有 open/write
    // 能力时 sftpWriteBuffer 内部退回 writeFile（语义等价）。
    await withSftp(this.ssh, host, async (sftp) => {
      await sftpWriteBuffer(sftp, remotePath, buffer, { mode })
    })
  }

  async chmodRemote(host, remotePath, mode) {
    await withSftp(this.ssh, host, async (sftp) => {
      await sftpCall(sftp, 'chmod', remotePath, mode)
    })
  }

  async unlinkRemote(host, remotePath) {
    try {
      await withSftp(this.ssh, host, async (sftp) => {
        await sftpCall(sftp, 'unlink', remotePath)
      })
    } catch {
      // best effort: never fail the sync because the temp file was already gone
    }
  }

  async moveRemoteIntoPlace(host, from, to) {
    const platform = await this.remotePlatform(host)
    const command = platform === 'windows'
      ? `powershell -NoProfile -NonInteractive -Command "Move-Item -Force -LiteralPath ${psQuote(from)} -Destination ${psQuote(to)}"`
      : `mv -f ${q(from)} ${q(to)}`
    const result = await this.targets.exec(host, command, { timeoutMs: 20000 })
    if (result?.code !== 0) {
      const detail = String(result?.stderr || result?.stdout || '').trim()
      const error = new Error(detail || `远端文件替换失败（exit ${result?.code ?? '?'}）`)
      // The remote shell ran and rejected the rename: the target file is
      // provably untouched. A thrown `exec` (timeout/transport loss) is not
      // definitive and must stay "unknown" in the caller.
      error.definitive = true
      error.code = classifyMessage(detail)
      throw error
    }
  }

  async remotePlatform(host) {
    const key = String(host?.id || host?.deviceId || host?.host || '') || 'host'
    if (this.platformByHost.has(key)) return this.platformByHost.get(key)
    let platform = 'posix'
    try {
      const uname = await this.targets.exec(host, 'uname -s', { timeoutMs: 5000 })
      const text = String(uname?.stdout || '').toLowerCase()
      if (/mingw|msys|windows|cygwin/u.test(text)) platform = 'windows'
    } catch {
      platform = 'posix'
    }
    if (platform === 'posix') {
      try {
        const ver = await this.targets.exec(host, 'cmd /c ver', { timeoutMs: 3000 })
        if (ver?.code === 0 && /windows/iu.test(String(ver.stdout || ''))) platform = 'windows'
      } catch {
        // not a Windows remote
      }
    }
    this.platformByHost.set(key, platform)
    return platform
  }

  // ── status projection ──────────────────────────────────────────────────

  publicStatus(record) {
    return {
      state: record.state,
      localMtimeMs: record.baseline.localMtimeMs,
      remoteMtimeMs: record.baseline.remoteMtimeMs,
      message: record.message || '',
      lastSyncedAt: record.lastSyncedAt || '',
      // `outcome` tells the client whether a failed save provably did not run
      // (`not-executed`) or may have landed (`unknown`); `code`/`hint` feed the
      // error row without a second round trip.
      outcome: record.outcome || '',
      code: record.code || '',
      hint: record.hint || '',
      hintEn: record.hintEn || '',
      baseline: {
        mtimeMs: record.baseline.remoteMtimeMs,
        size: record.baseline.remoteSize,
        sha256: record.baseline.sha256
      },
      // Extra (additive) detail for the conflict summary in the preview bar; the
      // E.2 shape above stays exactly as specified.
      conflict: record.conflict
        ? {
            localSha256: record.conflict.localSha256,
            localSize: record.conflict.localSize,
            remoteSha256: record.conflict.remoteSha256,
            remoteMtimeMs: record.conflict.remoteMtimeMs,
            remoteSize: record.conflict.remoteSize
          }
        : null
    }
  }

  openResult(record) {
    return {
      editId: record.editId,
      localPath: record.localPath,
      editor: { kind: record.editor.kind, command: record.editor.command, name: record.editor.name },
      baseline: {
        mtimeMs: record.baseline.remoteMtimeMs,
        size: record.baseline.remoteSize,
        sha256: record.baseline.sha256
      },
      size: record.baseline.remoteSize,
      mtime: record.baseline.remoteMtimeMs
    }
  }

  // ── helpers ────────────────────────────────────────────────────────────

  requireEdit(editId) {
    const id = String(editId || '')
    if (!EDIT_ID_RE.test(id)) throw editMissingError()
    const record = this.edits.get(id)
    if (!record) throw editMissingError()
    // 任何按 id 的交互（状态轮询/保存/放弃本地/停止）都算会话还在用。
    record.lastActivityAt = this.now()
    return record
  }

  stopTimers(record) {
    record.closed = true
    if (record.debounceTimer) {
      clearTimeout(record.debounceTimer)
      record.debounceTimer = null
    }
    if (record.pollTimer) {
      clearInterval(record.pollTimer)
      record.pollTimer = null
    }
    if (record.watcher) {
      try {
        record.watcher.close()
      } catch {
        // already closed
      }
      record.watcher = null
    }
  }

  async chmodIgnore(target, mode) {
    try {
      await this.fs.chmod(target, mode)
    } catch {
      // Windows only toggles the write bit; the mode constant is best effort
    }
  }

  isInsideEditRoot(target) {
    const root = this.editRoot.endsWith(sep) ? this.editRoot : `${this.editRoot}${sep}`
    return String(target).startsWith(root)
  }

  async removeLocalDir(localDir) {
    const target = String(localDir || '')
    if (!target || !this.isInsideEditRoot(target)) return
    try {
      await this.fs.rm(target, { recursive: true, force: true })
    } catch {
      // ignore: stale cleanup catches it after the TTL
    }
  }
}