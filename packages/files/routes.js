// Files, editor and transfer routes for the split files capability package:
// 21 exact endpoints, ported one-for-one from three legacy route modules.
//
// Sources (all under `lib/routes/`):
//   * `files.js`       -> /ssh-remote/remote/{list,read,mkdir}
//                         /ssh-remote/local/{pick,list,list-files,mkdir}
//   * `files-extra.js` -> /ssh-remote/files/{stat,preview,download,open-local,
//                         edit-status,conflict-diff,upload,discard-local,
//                         stop-edit}
//   * `transfer.js`    -> /ssh-remote/transfer/{enqueue,status,list,cancel,retry}
//
// `/ssh-remote/jobs` is deliberately NOT ported: `docs/core-service-contract.md`
// §18.10 decision 1 moves the job snapshot to the core, and
// `packages/host-core/route-registry.js` reserves that path for the core owner.
// The files package owns the five `/ssh-remote/{files,editor,transfer,remote,
// local}` prefixes only.
//
// Request bodies, status codes and response shapes are the legacy ones, field
// for field. Every deliberate difference is about *where a dependency comes
// from*, never about what the wire carries:
//
// 1. Remote work goes through the frozen core service (§18) instead of
//    `store`/`pool`/`manager`: `core.state.getHost(id)` replaces
//    `store.host(id)`, and `core.files.{listDirectory,readText,stat,readBytes,
//    openReadStream,makeDirectory}` replace the `RemoteManager`/`TargetPool`
//    calls. The local half (`/local/*`) still uses `node:fs/promises` directly:
//    those paths are this machine's, not a remote's, so no core method exists
//    for them.
// 2. HTTP helpers come from the neutral `lib/http-routes.js`, never from
//    `lib/routes/support.js` (which would drag native/local/targets/SSH
//    concerns into a split feature package). `expandLocal` and `localListing`
//    are local copies of the two helpers that module owns.
// 3. `sendRedactedError` is not imported: it must stay in `lib/routes/transfer.js`
//    for `hosts-extra.js` and `ssh-config-routes.js`. A failure body is built
//    from the core's 5-field `redactError` DTO (§18.4) plus `ok:false`, and then
//    gains `stage`/`action` from `lib/errors.js` by code — which is exactly what
//    legacy `sendError` did through `enrichFailure`, so the bodies stay
//    equivalent. 0.6.0 Wave 7B (audit H-5) removed the one exception: six of the
//    seven `/remote/*` and `/local/*` failure sites used to answer a bare
//    `{ok,error}` text body (the seventh, `/local/list-files`, already sent the
//    coded one); they now all send the same 6-field contract as legacy
//    `sendRedactedError` (`lib/routes/files.js`), so one browser-side branch
//    sees one shape in both deployment modes. The text is still redacted
//    through the same core DTO before it reaches the wire (W4B F-05 / SEC-06).
//    0.6.0 Wave 7C finished the same job for the `/files/*` panel routes: their
//    `replyFailure` used to send the raw producer error (the default branch) or
//    a raw `error.message` (the directory branch), which let the local editor's
//    spawn path reach a 400 body; both now go through `sendRedacted`/the core
//    DTO too, and only E.2's deliberate code-free 404 answers stay plain text.
//    0.6.0 Wave 7E closed the last readable surface of that chain: the
//    `/files/edit-status` **200** body carries `EditorManager`'s status
//    snapshot, whose `message` is built by `markError` from the raw error text
//    (a local fs failure can spell the edit temp/home directory). It is masked
//    with the vendored `redactText` before the 200 is sent; the failure bodies
//    are unchanged.
// 4. The device record is resolved once per request and only its `kind` is used,
//    for the one legacy decision that depended on it: whether
//    `/files/download` may stream raw bytes (SSH) or must answer base64
//    (WSL/Docker).
//
// One wire-level consequence of the core contract is noted at the route that
// shows it: `/remote/mkdir` now sends the coded failure body, and the core
// throws a coded `file-missing` for an illegal directory name (§18.3) where
// legacy threw a bare, code-free error. The readable message is unchanged; the
// code/hint come from the frozen core contract instead of being derived from a
// Chinese sentence `enrichFailure` cannot classify. Every other failure on these
// two prefixes keeps its own code (an `EACCES`/`ENOENT`/`EEXIST` errno stays
// that errno and gets no catalog hint), so a *local* filesystem failure is never
// dressed up as a remote-runtime one. An oversized WSL/Docker download keeps the
// core's `file-too-large` wording instead of the legacy private one.

import { mkdir, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { ERROR_CATALOG, actionForCode, stageForCode } from './vendor/errors.js'
import { readBody, sendJson } from './vendor/http-routes.js'
import { redactText } from './vendor/util.js'

const REMOTE = '/ssh-remote/remote'
const LOCAL = '/ssh-remote/local'
const FILES = '/ssh-remote/files'
const TRANSFER = '/ssh-remote/transfer'

// Base64 over the JSON carrier is the fallback for a transport that cannot
// stream raw bytes (WSL/Docker, and the Desktop connection carrier). Raw SFTP
// streaming has no such cap; this only bounds the JSON answer.
export const DOWNLOAD_FALLBACK_MAX = 25 * 1024 * 1024

// `/remote/read` window, copied from legacy `TargetPool.readFile`: default
// 256 KiB, clamped into 1 KiB..1 MiB. The core's `readText` clamps the union of
// both of its call sites, so the route keeps passing these numbers explicitly.
export const REMOTE_READ_DEFAULT_BYTES = 256 * 1024
export const REMOTE_READ_MIN_BYTES = 1024
export const REMOTE_READ_MAX_BYTES = 1024 * 1024

// Preview window (E.2): default 256 KiB, clamped into 1 KiB..256 KiB.
export const PREVIEW_MAX_BYTES = 256 * 1024
export const PREVIEW_MIN_BYTES = 1024

/** The two directions `enqueue` accepts; anything else is a request error. */
const OPS = Object.freeze(['upload', 'download'])

/**
 * Body keys that would mean "the client is sending file content". Uploads are
 * paths only, so this is checked before the manager runs: a mistaken client gets
 * one clear answer instead of a silent upload of nothing.
 */
const INLINE_KEYS = Object.freeze(['content', 'contents', 'body', 'data', 'base64', 'buffer', 'text'])

/**
 * The code for "the task id this request names is not in the queue". Terminal
 * tasks are swept 10 minutes after they end, so a 404 always means "that
 * transfer is over and forgotten", and the next step is to enqueue it again.
 */
const TASK_GONE = 'transfer-not-found'

// ── shared helpers ───────────────────────────────────────────────────────

function codedError(code, message, hint = '', hintEn = '') {
  const error = new Error(message || code)
  error.code = code
  if (hint) error.hint = hint
  if (hintEn) error.hintEn = hintEn
  return error
}

function methodNotAllowed(res) {
  return sendJson(res, 405, { ok: false, error: 'method not allowed' })
}

function missingFileError() {
  return codedError('file-missing', '文件不存在或不可读')
}

// `directoryError` has no port-side copy: the core throws `file-is-directory`
// itself (from `stat`/`readBytes`/`openReadStream` pre-stat), so the only job
// left here is turning that code into the legacy 400 in `replyFailure`.

function editorMissingError() {
  return codedError('editor-unavailable', '本机编辑器服务未就绪', '等插件全部启动后再试，或重启 DSH。')
}

/** SFTP-level failures mean "missing or unreadable"; catalog errors stay actionable. */
const PLAIN_CODES = new Set(['file-missing', 'file-is-directory', 'edit-not-found'])

function mapMissingError(error) {
  const code = String(error?.code || '')
  if (code && (ERROR_CATALOG[code] || PLAIN_CODES.has(code))) throw error
  throw missingFileError()
}

function posixName(path) {
  const parts = String(path || '').split('/').filter(Boolean)
  return parts.pop() || String(path || '')
}

function rfc5987(value) {
  return encodeURIComponent(String(value || 'download')).replace(/['()*]/gu, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** Integer permission bits -> the three-digit octal text the client shows. */
function modeText(mode) {
  const value = Number(mode)
  if (!Number.isFinite(value) || value <= 0) return ''
  return (value & 0o777).toString(8).padStart(3, '0')
}

function isoOrNull(ms) {
  const value = Number(ms)
  return Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : null
}

/**
 * Local copy of `lib/routes/support.js` `expandLocal`: '' and '~' mean the local
 * home, '~/' and '~\' expand against it, anything else is resolved as given.
 */
function expandLocal(input) {
  const text = String(input || '').trim()
  if (!text) return homedir()
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return join(homedir(), text.slice(2))
  return resolve(text)
}

/** Local copy of `lib/routes/support.js` `localListing`: folders only, one level. */
async function localListing(input) {
  const target = expandLocal(input)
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

/**
 * Every "that local folder is not usable" answer uses the file panel's existing
 * code (`file-missing`, thrown for the same family by the preview routes), so
 * the upload picker adds no code of its own. None of these messages ever spell
 * the requested path: see the catch block in `/local/list-files`.
 */
function listFilesError(message, hint, hintEn) {
  const error = new Error(message)
  error.code = 'file-missing'
  error.hint = hint
  error.hintEn = hintEn
  return error
}

/** The folder itself could not be read: name the reason, never the path. */
function listFilesOpenError(error) {
  const code = String(error?.code || '')
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return listFilesError(
      '这个本机目录不存在或不可读',
      '确认路径拼写，或从本机文件浏览器重新选择目录。',
      'Check the spelling, or pick the folder again from the local file browser.'
    )
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return listFilesError(
      '没有权限读取这个本机目录',
      '换一个有读权限的目录，或在系统里给它授权。',
      'Choose a folder you can read, or grant this app access to it.'
    )
  }
  return error
}

/** Preview window: default 256 KiB, clamped into 1 KiB..256 KiB (E.2). */
function previewLimit(input) {
  const value = Number(input)
  if (!Number.isFinite(value) || value <= 0) return PREVIEW_MAX_BYTES
  return Math.max(PREVIEW_MIN_BYTES, Math.min(Math.floor(value), PREVIEW_MAX_BYTES))
}

/**
 * `/remote/read` window, byte-for-byte the legacy `TargetPool.readFile` clamp.
 * The `||` is deliberate: a missing, empty or non-numeric value falls back to
 * 256 KiB, while a negative number lands on the 1 KiB floor.
 */
function readWindow(input) {
  return Math.max(REMOTE_READ_MIN_BYTES, Math.min(Number(input) || REMOTE_READ_DEFAULT_BYTES, REMOTE_READ_MAX_BYTES))
}

/**
 * E.2 keeps two failures code-free (missing file and unknown edit session): a
 * 404 with the plain Chinese sentence and nothing else (docs/0.5.0-spec.md E.2).
 * `sendJson` enriches every `{ok:false,error}` body through the catalog
 * PATTERNS, which — now that `file-missing`/`edit-not-found` exist in the
 * vendored `errors.js` — would attach a code to these deliberate plain answers.
 * The classification table serves callers that surface a code; it must not
 * override a route's code-free decision, so these answers write the body
 * themselves (same headers as `sendJson`, no `enrichFailure`).
 */
function sendPlainJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** A non-empty list of strings; a lone string is refused (the contract is an array). */
function stringList(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} 必须是字符串数组`)
  const rows = []
  for (const row of value) {
    if (typeof row !== 'string') throw new Error(`${label} 里每一项都必须是字符串`)
    const text = row.trim()
    if (text) rows.push(text)
  }
  return rows
}

/**
 * Upload sources: this machine's absolute paths and nothing else. The manager
 * stats them as-is (no `~` expansion), so a relative spelling would fail there
 * as a bare ENOENT and point the user at the wrong fix; it is refused here with
 * the same code the manager would have used.
 */
function absolutePathList(value) {
  const rows = stringList(value, 'localPaths')
  for (const path of rows) {
    if (isAbsolute(path)) continue
    throw codedError(
      'transfer-source-missing',
      '上传只接受本机的绝对路径',
      '上传源用本机文件浏览器或选择器给出的绝对路径，不要写相对路径或 ~。',
      'Pass an absolute path from the local file browser or the native picker; relative paths and ~ cannot be uploaded.'
    )
  }
  return rows
}

function hasContent(value) {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0
  return true
}

function assertNoInlineContent(body) {
  const value = body && typeof body === 'object' ? body : {}
  const rows = [value, ...(Array.isArray(value.files) ? value.files : [])]
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    for (const key of INLINE_KEYS) {
      if (!hasContent(row[key])) continue
      throw new Error('上传只接受本机路径，不接受文件内容（字节由 Host 侧流式读取）')
    }
  }
}

/** 404 only for "the record this request names is gone"; every other failure is 400. */
function statusForError(error) {
  const code = String(error?.code || '')
  if (code === 'host-not-found') return 404
  if (code === TASK_GONE) return 404
  // A retry of a task that is still moving (or a queue that is full) is a
  // conflict with the queue's current state, not a bad request: the same request
  // works once the task ends, so 409 keeps `retry` idempotent for a UI that
  // retries on click.
  if (code === 'transfer-busy') return 409
  return 400
}

function goneError() {
  return codedError(
    TASK_GONE,
    '传输任务不存在或已过期',
    '终态任务只保留 10 分钟。需要的话重新入队；还在传的任务刷新列表即可。',
    'A finished transfer is only kept for 10 minutes. Enqueue it again if you still need it; refresh the list for a task that is still running.'
  )
}

// ── route table ──────────────────────────────────────────────────────────

/**
 * Build the 21 exact route definitions of the files capability.
 *
 * @param {object} options
 * @param {object} options.core     frozen core service (§18); required
 * @param {object} options.editor   `EditorManager` instance; required
 * @param {object} options.transfer `TransferManager` instance; required
 * @param {object} [options.ctx]    Host context, for `directoryPicker`
 * @param {Function} [options.log]  `(level, message)` sink
 * @returns {Array<{kind: 'exact', path: string, methods: string[], handler: Function}>}
 */
export function createFilesRoutes({ core, editor, transfer, ctx, log = () => {} } = {}) {
  if (!core || typeof core !== 'object') throw new TypeError('Expected the core service for the files routes')
  for (const method of ['listDirectory', 'readText', 'stat', 'readBytes', 'openReadStream', 'makeDirectory', 'redactError']) {
    if (typeof core.files?.[method] !== 'function') throw new TypeError(`Expected core.files.${method}`)
  }
  if (typeof core.state?.getHost !== 'function') throw new TypeError('Expected core.state.getHost')
  if (!editor || typeof editor.openLocal !== 'function') throw new TypeError('Expected an EditorManager for the files routes')
  if (!transfer || typeof transfer.enqueueUpload !== 'function' || typeof transfer.enqueueDownload !== 'function') {
    throw new TypeError('Expected a TransferManager for the transfer routes')
  }

  /**
   * Device lookup for one request. Legacy `store.host(id)` answered `null` for an
   * unknown id; the core throws on an empty one, so the guard lives here and the
   * null answer is preserved.
   */
  const hostOf = async (id) => {
    const key = String(id || '')
    if (!key.trim()) return null
    return await core.state.getHost(key)
  }

  /**
   * W5B P2-F1: the one sentence a failure body gets when the core itself can no
   * longer process it. `redactError` starts with `assertOpen()`
   * (`packages/host-core/files-access.js`), and the facade wraps the call with
   * its own closed flag, so a request that fails *after* the runtime was
   * disposed would throw from the redaction itself (`files-closed` / `Core
   * facade is disposed`). A failure body must never throw: the carriers return
   * the handler promise to the host without a catch, so a rejected handler
   * becomes an unhandled rejection and Node treats that as fatal.
   *
   * The fallback is deliberately code-free: `files-closed` is not a catalog
   * code, and inventing one would change the §18.4 surface. It is also a fixed
   * sentence instead of the raw error text, because this side cannot guarantee
   * a mask for an arbitrary message once the core is down.
   */
  const CLOSED_FAILURE_TEXT = '文件服务已经停止，等插件重新加载后再试。'

  /**
   * Last-resort masking for the fallback: the route still owns the path strings
   * this very request named, so even a future fallback wording that spells one
   * of them stays masked. `[local path]` is the same placeholder `redactText`
   * uses for this machine's layout.
   */
  const maskRequestedPaths = (text, paths) => {
    let out = String(text)
    for (const path of paths) {
      if (typeof path !== 'string' || !path) continue
      out = out.split(path).join('[local path]')
    }
    return out
  }

  /**
   * The core's 5-field redacted DTO (§18.4). `paths` are the strings this very
   * request named, which are exactly what an fs error would echo back.
   *
   * W5B P2-F1: never let the redaction itself reject the handler. Every failure
   * body on these routes (all seven `/remote/*` and `/local/*` sites included)
   * and the picker's `browse` reason inherit the guard from here.
   */
  const redact = (error, paths = []) => {
    try {
      return core.files.redactError(error, { paths })
    } catch {
      return {
        code: '',
        message: maskRequestedPaths(CLOSED_FAILURE_TEXT, paths),
        hint: '',
        hintEn: '',
        retryable: false
      }
    }
  }

  /**
   * One failure body whose readable halves never carry this machine's layout.
   * Legacy built it with `sendRedactedError` (redactText over message/hint/
   * hintEn) and let `enrichFailure` derive `stage`/`action` from the code; the
   * core redacts the same three fields, and the two evidence fields are derived
   * here the same way.
   *
   * 0.6.0 Wave 7B (audit H-5): this is now the **only** failure body for the
   * ported `/remote/*` and `/local/*` routes, not just the `/files/*` and
   * `/transfer/*` ones. Legacy `lib/routes/files.js` sends the same 6 fields from
   * `sendRedactedError`, so both deployment modes answer one shape; the old
   * text-only body also let `sendJson`'s `enrichFailure` re-classify the text,
   * which turned a local `EACCES`/`ENOENT` into the remote-runtime hint (wrong
   * direction). An errno code is not in `ERROR_CATALOG`, so it keeps `hint:''`;
   * only a real remote-runtime code carries that hint.
   *
   * W5B P2-F1: when the runtime is already disposed, `redact` degrades to its
   * fixed code-free sentence instead of rejecting (see its comment above). This
   * builder still sends the same 6-field shape in that window, with empty
   * `code`/`hint`/`hintEn` and `retryable:false`.
   *
   * 0.6.0 Wave 7C: `extra` carries the additive fields a caller already owned
   * before this builder existed (`replyFailure` below forwards the editor's
   * `outcome`), so those bodies get the same redaction without a second
   * hand-built failure shape.
   */
  const sendRedacted = (res, status, error, paths = [], extra = {}) => {
    const dto = redact(error, paths)
    const body = {
      ok: false,
      error: dto.message,
      code: dto.code,
      hint: dto.hint,
      hintEn: dto.hintEn,
      retryable: dto.retryable
    }
    // Optional by contract: a failure without stage evidence sends no field at
    // all, so its body stays byte-identical to the legacy one.
    const stage = stageForCode(dto.code)
    if (stage) body.stage = stage
    const action = actionForCode(dto.code)
    if (action) body.action = action
    return sendJson(res, status, { ...body, ...extra })
  }

  /**
   * The `/files/*` panel routes' failure body (E.2).
   *
   * E.2 keeps two cases code-free: a missing file is a 404 with text only and an
   * unknown edit session is a 404; a directory stays on the coded path. Every
   * other failure keeps its catalog code and therefore goes through the same
   * `sendRedacted` DTO as the rest of this package.
   *
   * 0.6.0 Wave 7C: the default branch used to be a bare `sendError(res, 400,
   * error)`, which serialized the producer's raw message — `/files/open-local`
   * could therefore answer with the local editor's spawn path (the split
   * `editor.js` keeps that detail for diagnostics, exactly like legacy did).
   * The directory branch echoed `error.message` for the same class of failure.
   * Both readable halves are now masked by the core DTO, matching legacy
   * `lib/routes/files-extra.js` after W7B (H-4). The additive `outcome` field
   * ('' for ordinary failures, 'unknown' when an editor write may have landed)
   * stays on the body: the client uses it to pick the wording and to avoid a
   * blind retry.
   */
  const replyFailure = (res, error) => {
    const code = String(error?.code || '')
    if (code === 'file-missing') return sendPlainJson(res, 404, { ok: false, error: '文件不存在或不可读' })
    if (code === 'edit-not-found') return sendPlainJson(res, 404, { ok: false, error: '编辑会话不存在或已结束' })
    if (code === 'file-is-directory') {
      return sendJson(res, 400, { ok: false, error: redact(error).message || '该路径是目录，不能当作文件打开' })
    }
    return sendRedacted(res, 400, error, [], { outcome: String(error?.outcome || '') })
  }

  /**
   * The frozen snapshot, minus anything readable that could name this machine's
   * layout. The manager already promises path-free `error` text, so this is the
   * second belt for a failure that slipped through classification.
   *
   * The synthetic error carries no code on purpose: the snapshot's `error`
   * already holds the final code and hints, so `redactError` must only mask the
   * three text fields and must not re-derive anything from the catalog.
   */
  const redactTask = (task, paths = []) => {
    if (!task || typeof task !== 'object') return task
    const failure = task.error && typeof task.error === 'object' ? task.error : null
    if (!failure) return task
    const clean = redact({ code: '', message: failure.message, hint: failure.hint, hintEn: failure.hintEn }, paths)
    return {
      ...task,
      error: { ...failure, message: clean.message, hint: clean.hint, hintEn: clean.hintEn }
    }
  }

  const respond = (res, task, paths = []) => sendJson(res, 200, { ok: true, task: redactTask(task, paths) })

  /**
   * The editor's status snapshot, minus anything readable that could name this
   * machine's layout. This is the second 200 surface (after `redactTask`'s
   * transfer snapshot): `publicStatus().message` is built by
   * `EditorManager.markError` from the **raw** error text, so a local fs failure
   * can spell the edit temp directory or the home directory in a body that is
   * not an error response at all (W7C review F-D). The failure DTO only covers
   * `replyFailure`, never this success body.
   *
   * `redactText` is the vendored copy of the one redaction implementation the
   * package log sink already uses (no second rule set, no core round trip: a
   * status poll must keep working when the core is disposed). Normal prose,
   * remote paths, error codes and empty messages pass through unchanged.
   */
  const redactStatus = (status) => {
    if (!status || typeof status !== 'object' || typeof status.message !== 'string' || !status.message) return status
    return { ...status, message: redactText(status.message) }
  }

  /** Stream one SSH file straight to a Node response; the caller keeps headers. */
  const streamDownload = async (res, hostId, remotePath) => {
    const opened = await core.files.openReadStream({ hostId, path: remotePath })
    const name = posixName(remotePath)
    res.statusCode = 200
    res.setHeader('content-type', 'application/octet-stream')
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${rfc5987(name)}`)
    res.setHeader('cache-control', 'no-store')
    if (opened.size != null) res.setHeader('content-length', String(opened.size))
    await new Promise((resolvePromise) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        opened.close()
        resolvePromise()
      }
      opened.stream.once('error', () => {
        try {
          res.destroy?.()
        } catch {
          // response already gone
        }
        finish()
      })
      opened.stream.once('end', finish)
      res.once?.('close', finish)
      opened.stream.pipe(res)
    })
  }

  /**
   * The JSON fallback for a transport that cannot stream. `readBytes` is the
   * core's bounded read: it pre-stats (so a directory is still
   * `file-is-directory` and a missing path still `file-missing`) and enforces
   * the same 25 MiB ceiling the legacy reader kept private.
   */
  const readDownloadBuffer = async (hostId, remotePath) => {
    try {
      const read = await core.files.readBytes({ hostId, path: remotePath, maxBytes: DOWNLOAD_FALLBACK_MAX })
      return read.buffer
    } catch (error) {
      // A raw SFTP failure must not reach the body with its path in it.
      return mapMissingError(error)
    }
  }

  const routes = [
    // ── /ssh-remote/remote/* — remote browsing (lib/routes/files.js) ──────
    {
      path: `${REMOTE}/list`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          const url = new URL(req.url, 'http://localhost')
          const host = await hostOf(url.searchParams.get('hostId'))
          // Legacy wording, kept verbatim: this route has always answered a
          // missing device as a plain 400 rather than a coded 404.
          if (!host) throw new Error('host not found')
          const listing = await core.files.listDirectory({
            hostId: host.id,
            path: url.searchParams.get('path') || '~'
          })
          return sendJson(res, 200, { ok: true, ...listing })
        } catch (error) {
          // SEC-06 (F-05): mask this machine's layout in the readable half. W7B
          // (H-5): the body is now the same 6-field contract legacy sends, so a
          // raw errno keeps its own code (`EACCES`) instead of being
          // re-classified as a remote-runtime failure by `enrichFailure`.
          return sendRedacted(res, 400, error)
        }
      }
    },
    {
      path: `${REMOTE}/read`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          const url = new URL(req.url, 'http://localhost')
          const host = await hostOf(url.searchParams.get('hostId'))
          if (!host) throw new Error('host not found')
          const read = await core.files.readText({
            hostId: host.id,
            path: url.searchParams.get('path') || '~',
            maxBytes: readWindow(url.searchParams.get('maxBytes'))
          })
          // Exactly the four legacy fields: `readText` also reports `bytes`,
          // `size` and `mtimeMs`, which this endpoint never promised.
          return sendJson(res, 200, {
            ok: true,
            path: read.path,
            text: read.text,
            truncated: read.truncated,
            binary: read.binary
          })
        } catch (error) {
          return sendRedacted(res, 400, error)
        }
      }
    },
    {
      path: `${REMOTE}/mkdir`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const body = await readBody(req)
          const host = await hostOf(body?.hostId)
          if (!host) throw new Error('host not found')
          // §18.3 keeps the legacy order (strip separators, then reject an empty
          // or dotted remainder) but freezes the rejection as `file-missing`,
          // where legacy threw a codeless error. The readable message is the
          // same in both modes; W7B (H-5) now sends the coded core DTO, so this
          // route answers the frozen contract instead of a text-only body.
          const created = await core.files.makeDirectory({
            hostId: host.id,
            path: String(body?.path || '~'),
            name: String(body?.name || '')
          })
          return sendJson(res, 200, { ok: true, path: created.path })
        } catch (error) {
          return sendRedacted(res, 400, error)
        }
      }
    },

    // ── /ssh-remote/local/* — this machine's filesystem (files.js) ────────
    {
      path: `${LOCAL}/pick`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const picker = typeof ctx?.get === 'function' ? ctx.get('directoryPicker') : null
          if (picker && typeof picker.capability === 'function') {
            const capability = await picker.capability()
            if (capability?.kind === 'native' && typeof capability.pick === 'function') {
              try {
                // `DirectoryPickerNativeCapability.pick` requires a real
                // AbortSignal; null throws before the OS dialog can open.
                const path = await capability.pick(new AbortController().signal)
                if (path) return sendJson(res, 200, { ok: true, path })
                return sendJson(res, 200, { ok: true, cancelled: true })
              } catch (error) {
                // The Host has no usable OS chooser; `browse` is a successful
                // answer to "which picking interaction is available?", so the
                // client can fall back instead of showing an error.
                return sendJson(res, 200, { ok: true, kind: 'browse', reason: redact(error).message })
              }
            }
          }
          return sendJson(res, 200, { ok: true, kind: 'browse' })
        } catch (error) {
          return sendRedacted(res, 400, error)
        }
      }
    },
    {
      path: `${LOCAL}/list`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        let requested = ''
        try {
          const url = new URL(req.url, 'http://localhost')
          requested = String(url.searchParams.get('path') || '')
          const listing = await localListing(requested)
          return sendJson(res, 200, { ok: true, ...listing })
        } catch (error) {
          // SEC-06 (F-05): the fs error echoes the folder it walked, so mask both
          // the request spelling and its expanded form. W7B (H-5): the body is
          // the same 6-field contract legacy sends, so the errno stays the code
          // and no remote-runtime hint is attached.
          const expanded = requested ? expandLocal(requested) : ''
          return sendRedacted(res, 400, error, [requested, expanded].filter(Boolean))
        }
      }
    },
    {
      // The upload panel picks **files** from this machine. `/local/list` walks
      // folders only, so this sibling lists one folder's plain files — name,
      // absolute path, size, mtime — and nothing else: no subdirectories, no
      // recursion, no content. It is the one route whose body may carry this
      // machine's absolute paths, because those paths are exactly what the user
      // is about to upload. Failures, hints and logs never do: they leave
      // through `sendRedacted`.
      path: `${LOCAL}/list-files`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        let target = ''
        try {
          const url = new URL(req.url, 'http://localhost')
          const raw = String(url.searchParams.get('path') || '').trim()
          if (!raw) {
            throw listFilesError(
              '缺少目录路径 path',
              '先选一个本机目录。',
              'Pick a local folder first.'
            )
          }
          if (!isAbsolute(raw)) {
            throw listFilesError(
              '只能列出本机的绝对路径目录',
              '用本机文件浏览器或选择器给出的绝对路径。',
              'Use an absolute path from the local file browser or the native picker.'
            )
          }
          target = resolve(raw)
          let rows = []
          try {
            rows = await readdir(target, { withFileTypes: true })
          } catch (error) {
            throw listFilesOpenError(error)
          }
          const entries = []
          for (const row of rows) {
            if (row.isDirectory()) continue
            const child = join(target, row.name)
            // `stat` follows a link, so a symlink to a file is a file here while
            // a link to a folder stays out (only plain files belong in this
            // list). A row that vanished between readdir and stat is skipped,
            // not fatal: one busy folder must not fail the whole picker.
            const stats = await stat(child).catch(() => null)
            if (!stats?.isFile()) continue
            entries.push({
              name: row.name,
              path: child,
              size: Number(stats.size) || 0,
              mtime: isoOrNull(stats.mtimeMs)
            })
          }
          entries.sort((a, b) => a.name.localeCompare(b.name))
          return sendJson(res, 200, { ok: true, path: target, entries })
        } catch (error) {
          // The requested folder is the very string an fs error echoes, so it is
          // masked explicitly as well as by the store/home heuristics.
          return sendRedacted(res, 400, error, target ? [target] : [])
        }
      }
    },
    {
      path: `${LOCAL}/mkdir`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        let target = ''
        try {
          const body = await readBody(req)
          const base = expandLocal(String(body?.path || ''))
          const name = String(body?.name || '').trim().replace(/[\\/]+/gu, '')
          if (!name || name === '.' || name === '..') throw new Error('目录名不合法')
          target = join(base, name)
          await mkdir(target, { recursive: false })
          return sendJson(res, 200, { ok: true, path: target })
        } catch (error) {
          // SEC-06 (F-05): EEXIST/EACCES messages echo the absolute folder they
          // tried to create; keep the errno reason, mask the path. W7B (H-5):
          // same 6-field body as legacy, with the real errno as its code.
          return sendRedacted(res, 400, error, target ? [target] : [])
        }
      }
    },

    // ── /ssh-remote/files/* — panel metadata, preview, editor
    //    (lib/routes/files-extra.js) ────────────────────────────────────────
    {
      path: `${FILES}/stat`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          const url = new URL(req.url, 'http://localhost')
          const host = await hostOf(url.searchParams.get('hostId'))
          const remotePath = url.searchParams.get('path') || ''
          if (!host || !remotePath) throw missingFileError()
          const info = await core.files.stat({ hostId: host.id, path: remotePath })
          return sendJson(res, 200, {
            ok: true,
            name: posixName(remotePath),
            // The legacy route echoed the requested spelling, not the resolved
            // path, so this stays the request's own string.
            path: remotePath,
            size: info.size,
            mtime: isoOrNull(info.mtimeMs),
            mode: modeText(info.mode),
            // Additive: the preview hides the editor button for directory paths
            // before it tries to read one.
            dir: info.dir === true
          })
        } catch (error) {
          return replyFailure(res, error)
        }
      }
    },
    {
      path: `${FILES}/preview`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          const url = new URL(req.url, 'http://localhost')
          const host = await hostOf(url.searchParams.get('hostId'))
          const remotePath = url.searchParams.get('path') || ''
          if (!host || !remotePath) throw missingFileError()
          const limit = previewLimit(url.searchParams.get('maxBytes'))
          const read = await core.files.readText({ hostId: host.id, path: remotePath, maxBytes: limit })
          return sendJson(res, 200, {
            ok: true,
            limit,
            name: posixName(remotePath),
            path: remotePath,
            text: read.text,
            bytes: read.bytes,
            size: read.size,
            mtime: isoOrNull(read.mtimeMs),
            truncated: read.truncated,
            binary: read.binary
          })
        } catch (error) {
          return replyFailure(res, error)
        }
      }
    },
    {
      path: `${FILES}/download`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          const url = new URL(req.url, 'http://localhost')
          const host = await hostOf(url.searchParams.get('hostId'))
          const remotePath = url.searchParams.get('path') || ''
          if (!host || !remotePath) throw missingFileError()
          const rawCarrier = typeof res.write === 'function' && typeof res.on === 'function'
          // Only SSH has a reusable byte channel (§18: WSL/Docker refuse
          // `openReadStream`), which is the same discriminator legacy used.
          if (rawCarrier && host.kind === 'ssh') {
            try {
              await streamDownload(res, host.id, remotePath)
            } catch (error) {
              if (res.headersSent) return
              throw error
            }
            return
          }
          const buffer = await readDownloadBuffer(host.id, remotePath)
          return sendJson(res, 200, {
            ok: true,
            name: posixName(remotePath),
            size: buffer.length,
            data: buffer.toString('base64')
          })
        } catch (error) {
          return replyFailure(res, error)
        }
      }
    },
    {
      path: `${FILES}/open-local`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          if (!editor) throw editorMissingError()
          const body = await readBody(req)
          // The route resolves the device first so an unknown one keeps the
          // legacy `editor-unavailable` wording instead of the manager's
          // `file-missing`; the manager then resolves it again through core.
          const host = await hostOf(body?.hostId)
          if (!host) throw codedError('editor-unavailable', '设备不存在或已删除')
          const result = await editor.openLocal(host.id, String(body?.path || ''))
          return sendJson(res, 200, { ok: true, ...result })
        } catch (error) {
          return replyFailure(res, error)
        }
      }
    },
    {
      path: `${FILES}/edit-status`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          if (!editor) throw editorMissingError()
          const url = new URL(req.url, 'http://localhost')
          const data = editor.status(url.searchParams.get('editId') || '')
          // This is a 200 status snapshot, not a failure body: the failure DTO
          // below never sees it. Mask the readable half here instead (W7E F-D).
          return sendJson(res, 200, { ok: true, ...redactStatus(data) })
        } catch (error) {
          return replyFailure(res, error)
        }
      }
    },
    {
      // Line-level diff for a conflicted session (0.6.0 W5a, B-06). Sits next to
      // edit-status, shares its failure path, and never invents an error code: a
      // session that cannot be diffed answers 200 with `available:false`. The
      // manager formats the two copies it already holds, so this route is
      // offline and cheap enough to poll next to the status route.
      path: `${FILES}/conflict-diff`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          if (!editor) throw editorMissingError()
          const url = new URL(req.url, 'http://localhost')
          const data = editor.conflictDiff(url.searchParams.get('editId') || '')
          return sendJson(res, 200, { ok: true, ...data })
        } catch (error) {
          return replyFailure(res, error)
        }
      }
    },
    {
      path: `${FILES}/upload`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          if (!editor) throw editorMissingError()
          const body = await readBody(req)
          const result = await editor.upload(String(body?.editId || ''), body?.force === true)
          return sendJson(res, 200, { ok: true, ...result })
        } catch (error) {
          if (String(error?.code || '') === 'file-remote-changed') {
            const message = '远端文件已变化，未覆盖'
            return sendJson(res, 409, {
              ok: false,
              code: 'file-remote-changed',
              error: message,
              message,
              localSha256: String(error.localSha256 || ''),
              localSize: error.localSize ?? null,
              remoteSha256: String(error.remoteSha256 || ''),
              remoteMtimeMs: error.remoteMtimeMs ?? null,
              remoteSize: error.remoteSize ?? null
            })
          }
          return replyFailure(res, error)
        }
      }
    },
    {
      // E.5 lists 放弃本地 as a conflict choice but E.2's route table has no verb
      // for it; this route is the one addition. It replaces the local temp file
      // with the current remote bytes and resets the baseline.
      path: `${FILES}/discard-local`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          if (!editor) throw editorMissingError()
          const body = await readBody(req)
          const data = await editor.discardLocal(String(body?.editId || ''))
          return sendJson(res, 200, { ok: true, ...data })
        } catch (error) {
          return replyFailure(res, error)
        }
      }
    },
    {
      path: `${FILES}/stop-edit`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          if (!editor) throw editorMissingError()
          const body = await readBody(req)
          const result = await editor.stop(String(body?.editId || ''))
          return sendJson(res, 200, { ok: true, stopped: true, ...result })
        } catch (error) {
          // A malformed JSON body is a request error, not an editor failure. It
          // still goes through the same redacted body (Wave 7C): a V8 JSON error
          // message does not spell local layout today, but this is the one other
          // outlet that used to bypass the core DTO, and legacy sends it through
          // `sendRedactedError` for the same reason.
          if (error instanceof SyntaxError) return sendRedacted(res, 400, error)
          return replyFailure(res, error)
        }
      }
    },

    // ── /ssh-remote/transfer/* — the transfer queue (lib/routes/transfer.js)
    {
      path: `${TRANSFER}/enqueue`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        let paths = []
        try {
          const body = await readBody(req)
          const hostId = String(body?.hostId || '').trim()
          if (!hostId) throw codedError('missing-host-id', '缺少设备 id')
          const host = await hostOf(hostId)
          if (!host) throw codedError('host-not-found', '设备不存在或已被删除')
          const op = String(body?.op || '').trim()
          if (!OPS.includes(op)) throw new Error('op 只能是 upload 或 download')
          // An unknown strategy is not a request error: the manager normalizes it
          // to `rename`. That decision belongs to the manager, so the route only
          // forwards a string.
          const conflict = typeof body?.conflict === 'string' ? body.conflict.trim() : ''
          if (op === 'upload') {
            assertNoInlineContent(body)
            const localPaths = absolutePathList(body?.localPaths)
            paths = localPaths
            const task = await transfer.enqueueUpload({
              hostId,
              localPaths,
              remoteDir: String(body?.remoteDir || '').trim(),
              conflict
            })
            return respond(res, task, paths)
          }
          const remotePaths = stringList(body?.remotePaths, 'remotePaths')
          const localDir = String(body?.localDir || '').trim()
          // A remote path is the other machine's layout and stays readable; only
          // this machine's download folder is masked in a failure.
          paths = localDir ? [localDir] : []
          const task = await transfer.enqueueDownload({ hostId, remotePaths, localDir, conflict })
          return respond(res, task, paths)
        } catch (error) {
          // The log line is redacted by construction: it reuses the same masked
          // message the body carries, so no local path reaches the plugin log.
          log('warn', `transfer enqueue failed: ${String(error?.code || 'no code')} ${redact(error, paths).message}`)
          return sendRedacted(res, statusForError(error), error, paths)
        }
      }
    },
    {
      path: `${TRANSFER}/status`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          const url = new URL(req.url || '/', 'http://localhost')
          const id = String(url.searchParams.get('id') || '').trim()
          if (!id) throw new Error('缺少任务 id')
          const task = transfer.snapshot(id)
          if (!task) throw goneError()
          return respond(res, task)
        } catch (error) {
          return sendRedacted(res, statusForError(error), error)
        }
      }
    },
    {
      path: `${TRANSFER}/list`,
      methods: ['GET'],
      handler: async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        try {
          const url = new URL(req.url || '/', 'http://localhost')
          // Optional `?hostId=`: the panel shows the whole queue, a per-device
          // section shows one host. Filtering is presentation, so it stays here
          // instead of becoming a `list()` argument the manager does not need.
          const hostId = String(url.searchParams.get('hostId') || '').trim()
          const tasks = transfer.list()
          const rows = Array.isArray(tasks) ? tasks : []
          const picked = hostId ? rows.filter((task) => task?.hostId === hostId) : rows
          return sendJson(res, 200, {
            ok: true,
            tasks: picked.map((task) => redactTask(task))
          })
        } catch (error) {
          return sendRedacted(res, 400, error)
        }
      }
    },
    {
      path: `${TRANSFER}/cancel`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const body = await readBody(req)
          const id = String(body?.id || '').trim()
          if (!id) throw new Error('缺少任务 id')
          const task = transfer.cancel(id)
          if (!task) throw goneError()
          return respond(res, task)
        } catch (error) {
          return sendRedacted(res, statusForError(error), error)
        }
      }
    },
    {
      // W4c-2 retry: `{id}` -> `{ok:true, task:<snapshot of the NEW task>}`, and
      // the snapshot key is `task` (same as enqueue/status), never `job`.
      //
      // The four answers, all decided in `TransferManager.retry()`:
      //   * 200 + new snapshot — the task failed or was cancelled and still owns
      //     uncommitted items; the new record resumes each one from its `.part`.
      //   * 200 + the *original* snapshot — the task is `done` (or has nothing
      //     left to resume). A no-op, the same shape `cancel` answers a terminal
      //     task with, so a double click cannot fork a second task.
      //   * 404 `transfer-not-found` — an unknown or expired id; the one hint
      //     name is "enqueue it again" (`goneError`, shared with status/cancel).
      //   * 409 `transfer-busy` — the task is still `queued`/`running` (wait for
      //     it or cancel it first), or the queue is at `maxTasks`.
      // A body without `id` stays a 400 request error, as in `cancel`.
      path: `${TRANSFER}/retry`,
      methods: ['POST'],
      handler: async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        try {
          const body = await readBody(req)
          const id = String(body?.id || '').trim()
          if (!id) throw new Error('缺少任务 id')
          const task = await transfer.retry(id)
          if (!task) throw goneError()
          return respond(res, task)
        } catch (error) {
          return sendRedacted(res, statusForError(error), error)
        }
      }
    }
  ]
  return routes.map(({ path, methods, handler }) => ({ kind: 'exact', path, methods, handler }))
}

/**
 * Convenience adapter for the split route carrier, matching the other route
 * modules: `registerFilesRoutes({ ...register, core, editor, transfer, ctx })`.
 * The declared `methods` are forwarded as the third argument so an extended
 * `route(path, handler, methods)` keeps the exact GET/POST surface on both
 * carriers; a two-argument helper still works (handlers answer 405 for a wrong
 * verb).
 */
export function registerFilesRoutes(register = {}) {
  const routes = createFilesRoutes(register)
  if (typeof register.route === 'function') {
    for (const item of routes) register.route(item.path, item.handler, item.methods)
  }
  return routes
}
