// Core-private files adapter (contract §18). Never expose an SFTP handle, an
// ssh2 client, the TargetPool, the RemoteManager, the Store or a mutable Map.
//
// Shape follows `terminal-access.js`: validate the injected dependencies once,
// then every method runs assertOpen -> waitReady -> hostFor -> underlying call
// -> a newly frozen DTO. The transport quirks come from `./sftp-primitives.js`,
// the core-private copy of the legacy SFTP helpers; this module imports only
// `node:` builtins, `lib/errors.js` and `lib/util.js` on top of that, so core
// never depends on a feature package.
import { Buffer } from 'node:buffer'
import { chmod as nodeChmod, mkdir as nodeMkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ERROR_CATALOG, classifyMessage } from './vendor/errors.js'
import {
  BINARY_SAMPLE_BYTES,
  MAX_REMOTE_READ_BYTES,
  PREVIEW_MAX_BYTES,
  PREVIEW_MIN_BYTES,
  closeSftp,
  codedError,
  decodeUtf8Prefix,
  directoryError,
  missingFileError,
  openRemoteReadStream,
  openRemoteWriteStream,
  openSftp,
  psQuote,
  readRemoteBuffer,
  readRemotePrefix,
  sftpCall,
  statRemoteFile
} from './sftp-primitives.js'
import { errorText, joinRemote, q, redactText } from './vendor/util.js'

// `<store.root>/edit`: the local scratch directory the editor bridge uses.
const EDIT_DIR = 'edit'
// `readText` serves two legacy call sites with different windows: the preview
// panel (1 KiB–256 KiB) and `/ssh-remote/remote/read` (`TargetPool.readFile`,
// 1 KiB–1 MiB). §18.2 keeps both, so the clamp is the union of the two and each
// caller passes its own value.
const TEXT_MAX_BYTES = 1024 * 1024
// The event names a caller may subscribe to on a wrapped stream. A superset of
// the contract's `data|end|error|close` because a write stream also emits
// `finish`/`drain`, and because Node's `pipe()`/`pipeline()` plumbing subscribes
// to `pipe`/`unpipe` on the destination; anything else is a caller bug and is
// rejected.
const STREAM_EVENTS = new Set(['data', 'end', 'error', 'close', 'finish', 'drain', 'pipe', 'unpipe'])
// Errors that are already a product decision rather than a transport failure.
const PLAIN_CODES = new Set(['file-missing', 'file-is-directory', 'edit-not-found'])

/** SFTP-level failures mean "missing or unreadable"; catalog errors stay actionable. */
function mapMissingError(error) {
  const code = String(error?.code || '')
  if (code && (ERROR_CATALOG[code] || PLAIN_CODES.has(code))) throw error
  throw missingFileError()
}

function previewLimit(input) {
  const value = Number(input)
  if (!Number.isFinite(value) || value <= 0) return PREVIEW_MAX_BYTES
  return Math.max(PREVIEW_MIN_BYTES, Math.min(Math.floor(value), TEXT_MAX_BYTES))
}

function finiteOrNull(value, { positive = false } = {}) {
  // `null`/`''` must stay unknown: `Number(null)` is 0, which would turn "no
  // size reported" into a real zero-byte file.
  if (value == null || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  if (positive && number <= 0) return null
  return number
}

export function createFilesAccess({ store, ssh, target, remote, ready, isRuntimeClosed = () => false, log = () => {} } = {}) {
  if (typeof store?.host !== 'function' || typeof store?.root !== 'string' || !store.root.trim()) {
    throw new TypeError('Expected Store host lookup and a store root')
  }
  if (typeof ssh?.client !== 'function') {
    throw new TypeError('Expected private SSH client operation')
  }
  if (typeof target?.kind !== 'function' || typeof target?.exec !== 'function' || typeof target?.run !== 'function' ||
    typeof target?.listDirs !== 'function' || typeof target?.readFile !== 'function' || typeof target?.writeFile !== 'function') {
    throw new TypeError('Expected TargetPool kind/exec/run/listDirs/readFile/writeFile operations')
  }
  if (typeof remote?.resolveRemotePath !== 'function' || typeof remote?.hostHome !== 'function') {
    throw new TypeError('Expected RemoteManager path resolution')
  }
  if (!(typeof ready === 'function' || ready && typeof ready.then === 'function')) {
    throw new TypeError('Expected shared runtime readiness')
  }
  const waitReady = () => typeof ready === 'function' ? ready() : ready

  const streams = new Set()
  const platformByHost = new Map()
  let disposed = false
  let disposal

  const assertOpen = () => {
    if (disposed || isRuntimeClosed()) throw codedError('files-closed', '文件服务已经停止')
  }
  const begin = async () => {
    assertOpen()
    await waitReady()
    assertOpen()
  }
  const checkHostId = (value) => {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError('Expected nonempty hostId')
    return value
  }
  const checkPath = (value, name = 'path') => {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError(`Expected nonempty ${name}`)
    return value
  }
  // §18 types these as numbers; a numeric string would silently change meaning
  // (`'644'` read as decimal 644 is not a permission bitfield).
  const checkMode = (value) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new TypeError('Expected an integer mode')
    return value
  }
  const hostFor = (hostId) => {
    const host = store.host(hostId)
    if (!host) throw codedError('host-not-found', '设备不存在或已删除')
    return host
  }
  const kindOf = (host) => target.kind(host)
  const resolvePath = (host, input) => remote.resolveRemotePath(host, input)

  /**
   * One metadata answer for all three transports: SSH via SFTP `stat`, WSL and
   * Docker via `stat -c '%s|%Y|%a|%F'`. `%a` arrives as octal text and leaves
   * here as an integer (§18.2); a directory's size is `null`.
   */
  const statFor = async (host, remotePath) => {
    if (kindOf(host) === 'ssh') {
      let info = null
      try {
        info = await statRemoteFile(ssh, host, remotePath)
      } catch (error) {
        mapMissingError(error)
      }
      const mode = Number(info?.mode)
      return Object.freeze({
        dir: info?.dir === true,
        size: info?.dir === true ? null : finiteOrNull(info?.size),
        mtimeMs: finiteOrNull(info?.mtimeMs, { positive: true }),
        mode: Number.isFinite(mode) ? mode & 0o777 : 0
      })
    }
    const result = await target.exec(host, `stat -c '%s|%Y|%a|%F' ${q(remotePath)}`, { timeoutMs: 15000 })
    if (result?.code !== 0) throw missingFileError()
    const line = String(result.stdout || '').trim().split('\n')[0] || ''
    const [sizeText, mtimeText, modeValue, typeText] = line.split('|')
    const dir = /directory/iu.test(String(typeText || ''))
    const mode = /^[0-7]{1,4}$/u.test(String(modeValue || '')) ? parseInt(String(modeValue), 8) : 0
    return Object.freeze({
      dir,
      size: dir ? null : finiteOrNull(sizeText),
      mtimeMs: finiteOrNull(Number(mtimeText) * 1000, { positive: true }),
      mode
    })
  }

  /** Text preview over SFTP, with the `/remote/read` window when it is asked for. */
  const sshText = async (host, remotePath, limit) => {
    if (limit > PREVIEW_MAX_BYTES) {
      // `readRemotePrefix` clamps to 256 KiB internally, but `/remote/read`
      // promises up to 1 MiB. Read the whole bounded file in that case (what
      // legacy `TargetPool.readFile` did); a file larger than the window falls
      // back to the prefix read, which reports `truncated`.
      try {
        const whole = await readRemoteBuffer(ssh, host, remotePath, { maxBytes: limit })
        const decodedWhole = decodeUtf8Prefix(whole.buffer, limit)
        return Object.freeze({
          text: decodedWhole.text,
          bytes: decodedWhole.bytes,
          truncated: decodedWhole.truncated,
          binary: whole.buffer.includes(0),
          size: whole.attrs.dir ? null : finiteOrNull(whole.attrs.size),
          mtimeMs: finiteOrNull(whole.attrs.mtimeMs, { positive: true })
        })
      } catch (error) {
        if (String(error?.code || '') !== 'file-too-large') mapMissingError(error)
      }
    }
    // `readRemotePrefix` clamps its window to 256 KiB internally, so the cut is
    // computed against that same bound; `truncated` then still means "there is
    // more after this point".
    const effective = Math.min(limit, PREVIEW_MAX_BYTES)
    let source = null
    try {
      source = await readRemotePrefix(ssh, host, remotePath, { maxBytes: effective })
    } catch (error) {
      mapMissingError(error)
    }
    const decoded = decodeUtf8Prefix(source.buffer, effective)
    return Object.freeze({
      text: decoded.text,
      bytes: decoded.bytes,
      truncated: decoded.truncated,
      binary: source.buffer.includes(0),
      size: source.attrs.dir ? null : finiteOrNull(source.attrs.size),
      mtimeMs: finiteOrNull(source.attrs.mtimeMs, { positive: true })
    })
  }

  /**
   * Wrap one raw channel so only `on/once/off/pipe/destroy` + `close()` escape
   * as enumerable keys. `close()` is idempotent and every open stream is tracked
   * so `dispose()` can release it; a natural `close`/`error` releases the channel
   * the same way.
   *
   * `{ writable: true }` adds `write`/`end` and is passed by `openWriteStream`
   * only: a read stream must never hand its caller the ability to push bytes at
   * the channel. The extra two methods are what make the write DTO a legal
   * `pipe()`/`pipeline()` destination; without them the upload path
   * (`packages/files` transfer queue) cannot stream a file at all.
   *
   * Non-enumerable plumbing (`emit`/`removeListener`/`listenerCount`/`destroyed`)
   * exists because Node's stream internals call those directly on a destination;
   * see the comments at their definitions for why each one is load-bearing.
   */
  const wrapStream = (raw, closeRaw, extra = {}, { writable = false } = {}) => {
    let closed = false
    const tracked = { close: null }
    const finish = () => {
      if (closed) return
      closed = true
      streams.delete(tracked)
      try {
        closeRaw?.()
      } catch (error) {
        log('warn', `files: stream teardown failed: ${errorText(error)}`)
      }
      // `closeRaw` (the SSH seam's own close) destroys the channel and ends the
      // SFTP session, so no second destroy happens here.
    }
    tracked.close = finish
    streams.add(tracked)
    const checkEventName = (event) => {
      if (!STREAM_EVENTS.has(event)) throw new TypeError(`Expected a supported stream event, got ${String(event)}`)
    }
    const checkEvent = (event, listener) => {
      checkEventName(event)
      if (typeof listener !== 'function') throw new TypeError('Expected a stream listener function')
    }
    const stream = {
      on(event, listener) {
        checkEvent(event, listener)
        raw.on(event, listener)
        return stream
      },
      once(event, listener) {
        checkEvent(event, listener)
        raw.once(event, listener)
        return stream
      },
      off(event, listener) {
        checkEvent(event, listener)
        raw.off?.(event, listener)
        return stream
      },
      pipe(destination) {
        if (closed) throw codedError('files-closed', '文件流已经关闭')
        return raw.pipe(destination)
      },
      destroy() {
        finish()
      },
      ...(writable
        ? {
            write(chunk, encoding, callback) {
              if (closed) throw codedError('files-closed', '文件流已经关闭')
              // Deliberately NOT chainable like `on/once/off`: Node's backpressure
              // contract is that `write()` returns `raw.write()`'s boolean, and
              // `pipe()`/`pipeline()` wait for `drain` on `false`. Returning
              // `stream` here would report "buffer has room" forever and turn a
              // slow SFTP channel into unbounded memory growth.
              return raw.write(chunk, encoding, callback)
            },
            end(chunk, encoding, callback) {
              if (closed) throw codedError('files-closed', '文件流已经关闭')
              raw.end(chunk, encoding, callback)
              // Never return `raw.end()`'s value: that is the raw channel, and
              // handing it back would defeat the narrow DTO.
              return stream
            }
          }
        : {})
    }
    // Node's `pipe()`/`pipeline()` treat the *destination* as an EventEmitter and
    // call these three on it directly; they are non-enumerable, so the public key
    // set stays exactly the documented one (5 read / 7 write), and event names
    // still go through the same allow-list.
    //
    // `listenerCount` is the one that matters for stability, not convenience:
    // Node's `Readable.pipe()` error path (`onerror` in
    // node:internal/streams/readable, called from `emitErrorNT`) asks the
    // destination how many `error` listeners it has before deciding whether to
    // re-emit. Without it, an error arriving *while the pipe is live* — channel
    // reset, disk full, SFTP Failure — throws `TypeError: dest.listenerCount is
    // not a function` from inside that error handler. That is an uncaught
    // exception, so it kills the Host process instead of rejecting the
    // `pipeline()` the transfer queue is awaiting. A failure on the very first
    // write does not reach this path, which is why the regression test must fail
    // mid-stream.
    //
    // All three are defined on both directions for parity with a real
    // EventEmitter. Measured caveat: on a *read* DTO none of them is ever called,
    // because `pipe()` forwards to `raw` and the internals then operate on `raw`
    // — only the destination side actually needs them.
    Object.defineProperties(stream, {
      emit: {
        value: (event, ...args) => {
          checkEventName(event)
          return raw.emit(event, ...args)
        }
      },
      removeListener: {
        value: (event, listener) => {
          checkEvent(event, listener)
          raw.removeListener?.(event, listener)
          return stream
        }
      },
      listenerCount: {
        value: (event) => {
          checkEventName(event)
          // The listeners really live on `raw` (the DTO only forwards), so this
          // is the honest count. A seam whose channel is not an EventEmitter has
          // no observable listeners; `0` keeps Node's error path working instead
          // of throwing from inside it.
          return raw.listenerCount?.(event) ?? 0
        }
      }
    })
    // `pipeline()` marks every stream it destroys with a private symbol
    // (`if (!stream.destroyed) stream[kIsDestroyed] = true` in
    // node:internal/streams/destroy). A frozen object rejects that write, and the
    // rejection happens inside an abort listener — it would surface as an
    // uncaught TypeError instead of a cancelled transfer. `destroy()` runs first
    // and sets `closed`, so reporting the real teardown state here keeps the DTO
    // frozen and makes the symbol write unnecessary. Present on both directions:
    // a cancelled download destroys the read DTO through the same path.
    Object.defineProperty(stream, 'destroyed', { get: () => closed })
    Object.freeze(stream)
    raw.once('close', finish)
    raw.once('error', finish)
    return Object.freeze({ stream, close: finish, ...extra })
  }

  // ── read-only remote methods ───────────────────────────────────────────

  const listDirectory = async ({ hostId, path } = {}) => {
    checkHostId(hostId)
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path || '~')
    const rows = await target.listDirs(host, resolved)
    // The sort is part of the client contract (显示隐藏目录 depends on it):
    // directories first, hidden entries last, then `localeCompare`.
    const entries = (Array.isArray(rows) ? rows : [])
      .filter((row) => row && row.name !== '.' && row.name !== '..')
      .map((row) => Object.freeze({
        name: String(row.name),
        path: joinRemote(resolved, row.name),
        dir: row.dir === true,
        hidden: String(row.name).startsWith('.'),
        size: finiteOrNull(row.size),
        mtime: typeof row.mtime === 'string' ? row.mtime : null
      }))
      .sort((a, b) => {
        if (a.dir !== b.dir) return a.dir ? -1 : 1
        const aHidden = a.name.startsWith('.')
        const bHidden = b.name.startsWith('.')
        if (aHidden !== bHidden) return aHidden ? 1 : -1
        return a.name.localeCompare(b.name)
      })
    const home = await remote.hostHome(host)
    return Object.freeze({
      path: resolved,
      home,
      parent: resolved === '/' ? null : dirname(resolved),
      entries: Object.freeze(entries)
    })
  }

  const stat = async ({ hostId, path } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    const info = await statFor(host, resolved)
    return Object.freeze({ path: resolved, dir: info.dir, size: info.size, mtimeMs: info.mtimeMs, mode: info.mode })
  }

  const readText = async ({ hostId, path, maxBytes } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    const limit = previewLimit(maxBytes)
    if (kindOf(host) === 'ssh') {
      const text = await sshText(host, resolved, limit)
      return Object.freeze({ path: resolved, ...text })
    }
    // WSL/Docker: `head -c <cap+1> | base64` keeps the remote side from sending
    // more than the cap and lets the UTF-8 cut happen locally.
    const result = await target.exec(host, `head -c ${limit + 1} ${q(resolved)} | base64`, { timeoutMs: 20000 })
    if (result?.code === 0) {
      const encoded = String(result.stdout || '').replace(/[^A-Za-z0-9+/=]/gu, '')
      if (encoded) {
        const buffer = Buffer.from(encoded, 'base64')
        const decoded = decodeUtf8Prefix(buffer, limit)
        return Object.freeze({
          path: resolved,
          text: decoded.text,
          bytes: decoded.bytes,
          truncated: decoded.truncated,
          binary: buffer.includes(0),
          // Without a second round trip the full size is only known when the
          // window was not exceeded; `mtimeMs` stays unknown (§18.2 only pins
          // stat-from-the-same-session for `readBytes`).
          size: decoded.truncated ? null : buffer.length,
          mtimeMs: null
        })
      }
    }
    // `head`/`base64` missing in a minimal container: prove the path exists (so a
    // missing file is still `file-missing`) and fall back to the bounded read.
    const info = await statFor(host, resolved)
    if (info.dir) throw directoryError()
    const fallback = await target.readFile(host, resolved, limit)
    return Object.freeze({
      path: resolved,
      text: fallback.text,
      bytes: Buffer.byteLength(fallback.text, 'utf8'),
      truncated: fallback.truncated === true,
      binary: fallback.binary === true,
      size: null,
      mtimeMs: info.mtimeMs
    })
  }

  const readBytes = async ({ hostId, path, maxBytes, binaryCheck } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    if (typeof maxBytes !== 'number' || !Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new TypeError('Expected a positive maxBytes')
    }
    const requested = maxBytes
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    // §18.2 freezes the same 25 MiB ceiling the legacy reader keeps private.
    const limit = Math.min(Math.floor(requested), MAX_REMOTE_READ_BYTES)
    // §18.2: `binaryCheck` defaults to false; the editor path passes true.
    const checkBinary = binaryCheck === true
    if (kindOf(host) === 'ssh') {
      let read = null
      try {
        // One SFTP session for stat + bytes: that is what keeps the editor's
        // conflict check from racing a file swap (§18.2, hard requirement).
        read = await readRemoteBuffer(ssh, host, resolved, { maxBytes: limit })
      } catch (error) {
        mapMissingError(error)
      }
      const buffer = Buffer.from(read.buffer)
      if (checkBinary && buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)) {
        throw codedError('file-binary', '这是二进制文件（含 NUL 字节），不能当文本编辑')
      }
      return Object.freeze({
        path: resolved,
        buffer,
        size: finiteOrNull(read.attrs.size) ?? buffer.length,
        mtimeMs: finiteOrNull(read.attrs.mtimeMs, { positive: true }),
        mode: Number.isFinite(Number(read.attrs.mode)) ? Number(read.attrs.mode) & 0o777 : 0
      })
    }
    const info = await statFor(host, resolved)
    if (info.dir) throw directoryError()
    if (info.size != null && info.size > limit) {
      throw codedError('file-too-large', '文件太大，无法通过这个通道读取')
    }
    const result = await target.exec(host, `base64 < ${q(resolved)}`, { timeoutMs: 30000 })
    if (result?.code !== 0) throw missingFileError()
    const encoded = String(result.stdout || '').replace(/[^A-Za-z0-9+/=]/gu, '')
    const buffer = Buffer.from(encoded, 'base64')
    if (buffer.length > limit) throw codedError('file-too-large', '文件太大，无法通过这个通道读取')
    if (checkBinary && buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)) {
      throw codedError('file-binary', '这是二进制文件（含 NUL 字节），不能当文本编辑')
    }
    return Object.freeze({
      path: resolved,
      buffer,
      size: info.size ?? buffer.length,
      mtimeMs: info.mtimeMs,
      mode: info.mode
    })
  }

  const openReadStream = async ({ hostId, path, start } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    const offset = start == null ? 0 : Number(start)
    if (!Number.isFinite(offset) || offset < 0) throw new TypeError('Expected a non-negative start offset')
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    if (kindOf(host) !== 'ssh') {
      // §18 (frozen): WSL/Docker have no reusable byte-stream channel — legacy
      // read the whole file through `base64` — so this channel refuses and the
      // caller falls back to `readBytes`. The code is the frozen one
      // (`file-missing`, "this channel cannot stream"); the message says which
      // limit was hit because the path itself is perfectly fine.
      throw codedError('file-missing', '这个通道不支持流式读取')
    }
    // §18 decision 8: pre-stat, because `file-missing` and `file-is-directory`
    // are visible behaviour the download route already depends on.
    const info = await statFor(host, resolved)
    if (info.dir) throw directoryError()
    const opened = await openRemoteReadStream(ssh, host, resolved, { start: Math.floor(offset) })
    return wrapStream(opened.stream, opened.close, { size: info.size })
  }

  // ── mutating remote methods ────────────────────────────────────────────

  const makeDirectory = async ({ hostId, path, name } = {}) => {
    checkHostId(hostId)
    await begin()
    const host = hostFor(hostId)
    const base = await resolvePath(host, path || '~')
    // Legacy `makeRemoteDir` strips separators first, then rejects an empty or
    // dotted remainder; §18.3 keeps that order and maps the rejection to
    // `file-missing` (the legacy error carried no code at all).
    const clean = String(name || '').trim().replace(/[\\/]+/gu, '')
    if (!clean || clean === '.' || clean === '..') throw codedError('file-missing', '目录名不合法')
    const created = joinRemote(base, clean)
    await target.run(host, `mkdir -p ${q(created)}`, { timeoutMs: 20000 })
    return Object.freeze({ path: created })
  }

  const writeBytes = async ({ hostId, path, content, mode = 0o600 } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    if (!(content instanceof Uint8Array)) throw new TypeError('Expected content as Uint8Array')
    const numericMode = checkMode(mode)
    // A copy: the caller keeps ownership of its buffer (§18.3).
    const buffer = Buffer.from(content)
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    if (kindOf(host) === 'ssh') {
      // Legacy `EditorManager.writeRemoteBuffer`: one SFTP channel, `writeFile`.
      const sftp = await openSftp(ssh, host)
      try {
        await sftpCall(sftp, 'writeFile', resolved, buffer, { mode: numericMode })
      } finally {
        closeSftp(sftp)
      }
      return
    }
    await target.writeFile(host, resolved, buffer, numericMode)
  }

  const openWriteStream = async ({ hostId, path, mode = 0o644, flags = 'w' } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    const numericMode = checkMode(mode)
    if (flags !== 'w' && flags !== 'a') throw new TypeError("Expected flags 'w' or 'a'")
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    if (kindOf(host) !== 'ssh') {
      // Same frozen code as `openReadStream` (§18.5: streams are SSH only); the
      // transfer queue uses `writeBytes` on WSL/Docker instead.
      throw codedError('file-missing', '这个通道不支持流式写入')
    }
    const opened = await openRemoteWriteStream(ssh, host, resolved, { mode: numericMode, flags })
    // `{ writable: true }` is the only difference from `openReadStream`: this
    // DTO may be used as a `pipe()`/`pipeline()` destination.
    return wrapStream(opened.stream, opened.close, {}, { writable: true })
  }

  /** Remote platform for the atomic move, decided once per host (§18.3). */
  const remotePlatform = async (host) => {
    const key = String(host?.id || host?.deviceId || host?.host || '') || 'host'
    if (platformByHost.has(key)) return platformByHost.get(key)
    let platform = 'posix'
    try {
      const uname = await target.exec(host, 'uname -s', { timeoutMs: 5000 })
      const text = String(uname?.stdout || '').toLowerCase()
      if (/mingw|msys|windows|cygwin/u.test(text)) platform = 'windows'
    } catch {
      // keep posix: `mv -f` exists on every real POSIX target
    }
    if (platform === 'posix') {
      try {
        const ver = await target.exec(host, 'cmd /c ver', { timeoutMs: 3000 })
        if (ver?.code === 0 && /windows/iu.test(String(ver.stdout || ''))) platform = 'windows'
      } catch {
        // not a Windows remote
      }
    }
    platformByHost.set(key, platform)
    return platform
  }

  /**
   * A remote command that ran and failed. The `code` is only set when the text
   * matches a catalog pattern; legacy `moveIntoPlace`/`chmodRemote` threw bare
   * errors, and inventing an off-catalog code would give `redactError` nothing
   * to look up, so an unmatched failure keeps no code.
   */
  const remoteFailure = (detail, fallbackMessage, { definitive = false } = {}) => {
    const error = new Error(detail || fallbackMessage)
    if (definitive) error.definitive = true
    const code = classifyMessage(detail)
    if (code) error.code = code
    return error
  }

  const moveIntoPlace = async ({ hostId, from, to } = {}) => {
    checkHostId(hostId)
    checkPath(from, 'from')
    checkPath(to, 'to')
    await begin()
    const host = hostFor(hostId)
    const platform = await remotePlatform(host)
    const command = platform === 'windows'
      ? `powershell -NoProfile -NonInteractive -Command "Move-Item -Force -LiteralPath ${psQuote(from)} -Destination ${psQuote(to)}"`
      : `mv -f ${q(from)} ${q(to)}`
    const result = await target.exec(host, command, { timeoutMs: 20000 })
    if (result?.code !== 0) {
      const detail = String(result?.stderr || result?.stdout || '').trim()
      // The remote shell ran and rejected the rename: the target file is
      // provably untouched. A thrown exec (timeout/transport loss) stays
      // non-definitive, which is what the editor's `outcome` depends on.
      throw remoteFailure(detail, `远端文件替换失败（exit ${result?.code ?? '?'}）`, { definitive: true })
    }
  }

  const chmod = async ({ hostId, path, mode } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    const numericMode = checkMode(mode)
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    if (kindOf(host) === 'ssh') {
      // Legacy `EditorManager.chmodRemote`.
      const sftp = await openSftp(ssh, host)
      try {
        await sftpCall(sftp, 'chmod', resolved, numericMode)
      } finally {
        closeSftp(sftp)
      }
      return
    }
    const result = await target.exec(host, `chmod ${numericMode.toString(8)} ${q(resolved)}`, { timeoutMs: 20000 })
    if (result?.code !== 0) {
      const detail = String(result?.stderr || result?.stdout || '').trim()
      const error = remoteFailure(detail, `远端权限修改失败（exit ${result?.code ?? '?'}）`)
      // A `chmod` that ran and failed is a permission verdict whatever the shell
      // wording is; no PATTERNS rule matches "Operation not permitted", and
      // leaving the code empty would hide the actionable hint from the UI.
      error.code ||= 'runtime-permission'
      throw error
    }
  }

  const unlink = async ({ hostId, path } = {}) => {
    checkHostId(hostId)
    checkPath(path)
    await begin()
    const host = hostFor(hostId)
    const resolved = await resolvePath(host, path)
    // Best effort by contract (§18.3): a leftover temp file that never existed is
    // not a failure the caller can act on.
    try {
      if (kindOf(host) === 'ssh') {
        const sftp = await openSftp(ssh, host)
        try {
          await sftpCall(sftp, 'unlink', resolved)
        } finally {
          closeSftp(sftp)
        }
      } else {
        await target.exec(host, `rm -f ${q(resolved)}`, { timeoutMs: 20000 })
      }
    } catch (error) {
      log('warn', `files: unlink ignored a failure: ${errorText(error)}`)
    }
  }

  // ── local paths and error normalisation ────────────────────────────────

  const localScratchRoot = async () => {
    await begin()
    // Legacy `EditorManager.editRoot`; feature packages never see `store.root`.
    const root = join(store.root, EDIT_DIR)
    await nodeMkdir(root, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') {
      try {
        await nodeChmod(root, 0o700)
      } catch (error) {
        // A filesystem without POSIX modes (exFAT, some network shares) cannot
        // carry 0700; the directory still exists and the caller can work.
        log('warn', `files: scratch root chmod failed: ${errorText(error)}`)
      }
    }
    return root
  }

  const redactError = (error, options = {}) => {
    assertOpen()
    const code = String(error?.code || '')
    const catalog = code ? ERROR_CATALOG[code] : null
    const paths = Array.isArray(options?.paths)
      ? options.paths.filter((value) => typeof value === 'string' && value)
      : []
    // `redactText` masks the store root, the local home and every path named
    // here; the DTO carries exactly the five fields legacy `sendRedactedError`
    // exposes (§18.4).
    const context = { store, paths }
    return Object.freeze({
      code,
      message: redactText(errorText(error), context),
      hint: redactText(error?.hint || catalog?.hint || '', context),
      hintEn: redactText(error?.hintEn || catalog?.hintEn || '', context),
      retryable: error?.retryable === true || catalog?.retryable === true
    })
  }

  const dispose = () => {
    if (disposal) return disposal
    disposed = true
    const errors = []
    for (const tracked of [...streams]) {
      try {
        tracked.close()
      } catch (error) {
        errors.push(error)
      }
    }
    streams.clear()
    platformByHost.clear()
    disposal = (async () => {
      if (errors.length) throw new AggregateError(errors, 'File stream disposal failed')
    })()
    return disposal
  }

  return Object.freeze({
    listDirectory,
    stat,
    readText,
    readBytes,
    openReadStream,
    makeDirectory,
    writeBytes,
    openWriteStream,
    moveIntoPlace,
    chmod,
    unlink,
    localScratchRoot,
    redactError,
    dispose
  })
}
