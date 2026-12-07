// Core-private SFTP transport primitives (contract §18). These used to be
// verbatim copies of the legacy editor module's private helpers, kept here so
// that `packages/host-core` does not depend on feature code that moves into
// `packages/files`: a feature package may depend on core, never the other way
// around.
//
// 0.6.0 W2：聚合侧把 SFTP 传输抽成了 `lib/sftp-io.js`（按连接复用的共享通道 +
// 窗口流水线读写，PERF-01/PERF-02）。按本包既有的 vendor facade 约定，这里不再
// 维护第三份复制实现，而是直接基于 `./vendor/sftp-io.js`（由
// `scripts/vendor-packages.mjs` 从 `lib/` 生成，逐字节与源文件一致）实现同样的
// 函数签名：调用方（`files-access.js`）完全不用改，能力自动跟上聚合侧。
//
// Nothing here knows about the Store, the TargetPool or the RemoteManager; the
// only inputs are the injected `ssh` seam and a remote path.
import { Buffer } from 'node:buffer'
import {
  SFTP_CHUNK_BYTES,
  SFTP_WINDOW,
  acquireSftp,
  closeAllSftpSessions,
  createSftpReadStream,
  createSftpWriteStream,
  sftpReadAll,
  sftpReadRange,
  withSftp
} from './vendor/sftp-io.js'

export const READ_CHUNK_BYTES = SFTP_CHUNK_BYTES
export const MAX_REMOTE_READ_BYTES = 25 * 1024 * 1024
// A NUL in the head is what makes a file "binary" for this product.
export const BINARY_SAMPLE_BYTES = 8192
// The preview panel is a read of at most 256 KiB; the editor's 10 MiB cap does
// not apply to it. The extra byte detects truncation.
export const PREVIEW_MAX_BYTES = 256 * 1024
export const PREVIEW_MIN_BYTES = 1024

export function codedError(code, message, hint = '') {
  const error = new Error(message)
  error.code = code
  if (hint) error.hint = hint
  return error
}

export function missingFileError() {
  return codedError('file-missing', '文件不存在或不可读')
}

export function directoryError() {
  return codedError('file-is-directory', '该路径是目录，不能当作文件打开')
}

export function normalizeAttrs(attrs) {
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

export function sftpCall(target, method, ...args) {
  return new Promise((resolvePromise, reject) => {
    target[method](...args, (error, value) => {
      if (error) reject(error)
      else resolvePromise(value)
    })
  })
}

// 共享通道的租约栈：`openSftp` 返回连接池里这条 SSH 连接的*同一条*通道，
// `closeSftp` 只释放一个引用（由 sftp-io 的空闲回收/连接池 dispose 真正关）。
// 用 WeakMap 以通道对象为键，通道被连接池换掉时旧栈不会把新通道记错。
const leases = new WeakMap()

/**
 * 取一条共享 SFTP 通道（不新开、不 end）。同一连接的连续操作因此只付一次
 * 建链成本；调 `closeSftp` 释放引用即可。
 */
export async function openSftp(ssh, host) {
  const lease = await acquireSftp(ssh, host)
  const stack = leases.get(lease.sftp) || []
  stack.push(lease)
  leases.set(lease.sftp, stack)
  return lease.sftp
}

/** 释放 `openSftp` 的引用；不认识的对象仍按旧行为 end（兼容手造通道）。 */
export function closeSftp(sftp) {
  if (!sftp) return
  const stack = leases.get(sftp)
  const lease = stack && stack.pop()
  if (lease) {
    if (stack.length === 0) leases.delete(sftp)
    lease.release()
    return
  }
  try {
    sftp?.end?.()
  } catch {
    // channel already closed
  }
}

export function sftpReadChunk(sftp, handle, buffer, bufferOffset, length, position) {
  return new Promise((resolvePromise, reject) => {
    sftp.read(handle, buffer, bufferOffset, length, position, (error, read) => {
      if (error) reject(error)
      else resolvePromise(Number(read) || 0)
    })
  })
}

/**
 * Read one whole remote file through an open SFTP channel. Known size allocates
 * exactly once; unknown size grows until EOF under the same 25 MiB cap. Both go
 * through the shared pipelined reader (window `SFTP_WINDOW`).
 */
export async function readAllSftp(sftp, remotePath, size) {
  return await sftpReadAll(sftp, String(remotePath), size, { maxBytes: MAX_REMOTE_READ_BYTES })
}

/** Remote file metadata over SFTP (shared channel). */
export async function statRemoteFile(ssh, host, remotePath) {
  return await withSftp(ssh, host, async (sftp) => normalizeAttrs(await sftpCall(sftp, 'stat', String(remotePath))))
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
 * the truncation signal, so a huge file never loads into memory here. The window
 * is clamped to `PREVIEW_MAX_BYTES` (256 KiB); callers that promise more read
 * the whole bounded file through `readRemoteBuffer` instead.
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

function destroyQuietly(stream) {
  try {
    stream?.destroy?.()
  } catch {
    // stream already closed
  }
}

/**
 * Open one SSH read stream on a shared-channel lease, optionally resuming at
 * `start`. 真实 ssh2 走窗口预取流（PERF-01）；极简 fake 通道退回
 * createReadStream，语义相同。`close()` 幂等释放引用，自然 close/error 同样
 * 释放，泄漏的流不会一直占着共享通道。
 */
export async function openRemoteReadStream(ssh, host, remotePath, { start = 0 } = {}) {
  const lease = await acquireSftp(ssh, host)
  try {
    const offset = Number(start) > 0 ? Number(start) : 0
    const stream = createSftpReadStream(lease.sftp, String(remotePath), {
      start: offset,
      window: SFTP_WINDOW,
      chunkBytes: SFTP_CHUNK_BYTES
    }) || (offset > 0
      ? lease.sftp.createReadStream(String(remotePath), { start: offset })
      : lease.sftp.createReadStream(String(remotePath)))
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      destroyQuietly(stream)
      lease.release()
    }
    stream.once('close', () => lease.release())
    stream.once('error', () => lease.release())
    return { stream, close }
  } catch (error) {
    lease.release()
    throw error
  }
}

/**
 * Open one SSH write stream on a shared-channel lease; `flags: 'a'` appends a
 * resumed `.part`. 真实 ssh2 走流水线写（窗口 4），fake 通道退回
 * createWriteStream。同样的幂等 close / 引用释放规则。
 */
export async function openRemoteWriteStream(ssh, host, remotePath, { mode = 0o644, flags = 'w' } = {}) {
  const lease = await acquireSftp(ssh, host)
  try {
    const stream = createSftpWriteStream(lease.sftp, String(remotePath), { mode, flags })
      || lease.sftp.createWriteStream(String(remotePath), { mode, flags })
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      destroyQuietly(stream)
      lease.release()
    }
    stream.once('close', () => lease.release())
    stream.once('error', () => lease.release())
    return { stream, close }
  } catch (error) {
    lease.release()
    throw error
  }
}

/** 测试/诊断：关掉本进程里所有包的共享 SFTP 通道。 */
export { closeAllSftpSessions }

export function psQuote(value) {
  return `'${String(value).replace(/'/gu, "''")}'`
}
