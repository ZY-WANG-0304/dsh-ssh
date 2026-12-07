import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile as nodeReadFile, stat as nodeStat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createFilesAccess } from '../packages/host-core/files-access.js'
import { closeAllSftpSessions } from '../packages/host-core/sftp-primitives.js'
import { createSandbox, installEnv } from '../scripts/sandbox-env.mjs'

const HOME = '/home/private-user'
const KEY = 'xterm-256color'

async function isolated(run) {
  const sandbox = createSandbox(), restore = installEnv(sandbox), previous = process.env.ZCODE_HOME
  process.env.ZCODE_HOME = sandbox.home
  try {
    sandbox.assertIsolated()
    await run(sandbox)
  } finally {
    if (previous === undefined) delete process.env.ZCODE_HOME
    else process.env.ZCODE_HOME = previous
    restore()
    sandbox.dispose()
    // W2：核心文件适配器现在共用连接池的一条 SFTP 通道（PERF-02），
    // 每个用例结束后统一收掉，避免空闲通道跨用例残留。
    closeAllSftpSessions()
  }
}

function missing() {
  return Object.assign(new Error('No such file'), { code: 2 })
}

/**
 * One fake SFTP channel that answers the exact call shapes the reused legacy
 * helpers use: `stat`, `open`/`read`/`close` (readAllSftp, readRemotePrefix),
 * `writeFile`, `chmod`, `unlink`, and `createReadStream`/`createWriteStream`
 * (lib/transfer.js's remote seam).
 */
function makeSftp(state) {
  const handleOf = (path) => ({ path })
  const sftp = {
    stat(path, callback) {
      state.statCalls.push(path)
      const entry = state.files.get(path)
      if (!entry) return callback(missing())
      callback(null, {
        size: entry.size,
        mtime: entry.mtime,
        mode: entry.mode,
        isDirectory: () => entry.dir === true
      })
    },
    open(path, flags, callback) {
      state.opens.push({ path, flags })
      if (!state.files.has(path)) return callback(missing())
      callback(null, handleOf(path))
    },
    read(handle, buffer, bufferOffset, length, position, callback) {
      const entry = state.files.get(handle.path)
      const data = entry?.data ?? Buffer.alloc(0)
      const start = Math.min(position, data.length)
      const end = Math.min(start + length, data.length)
      data.copy(buffer, bufferOffset, start, end)
      callback(null, end - start)
    },
    close(handle, callback) {
      state.closes.push(handle.path)
      callback(null)
    },
    writeFile(path, buffer, options, callback) {
      state.writes.push({ path, buffer: Buffer.from(buffer), mode: options?.mode })
      callback(null)
    },
    chmod(path, mode, callback) {
      state.chmods.push({ path, mode })
      callback(state.chmodError || null)
    },
    unlink(path, callback) {
      state.unlinks.push(path)
      callback(state.unlinkError || null)
    },
    createReadStream(path, options) {
      const stream = new EventEmitter()
      let destroyed = false
      stream.path = path
      stream.options = options
      stream.pipe = (destination) => destination
      // A real stream's `destroy()` is idempotent; the fake must be too, or the
      // idempotency assertion below would be measuring the fake, not the adapter.
      stream.destroy = () => {
        if (destroyed) return
        destroyed = true
        state.streamDestroys.push(path)
        stream.emit('close')
      }
      state.readStreams.push(stream)
      return stream
    },
    createWriteStream(path, options) {
      const stream = new EventEmitter()
      let destroyed = false
      let writeCount = 0
      stream.path = path
      stream.options = options
      // `chunks` is what the write-stream tests assert on: the bytes that really
      // reached the transport.
      stream.chunks = []
      stream.write = (chunk, encoding, callback) => {
        const done = typeof encoding === 'function' ? encoding : callback
        writeCount += 1
        // A seam-level failure mid-transfer (channel reset, disk full, SFTP
        // Failure). A real `Writable` reports it by invoking the write callback
        // *and* emitting `error` on itself asynchronously — the emit is the part
        // that matters here, because `pipe()` writes with no callback at all.
        // Only the second and later writes reproduce Node's `dest.listenerCount`
        // error path; failing the very first write does not.
        if (state.writeFailAt === writeCount) {
          const error = Object.assign(new Error('channel died'), { code: 'ECONNRESET' })
          done?.(error)
          process.nextTick(() => stream.emit('error', error))
          return true
        }
        if (chunk != null) stream.chunks.push(Buffer.from(chunk))
        done?.()
        return true
      }
      // ssh2's write stream is a real `Writable`: `end()` finishes it and emits
      // `finish` then `close`, which is what `pipeline()` waits for.
      stream.end = (chunk, encoding, callback) => {
        if (chunk != null && typeof chunk !== 'function') stream.chunks.push(Buffer.from(chunk))
        if (typeof encoding === 'function') encoding()
        else if (typeof callback === 'function') callback()
        setImmediate(() => {
          if (destroyed) return
          stream.emit('finish')
          stream.emit('close')
        })
        return stream
      }
      stream.pipe = (destination) => destination
      stream.destroy = () => {
        if (destroyed) return
        destroyed = true
        state.streamDestroys.push(path)
        stream.emit('close')
      }
      state.writeStreams.push(stream)
      return stream
    },
    end() {
      state.sftpEnds += 1
    }
  }
  return sftp
}

function fixture(options = {}) {
  const h1 = {
    id: 'h1', kind: 'ssh', name: 'build host', host: 'secret.example', username: 'private-user',
    port: 2200, defaultPath: HOME, auth: { password: 'credential' }, routes: [{ secret: 'route' }]
  }
  const h2 = { id: 'h2', kind: 'wsl', name: 'local wsl', distro: 'Ubuntu', user: 'dev', defaultPath: '/work' }
  const h3 = { id: 'h3', kind: 'docker', name: 'container', container: 'box', defaultPath: '/work' }
  const hosts = new Map([[h1.id, h1], [h2.id, h2], [h3.id, h3]])
  const workspaces = [{ id: 'w1', hostId: 'h1', remotePath: '/srv/app', name: 'Project' }]
  const store = {
    root: options.root,
    workspaces,
    hosts: [...hosts.values()],
    host: (id) => hosts.get(id) || null
  }
  const state = {
    files: new Map(),
    statCalls: [],
    opens: [],
    closes: [],
    writes: [],
    chmods: [],
    unlinks: [],
    readStreams: [],
    writeStreams: [],
    streamDestroys: [],
    sftpEnds: 0,
    sftpOpens: 0,
    execs: [],
    runs: [],
    listings: [],
    kindCalls: [],
    homeCalls: 0,
    homeProbes: 0,
    pathCalls: []
  }
  // Default remote tree: one directory, one text file, one binary file.
  state.files.set('/srv/app', { dir: true, size: 4096, mtime: 1700000000, mode: 0o40755 })
  state.files.set('/srv/app/notes.txt', { size: 5, mtime: 1700000000, mode: 0o100644, data: Buffer.from('hello') })
  state.files.set('/srv/app/blob.bin', { size: 4, mtime: 1700000000, mode: 0o100600, data: Buffer.from([1, 0, 2, 3]) })
  const sftp = makeSftp(state)
  const clients = []
  // 一个连接对象对应一条 SSH 连接（真实 SSHPool 按设备池化，重复调用返回同一个
  // client 对象）；SFTP 通道按 client 复用，所以这里必须稳定，才能验证「连续
  // 操作只开一条通道」。
  const client = {
    sftp(callback) {
      state.sftpOpens += 1
      callback(null, sftp)
    }
  }
  const ssh = {
    async client(host) {
      clients.push(host)
      if (options.clientError) throw options.clientError
      return client
    }
  }
  const homeCache = new Map()
  const remote = {
    async hostHome(host) {
      state.homeCalls += 1
      if (homeCache.has(host.id)) return homeCache.get(host.id)
      state.homeProbes += 1
      const home = options.home?.(host) ?? HOME
      homeCache.set(host.id, home)
      return home
    },
    async resolveRemotePath(host, input) {
      state.pathCalls.push({ hostId: host.id, input })
      const raw = String(input || '').trim()
      if (!raw) throw new Error('远程工作区路径不能为空')
      const home = await remote.hostHome(host)
      if (raw === '~') return home
      if (raw.startsWith('~/')) return join(home, raw.slice(2)).replace(/\\/gu, '/')
      if (raw.startsWith('/')) return raw
      return `${home}/${raw}`
    }
  }
  const target = {
    kind(host) {
      state.kindCalls.push(host.id)
      return host?.kind === 'wsl' || host?.kind === 'docker' ? host.kind : 'ssh'
    },
    async exec(host, command, execOptions) {
      state.execs.push({ hostId: host.id, command, options: execOptions })
      if (options.exec) return await options.exec(host, command, execOptions, state)
      return { code: 0, stdout: '', stderr: '' }
    },
    async run(host, command, runOptions) {
      state.runs.push({ hostId: host.id, command, options: runOptions })
      if (options.run) return await options.run(host, command, runOptions, state)
      return { code: 0, stdout: '', stderr: '' }
    },
    async listDirs(host, path) {
      state.listings.push({ hostId: host.id, path })
      if (options.listDirs) return await options.listDirs(host, path, state)
      return []
    },
    async readFile(host, path, maxBytes) {
      state.reads = [...(state.reads || []), { hostId: host.id, path, maxBytes }]
      if (options.readFile) return await options.readFile(host, path, maxBytes, state)
      return { text: '', truncated: false, binary: false }
    },
    async writeFile(host, path, content, mode) {
      state.localWrites = [...(state.localWrites || []), { hostId: host.id, path, content: Buffer.from(content), mode }]
      if (options.writeFile) return await options.writeFile(host, path, content, mode, state)
    }
  }
  let runtimeClosed = false
  const access = createFilesAccess({
    store, ssh, target, remote,
    ready: options.ready || Promise.resolve(),
    isRuntimeClosed: () => runtimeClosed,
    log: (...args) => options.log?.(...args)
  })
  return {
    access, store, hosts, workspaces, ssh, target, remote, state, sftp, clients, h1, h2, h3,
    closeRuntime() { runtimeClosed = true }
  }
}

const API_KEYS = [
  'chmod', 'dispose', 'listDirectory', 'localScratchRoot', 'makeDirectory', 'moveIntoPlace',
  'openReadStream', 'openWriteStream', 'readBytes', 'readText', 'redactError', 'stat', 'unlink', 'writeBytes'
]

test('private adapter exposes exactly the 13 frozen methods plus dispose', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  assert.deepEqual(Object.keys(f.access).sort(), API_KEYS)
  assert.ok(Object.isFrozen(f.access))
  for (const key of API_KEYS) assert.equal(typeof f.access[key], 'function', key)
  await f.access.dispose()
}))

test('constructor rejects incomplete dependencies with TypeError', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const base = { store: f.store, ssh: f.ssh, target: f.target, remote: f.remote, ready: Promise.resolve() }
  assert.throws(() => createFilesAccess(), TypeError)
  assert.throws(() => createFilesAccess({ ...base, store: {} }), TypeError)
  assert.throws(() => createFilesAccess({ ...base, store: { ...f.store, root: '' } }), TypeError)
  assert.throws(() => createFilesAccess({ ...base, ssh: {} }), TypeError)
  assert.throws(() => createFilesAccess({ ...base, target: { ...f.target, listDirs: null } }), TypeError)
  assert.throws(() => createFilesAccess({ ...base, target: { ...f.target, writeFile: null } }), TypeError)
  assert.throws(() => createFilesAccess({ ...base, remote: { resolveRemotePath: () => '' } }), TypeError)
  assert.throws(() => createFilesAccess({ ...base, ready: undefined }), TypeError)
  // A thenable (not a function) is accepted, exactly like terminal-access.
  const thenable = createFilesAccess({ ...base, ready: { then: (resolve) => resolve() } })
  assert.ok(Object.isFrozen(thenable))
  await thenable.dispose()
  await f.access.dispose()
}))

test('an unknown hostId rejects with host-not-found instead of touching the transport', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  await assert.rejects(f.access.stat({ hostId: 'nope', path: '/x' }), (error) => error.code === 'host-not-found')
  await assert.rejects(f.access.listDirectory({ hostId: 'nope' }), (error) => error.code === 'host-not-found')
  await assert.rejects(f.access.unlink({ hostId: 'nope', path: '/x' }), (error) => error.code === 'host-not-found')
  assert.deepEqual(f.state.execs, [])
  assert.deepEqual(f.state.statCalls, [])
  await f.access.dispose()
}))

test('request validation rejects empty hostId and path with TypeError', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  await assert.rejects(f.access.stat({ hostId: '', path: '/x' }), TypeError)
  await assert.rejects(f.access.stat({ hostId: 'h1', path: '  ' }), TypeError)
  await assert.rejects(f.access.readBytes({ hostId: 'h1', path: '/x' }), TypeError)
  await assert.rejects(f.access.readBytes({ hostId: 'h1', path: '/x', maxBytes: 0 }), TypeError)
  await assert.rejects(f.access.openReadStream({ hostId: 'h1', path: '/x', start: -1 }), TypeError)
  await assert.rejects(f.access.openWriteStream({ hostId: 'h1', path: '/x', flags: 'x' }), TypeError)
  await assert.rejects(f.access.writeBytes({ hostId: 'h1', path: '/x', content: 'text' }), TypeError)
  await assert.rejects(f.access.chmod({ hostId: 'h1', path: '/x', mode: '644' }), TypeError)
  await f.access.dispose()
}))

test('listDirectory resolves ~ to the cached home and returns the legacy order and shape', async () => isolated(async (sandbox) => {
  const f = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    listDirs: async () => [
      { name: 'zeta.txt', dir: false, size: 1, mtime: '2024-01-01T00:00:00.000Z' },
      { name: '.hidden', dir: false, size: 2, mtime: null },
      { name: 'app', dir: true, size: 4096, mtime: '2024-01-02T00:00:00.000Z' },
      { name: 'alpha.txt', dir: false, size: 3, mtime: null },
      { name: '.config', dir: true, size: 4096, mtime: null },
      { name: '.', dir: true, size: 0, mtime: null },
      { name: '..', dir: true, size: 0, mtime: null }
    ]
  })
  const listing = await f.access.listDirectory({ hostId: 'h1' })
  assert.equal(listing.path, HOME)
  assert.equal(listing.home, HOME)
  assert.equal(listing.parent, '/home')
  assert.ok(Object.isFrozen(listing))
  assert.ok(Object.isFrozen(listing.entries))
  // Directories first, hidden entries last, then localeCompare within a group.
  assert.deepEqual(listing.entries.map((entry) => entry.name), ['app', '.config', 'alpha.txt', 'zeta.txt', '.hidden'])
  assert.deepEqual(Object.keys(listing.entries[0]).sort(), ['dir', 'hidden', 'mtime', 'name', 'path', 'size'])
  assert.ok(listing.entries.every((entry) => Object.isFrozen(entry)))
  assert.equal(listing.entries[0].path, `${HOME}/app`)
  assert.equal(listing.entries[0].hidden, false)
  assert.equal(listing.entries[1].hidden, true)
  // The raw host record never travels in the DTO.
  assert.equal(JSON.stringify(listing).includes('secret.example'), false)
  assert.equal(JSON.stringify(listing).includes('credential'), false)
  // `~` resolution and the home lookup go through RemoteManager; its homeCache
  // means the underlying probe happens once per host, not once per call.
  await f.access.listDirectory({ hostId: 'h1', path: '~' })
  assert.equal(f.state.homeProbes, 1)
  await f.access.listDirectory({ hostId: 'h1', path: '/srv/app' })
  assert.equal(f.state.homeProbes, 1)
  assert.deepEqual(f.state.pathCalls.map((call) => call.input), ['~', '~', '/srv/app'])
  await f.access.dispose()
}))

test('listDirectory reports parent null at the filesystem root', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote'), listDirs: async () => [] })
  const listing = await f.access.listDirectory({ hostId: 'h1', path: '/' })
  assert.equal(listing.path, '/')
  assert.equal(listing.parent, null)
  assert.deepEqual(listing.entries, [])
  await f.access.dispose()
}))

test('stat dispatches SSH to SFTP and WSL/Docker to stat -c, normalising mode to a number', async () => isolated(async (sandbox) => {
  const f = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command.startsWith('stat -c')) return { code: 0, stdout: '12|1700000000|640|regular file\n' }
      if (command.startsWith('stat -c') || command.includes('directory')) return { code: 0, stdout: '4096|1700000000|755|directory\n' }
      return { code: 0, stdout: '' }
    }
  })
  const sshStat = await f.access.stat({ hostId: 'h1', path: '/srv/app/notes.txt' })
  assert.deepEqual(sshStat, { path: '/srv/app/notes.txt', dir: false, size: 5, mtimeMs: 1700000000000, mode: 0o644 })
  assert.ok(Object.isFrozen(sshStat))

  const local = await f.access.stat({ hostId: 'h3', path: '/work/data.txt' })
  assert.equal(local.dir, false)
  assert.equal(local.size, 12)
  assert.equal(local.mtimeMs, 1700000000000)
  assert.equal(local.mode, 0o640) // octal text -> integer
  assert.equal(typeof local.mode, 'number')
  assert.equal(f.state.execs[0].command, "stat -c '%s|%Y|%a|%F' '/work/data.txt'")
  await f.access.dispose()
}))

test('stat reports a directory with null size and a missing path as file-missing', async () => isolated(async (sandbox) => {
  const f = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async () => ({ code: 0, stdout: '4096|1700000000|755|directory\n' })
  })
  const dir = await f.access.stat({ hostId: 'h1', path: '/srv/app' })
  assert.equal(dir.dir, true)
  assert.equal(dir.size, null)
  const localDir = await f.access.stat({ hostId: 'h2', path: '/work' })
  assert.equal(localDir.dir, true)
  assert.equal(localDir.size, null)

  const missingFixture = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async () => ({ code: 1, stdout: '', stderr: 'stat: cannot stat' })
  })
  await assert.rejects(missingFixture.access.stat({ hostId: 'h2', path: '/gone' }), (error) => error.code === 'file-missing')
  await assert.rejects(f.access.stat({ hostId: 'h1', path: '/srv/app/absent.txt' }), (error) => error.code === 'file-missing')
  await f.access.dispose()
  await missingFixture.access.dispose()
}))

test('readText on SSH decodes a UTF-8 prefix and reports bytes/truncated/binary', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const text = await f.access.readText({ hostId: 'h1', path: '/srv/app/notes.txt' })
  assert.deepEqual(text, {
    path: '/srv/app/notes.txt', text: 'hello', bytes: 5, truncated: false, binary: false,
    size: 5, mtimeMs: 1700000000000
  })
  assert.ok(Object.isFrozen(text))

  const binary = await f.access.readText({ hostId: 'h1', path: '/srv/app/blob.bin' })
  assert.equal(binary.binary, true)
  assert.equal(binary.bytes, 4)

  await assert.rejects(f.access.readText({ hostId: 'h1', path: '/srv/app/absent.txt' }), (error) => error.code === 'file-missing')
  await f.access.dispose()
}))

test('readText keeps both legacy windows: 256 KiB by default, 1 MiB on request', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  // 300 KiB: past the preview window, inside the `/remote/read` window.
  const large = Buffer.alloc(300 * 1024, 0x61)
  f.state.files.set('/srv/app/large.txt', { size: large.length, mtime: 1700000000, mode: 0o100644, data: large })

  // Default (preview window): 256 KiB, truncated, size still reported.
  const preview = await f.access.readText({ hostId: 'h1', path: '/srv/app/large.txt' })
  assert.equal(preview.bytes, 256 * 1024)
  assert.equal(preview.truncated, true)
  assert.equal(preview.size, large.length)

  // `/remote/read` window: up to 1 MiB, so the whole file comes back.
  const full = await f.access.readText({ hostId: 'h1', path: '/srv/app/large.txt', maxBytes: 1024 * 1024 })
  assert.equal(full.bytes, large.length)
  assert.equal(full.truncated, false)

  // A request above the ceiling is clamped to 1 MiB, never honoured verbatim.
  const clamped = await f.access.readText({ hostId: 'h1', path: '/srv/app/large.txt', maxBytes: 8 * 1024 * 1024 })
  assert.equal(clamped.bytes, large.length)
  await f.access.dispose()
}))

test('readText on WSL/Docker pipes head|base64 and falls back to the bounded read', async () => isolated(async (sandbox) => {
  const encoded = Buffer.from('hello world').toString('base64')
  const f = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command.startsWith('head -c')) return { code: 0, stdout: `${encoded}\n` }
      return { code: 0, stdout: '' }
    }
  })
  const text = await f.access.readText({ hostId: 'h3', path: '/work/notes.txt' })
  assert.equal(text.text, 'hello world')
  assert.equal(text.bytes, 11)
  assert.equal(text.truncated, false)
  assert.equal(text.binary, false)
  assert.equal(f.state.execs[0].command, "head -c 262145 '/work/notes.txt' | base64")
  await f.access.dispose()

  const fallback = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command.startsWith('stat -c')) return { code: 0, stdout: '11|1700000000|644|regular file\n' }
      return { code: 1, stdout: '', stderr: 'head: not found' }
    },
    readFile: async () => ({ text: 'fallback', truncated: false, binary: false })
  })
  const viaFallback = await fallback.access.readText({ hostId: 'h2', path: '/work/notes.txt' })
  assert.equal(viaFallback.text, 'fallback')
  assert.equal(viaFallback.bytes, 8)
  assert.equal(viaFallback.mtimeMs, 1700000000000)
  await fallback.access.dispose()
}))

test('readBytes returns the same-session stat for SSH and honours binaryCheck', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const bytes = await f.access.readBytes({ hostId: 'h1', path: '/srv/app/notes.txt', maxBytes: 1024 })
  assert.equal(bytes.buffer.toString('utf8'), 'hello')
  assert.equal(bytes.size, 5)
  assert.equal(bytes.mtimeMs, 1700000000000)
  assert.equal(bytes.mode, 0o644)
  assert.ok(Object.isFrozen(bytes))
  assert.ok(Buffer.isBuffer(bytes.buffer))
  // stat + bytes came from one channel: one open, one close.
  assert.equal(f.state.opens.length, 1)

  // binaryCheck defaults to false, so a NUL file is returned as-is...
  const plain = await f.access.readBytes({ hostId: 'h1', path: '/srv/app/blob.bin', maxBytes: 1024 })
  assert.deepEqual([...plain.buffer], [1, 0, 2, 3])
  // ...and true rejects it, like the editor path.
  await assert.rejects(
    f.access.readBytes({ hostId: 'h1', path: '/srv/app/blob.bin', maxBytes: 1024, binaryCheck: true }),
    (error) => error.code === 'file-binary'
  )
  await assert.rejects(
    f.access.readBytes({ hostId: 'h1', path: '/srv/app/notes.txt', maxBytes: 2 }),
    (error) => error.code === 'file-too-large'
  )
  await assert.rejects(
    f.access.readBytes({ hostId: 'h1', path: '/srv/app', maxBytes: 1024 }),
    (error) => error.code === 'file-is-directory'
  )
  await f.access.dispose()
}))

test('readBytes on WSL/Docker decodes base64 and rejects a missing or oversized file', async () => isolated(async (sandbox) => {
  const f = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command.startsWith('stat -c')) return { code: 0, stdout: '5|1700000000|600|regular file\n' }
      if (command.startsWith('base64 <')) return { code: 0, stdout: Buffer.from('hello').toString('base64') }
      return { code: 0, stdout: '' }
    }
  })
  const bytes = await f.access.readBytes({ hostId: 'h2', path: '/work/notes.txt', maxBytes: 1024 })
  assert.equal(bytes.buffer.toString('utf8'), 'hello')
  assert.equal(bytes.size, 5)
  assert.equal(bytes.mode, 0o600)
  assert.equal(f.state.execs[1].command, "base64 < '/work/notes.txt'")
  await f.access.dispose()

  const tooBig = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async () => ({ code: 0, stdout: '9999|1700000000|644|regular file\n' })
  })
  await assert.rejects(
    tooBig.access.readBytes({ hostId: 'h2', path: '/work/big.txt', maxBytes: 1024 }),
    (error) => error.code === 'file-too-large'
  )
  await tooBig.access.dispose()
}))

test('openReadStream is SSH-only, pre-stats, and closes idempotently', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const opened = await f.access.openReadStream({ hostId: 'h1', path: '/srv/app/notes.txt' })
  assert.deepEqual(Object.keys(opened).sort(), ['close', 'size', 'stream'])
  assert.ok(Object.isFrozen(opened))
  assert.equal(opened.size, 5)
  // W2（PERF-01）：SSH 读取流走窗口预取，不再依赖通道的 createReadStream。
  assert.deepEqual(f.state.readStreams, [])
  const seen = []
  opened.stream.on('data', (chunk) => seen.push(chunk))
  await new Promise((resolve) => opened.stream.once('end', resolve))
  assert.equal(Buffer.concat(seen).toString('utf8'), 'hello')
  assert.throws(() => opened.stream.on('nope', () => {}), TypeError)

  // 共享通道：关一条流只释放引用，通道本身留给下一次操作；收尾时统一关闭。
  const before = f.state.sftpEnds
  opened.close()
  assert.equal(f.state.sftpEnds, before, '关闭一条流不会 end 共享通道')
  opened.close()
  assert.equal(f.state.streamDestroys.length, 0)
  assert.equal(f.state.sftpOpens, 1, '预取流只建一条通道')
  closeAllSftpSessions()
  assert.equal(f.state.sftpEnds, before + 1, '收尾时共享通道被关掉一次')
  await f.access.dispose()

  // Non-SSH transports refuse with the frozen code and say why (§18.5: streams
  // are SSH-only, so the caller falls back to `readBytes`).
  const local = fixture({ root: join(sandbox.work, 'ssh-remote') })
  await assert.rejects(
    local.access.openReadStream({ hostId: 'h3', path: '/work/notes.txt' }),
    (error) => error.code === 'file-missing' && /流式/u.test(error.message)
  )
  // The pre-stat is what keeps the download route's visible errors intact.
  await assert.rejects(
    local.access.openReadStream({ hostId: 'h1', path: '/srv/app/absent.txt' }),
    (error) => error.code === 'file-missing'
  )
  await assert.rejects(
    local.access.openReadStream({ hostId: 'h1', path: '/srv/app' }),
    (error) => error.code === 'file-is-directory'
  )
  await local.access.dispose()
}))

test('openReadStream forwards a resume offset and disposes open streams with the runtime', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const opened = await f.access.openReadStream({ hostId: 'h1', path: '/srv/app/notes.txt', start: 3 })
  const parts = []
  opened.stream.on('data', (chunk) => parts.push(chunk))
  await new Promise((resolve) => opened.stream.once('end', resolve))
  // `start` is the resume offset: the bytes before it are not re-sent.
  assert.equal(Buffer.concat(parts).toString('utf8'), 'lo')
  await f.access.dispose()
  assert.equal(opened.stream.destroyed, true)
  assert.equal(opened.size, 5)

  const local = fixture({ root: join(sandbox.work, 'ssh-remote') })
  await assert.rejects(
    local.access.openReadStream({ hostId: 'h2', path: '/work/notes.txt', start: 3 }),
    (error) => error.code === 'file-missing' && /流式/u.test(error.message)
  )
  await local.access.dispose()
}))

test('SSH file operations reuse one shared SFTP channel per connection', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  await f.access.stat({ hostId: 'h1', path: '/srv/app/notes.txt' })
  await f.access.stat({ hostId: 'h1', path: '/srv/app/blob.bin' })
  assert.equal(f.state.sftpOpens, 1, '两次 stat 只开一条 SFTP 通道（PERF-02）')
  await f.access.readText({ hostId: 'h1', path: '/srv/app/notes.txt' })
  await f.access.writeBytes({ hostId: 'h1', path: '/srv/app/out.txt', content: Buffer.from('x') })
  await f.access.unlink({ hostId: 'h1', path: '/srv/app/out.txt' })
  assert.equal(f.state.sftpOpens, 1, '读文本/写文件/删除继续复用同一通道')
  await f.access.dispose()
  closeAllSftpSessions()
  assert.equal(f.state.sftpEnds, 1, '收尾后共享通道关闭一次')
}))

test('openWriteStream is SSH-only and forwards mode/flags', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const opened = await f.access.openWriteStream({ hostId: 'h1', path: '/srv/app/out.txt', mode: 0o640, flags: 'a' })
  assert.deepEqual(Object.keys(opened).sort(), ['close', 'stream'])
  assert.deepEqual(f.state.writeStreams[0].options, { mode: 0o640, flags: 'a' })
  opened.close()
  opened.close()
  assert.equal(f.state.streamDestroys.length, 1)
  await f.access.dispose()

  const local = fixture({ root: join(sandbox.work, 'ssh-remote') })
  await assert.rejects(
    local.access.openWriteStream({ hostId: 'h2', path: '/work/out.txt' }),
    (error) => error.code === 'file-missing' && /流式/u.test(error.message)
  )
  await local.access.dispose()
}))

// ── the stream DTO as a pipe target (§18.1) ──────────────────────────────
//
// A read stream is a source only; a write stream is also a destination. The
// upload path in `packages/files` streams a file into `openWriteStream` with
// `pipeline(source, counter, dto.stream, { signal })`, so the write DTO must be
// a legal Node writable *and* a legal pipe destination at once.

test('the write stream DTO adds write/end and the read stream DTO does not', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const read = await f.access.openReadStream({ hostId: 'h1', path: '/srv/app/notes.txt' })
  const write = await f.access.openWriteStream({ hostId: 'h1', path: '/srv/app/out.txt' })
  // Read: exactly the five source keys; handing a read caller `write` would let
  // it push bytes at a channel that was opened read-only.
  assert.deepEqual(Object.keys(read.stream).sort(), ['destroy', 'off', 'on', 'once', 'pipe'])
  assert.equal(typeof read.stream.write, 'undefined')
  assert.equal(typeof read.stream.end, 'undefined')
  // Write: the same five plus the two destination methods.
  assert.deepEqual(Object.keys(write.stream).sort(), ['destroy', 'end', 'off', 'on', 'once', 'pipe', 'write'])
  assert.equal(typeof write.stream.write, 'function')
  assert.equal(typeof write.stream.end, 'function')
  assert.ok(Object.isFrozen(write.stream))
  await f.access.dispose()
}))

test('pipeline() streams bytes through the write stream DTO into the transport', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const opened = await f.access.openWriteStream({ hostId: 'h1', path: '/srv/app/out.txt', flags: 'a' })
  // This is the upload shape: a readable source, a counter transform, the DTO.
  await pipeline(Readable.from([Buffer.from('ab'), Buffer.from('cd')]), opened.stream)
  const raw = f.state.writeStreams[0]
  assert.equal(Buffer.concat(raw.chunks).toString('utf8'), 'abcd')
  // The resume flags still reach the transport: `.part` continuation appends.
  assert.deepEqual(raw.options, { mode: 0o644, flags: 'a' })
  await f.access.dispose()

  // `pipeline(..., { signal })` is what the transfer queue's cancel path uses;
  // it marks the destination with a private symbol, so a frozen DTO without a
  // `destroyed` getter would throw from inside an abort listener.
  const aborting = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const second = await aborting.access.openWriteStream({ hostId: 'h1', path: '/srv/app/out.txt' })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    pipeline(Readable.from([Buffer.from('zz')]), second.stream, { signal: controller.signal }),
    (error) => error.name === 'AbortError'
  )
  assert.equal(second.stream.destroyed, true)
  await aborting.access.dispose()
}))

test('a mid-stream write failure rejects pipeline() instead of crashing the process', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  // Fail on the second write: the first one succeeds, so the error arrives while
  // the pipe is live. This is the shape that reproduced the Host crash — Node's
  // `Readable.pipe()` error path asks the *destination* `dest.listenerCount(...)`
  // before deciding whether to re-emit, so a DTO without it throws a TypeError
  // from inside the error handler (an uncaught exception, not a rejection).
  f.state.writeFailAt = 2
  const opened = await f.access.openWriteStream({ hostId: 'h1', path: '/srv/app/out.txt', flags: 'a' })
  const counter = new Transform({ transform(chunk, _encoding, callback) { callback(null, chunk) } })
  const source = Readable.from([Buffer.alloc(1024), Buffer.alloc(1024), Buffer.alloc(1024)])
  await assert.rejects(
    pipeline(source, counter, opened.stream),
    (error) => error.code === 'ECONNRESET'
  )
  // Reaching this line at all is the assertion that matters: an uncaught
  // exception would have killed the whole `node --test` process, not this test.
  assert.equal(opened.stream.destroyed, true)
  await f.access.dispose()
}))

test('a write stream refuses write/end after close with files-closed', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const opened = await f.access.openWriteStream({ hostId: 'h1', path: '/srv/app/out.txt' })
  // Close in the middle of a transfer: the bytes already handed over are kept,
  // the channel is released exactly once, and nothing more can be pushed at it.
  assert.equal(opened.stream.write(Buffer.from('partial')), true)
  opened.close()
  assert.deepEqual(f.state.streamDestroys, ['/srv/app/out.txt'])
  assert.throws(() => opened.stream.write(Buffer.from('late')), (error) => error.code === 'files-closed')
  assert.throws(() => opened.stream.end(), (error) => error.code === 'files-closed')
  assert.equal(Buffer.concat(f.state.writeStreams[0].chunks).toString('utf8'), 'partial')
  await f.access.dispose()
}))

test('destroying a write stream mid-transfer releases the shared channel', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const opened = await f.access.openWriteStream({ hostId: 'h1', path: '/srv/app/out.txt' })
  const raw = f.state.writeStreams[0]
  assert.equal(opened.stream.write(Buffer.from('half')), true)
  opened.stream.destroy()
  assert.equal(opened.stream.destroyed, true)
  assert.deepEqual(f.state.streamDestroys, ['/srv/app/out.txt'])
  // W2：销毁一条流只释放共享通道的引用，通道留给下一次操作，不会为每条流
  // 建/拆一条 SFTP 会话（PERF-02）；插件收尾时统一 end。
  assert.equal(f.state.sftpEnds, 0)
  assert.equal(f.state.sftpOpens, 1)
  // Teardown is idempotent: a second destroy is a no-op, not a double close.
  opened.stream.destroy()
  assert.equal(f.state.streamDestroys.length, 1)
  await f.access.dispose()
  closeAllSftpSessions()
  assert.equal(f.state.sftpEnds, 1, '收尾后共享通道被关掉一次')
  assert.equal(Buffer.concat(raw.chunks || []).toString('utf8'), 'half')
}))

test('makeDirectory strips separators and maps an invalid name to file-missing', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const created = await f.access.makeDirectory({ hostId: 'h1', path: '/srv/app', name: ' new/dir ' })
  assert.deepEqual(created, { path: '/srv/app/newdir' })
  assert.ok(Object.isFrozen(created))
  assert.equal(f.state.runs[0].command, "mkdir -p '/srv/app/newdir'")
  assert.equal(f.state.runs[0].options.timeoutMs, 20000)

  for (const name of ['', '   ', '.', '..']) {
    await assert.rejects(f.access.makeDirectory({ hostId: 'h1', path: '/srv/app', name }), (error) => error.code === 'file-missing')
  }
  await f.access.dispose()
}))

test('writeBytes uses SFTP on SSH and TargetPool.writeFile on local targets, copying the caller buffer', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const content = Buffer.from('hello')
  await f.access.writeBytes({ hostId: 'h1', path: '/srv/app/notes.txt', content })
  content.fill(0x41) // the caller keeps ownership; the write already copied
  assert.equal(f.state.writes[0].buffer.toString('utf8'), 'hello')
  assert.equal(f.state.writes[0].mode, 0o600)
  assert.equal(f.state.writes[0].path, '/srv/app/notes.txt')

  await f.access.writeBytes({ hostId: 'h3', path: '/work/out.txt', content: Buffer.from('x'), mode: 0o640 })
  assert.equal(f.state.localWrites[0].path, '/work/out.txt')
  assert.equal(f.state.localWrites[0].mode, 0o640)
  await f.access.dispose()
}))

test('moveIntoPlace picks the platform command and marks a rejected rename definitive', async () => isolated(async (sandbox) => {
  const posix = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command === 'uname -s') return { code: 0, stdout: 'Linux\n' }
      if (command === 'cmd /c ver') return { code: 1, stdout: '', stderr: 'not found' }
      return { code: 0, stdout: '' }
    }
  })
  await posix.access.moveIntoPlace({ hostId: 'h1', from: '/srv/app/.part', to: '/srv/app/notes.txt' })
  assert.equal(posix.state.execs.at(-1).command, "mv -f '/srv/app/.part' '/srv/app/notes.txt'")
  // The platform probe is cached per host.
  await posix.access.moveIntoPlace({ hostId: 'h1', from: '/srv/app/.part', to: '/srv/app/notes.txt' })
  assert.equal(posix.state.execs.filter((call) => call.command === 'uname -s').length, 1)
  await posix.access.dispose()

  const windows = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command === 'uname -s') return { code: 0, stdout: 'MINGW64_NT-10.0\n' }
      return { code: 0, stdout: '' }
    }
  })
  await windows.access.moveIntoPlace({ hostId: 'h1', from: "/srv/it's a/.part", to: '/srv/target.txt' })
  assert.match(windows.state.execs.at(-1).command, /^powershell -NoProfile -NonInteractive -Command "Move-Item -Force -LiteralPath '\/srv\/it''s a\/\.part' -Destination '\/srv\/target\.txt'"$/u)
  await windows.access.dispose()

  // A command that ran and failed proves the target file was untouched.
  const rejected = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command === 'uname -s') return { code: 0, stdout: 'Linux\n' }
      if (command === 'cmd /c ver') return { code: 1, stdout: '', stderr: '' }
      return { code: 1, stdout: '', stderr: 'mv: Permission denied' }
    }
  })
  await assert.rejects(rejected.access.moveIntoPlace({ hostId: 'h1', from: '/a', to: '/b' }), (error) => {
    assert.equal(error.definitive, true)
    assert.ok(error.code)
    return true
  })
  await rejected.access.dispose()

  // A thrown exec (transport loss) must stay non-definitive: "unknown", not "not executed".
  const thrown = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async (host, command) => {
      if (command === 'uname -s') return { code: 0, stdout: 'Linux\n' }
      if (command === 'cmd /c ver') return { code: 1, stdout: '', stderr: '' }
      throw Object.assign(new Error('connection lost'), { code: 'remote-connection-closed' })
    }
  })
  await assert.rejects(thrown.access.moveIntoPlace({ hostId: 'h1', from: '/a', to: '/b' }), (error) => {
    assert.equal(error.definitive, undefined)
    assert.equal(error.code, 'remote-connection-closed')
    return true
  })
  await thrown.access.dispose()
}))

test('chmod uses SFTP on SSH and an octal chmod command on local targets', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  await f.access.chmod({ hostId: 'h1', path: '/srv/app/notes.txt', mode: 0o640 })
  assert.deepEqual(f.state.chmods, [{ path: '/srv/app/notes.txt', mode: 0o640 }])

  await f.access.chmod({ hostId: 'h3', path: '/work/out.txt', mode: 0o755 })
  assert.equal(f.state.execs.at(-1).command, "chmod 755 '/work/out.txt'")
  await f.access.dispose()

  const failing = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async () => ({ code: 1, stdout: '', stderr: 'chmod: Operation not permitted' })
  })
  await assert.rejects(failing.access.chmod({ hostId: 'h3', path: '/work/out.txt', mode: 0o755 }), (error) => {
    // A failed `chmod` is a permission problem by definition, so it carries the
    // catalog's permission code even when the shell text says "Operation not
    // permitted" (which no PATTERNS rule matches).
    assert.equal(error.code, 'runtime-permission')
    assert.match(error.message, /Operation not permitted/u)
    return true
  })
  await failing.access.dispose()
}))

test('unlink is best effort and swallows every failure', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  f.state.unlinkError = Object.assign(new Error('No such file'), { code: 2 })
  assert.equal(await f.access.unlink({ hostId: 'h1', path: '/srv/app/.part' }), undefined)
  assert.deepEqual(f.state.unlinks, ['/srv/app/.part'])
  await f.access.dispose()

  const local = fixture({
    root: join(sandbox.work, 'ssh-remote'),
    exec: async () => ({ code: 1, stdout: '', stderr: 'rm: cannot remove' })
  })
  assert.equal(await local.access.unlink({ hostId: 'h2', path: '/work/.part' }), undefined)
  assert.equal(local.state.execs.at(-1).command, "rm -f '/work/.part'")
  await local.access.dispose()

  // Even a transport failure is swallowed (legacy unlinkRemote did the same).
  const broken = fixture({ root: join(sandbox.work, 'ssh-remote'), clientError: new Error('connection lost') })
  assert.equal(await broken.access.unlink({ hostId: 'h1', path: '/srv/app/.part' }), undefined)
  await broken.access.dispose()
}))

test('localScratchRoot creates <store.root>/edit with 0700 and leaks no store reference', async () => isolated(async (sandbox) => {
  const root = join(sandbox.work, 'ssh-remote')
  const f = fixture({ root })
  const scratch = await f.access.localScratchRoot()
  assert.equal(scratch, join(root, 'edit'))
  const info = await nodeStat(scratch)
  assert.ok(info.isDirectory())
  if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o700)
  assert.equal(typeof scratch, 'string')
  // Idempotent: the second call does not fail on an existing directory.
  assert.equal(await f.access.localScratchRoot(), scratch)
  await f.access.dispose()
}))

test('redactError returns the frozen five-field DTO and masks this machine layout', async () => isolated(async (sandbox) => {
  const root = join(sandbox.work, 'ssh-remote')
  const f = fixture({ root })
  const error = Object.assign(new Error(`写入失败：${join(root, 'edit', 'a.txt')} 不可用`), { code: 'file-too-large' })
  const dto = f.access.redactError(error, { paths: ['/srv/app/notes.txt'] })
  assert.deepEqual(Object.keys(dto).sort(), ['code', 'hint', 'hintEn', 'message', 'retryable'])
  assert.ok(Object.isFrozen(dto))
  assert.equal(dto.code, 'file-too-large')
  assert.equal(dto.message.includes(root), false)
  assert.match(dto.message, /\[local path\]/u)
  assert.equal(dto.retryable, false)
  assert.ok(dto.hint.length > 0)
  assert.ok(dto.hintEn.length > 0)

  // Unknown codes keep an empty code and no invented hint.
  const unknown = f.access.redactError(new Error('boom'))
  assert.equal(unknown.code, '')
  assert.equal(unknown.message, 'boom')
  assert.equal(unknown.hint, '')
  assert.equal(unknown.retryable, false)
  await f.access.dispose()
}))

test('a disposed or closed runtime rejects every remote method instead of returning empty values', async () => isolated(async (sandbox) => {
  const f = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const calls = [
    () => f.access.listDirectory({ hostId: 'h1' }),
    () => f.access.stat({ hostId: 'h1', path: '/srv/app/notes.txt' }),
    () => f.access.readText({ hostId: 'h1', path: '/srv/app/notes.txt' }),
    () => f.access.readBytes({ hostId: 'h1', path: '/srv/app/notes.txt', maxBytes: 1024 }),
    () => f.access.openReadStream({ hostId: 'h1', path: '/srv/app/notes.txt' }),
    () => f.access.makeDirectory({ hostId: 'h1', path: '/srv/app', name: 'x' }),
    () => f.access.writeBytes({ hostId: 'h1', path: '/srv/app/x', content: Buffer.from('x') }),
    () => f.access.openWriteStream({ hostId: 'h1', path: '/srv/app/x' }),
    () => f.access.moveIntoPlace({ hostId: 'h1', from: '/a', to: '/b' }),
    () => f.access.chmod({ hostId: 'h1', path: '/srv/app/x', mode: 0o600 }),
    () => f.access.unlink({ hostId: 'h1', path: '/srv/app/x' }),
    () => f.access.localScratchRoot()
  ]
  f.closeRuntime()
  for (const call of calls) await assert.rejects(call(), (error) => error.code === 'files-closed')
  assert.throws(() => f.access.redactError(new Error('x')), (error) => error.code === 'files-closed')
  await f.access.dispose()

  const disposed = fixture({ root: join(sandbox.work, 'ssh-remote') })
  const first = disposed.access.dispose()
  assert.equal(disposed.access.dispose(), first)
  await first
  await assert.rejects(disposed.access.stat({ hostId: 'h1', path: '/srv/app/notes.txt' }), (error) => error.code === 'files-closed')
}))

test('readiness is awaited before the first transport call', async () => isolated(async (sandbox) => {
  let release
  const ready = new Promise((resolve) => { release = resolve })
  const f = fixture({ root: join(sandbox.work, 'ssh-remote'), ready })
  let settled = false
  const pending = f.access.stat({ hostId: 'h1', path: '/srv/app/notes.txt' }).then(() => { settled = true })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(settled, false)
  assert.deepEqual(f.state.statCalls, [])
  release()
  await pending
  assert.equal(settled, true)
  await f.access.dispose()
}))

// ── architecture guard ─────────────────────────────────────────────────────
//
// The dependency direction is part of the contract (AGENTS.md §12): a feature
// package depends on core, never the reverse. The editor and transfer managers
// are moving into `packages/files`, so these two core files must not reach back
// into the legacy modules that still host them. The transport helpers are
// duplicated in `sftp-primitives.js` instead, and the 25 behaviour tests above
// are what keeps the copy honest.

/** Every module specifier of a file's static `import` statements. */
function importSpecifiers(source) {
  const specs = []
  const lines = source.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^import\b/u.test(lines[index])) continue
    let text = lines[index]
    let cursor = index
    while (!/\bfrom\s+['"]/u.test(text) && cursor + 1 < lines.length) {
      cursor += 1
      text += `\n${lines[cursor]}`
    }
    const match = /\bfrom\s+['"]([^'"]+)['"]/u.exec(text) ?? /^import\s+['"]([^'"]+)['"]/u.exec(text)
    if (match) specs.push(match[1])
    index = cursor
  }
  return specs
}

const CORE_FILES = ['files-access.js', 'sftp-primitives.js']

test('the core files adapter imports only core-owned modules and never a feature module', async () => {
  const sources = new Map()
  for (const name of CORE_FILES) {
    sources.set(name, await nodeReadFile(new URL(`../packages/host-core/${name}`, import.meta.url), 'utf8'))
  }

  for (const [name, source] of sources) {
    // No path form of the two legacy modules, in code or in a comment: that
    // spelling is what a copy-paste of the old import would leave behind.
    assert.equal(source.includes('lib/editor.js'), false, `${name} must not mention the legacy editor module path`)
    assert.equal(source.includes('lib/transfer.js'), false, `${name} must not mention the legacy transfer module path`)

    const specs = importSpecifiers(source)
    assert.ok(specs.length > 0, `${name} should still import its real dependencies`)
    for (const spec of specs) {
      const allowed = spec.startsWith('node:') || spec.startsWith('./') ||
        spec === '../../lib/errors.js' || spec === '../../lib/util.js'
      assert.ok(allowed, `${name} imports a module core does not own: ${spec}`)
    }
    // The two shared-runtime modules that ARE core-owned infrastructure.
    for (const spec of specs) {
      if (spec.startsWith('../../')) {
        assert.ok(['../../lib/errors.js', '../../lib/util.js'].includes(spec), `${name} reaches into ${spec}`)
      }
    }
  }

  // The adapter takes the stream seam from the core-private primitives, not from
  // a manager factory.
  assert.match(sources.get('files-access.js'), /from '\.\/sftp-primitives\.js'/u)
  assert.equal(sources.get('files-access.js').includes('createSshRemote'), false)
})

