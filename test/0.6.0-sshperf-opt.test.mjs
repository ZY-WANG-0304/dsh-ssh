// 0.6.0 深度优化 W1（opt-sshperf）：SSH/SFTP 连接池 + 文件路由的回归契约。
//
// 每个优化都锚在一个可观察的行为上，而不是实现细节：
//   * PERF-02 同一连接的连续 SFTP 操作共用一条通道；通道报错/关闭后自动重建；
//   * PERF-01 流水线读按 offset 组装、窗口有界；空文件不发请求、短读后所有
//     在途请求都会 settle；流水线写同样按 offset 落盘，背压不超窗口；
//   * PERF-06 `/remote/list` 每条新增 relPath，path 保持完整绝对路径；
//   * PERF-08 通道打满（sshd MaxSessions）前两次不当设备离线，第三次才走原流程；
//   * PERF-09 `/local/list-files` 的并发 stat 与串行结果一致；
//   * PERF-10 下载回退复用同一次 stat / 同一条共享通道，不再多开一条；
//   * PERF-12 hostHome 缓存按身份字段区分、有上限、可失效；
//   * STAB-07 编辑会话空闲回收，dispose 清掉扫描 timer。
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { finished } from 'node:stream/promises'
import test from 'node:test'

import { isChannelBusyError } from '../lib/ssh.js'
import {
  acquireSftp,
  closeAllSftpSessions,
  createSftpReadStream,
  createSftpWriteStream,
  sftpReadAll,
  sftpReadRange,
  sftpSessionCount,
  sftpWriteBuffer,
  withSftp
} from '../lib/sftp-io.js'
import { EditorManager } from '../lib/editor.js'
import { registerFileRoutes } from '../lib/routes/files.js'
import { registerFileExtraRoutes } from '../lib/routes/files-extra.js'
import { fileMethods } from '../lib/remote/files.js'
import { runtimeMethods } from '../lib/remote/runtime.js'
import { statusMethods } from '../lib/remote/status.js'

const HOST = { id: 'h-1', kind: 'ssh', name: 'dev' }

// ── 通用 fake ────────────────────────────────────────────────────────────

/**
 * 一条能记录通道打开次数、并允许测试手动触发通道事件的 SSH client。
 * `makeSftp(record)` 负责造出这条「通道」；client.sftp 每次被调用都新建一条。
 */
function makeSsh(makeSftp) {
  const state = { opens: 0, ended: 0, channels: [] }
  const client = {
    sftp(callback) {
      state.opens += 1
      const channel = makeSftp(state)
      state.channels.push(channel)
      callback(null, channel)
    }
  }
  return { ssh: { client: async () => client }, state }
}

/** 回调风格的 sftp.stat 转 Promise。 */
function statOf(sftp, path) {
  return new Promise((resolvePromise, reject) => {
    sftp.stat(path, (error, value) => (error ? reject(error) : resolvePromise(value)))
  })
}

/** 一个最小的 SFTP 通道：记录 stat 参数、返回预置 attrs；支持 active 事件触发。 */
function makeStatChannel(state, { attrs = { size: 1, mode: 0o600, isDirectory: () => false } } = {}) {
  const handlers = new Map()
  return {
    stats: [],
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
      this.stats.push(String(path))
      callback(null, attrs)
    }
  }
}

// ── PERF-02：共享通道 + 失败重建 ─────────────────────────────────────────

test('PERF-02: two SFTP ops on one host share one channel and rebuild after an error', async (t) => {
  t.after(() => closeAllSftpSessions())
  let current = null
  const { ssh, state } = makeSsh((openState) => {
    current = makeStatChannel(openState)
    return current
  })

  const first = await withSftp(ssh, HOST, (sftp) => statOf(sftp, '/r/a.txt'))
  const second = await withSftp(ssh, HOST, (sftp) => statOf(sftp, '/r/b.txt'))
  assert.equal(state.opens, 1, '第二次操作复用同一条 SFTP 通道')
  assert.equal(sftpSessionCount(), 1)
  assert.deepEqual(first, second, '两次 stat 拿到同一通道上的结果')

  // 通道自己坏了：记录失效并关掉，下一次调用重建（不再复用死通道）。
  current.emit('error')
  assert.equal(state.ended, 1, '错误通道被关闭而不是留着')
  assert.equal(sftpSessionCount(), 0)

  await withSftp(ssh, HOST, (sftp) => statOf(sftp, '/r/c.txt'))
  assert.equal(state.opens, 2, '重建时重新打开一条通道')
  assert.equal(sftpSessionCount(), 1)

  // release() 只减引用、不关通道；真正的收尾由连接池 dispose 负责。
  const lease = await acquireSftp(ssh, HOST)
  lease.release()
  lease.release()
  assert.equal(state.ended, 1, 'release 不会 end() 共享通道')
  closeAllSftpSessions()
  assert.equal(state.ended, 2, 'closeAllSftpSessions 收掉最后一条通道')
  assert.equal(sftpSessionCount(), 0)
})

test('PERF-02: a capability-less fake still works through the same lease API', async (t) => {
  t.after(() => closeAllSftpSessions())
  const { ssh, state } = makeSsh((openState) => makeStatChannel(openState))
  const result = await withSftp(ssh, HOST, async (sftp, client) => {
    assert.equal(typeof client.sftp, 'function')
    return await new Promise((resolvePromise, reject) => {
      sftp.stat('/r/x', (error, attrs) => (error ? reject(error) : resolvePromise(attrs.size)))
    })
  })
  assert.equal(result, 1)
  assert.equal(state.opens, 1)
})

// ── PERF-01：流水线读 ────────────────────────────────────────────────────

function makeReadChannel(payload, record) {
  return {
    open(_path, _flags, callback) {
      record.opens += 1
      callback(null, { path: _path })
    },
    close(_handle, callback) {
      record.closes += 1
      callback(null)
    },
    read(_handle, buffer, bufferOffset, length, position, callback) {
      record.reads += 1
      record.inflight += 1
      record.maxInflight = Math.max(record.maxInflight, record.inflight)
      const slice = payload.subarray(position, position + length)
      // 越靠后的块越早完成，证明结果按 offset 组装而不是按完成顺序拼接。
      const delay = Math.max(0, 4 - Math.floor(position / (length || 1))) * 2
      setTimeout(() => {
        record.inflight -= 1
        slice.copy(buffer, bufferOffset)
        record.completions.push(position)
        callback(null, slice.length)
      }, delay)
    }
  }
}

test('PERF-01: pipelined reads keep offset order, exact bytes and a bounded window', async (t) => {
  t.after(() => closeAllSftpSessions())
  const chunkBytes = 8 * 1024
  const payload = Buffer.alloc(chunkBytes * 10)
  for (let index = 0; index < payload.length; index += 1) payload[index] = index % 251
  const record = { opens: 0, closes: 0, reads: 0, inflight: 0, maxInflight: 0, completions: [] }
  const channel = makeReadChannel(payload, record)

  const out = await sftpReadAll(channel, '/r/big.bin', payload.length, { chunkBytes, window: 3 })
  assert.deepEqual(out, payload, '内容与源文件逐字节一致')
  assert.equal(record.maxInflight, 3, '永远不超过窗口 3')
  assert.equal(record.reads, Math.ceil(payload.length / chunkBytes))
  assert.equal(record.inflight, 0, '所有在途读都已 settle')
  assert.equal(record.closes, 1)
  // 完成顺序不是升序：offset 2 比 offset 0 先回，拼接仍正确。
  assert.ok(record.completions.indexOf(2) < record.completions.indexOf(0))
})

test('PERF-01: an empty file issues no read and a short read settles every worker', async (t) => {
  t.after(() => closeAllSftpSessions())
  const payload = Buffer.from('short', 'utf8')
  const record = { opens: 0, closes: 0, reads: 0, inflight: 0, maxInflight: 0, completions: [] }
  const channel = makeReadChannel(payload, record)

  // 空文件：已知大小 0 → Buffer.alloc(0)，一个 READ 都不发（空的 worker 池不泄漏）。
  const empty = await sftpReadAll(channel, '/r/empty', 0, { chunkBytes: 4096, window: 4 })
  assert.equal(empty.length, 0)
  assert.equal(record.reads, 0)
  assert.equal(record.closes, 1)

  // 声明 32 KiB、实际只有 5 字节：首块短读后其余 worker 读到 0 都要 settle。
  const short = await sftpReadAll(channel, '/r/short', 32 * 1024, { chunkBytes: 4096, window: 4 })
  assert.deepEqual(short, payload)
  assert.ok(record.reads <= 4, '短读后不再继续发请求')
  assert.equal(record.inflight, 0)
  assert.equal(record.closes, 2)

  // 通道没有被 readahead 写坏：紧接着还能读一个区间。
  const again = await sftpReadRange(channel, '/r/short', 0, payload.length, { chunkBytes: 4096, window: 4 })
  assert.deepEqual(again, payload)
  assert.equal(record.inflight, 0)
})

test('PERF-01: read stream honours start offset, windows and close', async (t) => {
  t.after(() => closeAllSftpSessions())
  const chunkBytes = 4 * 1024
  const payload = Buffer.alloc(chunkBytes * 6)
  for (let index = 0; index < payload.length; index += 1) payload[index] = (index * 3) % 256
  const record = { opens: 0, closes: 0, reads: 0, inflight: 0, maxInflight: 0, completions: [] }
  const channel = makeReadChannel(payload, record)

  const stream = createSftpReadStream(channel, '/r/stream.bin', { chunkBytes, window: 2 })
  assert.ok(stream, 'open/read 能力存在时必须返回流水线流')
  const parts = []
  for await (const part of stream) parts.push(part)
  assert.deepEqual(Buffer.concat(parts), payload)
  assert.ok(record.maxInflight <= 2, '流式读同样受窗口约束')
  assert.equal(record.closes, 1)

  const resumed = createSftpReadStream(channel, '/r/stream.bin', { chunkBytes, window: 2, start: chunkBytes })
  const resumedParts = []
  for await (const part of resumed) resumedParts.push(part)
  assert.deepEqual(Buffer.concat(resumedParts), payload.subarray(chunkBytes), 'start 是断点续传的读起点')

  assert.equal(createSftpReadStream({}, '/r/x'), null, '极简 fake 通道退回 createReadStream')
})

// ── PERF-01：流水线写 ────────────────────────────────────────────────────

function makeWriteChannel(record, options = {}) {
  return {
    open(_path, flags, _mode, callback) {
      record.opens += 1
      record.flags.push(flags)
      callback(null, { path: _path })
    },
    close(_handle, callback) {
      record.closes += 1
      callback(null)
    },
    write(_handle, buffer, bufferOffset, length, position, callback) {
      record.writes += 1
      record.inflight += 1
      record.maxInflight = Math.max(record.maxInflight, record.inflight)
      const slice = Buffer.from(buffer.subarray(bufferOffset, bufferOffset + length))
      const delay = Math.max(0, 3 - Math.floor(position / (length || 1))) * 2
      setTimeout(() => {
        record.inflight -= 1
        if (options.failAt === position) {
          callback(Object.assign(new Error('disk full'), { code: 'EIO' }))
          return
        }
        record.chunks.push([position, slice])
        callback(null)
      }, delay)
    }
  }
}

function assemble(chunks, total) {
  const buffer = Buffer.alloc(total)
  for (const [position, slice] of chunks) slice.copy(buffer, position)
  return buffer
}

test('PERF-01: pipelined writes place every chunk at its offset inside the window', async (t) => {
  t.after(() => closeAllSftpSessions())
  const chunkBytes = 4 * 1024
  const payload = Buffer.alloc(chunkBytes * 9 + 123)
  for (let index = 0; index < payload.length; index += 1) payload[index] = (index * 7) % 256
  const record = { opens: 0, closes: 0, writes: 0, inflight: 0, maxInflight: 0, flags: [], chunks: [] }
  const channel = makeWriteChannel(record)

  const written = await sftpWriteBuffer(channel, '/r/out.bin', payload, { chunkBytes, window: 3 })
  assert.equal(written, payload.length)
  assert.deepEqual(assemble(record.chunks, payload.length), payload, '按 offset 重组等于源 buffer')
  assert.equal(record.maxInflight, 3, '写窗口有界')
  assert.equal(record.inflight, 0)
  assert.equal(record.closes, 1)
})

test('PERF-01: a failing pipelined write rejects once and settles every in-flight chunk', async (t) => {
  t.after(() => closeAllSftpSessions())
  const chunkBytes = 1024
  const payload = Buffer.alloc(chunkBytes * 8, 0x61)
  const record = { opens: 0, closes: 0, writes: 0, inflight: 0, maxInflight: 0, flags: [], chunks: [] }
  const channel = makeWriteChannel(record, { failAt: 0 })

  await assert.rejects(
    () => sftpWriteBuffer(channel, '/r/fail.bin', payload, { chunkBytes, window: 2 }),
    (error) => error.code === 'EIO'
  )
  assert.equal(record.inflight, 0, '出错后在途写也全部 settle')
  assert.equal(record.closes, 1, '句柄仍然被关掉')
})

test('PERF-01: write stream flushes in order and append starts at the current size', async (t) => {
  t.after(() => closeAllSftpSessions())
  const chunkBytes = 1024
  const payload = Buffer.alloc(chunkBytes * 5, 0x62)
  const record = { opens: 0, closes: 0, writes: 0, inflight: 0, maxInflight: 0, flags: [], chunks: [] }
  const channel = makeWriteChannel(record)
  channel.fstat = (_handle, callback) => callback(null, { size: 100 })

  const stream = createSftpWriteStream(channel, '/r/append.bin', { chunkBytes, window: 2, flags: 'a' })
  assert.ok(stream)
  for (let index = 0; index < payload.length; index += chunkBytes) stream.write(payload.subarray(index, index + chunkBytes))
  stream.end()
  await finished(stream)
  assert.deepEqual(record.flags, ['a'])
  // 断点续传用 APPEND 句柄：服务端忽略请求 offset、只按 WRITE 包到达顺序追加，
  // 所以这里必须串行（maxInflight 恒为 1）。普通 'w' 句柄的窗口流水线由
  // test/0.6.0-sshperf2.test.mjs 锁定。
  const positions = record.chunks.map(([offset]) => offset).sort((left, right) => left - right)
  assert.equal(positions[0], 100, '断点续传从已有大小开始写')
  assert.deepEqual(positions, payload.length ? Array.from({ length: Math.ceil(payload.length / chunkBytes) }, (_, index) => 100 + index * chunkBytes) : [])
  assert.equal(assemble(record.chunks, 100 + payload.length).subarray(100).equals(payload), true, '内容逐字节正确')
  assert.equal(record.maxInflight, 1, 'append 句柄串行写：交错到达会打乱追加顺序')
  assert.equal(record.inflight, 0)
  assert.equal(record.closes, 1)

  assert.equal(createSftpWriteStream({}, '/r/x'), null, '极简 fake 通道退回 createWriteStream')
})

// ── PERF-06：/remote/list 的 relPath ─────────────────────────────────────

test('PERF-06: remote listing adds relPath and keeps the absolute path field', async () => {
  const rows = [
    { name: 'b.txt', dir: false, size: 2, mtime: 1 },
    { name: 'a-dir', dir: true },
    { name: '.hidden', dir: false }
  ]
  const ctx = {
    resolveRemotePath: async () => '/home/u/proj',
    pool: { listDirs: async () => rows },
    hostHome: async () => '/home/u'
  }
  const listing = await fileMethods.listRemoteDirs.call(ctx, { id: 'h-1' }, '~/proj')
  const byName = new Map(listing.entries.map((entry) => [entry.name, entry]))

  assert.equal(byName.get('b.txt').relPath, 'b.txt')
  assert.equal(byName.get('b.txt').path, '/home/u/proj/b.txt')
  assert.equal(byName.get('a-dir').relPath, 'a-dir')
  assert.equal(byName.get('a-dir').path, '/home/u/proj/a-dir')
  assert.equal(byName.get('a-dir').dir, true)
  assert.equal(byName.get('.hidden').hidden, true)
  // 目录在前、隐藏项在后的既有排序不变。
  assert.deepEqual(listing.entries.map((entry) => entry.name), ['a-dir', 'b.txt', '.hidden'])
  assert.equal(listing.path, '/home/u/proj')
  assert.equal(listing.home, '/home/u')
})

// ── PERF-08：通道繁忙 ≠ 设备离线 ────────────────────────────────────────

function busyError() {
  return Object.assign(new Error('Channel open failure: open failed'), { code: 'remote-channel-busy' })
}

test('PERF-08: channel-open failures are classified as busy, not as a dead host', () => {
  assert.equal(isChannelBusyError(new Error('Channel open failure: open failed')), true)
  assert.equal(isChannelBusyError(new Error('administratively prohibited')), true)
  assert.equal(isChannelBusyError(busyError()), true)
  assert.equal(isChannelBusyError(new Error('connect ECONNREFUSED 10.0.0.1:22')), false)
  assert.equal(isChannelBusyError(undefined), false)
})

test('PERF-08: the first two busy probes keep the last status, the third falls through', async () => {
  const state = { unreachable: 0, connected: 0, logs: [] }
  const ctx = Object.assign(Object.create(null), statusMethods, {
    pool: {
      exec: async () => {
        throw busyError()
      }
    },
    log: (level, text) => state.logs.push([level, text]),
    unreachableStatus: (workspace, error) => ({ state: 'unreachable', reason: String(error?.message || '') }),
    markHostUnreachable: async () => {
      state.unreachable += 1
    },
    markHostConnected: async () => {
      state.connected += 1
    }
  })
  const workspaces = [
    {
      id: 'w1',
      serviceKind: 'systemd',
      unit: 'a.service',
      pidFile: '/x/a.pid',
      logPath: '/x/a.log',
      lastStatus: { state: 'running' },
      lastStatusAt: 1
    },
    {
      id: 'w2',
      serviceKind: 'systemd',
      unit: 'b.service',
      pidFile: '/x/b.pid',
      logPath: '/x/b.log',
      lastStatus: { state: 'stopped' },
      lastStatusAt: 1
    }
  ]

  const first = await ctx.statusMany(HOST, workspaces, { fresh: true })
  assert.deepEqual(first, [{ state: 'running' }, { state: 'stopped' }], '前两次保留上次状态')
  assert.equal(state.unreachable, 0, '通道繁忙不标记离线')
  const second = await ctx.statusMany(HOST, workspaces, { fresh: true })
  assert.equal(state.unreachable, 0)
  assert.equal(state.logs.length, 2)
  assert.match(state.logs[0][1], /通道繁忙/u)

  const third = await ctx.statusMany(HOST, workspaces, { fresh: true })
  assert.equal(state.unreachable, 1, '第三次才走原来的 unreachable 流程')
  assert.deepEqual(third.map((status) => status.state), ['unreachable', 'unreachable'])

  // 成功一次即清零：清掉计数后下一次又按「保留旧状态」处理。
  ctx.clearChannelBusy(HOST)
  const afterRecovery = await ctx.statusMany(HOST, workspaces, { fresh: true })
  assert.deepEqual(afterRecovery, [{ state: 'running' }, { state: 'stopped' }])
  assert.equal(state.unreachable, 1)
})

// ── PERF-09：/local/list-files 并发 stat 与串行一致 ──────────────────────

function getRequest(url) {
  const req = new EventEmitter()
  req.method = 'GET'
  req.url = url
  return req
}

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

function buildFileRoutes(store) {
  const registered = []
  registerFileRoutes({
    route: (path, handler, methods) => registered.push({ path, handler, methods }),
    ctx: { get: () => null },
    store,
    pool: {},
    manager: {},
    jobs: {},
    bridge: {},
    log: () => {}
  })
  const route = registered.find((row) => row.path === '/ssh-remote/local/list-files')
  assert.ok(route, 'registerFileRoutes must mount /ssh-remote/local/list-files')
  return async (req) => {
    const res = fakeResponse()
    await route.handler(req, res)
    return res
  }
}

async function makeTempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-sshperf-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

test('PERF-09: /local/list-files matches a serial stat walk on a busy folder', async (t) => {
  const dir = await makeTempDir(t)
  await mkdir(join(dir, 'a-subfolder'))
  await mkdir(join(dir, '.hidden-folder'))
  const names = []
  for (let index = 0; index < 24; index += 1) {
    const name = `file-${String(index).padStart(2, '0')}.txt`
    await writeFile(join(dir, name), 'x'.repeat(index))
    names.push(name)
  }
  await writeFile(join(dir, '.hidden-file'), 'hidden')

  const call = buildFileRoutes({ root: dir, host: () => null })
  const res = await call(getRequest(`/ssh-remote/local/list-files?path=${encodeURIComponent(dir)}`))
  assert.equal(res.statusCode, 200)
  const body = JSON.parse(res.body)
  assert.equal(body.ok, true)
  assert.equal(body.path, resolve(dir))

  // 串行 walk 的期望值：同一个过滤规则（目录跳过、stat 失败跳过、只留文件）。
  const serial = []
  for (const row of await readdir(dir, { withFileTypes: true })) {
    if (row.isDirectory()) continue
    const info = await stat(join(dir, row.name)).catch(() => null)
    if (!info?.isFile()) continue
    serial.push({ name: row.name, size: info.size, mtime: info.mtimeMs })
  }
  serial.sort((left, right) => left.name.localeCompare(right.name))

  assert.deepEqual(body.entries.map((entry) => entry.name), serial.map((entry) => entry.name))
  assert.equal(body.entries.length, names.length + 1)
  body.entries.forEach((entry, index) => {
    assert.equal(entry.size, serial[index].size)
    assert.equal(entry.mtime, new Date(serial[index].mtime).toISOString())
    assert.equal(entry.path, join(resolve(dir), entry.name))
  })
})

// ── PERF-10：下载回退复用 stat / 共享通道 ────────────────────────────────

/** 只读远端：统计通道打开次数、每次 stat 的路径与每个文件的读取次数。 */
function makeReadOnlyRemote(files) {
  const rows = new Map(Object.entries(files))
  const state = { opens: 0, stats: [], reads: new Map(), closes: 0 }
  const sftp = {
    stat(path, callback) {
      state.stats.push(String(path))
      const row = rows.get(String(path))
      if (!row) return callback(Object.assign(new Error(`No such file: ${path}`), { code: 'ENOENT' }))
      callback(null, {
        size: row.reportedSize != null ? row.reportedSize : row.data.length,
        mtime: 1700000000,
        mode: 0o644,
        isDirectory: () => false
      })
    },
    open(path, _flags, callback) {
      if (!rows.has(String(path))) return callback(Object.assign(new Error('No such file'), { code: 'ENOENT' }))
      callback(null, { path: String(path) })
    },
    read(handle, buffer, bufferOffset, length, position, callback) {
      const row = rows.get(handle.path)
      const count = (state.reads.get(handle.path) || 0) + 1
      state.reads.set(handle.path, count)
      const chunk = row.data.subarray(position, position + length)
      chunk.copy(buffer, bufferOffset)
      callback(null, chunk.length)
    },
    close(_handle, callback) {
      state.closes += 1
      callback(null)
    }
  }
  const client = {
    sftp(callback) {
      state.opens += 1
      callback(null, sftp)
    }
  }
  return { ssh: { client: async () => client }, state }
}

function buildExtraRoutes(ssh) {
  const registered = []
  const store = { root: tmpdir(), host: (id) => (String(id) === HOST.id ? HOST : null) }
  registerFileExtraRoutes({
    route: (path, handler) => registered.push({ path, handler }),
    store,
    pool: { kind: () => 'ssh', exec: async () => ({ code: 1, stdout: '', stderr: '' }) },
    editor: { ssh },
    log: () => {}
  })
  const byPath = new Map(registered.map((row) => [row.path, row.handler]))
  return async (path, query) => {
    const search = new URLSearchParams(query).toString()
    const req = getRequest(`${path}?${search}`)
    const res = fakeResponse()
    await byPath.get(path)(req, res)
    return { status: res.statusCode, body: JSON.parse(res.body) }
  }
}

test('PERF-10: the download fallback reuses one stat and one shared channel', async (t) => {
  t.after(() => closeAllSftpSessions())
  const remote = makeReadOnlyRemote({
    '/r/a.txt': { data: Buffer.from('hello', 'utf8') },
    '/r/huge.bin': { data: Buffer.alloc(0), reportedSize: 10 * 1024 * 1024 + 1 }
  })
  const call = buildExtraRoutes(remote.ssh)

  const ok = await call('/ssh-remote/files/download', { hostId: HOST.id, path: '/r/a.txt' })
  assert.equal(ok.status, 200)
  assert.equal(Buffer.from(ok.body.data, 'base64').toString('utf8'), 'hello')
  assert.deepEqual(remote.state.stats, ['/r/a.txt'], '一次下载只 stat 一次（旧实现是两次）')
  assert.equal(remote.state.opens, 1, '共享通道只开一次')

  // 同一主机的第二次下载复用通道，stat 依旧每次一次。
  const again = await call('/ssh-remote/files/download', { hostId: HOST.id, path: '/r/a.txt' })
  assert.equal(again.status, 200)
  assert.equal(remote.state.opens, 1, '第二次下载没有重开通道')
  assert.deepEqual(remote.state.stats, ['/r/a.txt', '/r/a.txt'])

  // 超过回退上限：在读之前就拒绝，不会把 10 MiB 搬进内存。
  const huge = await call('/ssh-remote/files/download', { hostId: HOST.id, path: '/r/huge.bin' })
  assert.equal(huge.status, 400)
  assert.equal(huge.body.code, 'file-too-large')
  assert.equal(remote.state.reads.get('/r/huge.bin'), undefined, '超限文件不会被读取')
  assert.deepEqual(remote.state.stats.filter((path) => path === '/r/huge.bin'), ['/r/huge.bin'])
})

// ── PERF-12：hostHome 缓存键与上限 ───────────────────────────────────────

test('PERF-12: hostHome is keyed by identity, bounded and invalidatable', async () => {
  const calls = []
  const ctx = Object.assign(Object.create(null), runtimeMethods, {
    homeCache: new Map(),
    pool: {
      run: async (host) => {
        calls.push(`${host.host}:${host.port}:${host.username}`)
        return { stdout: `/home/${host.username}\n`, stderr: '' }
      }
    }
  })
  const base = { id: 'h1', host: 'a.example', port: 22, username: 'u1' }

  assert.equal(await ctx.hostHome(base), '/home/u1')
  assert.equal(await ctx.hostHome({ ...base }), '/home/u1')
  assert.equal(calls.length, 1, '同身份重复解析走缓存')

  // 同 id 换了账号：必须重新解析，不能把上一台机器的 home 返回。
  const moved = { ...base, username: 'u2' }
  assert.equal(await ctx.hostHome(moved), '/home/u2')
  assert.equal(calls.length, 2)
  assert.equal(await ctx.hostHome(base), '/home/u1', '旧身份的缓存仍各自独立')
  assert.equal(calls.length, 2)

  assert.equal(ctx.invalidateHostHome('h1'), 2, '按 hostId 清掉该主机的全部身份键')
  assert.equal(ctx.invalidateHostHome('missing'), 0)
  assert.equal(await ctx.hostHome(base), '/home/u1')
  assert.equal(calls.length, 3)

  // 上限：大量设备不会让缓存无限增长。
  for (let index = 0; index < 80; index += 1) {
    await ctx.hostHome({ id: `h-${index}`, host: `h${index}.example`, port: 22, username: 'u' })
  }
  assert.ok(ctx.homeCache.size <= 64, `cache stays bounded, got ${ctx.homeCache.size}`)
  assert.ok(ctx.homeCache.size > 1)
})

// ── STAB-07：编辑会话空闲回收与 dispose 清理 ────────────────────────────

function makeEditorRemote(files) {
  const rows = new Map(Object.entries(files))
  const sftp = {
    stat(path, callback) {
      const row = rows.get(String(path))
      if (!row) return callback(Object.assign(new Error(`No such file: ${path}`), { code: 'ENOENT' }))
      callback(null, { size: row.length, mtime: 1700000000, mode: 0o644, isDirectory: () => false })
    },
    open(path, _flags, callback) {
      if (!rows.has(String(path))) return callback(Object.assign(new Error('No such file'), { code: 'ENOENT' }))
      callback(null, { path: String(path) })
    },
    read(handle, buffer, bufferOffset, length, position, callback) {
      const chunk = rows.get(handle.path).subarray(position, position + length)
      chunk.copy(buffer, bufferOffset)
      callback(null, chunk.length)
    },
    close(_handle, callback) {
      callback(null)
    }
  }
  return {
    client: {
      sftp(callback) {
        callback(null, sftp)
      }
    }
  }
}

test('STAB-07: an idle edit session is reclaimed and dispose stops the sweeper', async (t) => {
  const root = await makeTempDir(t)
  const remote = makeEditorRemote({ '/r/a.txt': Buffer.from('hello', 'utf8') })
  const clock = { now: Date.now() }
  const manager = new EditorManager({
    store: { root, settings: { localEditor: '' } },
    targets: { kind: () => 'ssh', exec: async () => ({ code: 0, stdout: 'Linux\n', stderr: '' }) },
    ssh: { client: async () => remote.client },
    spawn: () => ({ on() {}, unref() {} }),
    spawnSync: () => ({ status: 0 }),
    fs: { watch: () => ({ on() {}, close() {} }) },
    log: () => {},
    platform: 'linux',
    env: {},
    homedir: () => root,
    now: () => clock.now,
    // 测试里把空闲阈值调小；扫描周期拉长，只由显式 reclaimIdle() 触发。
    idleMs: 60 * 1000,
    idleSweepMs: 60 * 60 * 1000
  })
  t.after(async () => {
    await manager.dispose()
    closeAllSftpSessions()
  })

  const opened = await manager.openLocal(HOST, '/r/a.txt')
  assert.equal(manager.edits.size, 1)
  assert.equal((await manager.reclaimIdle()).stopped, 0, '刚有活动的会话不回收')

  clock.now += 61 * 1000
  const reclaimed = await manager.reclaimIdle()
  assert.equal(reclaimed.stopped, 1)
  assert.equal(manager.edits.size, 0)
  assert.throws(() => manager.status(opened.editId), (error) => error.code === 'edit-not-found')
  await assert.rejects(() => stat(join(root, 'edit', opened.editId)), '临时目录随会话一起删除')

  // dispose 后扫描 timer 必须停掉（timer 审计脚本的硬要求）。
  await manager.openLocal(HOST, '/r/a.txt')
  await manager.dispose()
  assert.equal(manager.idleTimer, null)
  assert.equal(manager.edits.size, 0)
})

test('STAB-07: reclaimIdle is a no-op after dispose and never throws', async (t) => {
  const root = await makeTempDir(t)
  const manager = new EditorManager({
    store: { root, settings: { localEditor: '' } },
    targets: { kind: () => 'ssh' },
    ssh: { client: async () => makeEditorRemote({}).client },
    spawn: () => ({ on() {}, unref() {} }),
    spawnSync: () => ({ status: 0 }),
    fs: { watch: () => ({ on() {}, close() {} }) },
    platform: 'linux',
    env: {},
    homedir: () => root,
    idleMs: 60 * 1000,
    idleSweepMs: 60 * 60 * 1000
  })
  await manager.dispose()
  assert.deepEqual(await manager.reclaimIdle(), { stopped: 0 })
})
