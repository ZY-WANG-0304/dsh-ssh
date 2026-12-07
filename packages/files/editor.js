// Local editor bridge for remote files, ported into the split `files` package.
//
// This is a faithful port of the legacy `lib/editor.js` EditorManager: one
// session per open file, the remote bytes downloaded into
// `<scratch root>/edit/<editId>/<basename>`, the local editor launched on that
// path, and changes pushed back with a temp-file + rename so the remote never
// sees a half-written file. Conflict handling is explicit: when the remote
// moved past the baseline the session reports `conflict` and only a forced
// upload overwrites it. The session table, watcher/poll timers, bounded B-06
// conflict diff, local-editor probe order, 7-day TTL cleanup, the sync state
// machine (`clean`/`dirty`/`syncing`/`conflict`/`error`) and the status
// projection are kept 1:1.
//
// The only change is the seam. The legacy manager took `{ store, targets, ssh }`
// and reached into the store root, the TargetPool and the raw SFTP channel; this
// manager takes `{ core }` — the frozen core service from
// `docs/core-service-contract.md` §18 — and uses only:
//
//   core.files.localScratchRoot()                                 -> absolute local scratch root
//   core.files.stat({ hostId, path })                             -> { path, dir, size, mtimeMs, mode }
//   core.files.readBytes({ hostId, path, maxBytes, binaryCheck }) -> { path, buffer, size, mtimeMs, mode }
//   core.files.writeBytes({ hostId, path, content, mode })
//   core.files.chmod({ hostId, path, mode })
//   core.files.unlink({ hostId, path })
//   core.files.moveIntoPlace({ hostId, from, to })                // carries `definitive: true`
//   core.state.getHost(hostId)                                    -> { id, name, kind } | null
//   core.state.getSettings()                                      -> { localEditor }
//
// Deliberate seam differences (the only ones):
// 1. Every method takes `hostId: string` instead of a host record (§18.1: the
//    feature locates a target by id and never hands core a record). The session
//    record keeps `hostId` and no longer keeps a host copy.
// 2. `editRoot` was a synchronous getter over `store.root`; it is now
//    `await this.editRoot()` because `core.files.localScratchRoot()` is async.
//    Its three call sites follow, and `isInsideEditRoot` becomes async too.
// 3. `detectEditor()` was synchronous over `store.settings`; it is now async
//    because the configured editor comes from `core.state.getSettings()`.
// 4. `remotePlatform` is gone: `core.files.moveIntoPlace` decides the platform
//    internally (§18.3 keeps that decision out of the feature), so the
//    per-host platform cache and the `mv -f`/`Move-Item -Force` command text
//    live in core. `definitive: true` still arrives on the thrown error, which
//    is what `failureOutcome` needs to tell `not-executed` from `unknown`.
// 5. The legacy module also exported the SFTP read helpers that
//    `lib/routes/files-extra.js` used for preview/download (`statRemoteFile`,
//    `readRemoteBuffer`, `readRemotePrefix`, `openRemoteReadStream`,
//    `decodeUtf8Prefix`, `utf8PrefixEnd`). Those are transport, not editor
//    state: the files routes take them from `core.files.stat` / `readText` /
//    `openReadStream` / `readBytes`, so this module exports the manager and its
//    limits only. `PREVIEW_MAX_BYTES`/`PREVIEW_MIN_BYTES` stay exported because
//    the files route port reads the preview window from here.
//
// Like the split terminal manager this file is deliberately self-contained:
// `randomId`, `nowIso` and `errorText` are reproduced locally below instead of
// importing `lib/util.js`, so the only legacy module left is the error catalog
// (`lib/errors.js`), which core's own files adapter also imports. It must never
// import `lib/editor.js`, `lib/store.js`, `lib/targets.js`, `lib/ssh.js`,
// `lib/routes/files-extra.js` or `lib/index.js`.

import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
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
import { ERROR_CATALOG, classifyMessage } from './vendor/errors.js'

export const MAX_EDIT_BYTES = 10 * 1024 * 1024
export const BINARY_SAMPLE_BYTES = 8192
// Exported for parity with the legacy module, but no longer used here: core now
// owns the `<store root>/edit` path (§18.4 `localScratchRoot`), so the feature
// never joins it itself. Kept so the value stays the single source of truth for
// anything that still needs the directory name.
export const EDIT_DIR = 'edit'
export const WATCH_DEBOUNCE_MS = 800
export const POLL_FALLBACK_MS = 1500
export const EDIT_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const EDIT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
// The preview panel is a read of at most 256 KiB; the editor's 10 MiB cap does
// not apply to it. The extra byte detects truncation. Kept exported for the
// files routes' preview window (the transport itself lives in core).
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

/** Local copy of `lib/util.js` randomId: the package must not import lib/util. */
function randomId(prefix = 'ws') {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

/** Local copy of `lib/util.js` nowIso. */
function nowIso() {
  return new Date().toISOString()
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

function codedError(code, message, hint = '') {
  const error = new Error(message)
  error.code = code
  if (hint) error.hint = hint
  return error
}

function missingFileError() {
  return codedError('file-missing', '文件不存在或不可读')
}

function editMissingError() {
  return codedError('edit-not-found', '编辑会话不存在或已结束')
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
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
 * `core` is the only transport. Injectable seams (all optional): `fs` (promise
 * API + `existsSync`/`watch`), `spawn`, `spawnSync`, `now`, `platform`, `env`,
 * `homedir`. The plugin passes none of them; tests pass fakes for the GUI and
 * the clock.
 */
export class EditorManager {
  constructor({ core, log = () => {}, fs, spawn, spawnSync, now, platform, env, homedir } = {}) {
    // The remote seam is the core service, so a missing surface is a wiring bug:
    // fail here instead of inside the constructor's fire-and-forget `cleanup()`.
    if (!core || typeof core !== 'object') throw new TypeError('EditorManager requires the core service')
    for (const method of ['stat', 'readBytes', 'writeBytes', 'chmod', 'unlink', 'moveIntoPlace', 'localScratchRoot']) {
      if (typeof core.files?.[method] !== 'function') throw new TypeError(`Expected core.files.${method}`)
    }
    for (const method of ['getHost', 'getSettings']) {
      if (typeof core.state?.[method] !== 'function') throw new TypeError(`Expected core.state.${method}`)
    }
    this.core = core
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
    this.detectedEditor = undefined
    this.detectedFor = ''
    this.disposed = false
    // Stale temp dirs are harmless but never cleaned otherwise (crashes leave
    // them behind), so startup does one pass. Best effort: constructor callers
    // may not have the dir yet.
    void this.cleanup()
  }

  /**
   * Root of every local edit temp directory. Async because the path now comes
   * from `core.files.localScratchRoot()` (§18.4) instead of `store.root`.
   */
  async editRoot() {
    return await this.core.files.localScratchRoot()
  }

  // ── public API ─────────────────────────────────────────────────────────

  /**
   * Download one remote file, open the local editor, and start watching.
   * Rejects with `editor-unavailable`/`file-too-large`/`file-binary` or the
   * internal `file-missing`/`file-is-directory` (routes map those to plain
   * 404/400 answers, per E.2).
   */
  async openLocal(hostId, inputPath) {
    if (this.disposed) throw codedError('editor-unavailable', '本机编辑器服务已停止')
    const remotePath = String(inputPath || '').trim()
    if (!hostId || !remotePath) throw missingFileError()
    // §18.1: only `{ id, name, kind }` comes back, and `kind` is the only field
    // the editor ever needed from the record.
    const host = await this.core.state.getHost(String(hostId))
    // The route resolves the device before calling this; a record that vanished
    // in between keeps the route's own wording instead of being called a WSL box.
    if (!host) throw codedError('editor-unavailable', '设备不存在或已删除')
    if (host.kind !== 'ssh') {
      throw codedError('editor-unavailable', '只有 SSH 设备支持用本机编辑器打开文件', '本机编辑器只适用于 SSH 设备；WSL/Docker 设备请直接下载文件。')
    }
    await this.cleanup()
    const source = await this.readRemoteForEdit(hostId, remotePath)
    const editId = randomId('edit')
    const localDir = join(await this.editRoot(), editId)
    const name = safeBaseName(remotePath)
    const localPath = join(localDir, name)
    let record = null
    try {
      await this.fs.mkdir(localDir, { recursive: true, mode: 0o700 })
      await this.chmodIgnore(localDir, 0o700)
      await this.fs.writeFile(localPath, source.buffer, { mode: 0o600 })
      await this.chmodIgnore(localPath, 0o600)
      const localStat = await this.fs.stat(localPath)
      const editor = await this.detectEditor()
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
        hostId: String(hostId || ''),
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
      const source = await this.readRemoteForEdit(record.hostId, record.remotePath)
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
    // `localScratchRoot()` can fail (core closed, runtime not ready). The legacy
    // sweep answered `{removed:0}` whenever the root was unreadable, and the
    // constructor fires this pass without awaiting it, so keep that contract.
    let root = ''
    try {
      root = await this.editRoot()
    } catch {
      return { removed: 0 }
    }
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
      if (!await this.isInsideEditRoot(target)) continue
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

  /** Stop every session (plugin dispose). */
  async dispose() {
    this.disposed = true
    for (const record of [...this.edits.values()]) {
      await this.stop(record.editId)
    }
  }

  // ── remote reads ───────────────────────────────────────────────────────

  async readRemoteForEdit(hostId, remotePath, options = {}) {
    const binaryCheck = options.binaryCheck !== false
    const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_EDIT_BYTES
    // §18.2 hard requirement: `readBytes` stats and reads in ONE SFTP session,
    // which is exactly what the legacy `readRemoteForEdit` did. Splitting it into
    // `stat` + read would reopen the check/use race the conflict check relies on.
    const read = await this.core.files.readBytes({ hostId, path: remotePath, maxBytes, binaryCheck })
    // `RemoteBytes` carries no `dir` flag: a directory is rejected by the core
    // call itself (`file-is-directory`), so the caller's shape stays the legacy
    // `{ buffer, attrs: { size, mtimeMs, mode, dir } }`.
    const attrs = {
      size: read.size != null ? Number(read.size) : null,
      mtimeMs: read.mtimeMs != null ? Number(read.mtimeMs) : null,
      mode: Number(read.mode) || 0,
      dir: false
    }
    return { buffer: read.buffer, attrs }
  }

  async statRemote(hostId, remotePath) {
    return await this.core.files.stat({ hostId, path: remotePath })
  }

  // ── editor detection + launch ──────────────────────────────────────────

  /**
   * Detection order: settings.localEditor (whole string is the command, no
   * argument splitting) → `code` → `cursor` → platform default. Bounded by a
   * small budget so a missing PATH tool cannot stall the request. Async because
   * the configured value now comes from `core.state.getSettings()`.
   */
  async detectEditor() {
    const settings = await this.core.state.getSettings()
    const configured = String(settings?.localEditor || '').trim()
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
      attrs = await this.statRemote(record.hostId, record.remotePath)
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
        const current = await this.readRemoteForEdit(record.hostId, record.remotePath, {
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
      const current = await this.readRemoteForEdit(record.hostId, record.remotePath, {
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
      await this.writeRemoteBuffer(record.hostId, tempPath, buffer, 0o600)
      phase = 'move'
      await this.moveRemoteIntoPlace(record.hostId, tempPath, record.remotePath)
      committed = true
      phase = 'mode'
      const mode = record.baseline.remoteMode
      if (mode > 0) await this.chmodRemote(record.hostId, record.remotePath, mode)
      phase = 'confirm'
      const attrs = await this.statRemote(record.hostId, record.remotePath)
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
      if (!committed) await this.unlinkRemote(record.hostId, tempPath)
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

  // ── remote writes ──────────────────────────────────────────────────────

  async writeRemoteBuffer(hostId, remotePath, buffer, mode = 0o600) {
    // §18.3 `writeBytes` is the legacy `writeRemoteBuffer`: one SFTP channel,
    // `writeFile` with the given mode.
    await this.core.files.writeBytes({ hostId, path: remotePath, content: buffer, mode })
  }

  async chmodRemote(hostId, remotePath, mode) {
    await this.core.files.chmod({ hostId, path: remotePath, mode })
  }

  async unlinkRemote(hostId, remotePath) {
    try {
      await this.core.files.unlink({ hostId, path: remotePath })
    } catch {
      // best effort: never fail the sync because the temp file was already gone
    }
  }

  /**
   * Atomic replace. The platform decision (`mv -f` vs `Move-Item -Force`) and
   * the `definitive: true` marker on a rejected rename live in core (§18.3);
   * this call only forwards the two paths.
   */
  async moveRemoteIntoPlace(hostId, from, to) {
    await this.core.files.moveIntoPlace({ hostId, from, to })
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

  async isInsideEditRoot(target) {
    const root = await this.editRoot()
    const prefix = root.endsWith(sep) ? root : `${root}${sep}`
    return String(target).startsWith(prefix)
  }

  async removeLocalDir(localDir) {
    const target = String(localDir || '')
    if (!target || !await this.isInsideEditRoot(target)) return
    try {
      await this.fs.rm(target, { recursive: true, force: true })
    } catch {
      // ignore: stale cleanup catches it after the TTL
    }
  }
}
