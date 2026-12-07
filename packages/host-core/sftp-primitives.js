// Core-private SFTP transport primitives (contract §18). These are copies of
// the legacy editor and transfer modules' private helpers, kept here so that
// `packages/host-core` does not depend on feature code that is moving into
// `packages/files`: a feature package may depend on core, never the other way
// around.
//
// Every function below is a copy of its legacy original. The two copies must
// stay behaviourally identical: change one, change the other, and keep
// `test/core-files-access.test.mjs` green — it is the behaviour lock.
//
// Nothing here knows about the Store, the TargetPool or the RemoteManager; the
// only inputs are the injected `ssh` seam and a remote path.
import { Buffer } from 'node:buffer'

export const READ_CHUNK_BYTES = 64 * 1024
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

export async function openSftp(ssh, host) {
  const client = await ssh.client(host)
  return await new Promise((resolvePromise, reject) => {
    client.sftp((error, sftp) => {
      if (error) reject(error)
      else resolvePromise(sftp)
    })
  })
}

export function closeSftp(sftp) {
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
 * Read one whole remote file through an open SFTP channel. With a known size the
 * buffer is allocated exactly once; without one the read grows until EOF, capped
 * so an unexpected huge file cannot exhaust this process.
 */
export async function readAllSftp(sftp, remotePath, size) {
  const handle = await sftpCall(sftp, 'open', remotePath, 'r')
  try {
    if (Number.isFinite(size) && size >= 0) {
      const total = Buffer.alloc(size)
      let offset = 0
      while (offset < total.length) {
        const length = Math.min(READ_CHUNK_BYTES, total.length - offset)
        const bytesRead = await sftpReadChunk(sftp, handle, total, offset, length, offset)
        if (bytesRead <= 0) break
        offset += bytesRead
      }
      return total.subarray(0, offset)
    }
    const chunks = []
    let total = 0
    let offset = 0
    while (true) {
      const buffer = Buffer.alloc(READ_CHUNK_BYTES)
      const bytesRead = await sftpReadChunk(sftp, handle, buffer, 0, READ_CHUNK_BYTES, offset)
      if (bytesRead <= 0) break
      chunks.push(buffer.subarray(0, bytesRead))
      total += bytesRead
      offset += bytesRead
      if (total > MAX_REMOTE_READ_BYTES) throw codedError('file-too-large', '文件太大，无法通过这个通道读取')
    }
    return Buffer.concat(chunks, total)
  } finally {
    try {
      await sftpCall(sftp, 'close', handle)
    } catch {
      // ignore
    }
  }
}

/** Remote file metadata over SFTP. */
export async function statRemoteFile(ssh, host, remotePath) {
  const sftp = await openSftp(ssh, host)
  try {
    const attrs = await sftpCall(sftp, 'stat', String(remotePath))
    return normalizeAttrs(attrs)
  } finally {
    closeSftp(sftp)
  }
}

/** Read a remote file into memory with a hard byte cap for the JSON fallback. */
export async function readRemoteBuffer(ssh, host, remotePath, { maxBytes = MAX_REMOTE_READ_BYTES } = {}) {
  const sftp = await openSftp(ssh, host)
  try {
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
  } finally {
    closeSftp(sftp)
  }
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
  const sftp = await openSftp(ssh, host)
  try {
    let attrs = null
    try {
      attrs = normalizeAttrs(await sftpCall(sftp, 'stat', String(remotePath)))
    } catch (error) {
      throw missingFileError()
    }
    if (attrs.dir) throw directoryError()
    const handle = await sftpCall(sftp, 'open', String(remotePath), 'r')
    try {
      const buffer = Buffer.alloc(wanted)
      let offset = 0
      while (offset < wanted) {
        const bytesRead = await sftpReadChunk(sftp, handle, buffer, offset, wanted - offset, offset)
        if (bytesRead <= 0) break
        offset += bytesRead
      }
      return { buffer: buffer.subarray(0, offset), attrs, limit }
    } finally {
      try {
        await sftpCall(sftp, 'close', handle)
      } catch {
        // channel already closed
      }
    }
  } finally {
    closeSftp(sftp)
  }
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
 * Open one SSH read stream, optionally resuming at `start`. The caller owns the
 * stream; `close()` releases it idempotently and both the natural `close` and
 * `error` events release the SFTP channel too, so a leaked stream cannot pin a
 * channel open. Pre-stat (missing file / directory) belongs to the caller: the
 * files adapter already has the metadata from its own `statFor`.
 */
export async function openRemoteReadStream(ssh, host, remotePath, { start = 0 } = {}) {
  const sftp = await openSftp(ssh, host)
  try {
    // `start` is the resume offset: SFTP reads from there instead of byte 0.
    const stream = Number(start) > 0
      ? sftp.createReadStream(String(remotePath), { start: Number(start) })
      : sftp.createReadStream(String(remotePath))
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      destroyQuietly(stream)
      closeSftp(sftp)
    }
    stream.once('close', () => closeSftp(sftp))
    stream.once('error', () => closeSftp(sftp))
    return { stream, close }
  } catch (error) {
    closeSftp(sftp)
    throw error
  }
}

/**
 * Open one SSH write stream. `flags: 'a'` appends a resumed `.part`; the default
 * `'w'` truncates. Same ownership and teardown rules as the read stream above.
 */
export async function openRemoteWriteStream(ssh, host, remotePath, { mode = 0o644, flags = 'w' } = {}) {
  const sftp = await openSftp(ssh, host)
  try {
    const stream = sftp.createWriteStream(String(remotePath), { mode, flags })
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      destroyQuietly(stream)
      closeSftp(sftp)
    }
    stream.once('close', () => closeSftp(sftp))
    stream.once('error', () => closeSftp(sftp))
    return { stream, close }
  } catch (error) {
    closeSftp(sftp)
    throw error
  }
}

export function psQuote(value) {
  return `'${String(value).replace(/'/gu, "''")}'`
}
