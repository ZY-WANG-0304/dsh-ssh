// Part of lib/routes.js. File-panel extras for 0.5.0 (E chapter): metadata for
// the preview toolbar, raw download, and the local-editor round trip.
//
// Everything under /ssh-remote/files/ lives here. The editor manager owns the
// edit sessions; these routes only translate HTTP bodies and failures into the
// shapes the client expects (E.2).

import { Buffer } from 'node:buffer'
import { ERROR_CATALOG } from '../errors.js'
import { q, redactText } from '../util.js'
import { readBody, redactError, sendError, sendJson } from './support.js'
import { sendRedactedError } from './transfer.js'
import {
  PREVIEW_MAX_BYTES,
  PREVIEW_MIN_BYTES,
  decodeUtf8Prefix,
  openRemoteReadStream,
  readRemoteBuffer,
  readRemotePrefix,
  statRemoteFile
} from '../editor.js'

// Base64 over the JSON carrier is the fallback for a transport that cannot
// stream raw bytes (the Desktop connection carrier). Raw SFTP streaming has no
// such cap; this only bounds the JSON answer.
//
// PERF-10: 25 MiB → 10 MiB。JSON 通道要把整份内容 base64（+33%）再塞进一个
// 响应体，25 MiB 文件实际会变成 ~33 MiB 字符串并同时驻留两份内存；10 MiB
// 足够覆盖「预览/小文件下载」这类真正需要回退的场景，更大的文件走原始流。
const DOWNLOAD_FALLBACK_MAX = 10 * 1024 * 1024
const DOWNLOAD_FALLBACK_MAX_MB = Math.round(DOWNLOAD_FALLBACK_MAX / 1024 / 1024)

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

function editorMissingError() {
  return codedError('editor-unavailable', '本机编辑器服务未就绪', '等插件全部启动后再试，或重启 DSH。')
}

function posixName(path) {
  const parts = String(path || '').split('/').filter(Boolean)
  return parts.pop() || String(path || '')
}

function rfc5987(value) {
  return encodeURIComponent(String(value || 'download')).replace(/['()*]/gu, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

function modeText(mode) {
  const value = Number(mode)
  if (!Number.isFinite(value) || value <= 0) return ''
  return (value & 0o777).toString(8).padStart(3, '0')
}

function isoOrNull(ms) {
  const value = Number(ms)
  return Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : null
}

function hostOf(store, id) {
  return store.host(String(id || ''))
}

/**
 * E.2 keeps two failures code-free (missing file and unknown edit session): a
 * 404 with the plain Chinese sentence and nothing else (docs/0.5.0-spec.md E.2).
 * `sendJson` enriches every `{ok:false,error}` body through the catalog
 * PATTERNS, which — now that `file-missing`/`edit-not-found` exist in
 * `lib/errors.js` — would attach a code to these deliberate plain answers. The
 * classification table serves callers that surface a code; it must not override
 * a route's code-free decision, so these answers write the body themselves
 * (same headers as `sendJson`, no `enrichFailure`).
 */
function sendPlainJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/**
 * Plain answers for the cases E.2 keeps code-free: a missing file is a 404 with
 * text only, an unknown edit session is a 404; a directory stays on the coded
 * path (`sendError`, `file-is-directory`). All other failures keep their
 * catalog code.
 *
 * `store` is the redaction context only (W7B H-4): the readable halves of a
 * failure — the `file-is-directory` message and the coded body — can name this
 * machine's local files (`editor-unavailable` carries the spawn path), so they
 * are masked here rather than at every route.
 */
function replyFailure(res, store, error) {
  const code = String(error?.code || '')
  if (code === 'file-missing') return sendPlainJson(res, 404, { ok: false, error: '文件不存在或不可读' })
  if (code === 'edit-not-found') return sendPlainJson(res, 404, { ok: false, error: '编辑会话不存在或已结束' })
  if (code === 'file-is-directory') {
    return sendJson(res, 400, {
      ok: false,
      error: redactText(error.message || '该路径是目录，不能当作文件打开', { store })
    })
  }
  // `outcome` is additive: '' for ordinary failures, 'unknown' when an editor
  // write may have landed. The client uses it to pick the right wording and to
  // avoid a blind retry; it is preserved next to the masked failure body.
  return sendError(res, 400, redactError(error, { store }), { outcome: String(error?.outcome || '') })
}

/** SFTP-level failures mean "missing or unreadable"; catalog errors stay actionable. */
const PLAIN_CODES = new Set(['file-missing', 'file-is-directory', 'edit-not-found'])

function mapMissingError(error) {
  const code = String(error?.code || '')
  if (code && (ERROR_CATALOG[code] || PLAIN_CODES.has(code))) throw error
  throw missingFileError()
}

/** One metadata answer for both transports: SSH via SFTP, WSL/Docker via stat. */
async function statForTarget(pool, ssh, host, remotePath) {
  if (pool.kind(host) === 'ssh') {
    if (!ssh) throw missingFileError()
    let info = null
    try {
      info = await statRemoteFile(ssh, host, remotePath)
    } catch (error) {
      mapMissingError(error)
    }
    return {
      dir: info.dir,
      size: info.dir ? null : info.size,
      mtime: isoOrNull(info.mtimeMs),
      mode: modeText(info.mode)
    }
  }
  const result = await pool.exec(host, `stat -c '%s|%Y|%a|%F' ${q(remotePath)}`, { timeoutMs: 15000 })
  if (result?.code !== 0) throw missingFileError()
  const line = String(result.stdout || '').trim().split('\n')[0] || ''
  const [sizeText, mtimeText, modeValue, typeText] = line.split('|')
  const dir = /directory/iu.test(String(typeText || ''))
  const size = Number(sizeText)
  const mtime = Number(mtimeText)
  return {
    dir,
    size: dir ? null : (Number.isFinite(size) ? size : null),
    mtime: Number.isFinite(mtime) && mtime > 0 ? new Date(mtime * 1000).toISOString() : null,
    mode: /^[0-7]{1,4}$/u.test(String(modeValue || '')) ? String(modeValue) : ''
  }
}

async function readDownloadBuffer(pool, ssh, host, remotePath) {
  if (pool.kind(host) === 'ssh') {
    if (!ssh) throw missingFileError()
    // PERF-10：`readRemoteBuffer` 自己会 stat（同一共享通道），尺寸/目录判断和
    // 读取在同一条通道上完成；这里不再额外开一条只做 stat 的通道（此前每下载
    // 一个回退文件就多一次 RTT + 一次通道打开）。
    try {
      const { buffer } = await readRemoteBuffer(ssh, host, remotePath, { maxBytes: DOWNLOAD_FALLBACK_MAX })
      return buffer
    } catch (error) {
      mapMissingError(error)
    }
  }
  const info = await statForTarget(pool, ssh, host, remotePath)
  if (info.dir) throw directoryError()
  if (info.size != null && info.size > DOWNLOAD_FALLBACK_MAX) {
    throw codedError('file-too-large', `文件超过 ${DOWNLOAD_FALLBACK_MAX_MB} MB，这个通道只能下载较小的文件`)
  }
  const result = await pool.exec(host, `base64 < ${q(remotePath)}`, { timeoutMs: 30000 })
  if (result?.code !== 0) throw missingFileError()
  const text = String(result.stdout || '').replace(/[^A-Za-z0-9+/=]/gu, '')
  const buffer = Buffer.from(text, 'base64')
  if (buffer.length > DOWNLOAD_FALLBACK_MAX) {
    throw codedError('file-too-large', `文件超过 ${DOWNLOAD_FALLBACK_MAX_MB} MB，这个通道只能下载较小的文件`)
  }
  return buffer
}

function previewLimit(input) {
  const value = Number(input)
  if (!Number.isFinite(value) || value <= 0) return PREVIEW_MAX_BYTES
  return Math.max(PREVIEW_MIN_BYTES, Math.min(Math.floor(value), PREVIEW_MAX_BYTES))
}

/**
 * Text preview bounded to 256 KiB, for every transport. SSH reads the prefix
 * over SFTP; WSL/Docker pipes `head -c <cap+1> | base64` so the remote side never
 * sends more than the cap and the bytes are decoded locally (a raw UTF-8 tail
 * would otherwise be cut mid-character and show as U+FFFD).
 */
async function previewForTarget(pool, ssh, host, remotePath, limit) {
  const name = posixName(remotePath)
  if (pool.kind(host) === 'ssh') {
    if (!ssh) throw missingFileError()
    let source = null
    try {
      source = await readRemotePrefix(ssh, host, remotePath, { maxBytes: limit })
    } catch (error) {
      mapMissingError(error)
    }
    const decoded = decodeUtf8Prefix(source.buffer, limit)
    return {
      name,
      path: remotePath,
      text: decoded.text,
      bytes: decoded.bytes,
      size: source.attrs.dir ? null : source.attrs.size,
      mtime: isoOrNull(source.attrs.mtimeMs),
      truncated: decoded.truncated,
      binary: source.buffer.includes(0)
    }
  }
  const result = await pool.exec(host, `head -c ${limit + 1} ${q(remotePath)} | base64`, { timeoutMs: 20000 })
  if (result?.code === 0) {
    const encoded = String(result.stdout || '').replace(/[^A-Za-z0-9+/=]/gu, '')
    if (encoded) {
      const buffer = Buffer.from(encoded, 'base64')
      const decoded = decodeUtf8Prefix(buffer, limit)
      return {
        name,
        path: remotePath,
        text: decoded.text,
        bytes: decoded.bytes,
        size: decoded.truncated ? null : buffer.length,
        mtime: null,
        truncated: decoded.truncated,
        binary: buffer.includes(0)
      }
    }
  }
  // `head`/`base64` missing in a minimal container: fall back to the shared
  // bounded text read, after proving the path exists so a missing file is still
  // a 404 instead of an empty preview.
  const info = await statForTarget(pool, ssh, host, remotePath)
  if (info.dir) throw directoryError()
  const fallback = await pool.readFile(host, remotePath, limit)
  return {
    name,
    path: remotePath,
    text: fallback.text,
    bytes: Buffer.byteLength(fallback.text, 'utf8'),
    size: null,
    mtime: info.mtime,
    truncated: fallback.truncated,
    binary: fallback.binary
  }
}

/** Stream one SSH file straight to a Node response; the caller keeps headers. */
async function streamDownload(res, ssh, host, remotePath) {
  const { stream, attrs, close } = await openRemoteReadStream(ssh, host, remotePath)
  const name = posixName(remotePath)
  res.statusCode = 200
  res.setHeader('content-type', 'application/octet-stream')
  res.setHeader('content-disposition', `attachment; filename*=UTF-8''${rfc5987(name)}`)
  res.setHeader('cache-control', 'no-store')
  if (attrs?.size != null) res.setHeader('content-length', String(attrs.size))
  await new Promise((resolvePromise) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      close()
      resolvePromise()
    }
    stream.once('error', () => {
      try {
        res.destroy?.()
      } catch {
        // response already gone
      }
      finish()
    })
    stream.once('end', finish)
    res.once?.('close', finish)
    stream.pipe(res)
  })
}

export function registerFileExtraRoutes({ route, store, pool, editor, log = () => {} }) {
  const ssh = editor?.ssh || pool?.ssh || null
  const respondEditStatus = status => {
    if (typeof status?.message !== 'string' || !status.message) return status
    return { ...status, message: redactText(status.message, { store }) }
  }

  route('/ssh-remote/files/stat', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const url = new URL(req.url, 'http://localhost')
      const host = hostOf(store, url.searchParams.get('hostId'))
      const remotePath = url.searchParams.get('path') || ''
      if (!host || !remotePath) throw missingFileError()
      const info = await statForTarget(pool, ssh, host, remotePath)
      return sendJson(res, 200, {
        ok: true,
        name: posixName(remotePath),
        path: remotePath,
        size: info.size,
        mtime: info.mtime,
        mode: info.mode,
        // Additive: the preview hides the editor button for directory paths
        // before it tries to read one.
        dir: info.dir === true
      })
    } catch (error) {
      return replyFailure(res, store, error)
    }
  })

  route('/ssh-remote/files/preview', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const url = new URL(req.url, 'http://localhost')
      const host = hostOf(store, url.searchParams.get('hostId'))
      const remotePath = url.searchParams.get('path') || ''
      if (!host || !remotePath) throw missingFileError()
      const limit = previewLimit(url.searchParams.get('maxBytes'))
      const preview = await previewForTarget(pool, ssh, host, remotePath, limit)
      return sendJson(res, 200, { ok: true, limit, ...preview })
    } catch (error) {
      return replyFailure(res, store, error)
    }
  })

  route('/ssh-remote/files/download', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      const url = new URL(req.url, 'http://localhost')
      const host = hostOf(store, url.searchParams.get('hostId'))
      const remotePath = url.searchParams.get('path') || ''
      if (!host || !remotePath) throw missingFileError()
      const rawCarrier = typeof res.write === 'function' && typeof res.on === 'function'
      if (rawCarrier && pool.kind(host) === 'ssh') {
        if (!ssh) throw missingFileError()
        try {
          await streamDownload(res, ssh, host, remotePath)
        } catch (error) {
          if (res.headersSent) return
          mapMissingError(error)
        }
        return
      }
      const buffer = await readDownloadBuffer(pool, ssh, host, remotePath)
      return sendJson(res, 200, {
        ok: true,
        name: posixName(remotePath),
        size: buffer.length,
        data: buffer.toString('base64')
      })
    } catch (error) {
      return replyFailure(res, store, error)
    }
  })

  route('/ssh-remote/files/open-local', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      if (!editor) throw editorMissingError()
      const body = await readBody(req)
      const host = hostOf(store, body.hostId)
      if (!host) throw codedError('editor-unavailable', '设备不存在或已删除')
      const result = await editor.openLocal(host, String(body.path || ''))
      return sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      return replyFailure(res, store, error)
    }
  })

  route('/ssh-remote/files/edit-status', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      if (!editor) throw editorMissingError()
      const url = new URL(req.url, 'http://localhost')
      const data = editor.status(url.searchParams.get('editId') || '')
      return sendJson(res, 200, { ok: true, ...respondEditStatus(data) })
    } catch (error) {
      return replyFailure(res, store, error)
    }
  })

  // 0.6.0 W5a (B-06): line-level diff for a conflicted session. Sits next to
  // edit-status, shares its failure path, and never invents an error code: a
  // session that cannot be diffed answers 200 with `available:false`. The
  // manager formats the two copies it already holds, so this route is offline
  // and cheap enough to poll next to the status route.
  route('/ssh-remote/files/conflict-diff', async (req, res) => {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      if (!editor) throw editorMissingError()
      const url = new URL(req.url, 'http://localhost')
      const data = editor.conflictDiff(url.searchParams.get('editId') || '')
      return sendJson(res, 200, { ok: true, ...data })
    } catch (error) {
      return replyFailure(res, store, error)
    }
  })

  route('/ssh-remote/files/upload', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      if (!editor) throw editorMissingError()
      const body = await readBody(req)
      const result = await editor.upload(String(body.editId || ''), body.force === true)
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
      return replyFailure(res, store, error)
    }
  })

  // E.5 lists 放弃本地 as a conflict choice but E.2's route table has no verb for
  // it; this route is the one addition, reported to the integrator. It replaces
  // the local temp file with the current remote bytes and resets the baseline.
  route('/ssh-remote/files/discard-local', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      if (!editor) throw editorMissingError()
      const body = await readBody(req)
      const data = await editor.discardLocal(String(body.editId || ''))
      return sendJson(res, 200, { ok: true, ...respondEditStatus(data) })
    } catch (error) {
      return replyFailure(res, store, error)
    }
  })

  route('/ssh-remote/files/stop-edit', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    try {
      if (!editor) throw editorMissingError()
      const body = await readBody(req)
      const result = await editor.stop(String(body.editId || ''))
      return sendJson(res, 200, { ok: true, stopped: true, ...result })
    } catch (error) {
      if (error instanceof SyntaxError) return sendRedactedError(res, 400, error, { store })
      return replyFailure(res, store, error)
    }
  })
}