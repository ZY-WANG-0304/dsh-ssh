// 0.6.0 深度优化 W2（w2-sshperf2）：SSH/SFTP 共享通道收尾 + 批量提交回归契约。
//
// 本文件只锚可观察行为，不锚实现细节：
//   * PERF-02 `TargetPool.listDirs`/`readFile` 连续浏览复用一条共享通道，
//     通道报错后重建；并发首次使用只开一条；空闲回收后不留通道；
//   * PERF-08 通道打满（sshd MaxSessions）时排队重试，最终失败才报 busy；
//   * PERF-01 写流真流水线（窗口 > 1）、打开期间 destroy 不漏句柄；
//   * PERF-04 一次上传 20 个文件只发一次 `mv -f` 批量提交；批量漏掉一个
//     文件时逐文件回退；失败时已完整上传的文件仍然落位；
//   * STAB-02 编辑器 dispose 等在途同步落定（有界预算）后才算结束。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finished } from 'node:stream/promises'
import test from 'node:test'

import { EditorManager } from '../lib/editor.js'
import {
  acquireSftp,
  closeAllSftpSessions,
  closeSftpSession,
  createSftpWriteStream,
  sftpSessionCount,
  withSftp
} from '../lib/sftp-io.js'
import { TargetPool } from '../lib/targets.js'
import { TransferManager, createSshRemote } from '../lib/transfer.js'

const HOST = { id: 'h-1', kind: 'ssh', name: 'dev', host: 'dev.example', port: 22, username: 'u' }

function makeTempDir() {
  return mkdtemp(join(tmpdir(), 'sshperf2-'))
}

function missingError(path) {
  const error = new Error(`no such file: ${path}`)
  error.code = 'ENOENT'
  return error
}

function attrsOf(bytes) {
  return { size: bytes.length, mode: 0o644, isDirectory: () => false }
}

/**
 * 一个最小 SFTP 通道：stat / readdir / 读 / 写 / close / unlink，并带
 * `once/emit` 让测试能触发 error/end。通道自己开句柄时记 `handleOpens`，
 * 与「打开了几条通道」（由 fake client 记的 `sftpOpens`）分开计数。
 */
function makeChannel(state, files, { onWrite } = {}) {
  const handlers = new Map()
  const openHandle = (path, flags) => {
    const key = String(path)
    state.handleOpens = (state.handleOpens || 0) + 1
    if (String(flags).includes('w')) files.set(key, Buffer.alloc(0))
    return { path: key }
  }
  return {
    outgoing: { state: 'open' },
    once(event, handler) {
      handlers.set(event, handler)
    },
    emit(event) {
      const handler = handlers.get(event)
      if (handler) handler()
    },
    end() {
      state.ended += 1
    },
    stat(path, callback) {
      const key = String(path)
      const data = files.get(key)
      if (!data) callback(missingError(key))
      else callback(null, attrsOf(data))
    },
    readdir(path, callback) {
      callback(null, [])
    },
    // sftpCall 的可变参数因调用点而异（open(path,'r') 或 open(path,'w',mode)）。
    open(...args) {
      const callback = args.pop()
      const path = args[0]
      const flags = args.slice(1).find((value) => typeof value === 'string') || 'r'
      callback(null, openHandle(path, flags))
    },
    read(handle, buffer, offset, length, position, callback) {
      const data = files.get(handle.path) || Buffer.alloc(0)
      const start = Number(position) || 0
      const count = Math.max(0, Math.min(length, data.length - start))
      if (count > 0) data.copy(buffer, offset, start, start + count)
      callback(null, count)
    },
    write(handle, buffer, offset, length, position, callback) {
      const failure = onWrite?.(handle.path)
      if (failure) {
        callback(failure)
        return
      }
      const start = Number(position) || 0
      const data = files.get(handle.path) || Buffer.alloc(0)
      const next = Buffer.alloc(Math.max(data.length, start + length))
      data.copy(next, 0)
      buffer.copy(next, start, offset, offset + length)
      files.set(handle.path, next.subarray(0, start + length))
      state.writes += 1
      callback(null)
    },
    close(handle, callback) {
      state.closes = (state.closes || 0) + 1
      callback(null)
    },
    unlink(path, callback) {
      files.delete(String(path))
      callback(null)
    }
  }
}

/** 一条按设备池化（重复调用返回同一个 client 对象）的假 SSH 连接。 */
function makeSshPool(makeFiles = () => new Map(), channelOptions = {}) {
  const state = { sftpOpens: 0, handleOpens: 0, ended: 0, writes: 0, closes: 0, channels: [] }
  const files = makeFiles()
  const client = {
    sftp(callback) {
      state.sftpOpens += 1
      const channel = makeChannel(state, files, channelOptions)
      state.channels.push(channel)
      callback(null, channel)
    }
  }
  return { ssh: { client: async () => client }, client, state, files }
}

// ── PERF-02：TargetPool 浏览复用共享通道 ────────────────────────────────

test('PERF-02: TargetPool listDirs/readFile reuse one shared channel and rebuild after a drop', async (t) => {
  t.after(() => closeAllSftpSessions())
  const files = new Map([
    ['/home/u/a.txt', Buffer.from('hello world')],
    ['/home/u/big.txt', Buffer.from('x'.repeat(4096))]
  ])
  const { ssh, state } = makeSshPool(() => files)
  const targets = new TargetPool({ sshPool: ssh })

  const first = await targets.listDirs(HOST, '/home/u')
  const second = await targets.listDirs(HOST, '/home/u')
  assert.deepEqual(first, [], '列表结果透传')
  assert.deepEqual(second, [])
  assert.equal(state.sftpOpens, 1, '两次浏览只开一条 SFTP 通道（PERF-02）')

  const read = await targets.readFile(HOST, '/home/u/a.txt', 1024)
  assert.equal(read.text, 'hello world')
  assert.equal(read.truncated, false)
  assert.equal(read.binary, false)
  assert.equal(state.sftpOpens, 1, '读预览继续复用同一通道')

  const clipped = await targets.readFile(HOST, '/home/u/big.txt', 1024)
  assert.equal(clipped.text.length, 1024)
  assert.equal(clipped.truncated, true, '多读的 1 字节是截断信号')

  // 通道自己坏掉：下一次浏览重建，而不是继续用死通道。
  state.channels[0].emit('end')
  assert.equal(sftpSessionCount(), 0)
  await targets.listDirs(HOST, '/home/u')
  assert.equal(state.sftpOpens, 2, '断线后重建共享通道')
  assert.equal(sftpSessionCount(), 1)
})

test('PERF-02: concurrent first use of one connection opens exactly one channel', async (t) => {
  t.after(() => closeAllSftpSessions())
  const files = new Map([['/home/u/a.txt', Buffer.from('x')]])
  const state = { sftpOpens: 0, pending: [] }
  const client = {
    sftp(callback) {
      state.sftpOpens += 1
      state.pending.push(callback)
    }
  }
  const ssh = { client: async () => client }
  const statOnce = () => withSftp(ssh, HOST, async (sftp) => await new Promise((resolve, reject) => {
    sftp.stat('/home/u/a.txt', (error, value) => (error ? reject(error) : resolve(value.size)))
  }))
  const one = statOnce()
  const two = statOnce()
  // 让两个调用者都走到「需要打开通道」这一步，再一起放行。
  for (let tick = 0; tick < 4; tick += 1) await Promise.resolve()
  assert.equal(state.sftpOpens, 1, '并发首次使用只打开一条通道（旧实现会开两条并泄漏一条）')
  assert.equal(state.pending.length, 1)
  const channel = makeChannel({ handleOpens: 0, ended: 0, writes: 0, closes: 0 }, files)
  state.pending[0](null, channel)
  assert.deepEqual(await Promise.all([one, two]), [1, 1])
  assert.equal(sftpSessionCount(), 1)
})

function makeDropChannel() {
  const state = { ended: 0 }
  return {
    outgoing: { state: 'open' },
    once() {},
    end() {
      state.ended += 1
    },
    stat(path, callback) {
      callback(null, { size: 1, mode: 0o644, isDirectory: () => false })
    }
  }
}

test('PERF-08: a busy channel open is retried before the request fails', async (t) => {
  t.after(() => closeAllSftpSessions())
  const busy = () => Object.assign(new Error('Channel open failure: open failed'), { code: 'open-failed' })
  let attempts = 0
  const channel = makeDropChannel()
  const ssh = {
    client: async () => ({
      sftp(callback) {
        attempts += 1
        if (attempts < 3) callback(busy())
        else callback(null, channel)
      }
    })
  }
  const result = await withSftp(ssh, HOST, async () => 'ok', { busyAttempts: 3, busyRetryMs: 1 })
  assert.equal(result, 'ok')
  assert.equal(attempts, 3, '前两次繁忙后排队重试成功')
  closeAllSftpSessions()

  const alwaysBusy = {
    client: async () => ({ sftp: (callback) => callback(busy()) })
  }
  await assert.rejects(
    withSftp(alwaysBusy, HOST, async () => 'never', { busyAttempts: 2, busyRetryMs: 1 }),
    (error) => error.code === 'remote-channel-busy'
  )
  assert.equal(sftpSessionCount(), 0, '失败的重试不留下半开通道')
})

test('PERF-02: an idle shared channel is dropped and reopened on demand', async (t) => {
  t.after(() => closeAllSftpSessions())
  const { ssh, state } = makeSshPool()
  const lease = await acquireSftp(ssh, HOST, { idleMs: 1000 })
  assert.equal(sftpSessionCount(), 1)
  lease.release()
  assert.equal(state.ended, 0, 'release 不立刻关通道')
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.equal(state.ended, 1, '空闲超时后通道被回收（把 sshd 名额还回去）')
  assert.equal(sftpSessionCount(), 0)
  const again = await acquireSftp(ssh, HOST, { idleMs: 1000 })
  again.release()
  assert.equal(state.sftpOpens, 2, '需要时重新打开')
})

// ── PERF-01：写流真流水线 + 打开期间 destroy 不漏句柄 ────────────────────

test('PERF-01: the write stream keeps a real window in flight', async () => {
  let maxInflight = 0
  let inflight = 0
  const closed = []
  const channel = {
    outgoing: { state: 'open' },
    once() {},
    end() {},
    open(...args) {
      const callback = args.pop()
      callback(null, { path: String(args[0]) })
    },
    write(handle, buffer, offset, length, position, callback) {
      inflight += 1
      maxInflight = Math.max(maxInflight, inflight)
      setTimeout(() => {
        inflight -= 1
        callback(null)
      }, 5)
    },
    close(handle, callback) {
      closed.push(handle.path)
      callback(null)
    }
  }
  const stream = createSftpWriteStream(channel, '/r/pipe.bin', { chunkBytes: 1024, window: 4 })
  assert.ok(stream)
  for (let index = 0; index < 12; index += 1) stream.write(Buffer.alloc(1024))
  stream.end()
  await finished(stream)
  assert.equal(maxInflight, 4, '窗口内 4 块同时在途（Wave 1 初版恒为 1）')
  assert.equal(closed.length, 1, '句柄只关一次')
})

test('PERF-01: destroying a write stream while the channel is opening still closes the handle', async () => {
  let openCallback = null
  let closes = 0
  const channel = {
    outgoing: { state: 'open' },
    once() {},
    end() {},
    open(...args) {
      const callback = args.pop()
      openCallback = () => callback(null, { path: String(args[0]) })
    },
    write(handle, buffer, offset, length, position, callback) {
      callback(null)
    },
    close(handle, callback) {
      closes += 1
      callback(null)
    }
  }
  const stream = createSftpWriteStream(channel, '/r/leak.bin')
  assert.ok(stream)
  stream.write(Buffer.from('half'))
  stream.destroy()
  assert.equal(stream.destroyed, true)
  // 打开请求还没落地就 destroy：Wave 1 的实现在这里关了个 null 句柄，
  // 之后打开的句柄永远没人关（真机上是 sshd 句柄泄漏）。
  assert.equal(closes, 0)
  assert.ok(openCallback)
  openCallback()
  await once(stream, 'close')
  assert.equal(closes, 1, '打开完成后仍然关掉句柄')
})

// ── PERF-01 回归：e2e transfer-cancel-and-retry 的损坏 ──────────────────
// ssh2 会把一条大 WRITE 拆成多个 SFTP 包、分几个 tick 才发完；而 O_APPEND
// 句柄的服务端忽略请求里的 offset，只按包到达顺序追加。窗口 >1 时不同块的子包
// 交错到达，续传写进去的字节顺序就乱了（e2e 的首差 294096 = 262144 + 31952
// 正是第二个落盘子包的位置）。下面两个用例分别锁「append 串行」与「取消时
// 等完在途写」，去掉任一修复都会红。

/** 轮询到条件成立，避免测试依赖某个固定延迟。 */
async function waitUntil(predicate, label, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

/** 模拟 ssh2 的分包交错：每条 WRITE 拆成多个包，每轮每个调用只落一个包。 */
function makeSplitAppendChannel(initial, packetBytes = 8) {
  const state = { file: Buffer.from(initial), active: 0, maxActive: 0, writes: 0, closes: 0 }
  const pending = []
  let flushing = false
  const flush = () => {
    for (const entry of pending) {
      const part = entry.queue.shift()
      if (!part) continue
      // APPEND 语义：忽略请求 offset，永远追加到文件尾。
      state.file = Buffer.concat([state.file, part])
      state.writes += 1
    }
    for (const entry of pending.slice()) {
      if (entry.queue.length > 0) continue
      pending.splice(pending.indexOf(entry), 1)
      state.active -= 1
      entry.callback(null)
    }
    // 回调里可能又发起下一条 WRITE；先看 pending 再决定是否结束本轮。
    if (pending.length > 0) setImmediate(flush)
    else flushing = false
  }
  const channel = {
    outgoing: { state: 'open' },
    once() {},
    end() {},
    open(...args) {
      const callback = args.pop()
      callback(null, { path: String(args[0]) })
    },
    fstat(handle, callback) {
      callback(null, { size: state.file.length })
    },
    write(handle, buffer, offset, length, position, callback) {
      const data = Buffer.from(buffer.subarray(offset, offset + length))
      const queue = []
      for (let index = 0; index < data.length; index += packetBytes) {
        queue.push(data.subarray(index, index + packetBytes))
      }
      pending.push({ queue, callback })
      state.active += 1
      state.maxActive = Math.max(state.maxActive, state.active)
      if (!flushing) {
        flushing = true
        setImmediate(flush)
      }
    },
    close(handle, callback) {
      state.closes += 1
      callback(null)
    }
  }
  return { channel, state }
}

test('PERF-01: an append write stream serializes writes so resumed bytes stay in order', async () => {
  const prefix = Buffer.from('already-in-the-part:')
  const { channel, state } = makeSplitAppendChannel(prefix)
  const stream = createSftpWriteStream(channel, '/r/resume.bin', { flags: 'a', window: 4 })
  assert.ok(stream)
  const tail = Buffer.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
  for (let index = 0; index < tail.length; index += 9) stream.write(tail.subarray(index, index + 9))
  stream.end()
  await finished(stream)
  assert.equal(state.maxActive, 1, 'append 句柄一次只发一条 WRITE（服务端按到达顺序追加）')
  assert.ok(state.writes > 4, '每条 WRITE 都被拆成了多个子包')
  assert.deepEqual(state.file, Buffer.concat([prefix, tail]), '续传字节顺序不能被子包交错打乱')
  assert.equal(state.closes, 1, '句柄只关一次')
})

test('PERF-01: destroying a write stream waits for in-flight WRITEs so the .part keeps a prefix', async () => {
  const state = { file: Buffer.alloc(0), closes: 0, applied: 0, dropped: 0 }
  const pending = new Set()
  const channel = {
    outgoing: { state: 'open' },
    once() {},
    end() {},
    open(...args) {
      const callback = args.pop()
      callback(null, { path: String(args[0]), closed: false })
    },
    write(handle, buffer, offset, length, position, callback) {
      const data = Buffer.from(buffer.subarray(offset, offset + length))
      const start = Number(position) || 0
      const entry = { handle, data, start, callback }
      pending.add(entry)
      setTimeout(() => {
        pending.delete(entry)
        if (handle.closed) {
          // 句柄已关之后到达的 WRITE 落不了盘，续传按 size 拼接就会写坏文件。
          state.dropped += 1
          callback(null)
          return
        }
        const next = Buffer.alloc(Math.max(state.file.length, start + data.length))
        state.file.copy(next, 0)
        data.copy(next, start)
        state.file = next
        state.applied += 1
        callback(null)
      }, 5)
    },
    close(handle, callback) {
      handle.closed = true
      state.closes += 1
      callback(null)
    }
  }
  const stream = createSftpWriteStream(channel, '/r/cancel.bin', { window: 4 })
  assert.ok(stream)
  stream.on('error', () => {})
  const blocks = [
    Buffer.from('01234567'),
    Buffer.from('89abcdef'),
    Buffer.from('ghijklmn'),
    Buffer.from('opqrstuv')
  ]
  for (const block of blocks) stream.write(block)
  // 等 4 条 WRITE 真的发出去（打开通道是异步的），再模拟「用户点了取消」。
  await waitUntil(() => pending.size === blocks.length, '4 in-flight WRITEs')
  stream.destroy(new Error('cancelled'))
  // destroy(error) 会先发 'error' 事件，这里只等收尾完成的 'close'。
  await new Promise((resolve) => stream.once('close', resolve))
  assert.equal(state.closes, 1, '句柄只关一次')
  assert.equal(state.dropped, 0, '取消时不能丢掉已经发出的 WRITE（否则 .part 出现空洞）')
  assert.deepEqual(state.file, Buffer.concat(blocks), '取消后的 .part 必须是一条完整前缀')
  assert.equal(state.applied, blocks.length)
})

// ── PERF-04：批量 mv 提交 ───────────────────────────────────────────────

/**
 * 一个可执行 `uname -s` / `[ -e … ]` / `mv -f …` 的假远端 shell，加上一条
 * 按 client 复用的假 SFTP 通道，用来观察真实的 exec 次数与通道次数。
 */
function makeRemoteWorld({ failWrites = () => null } = {}) {
  const files = new Map()
  const unquote = (value) => String(value).replace(/^'(.*)'$/u, '$1')
  const rename = (from, to) => {
    const data = files.get(from)
    if (!data) return false
    files.delete(from)
    files.set(to, data)
    return true
  }
  const state = {
    files,
    exec: { uname: 0, mv: 0, exists: 0, other: 0 },
    batches: [],
    renames: [],
    sftpOpens: 0,
    handleOpens: 0,
    ended: 0,
    writes: 0,
    closes: 0
  }
  const channel = makeChannel(state, files, { onWrite: failWrites })
  const handlers = new Map()
  channel.once = (event, handler) => handlers.set(event, handler)
  channel.end = () => {
    state.ended += 1
  }
  channel.emitEvent = (event) => {
    const handler = handlers.get(event)
    if (handler) handler()
  }
  const targets = {
    async exec(host, command) {
      const script = String(command)
      if (script === 'uname -s') {
        state.exec.uname += 1
        return { code: 0, stdout: 'Linux\n', stderr: '' }
      }
      const batch = [...script.matchAll(/if mv -f ('(?:[^']*)') ('(?:[^']*)') 2>\/dev\/null; then printf Y; else printf N; fi/gu)]
      if (batch.length > 0) {
        state.exec.mv += 1
        let out = ''
        for (const match of batch) {
          const from = unquote(match[1])
          const to = unquote(match[2])
          state.batches.push({ from, to })
          if (state.failRename?.has(from)) {
            out += 'N'
            continue
          }
          if (rename(from, to)) {
            state.renames.push({ from, to })
            out += 'Y'
          } else {
            out += 'N'
          }
        }
        return { code: 0, stdout: out, stderr: '' }
      }
      const single = script.match(/^mv -f ('(?:[^']*)') ('(?:[^']*)')$/u)
      if (single) {
        state.exec.mv += 1
        const from = unquote(single[1])
        const to = unquote(single[2])
        const ok = rename(from, to)
        if (ok) state.renames.push({ from, to })
        return ok ? { code: 0, stdout: '', stderr: '' } : { code: 1, stdout: '', stderr: 'mv: not found' }
      }
      const exists = [...script.matchAll(/if \[ -e ('(?:[^']*)') \]; then printf Y; else printf N; fi/gu)]
      if (exists.length > 0) {
        state.exec.exists += 1
        return { code: 0, stdout: exists.map((match) => (files.has(unquote(match[1])) ? 'Y' : 'N')).join(''), stderr: '' }
      }
      state.exec.other += 1
      return { code: 0, stdout: '', stderr: '' }
    }
  }
  const client = {
    sftp(callback) {
      state.sftpOpens += 1
      callback(null, channel)
    }
  }
  return { state, files, targets, ssh: { client: async () => client }, client, channel }
}

async function makeSources(dir, count, size = 32) {
  await mkdir(dir, { recursive: true })
  const paths = []
  for (let index = 0; index < count; index += 1) {
    const path = join(dir, `f${index}.bin`)
    await writeFile(path, Buffer.alloc(size, index))
    paths.push(path)
  }
  return paths
}

test('PERF-04: a 20-file upload commits every rename in one exec, over one channel', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const paths = await makeSources(join(sandbox, 'src'), 20)
  const world = makeRemoteWorld()
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())

  const job = await manager.enqueueUpload({ host: HOST, hostId: HOST.id, localPaths: paths, remoteDir: '/r/up', conflict: 'rename' })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'done', JSON.stringify(settled.error))
  assert.equal(settled.files.done, 20)
  assert.equal(world.state.exec.mv, 1, '20 个文件只发一条 mv 批量提交（旧实现 20 条）')
  assert.equal(world.state.batches.length, 20, '批量脚本带全部 20 对 from/to')
  assert.ok(world.state.exec.mv < 20, '提交阶段 exec 次数显著少于文件数')
  assert.equal(world.state.sftpOpens, 1, '整批上传共用一条 SFTP 通道')
  assert.equal(world.state.ended, 0, '任务完成后共享通道留给连接池，不提前 end')
  // 内容逐字节正确、没有残留 .part。
  for (let index = 0; index < paths.length; index += 1) {
    const target = `/r/up/f${index}.bin`
    const data = world.files.get(target)
    assert.ok(data, `目标文件存在：${target}`)
    assert.equal(data.equals(await readFile(paths[index])), true, `内容正确：${target}`)
  }
  assert.deepEqual([...world.files.keys()].filter((path) => path.includes('.part')), [], '没有残留 .part')
})

test('PERF-04: a single-file upload keeps the old per-file commit path', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const paths = await makeSources(join(sandbox, 'src'), 1)
  const world = makeRemoteWorld()
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())
  const job = await manager.enqueueUpload({ host: HOST, hostId: HOST.id, localPaths: paths, remoteDir: '/r/one', conflict: 'rename' })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'done')
  assert.equal(world.state.batches.length, 0, '<2 个文件不攒批，走旧的单文件 mv')
  assert.equal(world.state.renames.length, 1)
  assert.ok(world.files.get('/r/one/f0.bin'))
})

test('PERF-04: overwrite conflict still overwrites through the batch commit', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const paths = await makeSources(join(sandbox, 'src'), 2)
  const world = makeRemoteWorld()
  world.files.set('/r/over/f0.bin', Buffer.from('old-0'))
  world.files.set('/r/over/f1.bin', Buffer.from('old-1'))
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())
  const job = await manager.enqueueUpload({ host: HOST, hostId: HOST.id, localPaths: paths, remoteDir: '/r/over', conflict: 'overwrite' })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'done', JSON.stringify(settled.error))
  // 覆盖策略不预检（preflight 返回 null，保持旧规划路径），改名提交仍可攒批。
  assert.equal(world.state.exec.exists, 0, '覆盖策略不做存在性预检')
  assert.equal(world.state.batches.length, 2)
  assert.equal(world.files.get('/r/over/f0.bin').equals(await readFile(paths[0])), true)
  assert.equal(world.files.get('/r/over/f1.bin').equals(await readFile(paths[1])), true)
})

test('PERF-04: a batch rename that was not applied falls back per file', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const paths = await makeSources(join(sandbox, 'src'), 5)
  const world = makeRemoteWorld()
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())
  // 第一次 `mv -f` 批量提交对每个文件都回 N（文件没被搬走），逐文件回退必须补上。
  let mvCalls = 0
  const exec = world.targets.exec
  world.targets.exec = async (host, command) => {
    const script = String(command)
    if (/if mv -f /u.test(script)) {
      mvCalls += 1
      if (mvCalls === 1) {
        world.state.exec.mv += 1
        const count = [...script.matchAll(/if mv -f /gu)].length
        return { code: 0, stdout: 'N'.repeat(count), stderr: '' }
      }
    }
    return await exec(host, command)
  }
  const job = await manager.enqueueUpload({ host: HOST, hostId: HOST.id, localPaths: paths, remoteDir: '/r/up2', conflict: 'rename' })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'done', JSON.stringify(settled.error))
  assert.equal(settled.files.done, 5)
  assert.equal(mvCalls, 1, '批量提交只发一次')
  assert.equal(world.state.exec.mv, 6, '批量 1 次 + 逐文件回退 5 次')
  assert.equal(world.state.renames.length, 5, '5 个文件都由逐文件回退完成')
  for (let index = 0; index < paths.length; index += 1) {
    assert.ok(world.files.get(`/r/up2/f${index}.bin`), `回退后目标仍落位：f${index}`)
  }
})

test('PERF-04: a failed task still commits the files it already uploaded', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const paths = await makeSources(join(sandbox, 'src'), 3)
  const world = makeRemoteWorld({
    failWrites: (path) => (path.includes('f2.bin') ? Object.assign(new Error('channel reset'), { code: 'ECONNRESET' }) : null)
  })
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())
  const job = await manager.enqueueUpload({ host: HOST, hostId: HOST.id, localPaths: paths, remoteDir: '/r/up3', conflict: 'rename' })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'failed')
  assert.equal(settled.files.done, 2, `已完成文件落位（done=${settled.files.done}）`)
  assert.ok(world.files.get('/r/up3/f0.bin'), '失败前的文件已在目标路径')
  assert.ok(world.files.get('/r/up3/f1.bin'))
  assert.equal(world.files.get('/r/up3/f2.bin'), undefined, '失败的文件不改名')
})

test('PERF-04: moveIntoPlaceMany is not used on a Windows target', async (t) => {
  t.after(() => closeAllSftpSessions())
  const world = makeRemoteWorld()
  const windowsExec = async (host, command) => {
    if (String(command) === 'uname -s') return { code: 0, stdout: 'MINGW64_NT-10.0\n', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  const remote = createSshRemote({ ssh: world.ssh, targets: { exec: windowsExec } })
  const answers = await remote.moveIntoPlaceMany(HOST, [{ from: '/r/a.part', to: '/r/a' }])
  assert.equal(answers, null, 'Windows 目标退回逐文件 Move-Item')
})

// ── STAB-02：编辑器 dispose 等在途同步 ──────────────────────────────────

test('STAB-02: editor dispose waits for an in-flight sync before it resolves', async (t) => {
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const manager = new EditorManager({
    store: { root: sandbox },
    targets: {},
    ssh: {},
    log: () => {},
    idleMs: 60_000,
    disposeSyncMs: 500
  })
  t.after(() => manager.dispose())
  let releaseSync = () => {}
  const pending = new Promise((resolve) => {
    releaseSync = resolve
  })
  const stopped = []
  manager.edits.set('edit-1', { editId: 'edit-1', pending })
  manager.stop = async (editId) => {
    stopped.push(editId)
    manager.edits.delete(editId)
  }
  const disposal = manager.dispose()
  let done = false
  void disposal.then(() => {
    done = true
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(done, false, '在途同步没落定前 dispose 不 resolve')
  assert.deepEqual(stopped, [], '还没开始 stop')
  releaseSync()
  await disposal
  assert.deepEqual(stopped, ['edit-1'], '同步落定后再 stop')
  // 幂等：编辑器入口重复 dispose 不会再 stop 一次。
  await manager.dispose()
  assert.deepEqual(stopped, ['edit-1'])
})

test('STAB-02: editor dispose has a bounded wait for a stuck sync', async (t) => {
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const manager = new EditorManager({
    store: { root: sandbox },
    targets: {},
    ssh: {},
    log: () => {},
    idleMs: 60_000,
    disposeSyncMs: 30
  })
  t.after(() => manager.dispose())
  const stopped = []
  manager.edits.set('edit-2', { editId: 'edit-2', pending: new Promise(() => {}) })
  manager.stop = async (editId) => {
    stopped.push(editId)
  }
  const started = Date.now()
  await manager.dispose()
  assert.deepEqual(stopped, ['edit-2'], '超预算后照常 stop，卸载不被卡死')
  assert.ok(Date.now() - started < 2000)
})

// ── PERF-02：连接池换新 client 后旧通道失效，计数不累积 ──────────────────

test('PERF-02: a reconnected client rebuilds the shared channel without leaking the old one', async (t) => {
  t.after(() => closeAllSftpSessions())
  const files = new Map([['/r/a.txt', Buffer.from('x')]])
  const state = { sftpOpens: 0, handleOpens: 0, ended: 0, writes: 0, closes: 0, clients: [] }
  const makeClient = () => {
    const client = {
      sftp(callback) {
        state.sftpOpens += 1
        callback(null, makeChannel(state, files))
      }
    }
    state.clients.push(client)
    return client
  }
  let current = makeClient()
  const ssh = {
    client: async () => current
  }
  const stat = (sftp) => new Promise((resolve, reject) => {
    sftp.stat('/r/a.txt', (error, value) => (error ? reject(error) : resolve(value.size)))
  })
  assert.equal(await withSftp(ssh, HOST, stat), 1)
  assert.equal(sftpSessionCount(), 1)
  assert.equal(state.sftpOpens, 1)

  // 断线重连：连接池丢掉旧 client、返回新 client；旧通道必须先失效。
  closeSftpSession(current)
  assert.equal(state.ended, 1, '旧通道 end 掉')
  assert.equal(sftpSessionCount(), 0)
  current = makeClient()
  assert.equal(await withSftp(ssh, HOST, stat), 1)
  assert.equal(state.sftpOpens, 2, '重连后重建共享通道')
  assert.equal(sftpSessionCount(), 1, '旧通道不留记录（无泄漏）')

  // 池级 dispose：所有共享通道都关掉，计数归零。
  closeAllSftpSessions()
  assert.equal(state.ended, 2)
  assert.equal(sftpSessionCount(), 0)
})

test('PERF-02: a transfer manager dispose releases its shared SFTP session', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir()
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const paths = await makeSources(join(sandbox, 'src'), 2)
  const world = makeRemoteWorld()
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  const job = await manager.enqueueUpload({ host: HOST, hostId: HOST.id, localPaths: paths, remoteDir: '/r/up4' })
  await manager.whenSettled(job.id)
  assert.equal(sftpSessionCount(), 1)
  manager.dispose()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(world.state.ended, 1, 'manager dispose 关掉自己引用过的会话')
  assert.equal(sftpSessionCount(), 0)
})
