// AUTO-GENERATED from lib/sftp-io.js by scripts/vendor-packages.mjs - do not edit by hand.
// 共享 SFTP 通道 + 流水线读写（0.6.0 性能优化 W1，PERF-02 / PERF-01）。
//
// 背景（审计 PERF-02 / PERF-01）：
//   * `client.sftp()` 每次都要 channel open + subsystem 请求 + INIT/VERSION，
//     固定 3 个 RTT；旧代码每个操作开一条、用完就 end，一次 /files/stat 也要 4 RTT。
//   * ssh2 的 ReadStream / WriteStream 一次只挂一个 READ / WRITE：64 KiB 一块，
//     100 MiB 文件就是 1600 个 RTT。
//
// 这里把「通道生命周期」和「字节搬运」分开：
//   * `acquireSftp` / `withSftp`：按 ssh2 client 复用同一条 SFTP 通道，引用计数，
//     最后一个使用者释放后空闲 30 秒再回收（unref 定时器，不拖住进程）。
//     通道被关闭/报错时自动丢弃，下一次调用重新建；连接池关闭时由
//     `closeSftpSession` / `closeAllSftpSessions` 统一收尾。
//   * `sftpReadAll` / `sftpReadRange` / `createSftpReadStream`：窗口 4 的预取读，
//     每个请求带显式 offset，读结果按 offset 拼回；出错时等待所有在途请求
//     settle 后再抛，不留悬挂回调。
//   * `sftpWriteBuffer` / `createSftpWriteStream`：窗口 4 的流水线写，offset 在
//     发请求前就按顺序分配（ssh2 fastXfer 同款：SFTP 的 WRITE 带位置，完成顺序
//     不影响内容），每个回包都检查错误；`_write` 回调在窗口满时先不释放，
//     靠背压把内存压在「窗口 + 1 块」以内。
//
// 约束：任何调用方都不能对这条共享通道调用 `sftp.end()`，只能 `lease.release()`；
// ssh2 按 request-id 分发并发请求，同一句柄上的并发 read/write 是它的正常语义。

import { Readable, Writable } from 'node:stream'

/** 最后一个使用者释放后，通道保留多久再回收。 */
export const SFTP_IDLE_TIMEOUT_MS = 30 * 1000
/** 同时在途的 READ / WRITE 个数（审计建议 2-4，取 4）。 */
export const SFTP_WINDOW = 4
/** 单块大小：64 KiB 与原 READ_CHUNK_BYTES 一致，避免影响既有分片语义。 */
export const SFTP_CHUNK_BYTES = 64 * 1024
/**
 * PERF-08：sshd 的 MaxSessions 被打满时，`client.sftp()` 会立刻回
 * "Channel open failure"。此时不是设备离线，只是这一刻没有空会话名额，排队
 * 重试比把错误抛给状态轮询更稳：默认最多试 3 次（250 ms、500 ms 退避）。
 */
export const SFTP_BUSY_ATTEMPTS = 3
export const SFTP_BUSY_RETRY_MS = 250
/**
 * 取消写流时等已发出的 WRITE 落定再关句柄的上限。正常取消只需要等一个网络
 * RTT；半死连接不能把取消/关闭卡死，超时就照旧关句柄。
 */
export const SFTP_DESTROY_WRITE_WAIT_MS = 2000

// client -> { client, sftp, refs, idleTimer, closed, hostId }
// 用 Map 而不是 WeakMap：连接池关闭/丢弃时要能枚举并 end 共享通道。
const sessions = new Map()
// client -> Promise<record>：同一连接上并发「首次使用」只允许开一条通道。
// 没有这层时两个并发调用者都会看到空记录、各自开一条，后写入的覆盖前一条，
// 前一条就永远没人回收（真正的内容泄漏）。
const openings = new Map()

/** 一次性的退避等待；在 Promise 里被 await，没有需要清理的句柄。 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(1, Number(ms) || 1)))
}

/** 通道打开失败是不是「繁忙」（sshd MaxSessions 打满），可以排队重试。 */
function isBusyOpenError(error) {
  return String(error?.code || '') === 'remote-channel-busy'
}

function sftpCall(target, method, ...args) {
  return new Promise((resolvePromise, reject) => {
    try {
      target[method](...args, (error, value) => {
        if (error) reject(error)
        else resolvePromise(value)
      })
    } catch (error) {
      reject(error)
    }
  })
}

function sftpReadChunk(sftp, handle, buffer, bufferOffset, length, position) {
  return new Promise((resolvePromise, reject) => {
    sftp.read(handle, buffer, bufferOffset, length, position, (error, read) => {
      if (error) reject(error)
      else resolvePromise(Number(read) || 0)
    })
  })
}

function sftpWriteChunk(sftp, handle, buffer, bufferOffset, length, position) {
  return new Promise((resolvePromise, reject) => {
    sftp.write(handle, buffer, bufferOffset, length, position, (error) => {
      if (error) reject(error)
      else resolvePromise()
    })
  })
}

/** 通道还能用吗：ssh2 的 SFTPWrapper 带 outgoing.state，fake 通道没有这个字段。 */
function channelUsable(sftp) {
  if (!sftp) return false
  const state = sftp.outgoing?.state
  if (state && state !== 'open' && state !== 'eof') return false
  if (sftp.readable === false) return false
  return true
}

/**
 * 丢弃一条会话记录：清定时器、从表里摘掉、关闭通道。幂等。
 * `end=false` 只摘记录不主动 end（通道已经坏了/正在被调用方关闭）。
 */
function dropSession(record, { end = true } = {}) {
  if (!record) return
  if (record.closed) return
  record.closed = true
  if (record.idleTimer) {
    clearTimeout(record.idleTimer)
    record.idleTimer = null
  }
  if (sessions.get(record.client) === record) sessions.delete(record.client)
  if (!end) return
  try {
    record.sftp?.end?.()
  } catch {
    // 通道可能已经关闭
  }
}

/** 通道自己报错/结束时同步失效，避免下一次操作复用死通道。 */
function watchSession(record) {
  if (typeof record.sftp?.once !== 'function') return
  const invalidate = () => dropSession(record)
  try {
    record.sftp.once('error', invalidate)
    record.sftp.once('end', invalidate)
  } catch {
    // 极简 fake 通道可能不接受监听
  }
}

function armIdleTimer(record, idleMs) {
  if (record.closed || record.idleTimer) return
  const wait = Math.max(1000, Number(idleMs) || SFTP_IDLE_TIMEOUT_MS)
  // 空转时关掉通道，句柄不长期占着 sshd 的 MaxSessions 名额。
  const timer = setTimeout(() => {
    record.idleTimer = null
    if (record.refs === 0) dropSession(record)
  }, wait)
  if (typeof timer.unref === 'function') timer.unref()
  record.idleTimer = timer
}

function channelOpenError(error) {
  // sshd 的 MaxSessions 打满时是 "Channel open failure: open failed" 一类；
  // 加一个稳定 code，调用方（状态轮询）据此判「连接繁忙」而不是「设备离线」。
  const text = String(error?.message || error || '')
  if (/channel open failure|administratively prohibited|no free channels available|open failed/iu.test(text)) {
    return Object.assign(new Error('SSH 连接繁忙：通道数已达服务器上限，请稍后重试'), {
      code: 'remote-channel-busy',
      cause: error
    })
  }
  return error
}

/**
 * 为一条连接打开共享通道。并发调用会等同一个 Promise，最终只开一条。
 * 打开失败时不留下记录，下一次调用重新试。
 */
function openSession(client, host) {
  const pending = openings.get(client)
  if (pending) return pending
  const promise = (async () => {
    let sftp = null
    try {
      sftp = await new Promise((resolvePromise, reject) => {
        try {
          client.sftp((error, handle) => (error ? reject(channelOpenError(error)) : resolvePromise(handle)))
        } catch (error) {
          reject(channelOpenError(error))
        }
      })
    } catch (error) {
      throw channelOpenError(error)
    }
    const record = {
      client,
      sftp,
      refs: 0,
      idleTimer: null,
      closed: false,
      hostId: String(host?.id ?? '')
    }
    watchSession(record)
    sessions.set(client, record)
    return record
  })()
  const clear = () => {
    if (openings.get(client) === promise) openings.delete(client)
  }
  // then(clear, clear) 同时消化失败分支：不产生无人处理的 rejection。
  promise.then(clear, clear)
  openings.set(client, promise)
  return promise
}

/**
 * 取一条 SFTP 通道的租约。返回 `{ sftp, client, release() }`：
 * 同一条 SSH 连接上的调用共用通道，`release()` 只减引用、不关通道。
 * `options.idleMs` 可覆盖空闲回收时间（测试用）；
 * `options.busyAttempts` / `options.busyRetryMs` 覆盖繁忙排队参数（测试用）。
 */
export async function acquireSftp(ssh, host, options = {}) {
  if (!ssh || typeof ssh.client !== 'function') {
    const error = new Error('SFTP 通道需要一条 SSH 连接')
    error.code = 'remote-connection-unknown'
    throw error
  }
  const client = await ssh.client(host)
  const busyAttempts = Math.max(1, Number(options.busyAttempts) || SFTP_BUSY_ATTEMPTS)
  const busyRetryMs = Math.max(1, Number(options.busyRetryMs) || SFTP_BUSY_RETRY_MS)
  let record = null
  for (let attempt = 1; ; attempt += 1) {
    record = sessions.get(client) || null
    if (record && !channelUsable(record.sftp)) {
      dropSession(record)
      record = null
    }
    if (record && !record.closed) break
    record = null
    try {
      record = await openSession(client, host)
    } catch (error) {
      // 只有「会话名额满了」值得排队等下一次；真的连不上/认证失败立即抛。
      if (attempt < busyAttempts && isBusyOpenError(error)) {
        await sleep(busyRetryMs * attempt)
        continue
      }
      throw error
    }
    if (!record.closed) break
    record = null
  }
  if (record.idleTimer) {
    clearTimeout(record.idleTimer)
    record.idleTimer = null
  }
  record.refs += 1
  let released = false
  return {
    sftp: record.sftp,
    client,
    get closed() {
      return record.closed
    },
    release() {
      if (released) return
      released = true
      record.refs = Math.max(0, record.refs - 1)
      if (record.refs === 0 && !record.closed && channelUsable(record.sftp)) {
        armIdleTimer(record, options.idleMs)
      }
    }
  }
}

/** 租约 + 回调的运行形态；回调抛错时同样只 release，不 end。 */
export async function withSftp(ssh, host, fn, options = {}) {
  const lease = await acquireSftp(ssh, host, options)
  try {
    return await fn(lease.sftp, lease.client)
  } finally {
    lease.release()
  }
}

/** 连接池丢弃/关闭一条连接时，连同它的共享 SFTP 通道一起收尾。 */
export function closeSftpSession(client, options = {}) {
  const record = sessions.get(client)
  if (record) dropSession(record, options)
  // 正在打开的那条也要收：打开完成后立刻关掉，否则它会成为没人引用的通道。
  const pending = openings.get(client)
  if (!pending) return
  void pending.then((opened) => {
    if (opened && !opened.closed) dropSession(opened, options)
  }, () => {
    // 打开本来就失败了，没有通道要关
  })
}

/** 插件 dispose / 测试收尾：关掉所有共享通道。 */
export function closeAllSftpSessions(options = {}) {
  for (const record of [...sessions.values()]) dropSession(record, options)
  for (const pending of [...openings.values()]) {
    void pending.then((opened) => {
      if (opened && !opened.closed) dropSession(opened, options)
    }, () => {})
  }
}

/** 当前共享通道数（测试和诊断用）。 */
export function sftpSessionCount() {
  return sessions.size
}

/**
 * 顺序读一个已知大小的远程文件。窗口 4 并发、按 offset 写回同一块 buffer。
 * 未知大小的文件退回逐块读（并发读在 EOF 边界上无法可靠判断结束）。
 */
export async function sftpReadAll(sftp, remotePath, size, options = {}) {
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 25 * 1024 * 1024
  const handle = await sftpCall(sftp, 'open', String(remotePath), 'r')
  try {
    if (Number.isFinite(size) && size >= 0) {
      const total = Buffer.alloc(size)
      const filled = await fillPipelined(sftp, handle, total, options)
      return total.subarray(0, filled)
    }
    const chunks = []
    let total = 0
    let offset = 0
    while (true) {
      const buffer = Buffer.alloc(SFTP_CHUNK_BYTES)
      const bytesRead = await sftpReadChunk(sftp, handle, buffer, 0, SFTP_CHUNK_BYTES, offset)
      if (bytesRead <= 0) break
      chunks.push(buffer.subarray(0, bytesRead))
      total += bytesRead
      offset += bytesRead
      if (total > maxBytes) {
        const error = new Error('文件太大，无法通过这个通道读取')
        error.code = 'file-too-large'
        throw error
      }
    }
    return Buffer.concat(chunks, total)
  } finally {
    try {
      await sftpCall(sftp, 'close', handle)
    } catch {
      // 句柄可能已随通道断开，忽略
    }
  }
}

/** 并发把 `buffer` 的前 total 字节填满；返回实际读到的字节数。 */
async function fillPipelined(sftp, handle, buffer, options = {}) {
  const total = buffer.length
  if (total <= 0) return 0
  const chunkBytes = Math.max(1, Number(options.chunkBytes) || SFTP_CHUNK_BYTES)
  const window = Math.max(1, Number(options.window) || SFTP_WINDOW)
  const signal = options.signal || null
  const workers = Math.min(window, Math.ceil(total / chunkBytes))
  let next = 0
  let filled = 0
  let stopped = false
  let firstError = null
  const worker = async () => {
    while (!stopped) {
      if (signal?.aborted) {
        firstError = firstError || Object.assign(new Error('读取已取消'), { code: 'ABORT_ERR' })
        stopped = true
        return
      }
      const offset = next
      if (offset >= total) return
      const length = Math.min(chunkBytes, total - offset)
      next += length
      try {
        const bytesRead = await sftpReadChunk(sftp, handle, buffer, offset, length, offset)
        if (bytesRead <= 0) {
          stopped = true
          return
        }
        filled = Math.max(filled, offset + bytesRead)
        if (bytesRead < length) {
          // 短读只可能发生在文件尾；其余 worker 的请求会立刻读到 0 后停下。
          stopped = true
          return
        }
      } catch (error) {
        firstError = firstError || error
        stopped = true
        return
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()))
  if (firstError) throw firstError
  return Math.min(filled, total)
}

/** 读远程文件的一段（预览用）：`offset` 起、最多 `length` 字节，窗口预取。 */
export async function sftpReadRange(sftp, remotePath, offset, length, options = {}) {
  const start = Math.max(0, Number(offset) || 0)
  const wanted = Math.max(0, Number(length) || 0)
  const handle = await sftpCall(sftp, 'open', String(remotePath), 'r')
  try {
    const buffer = Buffer.alloc(wanted)
    const filled = await fillPipelined(sftp, handle, buffer, options)
    return buffer.subarray(0, filled)
  } finally {
    try {
      await sftpCall(sftp, 'close', handle)
    } catch {
      // ignore
    }
  }
}

/**
 * 顺序把内存 buffer 写进远程文件（窗口 4 并发）。真实 ssh2 用 open/write/close；
 * 只有 writeFile 的极简测试替身退回 writeFile，保证能力缺失时语义仍正确。
 */
export async function sftpWriteBuffer(sftp, remotePath, buffer, options = {}) {
  const mode = Number(options.mode) || 0o600
  const body = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf8')
  if (typeof sftp.write !== 'function' || typeof sftp.open !== 'function') {
    if (typeof sftp.writeFile !== 'function') throw new Error('SFTP 通道不支持写入')
    await sftpCall(sftp, 'writeFile', String(remotePath), body, { mode })
    return body.length
  }
  const handle = await sftpCall(sftp, 'open', String(remotePath), 'w', mode)
  try {
    return await writePipelined(sftp, handle, body, 0, options)
  } finally {
    try {
      await sftpCall(sftp, 'close', handle)
    } catch {
      // ignore
    }
  }
}

/** 并发写 buffer；offset 在发请求前按顺序分配，出错时等所有在途请求 settle。 */
async function writePipelined(sftp, handle, buffer, baseOffset, options = {}) {
  const total = buffer.length
  if (total <= 0) return 0
  const chunkBytes = Math.max(1, Number(options.chunkBytes) || SFTP_CHUNK_BYTES)
  const window = Math.max(1, Number(options.window) || SFTP_WINDOW)
  const signal = options.signal || null
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null
  const workers = Math.min(window, Math.ceil(total / chunkBytes))
  let next = 0
  let done = 0
  let stopped = false
  let firstError = null
  const worker = async () => {
    while (!stopped) {
      if (signal?.aborted) {
        firstError = firstError || Object.assign(new Error('写入已取消'), { code: 'ABORT_ERR' })
        stopped = true
        return
      }
      const start = next
      if (start >= total) return
      const length = Math.min(chunkBytes, total - start)
      next += length
      try {
        await sftpWriteChunk(sftp, handle, buffer, start, length, baseOffset + start)
        done = Math.max(done, start + length)
        onProgress?.(done)
      } catch (error) {
        firstError = firstError || error
        stopped = true
        return
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()))
  if (firstError) throw firstError
  return Math.min(done, total)
}

/** SFTP 通道是否具备流水线读能力（真实 ssh2 恒为真，极简 fake 除外）。 */
export function supportsPipelinedRead(sftp) {
  return typeof sftp?.open === 'function' && typeof sftp?.read === 'function'
}

/** SFTP 通道是否具备流水线写能力。 */
export function supportsPipelinedWrite(sftp) {
  return typeof sftp?.open === 'function' && typeof sftp?.write === 'function'
}

/**
 * 流水线读的可读流：`start` 用于断点续传；消费端背压时停止发新请求。
 * 返回 null 表示通道不具备该能力，调用方退回 createReadStream。
 */
export function createSftpReadStream(sftp, remotePath, options = {}) {
  if (!supportsPipelinedRead(sftp)) return null
  const chunkBytes = Math.max(1, Number(options.chunkBytes) || SFTP_CHUNK_BYTES)
  const window = Math.max(1, Number(options.window) || SFTP_WINDOW)
  const start = Math.max(0, Number(options.start) || 0)
  const path = String(remotePath)
  let handle = null
  let opening = null
  let destroyed = false
  let handleClosed = false
  let reading = false
  let pumping = false
  let blocked = false
  let eof = false
  let inflight = 0
  let nextIssue = start
  let nextPush = start
  const pending = new Map()

  const closeHandle = async () => {
    if (handleClosed) return
    handleClosed = true
    const current = handle
    handle = null
    if (!current) return
    try {
      await sftpCall(sftp, 'close', current)
    } catch {
      // 通道已经断开
    }
  }

  const stream = new Readable({
    highWaterMark: chunkBytes * 2,
    read() {
      blocked = false
      flush()
    },
    destroy(error, callback) {
      destroyed = true
      // 等打开中的句柄落定再关，避免关了个还没建好的通道。
      const close = async () => {
        if (opening) {
          try {
            await opening
          } catch {
            // 打开失败时没有句柄要关
          }
        }
        await closeHandle()
      }
      close().then(() => callback(error), () => callback(error))
    }
  })

  const fail = (error) => {
    if (destroyed) return
    stream.destroy(error)
  }

  const pump = () => {
    if (destroyed || !handle || eof || blocked || pumping) return
    pumping = true
    try {
      while (!destroyed && !eof && !blocked && inflight < window) {
        const offset = nextIssue
        nextIssue += chunkBytes
        inflight += 1
        const buffer = Buffer.alloc(chunkBytes)
        sftpReadChunk(sftp, handle, buffer, 0, chunkBytes, offset).then((bytesRead) => {
          inflight -= 1
          if (destroyed) return
          if (bytesRead <= 0) {
            eof = true
          } else {
            pending.set(offset, buffer.subarray(0, bytesRead))
            if (bytesRead < chunkBytes) eof = true
          }
          flush()
        }, (error) => {
          inflight -= 1
          fail(error)
        })
      }
    } finally {
      pumping = false
    }
  }

  const flush = async () => {
    if (destroyed) return
    if (!handle) {
      if (opening) return
      opening = sftpCall(sftp, 'open', path, 'r').then((value) => {
        opening = null
        handle = value
        if (destroyed) {
          closeHandle()
          return
        }
        pump()
      }, (error) => {
        opening = null
        fail(error)
      })
      return
    }
    while (!destroyed && !blocked && pending.has(nextPush)) {
      const data = pending.get(nextPush)
      pending.delete(nextPush)
      nextPush += data.length
      if (!stream.push(data)) {
        blocked = true
        return
      }
    }
    if (!destroyed && eof && pending.size === 0) {
      stream.push(null)
      return
    }
    pump()
  }

  // 先发起打开：消费端第一次 _read 之前也把 3 RTT 建链提前。
  flush()
  return stream
}

/**
 * 流水线写的可写流（断点续传用 `flags:'a'`，位置从文件现有大小算起）。
 * 返回 null 表示通道不具备该能力，调用方退回 createWriteStream。
 *
 * 关键在 `_write` 的回调时机：每块一发起 WRITE 就立刻回调，让 Writable 继续喂
 * 下一块，在途写数量由窗口（默认 4）卡住。如果等服务器 STATUS 回来才回调，
 * Writable 一次只会给我们一块，流水线退化成逐块停等——那是 Wave 1 初版的漏点。
 */
export function createSftpWriteStream(sftp, remotePath, options = {}) {
  if (!supportsPipelinedWrite(sftp)) return null
  const chunkBytes = Math.max(1, Number(options.chunkBytes) || SFTP_CHUNK_BYTES)
  const mode = Number(options.mode) || 0o644
  const flags = String(options.flags || 'w')
  const append = flags.includes('a')
  // O_APPEND 句柄的服务端会忽略请求里的 offset，只按 WRITE 包到达顺序追加；
  // 而 ssh2 会把一条大 WRITE 拆成多个 SFTP 包分几个 tick 发完，窗口 >1 时不同
  // 块的子包会交错到达，追加顺序就乱了（e2e transfer-cancel-and-retry 抓到的
  // 确定性问题：重试续传的文件从第一个交错子包开始损坏）。所以 append 串行写；
  // 普通 'w' 句柄按显式 offset 写，交错到达无害，保留窗口流水线。
  const window = append ? 1 : Math.max(1, Number(options.window) || SFTP_WINDOW)
  const path = String(remotePath)
  let handle = null
  let opening = null
  let position = 0
  let inflight = 0
  const inflightWrites = new Set()
  let queued = []
  let pumping = false
  let failed = null
  let destroyed = false
  let finishing = null
  let handleClosed = false

  const closeHandle = async () => {
    if (handleClosed) return
    handleClosed = true
    const current = handle
    handle = null
    if (!current) return
    try {
      await sftpCall(sftp, 'close', current)
    } catch {
      // 通道已经断开
    }
  }

  /** `_write` 回调只允许调一次；Writable 内部也会兜住重复调用。 */
  const settleTask = (task, error) => {
    try {
      task.callback(error)
    } catch {
      // Writable 自己的回调，重复调用是安全的
    }
  }

  /** 等已发出的 WRITE 全部 settle（成功或失败），最多等 SFTP_DESTROY_WRITE_WAIT_MS。 */
  const settleInflightWrites = async () => {
    if (inflightWrites.size === 0) return
    const pending = [...inflightWrites]
    let timer = null
    const timeout = new Promise((resolvePromise) => {
      timer = setTimeout(resolvePromise, SFTP_DESTROY_WRITE_WAIT_MS)
    })
    try {
      // allSettled 本身永不 reject，race 只等「全部 settle」或兜底超时；
      // 用 await 而不是挂一个没人接的 .then（游离 rejection 会杀掉整个进程）。
      await Promise.race([Promise.allSettled(pending), timeout])
    } finally {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    }
  }

  const stream = new Writable({
    decodeStrings: true,
    write(chunk, _encoding, callback) {
      if (failed) {
        callback(failed)
        return
      }
      queued.push({ buffer: chunk, callback })
      pump()
    },
    final(callback) {
      finishing = callback
      pump()
    },
    destroy(error, callback) {
      destroyed = true
      failed = failed || error
      // 还没发出去的块直接把错误交给它们；已发出的在途块要等完再关句柄。
      const pendingTasks = queued
      queued = []
      for (const task of pendingTasks) settleTask(task, failed)
      // 取消/出错时先等已发出的 WRITE 落定再关句柄：ssh2 会把一条大 WRITE
      // 拆成多个包、分几个 tick 才发完，立刻 CLOSE 会让 CLOSE 插到这些子包
      // 前面，取消后的 `.part` 出现空洞或半截块——续传按 size 拼接就会写坏
      // 文件。等完在途写之后 `.part` 一定是一条完整前缀。
      const close = async () => {
        if (opening) {
          try {
            await opening
          } catch {
            // 打开失败时没有句柄要关
          }
        }
        await settleInflightWrites()
        await closeHandle()
      }
      close().then(() => callback(error), () => callback(error))
    }
  })

  const fail = (error) => {
    if (failed) return
    failed = error
    const pendingTasks = queued
    queued = []
    for (const task of pendingTasks) settleTask(task, error)
    if (!destroyed) stream.destroy(error)
  }

  const startOpen = () => {
    if (opening) return
    opening = (async () => {
      const opened = await sftpCall(sftp, 'open', path, append ? 'a' : 'w', mode)
      handle = opened
      if (append) {
        // SFTPv3 不支持 position=null 的“当前位置”，续传要自己算起点。
        let size = 0
        try {
          const attrs = await sftpCall(sftp, 'fstat', opened)
          size = Number(attrs?.size) || 0
        } catch {
          try {
            const attrs = await sftpCall(sftp, 'stat', path)
            size = Number(attrs?.size) || 0
          } catch {
            size = 0
          }
        }
        position = size
      }
    })()
    opening.then(() => {
      opening = null
      if (destroyed) {
        closeHandle()
        return
      }
      pump()
    }, (error) => {
      opening = null
      fail(error)
    })
  }

  const pump = () => {
    if (pumping || failed || destroyed || handleClosed) return
    pumping = true
    try {
      if (!handle) {
        startOpen()
        return
      }
      while (queued.length > 0 && inflight < window) {
        const task = queued.shift()
        const offset = position
        position += task.buffer.length
        inflight += 1
        const write = sftpWriteChunk(sftp, handle, task.buffer, 0, task.buffer.length, offset)
        inflightWrites.add(write)
        // 先发请求、再放行上游：Writable 因此可以继续喂下一块，窗口里最多
        // 同时在途 window 块；窗口满时最后一块的回调会留在 queued 里，内存
        // 不超过「窗口 + 1 块」。
        settleTask(task)
        write.then(() => {
          inflightWrites.delete(write)
          inflight -= 1
          pump()
        }, (error) => {
          inflightWrites.delete(write)
          inflight -= 1
          fail(error)
        })
      }
      const idle = queued.length === 0 && inflight === 0
      if (idle && finishing && !failed) {
        const callback = finishing
        finishing = null
        closeHandle().then(() => callback(), (error) => {
          failed = error
          callback(error)
        })
      }
    } finally {
      pumping = false
    }
  }

  // 提前打开省一个 RTT；打开失败会在第一次 _write / final 上体现成错误。
  pump()
  return stream
}
