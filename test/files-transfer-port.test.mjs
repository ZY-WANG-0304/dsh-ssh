// Coverage for the split files package's ported TransferManager
// (`packages/files/transfer.js`). The legacy suites (`test/0.6.0-transfer-*.test.mjs`)
// keep covering `lib/transfer.js`; this file proves the same behaviour when the
// remote seam is the frozen core service (§18) instead of `{ ssh, targets }` plus
// a self-built `createSshRemote()`.
//
// The fake core implements only the five `files` methods this port consumes:
// `stat`, `openReadStream`, `openWriteStream`, `moveIntoPlace`, `unlink`. It keeps
// an in-memory remote filesystem and records EVERY call so the tests can assert
// the seam contract: every call is a single request object addressed by a
// nonempty `hostId` string, its keys stay inside the frozen §18 shape, and no
// call ever receives a host record.
//
// The local filesystem is real (temp dirs, `.part` residue, renames are asserted
// against actual files); only the clock is faked, exactly like the legacy suite.
//
// The two stream wrappers below mirror `packages/host-core/files-access.js`
// `wrapStream()` in behaviour: frozen objects that expose only
// `on/once/off/pipe/destroy` (a read DTO) plus `write`/`end` (a write DTO), with
// `emit`/`removeListener`/`listenerCount`/`destroyed` present but non-enumerable.
// That shape matters here — the port pipes a download out of the read DTO and an
// upload into the write DTO, so the fake must be as narrow as the real thing or
// the test would pass on a wrapper the product never returns.
//
// Two hard-won constraints are pinned here because breaking either one crashes
// the Host process rather than failing a transfer:
//
// 1. `listenerCount` is not decoration. When the *destination* fails partway
//    through a running pipe, Node's `Writable.onerror`
//    (`node:internal/streams/readable`) asks it `dest.listenerCount('error')`
//    before deciding whether to rethrow. Without it, that call throws an
//    uncaught `TypeError: dest.listenerCount is not a function` and the process
//    dies — so the crash needs the write to fail on the *second or later* chunk,
//    not the first. A first-chunk failure, a source `destroy(err)`, and an abort
//    signal all reject `pipeline()` cleanly and would therefore pass with or
//    without the method; `a write that fails mid-stream` is the case that
//    actually exercises it.
// 2. The write DTO may only be used as a `pipeline()` destination, never as the
//    target of `source.pipe(writeDto)`. `Readable.prototype.pipe`'s error path
//    calls `errorOrDestroy(dest, er)`, which reaches into `dest._writableState`;
//    the DTO is a frozen façade with no such state, so that path crashes even
//    with `listenerCount` present. The legacy engine also only ever used
//    `pipeline()` (no `.pipe(` call anywhere in `lib/transfer.js`), and the port
//    keeps that — `pipeCounted()` is the single place bytes are moved.

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, stat as nodeStat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable, Writable } from 'node:stream'
import {
  DEFAULT_TRANSFER_LIMITS,
  TRANSFER_PART_RE,
  TRANSFER_PART_TAG,
  TransferManager,
  joinRemotePath,
  transferResumeKey
} from '../packages/files/transfer.js'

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

/**
 * The file with its comments removed.
 *
 * The port's header deliberately *names* the seams it replaced (`createSshRemote`,
 * `posixQuote`, …) so a reader knows what happened; only the code must be free of
 * them. Asserting on the raw text would fail on that prose and, worse, would push
 * a future maintainer to delete the explanation.
 */
function codeOnly(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//u.test(line))
    .join('\n')
}

const HOST_ID = 'h-1'
const BASE_NOW = Date.UTC(2026, 0, 1, 12, 0, 0)

// The exact §18 request shapes the transfer queue is allowed to send. Anything
// else -- most importantly a `host` record -- is a seam violation.
const FILES_REQUEST_KEYS = new Set(['hostId', 'path', 'start', 'mode', 'flags', 'from', 'to'])

// The event names core's wrapper accepts (`STREAM_EVENTS` in files-access.js).
const STREAM_EVENTS = new Set(['data', 'end', 'error', 'close', 'finish', 'drain', 'pipe', 'unpipe'])

/**
 * Mirror of core's `wrapStream(raw, closeRaw, extra, { writable })`.
 *
 * Frozen, `close()` idempotent, `emit`/`removeListener`/`listenerCount`/
 * `destroyed` present but non-enumerable, `write`/`end` only for a write DTO.
 */
function wrapStream(raw, closeRaw, extra = {}, { writable = false } = {}) {
  let closed = false
  const finish = () => {
    if (closed) return
    closed = true
    closeRaw?.()
  }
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
      if (closed) throw Object.assign(new Error('文件流已经关闭'), { code: 'files-closed' })
      return raw.pipe(destination)
    },
    destroy() {
      finish()
    },
    ...(writable
      ? {
          write(chunk, encoding, callback) {
            if (closed) throw Object.assign(new Error('文件流已经关闭'), { code: 'files-closed' })
            return raw.write(chunk, encoding, callback)
          },
          end(chunk, encoding, callback) {
            if (closed) throw Object.assign(new Error('文件流已经关闭'), { code: 'files-closed' })
            raw.end(chunk, encoding, callback)
            return stream
          }
        }
      : {})
  }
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
    // Node's `Writable.onerror` asks the destination how many `error` listeners
    // it has before deciding to rethrow, so this is what makes a mid-stream write
    // failure a rejected `pipeline()` rather than an uncaught TypeError.
    listenerCount: {
      value: (event) => {
        checkEventName(event)
        return raw.listenerCount(event)
      }
    },
    destroyed: { get: () => closed }
  })
  Object.freeze(stream)
  raw.once('close', finish)
  raw.once('error', finish)
  return Object.freeze({ stream, close: finish, ...extra })
}

function missingError(path) {
  return Object.assign(new Error(`no such file or directory: ${path}`), { code: 'file-missing' })
}

/**
 * An in-memory remote filesystem behind a fake core service.
 *
 * `options.kind` is the target kind: `ssh` (the only one with a stream channel)
 * or `wsl`/`docker`, which reject both stream methods exactly like core does
 * (§18.5 capability matrix). `options.files` seeds paths. `options.statAttrs`
 * lets one case lie about an attribute.
 *
 * The write stream appends each chunk as it arrives and `flags: 'w'` truncates at
 * open, like SFTP: a stream that dies mid-flight must leave the partial `.part`
 * behind, because that residue is the whole premise of resuming.
 */
function makeCore(options = {}) {
  const rows = new Map()
  const calls = []
  const openedReads = []
  const openedWrites = []
  const kind = options.kind || 'ssh'
  // Mutable failure hooks, so a test can fail one attempt and then heal the core.
  // `failAtChunk` picks *which* write fails (1-based): failing on the first chunk
  // takes a different, harmless path in Node than failing on a later one, so the
  // mid-stream case has to say so explicitly.
  const hooks = {
    writeError: options.writeError || null,
    failAtChunk: Number(options.failAtChunk) || 1,
    failMove: options.failMove === true
  }

  for (const [path, content] of Object.entries(options.files || {})) {
    rows.set(String(path), Buffer.from(content))
  }

  const record = (method, request) => {
    calls.push({ method, request })
    // Every request must be one plain object addressed by a nonempty hostId
    // string, and must not carry anything outside the frozen §18 shape.
    assert.equal(typeof request, 'object', `${method} must take one request object`)
    assert.equal(typeof request.hostId, 'string', `${method} must address the target by hostId string`)
    assert.ok(request.hostId.length > 0, `${method} must receive a nonempty hostId`)
    for (const key of Object.keys(request)) {
      assert.ok(FILES_REQUEST_KEYS.has(key), `${method} sent an unexpected request key: ${key}`)
    }
    return request
  }

  const rowFor = (path) => {
    const row = rows.get(String(path))
    if (row === undefined) throw missingError(path)
    return row
  }

  const core = {
    contract: Object.freeze({ name: '@looooong/dsh-ssh-core', version: 1 }),
    capabilities: Object.freeze({ terminal: false, files: true }),
    files: {
      async stat(request = {}) {
        record('stat', request)
        if (typeof options.statAttrs === 'function') {
          const attrs = options.statAttrs(request.path)
          if (attrs instanceof Error) throw attrs
          if (attrs) return Object.freeze({ path: String(request.path), dir: false, mode: 0o644, ...attrs })
        }
        const content = rowFor(request.path)
        return Object.freeze({
          path: String(request.path),
          dir: false,
          size: content.length,
          mtimeMs: BASE_NOW,
          mode: 0o644
        })
      },

      async openReadStream(request = {}) {
        record('openReadStream', request)
        if (kind !== 'ssh') {
          // §18.5: streams are SSH only; the message is core's own wording.
          throw Object.assign(new Error('这个通道不支持流式读取'), { code: 'file-missing' })
        }
        const content = rowFor(request.path)
        const start = Number(request.start) || 0
        const raw = Readable.from([content.subarray(start)])
        const handle = wrapStream(raw, () => {}, { size: content.length })
        openedReads.push({ path: String(request.path), start, handle })
        return handle
      },

      async openWriteStream(request = {}) {
        record('openWriteStream', request)
        if (kind !== 'ssh') {
          throw Object.assign(new Error('这个通道不支持流式写入'), { code: 'file-missing' })
        }
        const path = String(request.path)
        // `flags: 'a'` appends to the existing `.part`; the default truncates it.
        if (request.flags !== 'a') rows.set(path, Buffer.alloc(0))
        let chunkCount = 0
        const raw = new Writable({
          write(chunk, _encoding, callback) {
            chunkCount += 1
            // Only a failure *after* the first chunk reaches the code path that
            // needs `listenerCount`; see the file header.
            if (hooks.writeError && chunkCount >= hooks.failAtChunk) {
              callback(hooks.writeError)
              return
            }
            const current = rows.get(path) || Buffer.alloc(0)
            rows.set(path, Buffer.concat([current, Buffer.from(chunk)]))
            callback()
          }
        })
        const handle = wrapStream(raw, () => {}, {}, { writable: true })
        openedWrites.push({ path, flags: request.flags, mode: request.mode, handle })
        return handle
      },

      async moveIntoPlace(request = {}) {
        record('moveIntoPlace', request)
        if (hooks.failMove) {
          const error = new Error('mv: cannot stat')
          error.code = 'file-missing'
          // §18.3: a rejected command carries `definitive: true`.
          error.definitive = true
          throw error
        }
        const content = rowFor(request.from)
        rows.delete(String(request.from))
        rows.set(String(request.to), content)
      },

      async unlink(request = {}) {
        record('unlink', request)
        rows.delete(String(request.path))
      }
    }
  }

  return {
    core,
    rows,
    calls,
    hooks,
    openedReads,
    openedWrites,
    kind,
    read(path) {
      const row = rows.get(String(path))
      return row === undefined ? null : row.toString('utf8')
    },
    callsOf(method) {
      return calls.filter((call) => call.method === method)
    },
    /** Every call that carried a request object (i.e. a target-addressed call). */
    fileCalls() {
      return calls.filter((call) => call.request !== undefined)
    }
  }
}

function makeClock(start = BASE_NOW) {
  const state = { now: start }
  return {
    state,
    now: () => state.now,
    advance(ms) {
      state.now += ms
    }
  }
}

async function makeTempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-files-transfer-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function makeManager(t, options = {}) {
  const remote = options.remote || makeCore(options.core)
  const clock = makeClock(options.start)
  const manager = new TransferManager({
    core: remote.core,
    log: () => {},
    now: clock.now,
    // Watchdogs off by default: a unit test should not race a wall clock. The
    // dispose case turns them back on so it has a timer to clear.
    limits: { perHost: 4, global: 4, idleTimeoutMs: 0, totalTimeoutMs: 0, ...(options.limits || {}) },
    // Partial `fs` overrides merge over the node defaults, so a case can script
    // the local read side (chunk boundaries) and keep real stat/rename/unlink.
    ...(options.fs ? { fs: options.fs } : {})
  })
  t.after(() => manager.dispose())
  return { manager, remote, clock }
}

/** The `.part` path the plan chose for one item (already known at enqueue). */
function plannedPart(manager, id, index = 0) {
  return manager.tasks.get(id).items[index].partPath
}

async function settleOf(manager, id) {
  const snapshot = await manager.whenSettled(id)
  assert.ok(snapshot, `task ${id} settled with a snapshot`)
  return snapshot
}

async function listDir(dir) {
  try {
    return (await readdir(dir)).sort()
  } catch {
    return []
  }
}

/**
 * The upload `.part` path the documented formula predicts for a local file.
 *
 * Seeding the destination *before* the manager exists is the only race-free way
 * to test a resume: a `.part` written after `enqueueUpload()` may arrive after the
 * task already probed it, which would make the test pass for the wrong reason.
 */
async function uploadPartFor(localPath, remoteDir, name) {
  const stats = await nodeStat(localPath)
  const key = transferResumeKey(resolve(localPath), stats.size, stats.mtimeMs)
  return { key, partPath: joinRemotePath(remoteDir, `${name}${TRANSFER_PART_TAG}${key}`) }
}

/** The download half of the same formula: identity + size, no mtime. */
function downloadPartFor(localDir, name, remotePath, size) {
  const key = transferResumeKey(`${HOST_ID}|${remotePath}`, size)
  return { key, partPath: join(localDir, `${name}${TRANSFER_PART_TAG}${key}`) }
}

// ── seam: the constructor takes core, nothing else ─────────────────────────

test('the manager requires the core service and each files method it uses', () => {
  assert.throws(() => new TransferManager(), (error) => {
    assert.equal(error.constructor, TypeError)
    assert.match(error.message, /requires the core service/u)
    return true
  })
  for (const method of ['stat', 'openReadStream', 'openWriteStream', 'moveIntoPlace', 'unlink']) {
    const core = makeCore().core
    delete core.files[method]
    assert.throws(() => new TransferManager({ core }), (error) => {
      assert.equal(error.constructor, TypeError)
      assert.equal(error.message, `Expected core.files.${method}`)
      return true
    })
  }
})

test('the port holds only core: no ssh, targets or self-built remote survives', async (t) => {
  const { manager, remote } = makeManager(t, { core: { files: { '/srv/out/a.txt': 'x' } } })
  for (const legacy of ['ssh', 'targets', 'remote', 'platformByHost']) {
    assert.equal(legacy in manager, false, `the port must not keep the legacy ${legacy} seam`)
  }
  assert.equal(manager.core, remote.core)
})

// ── upload ────────────────────────────────────────────────────────────────

test('an upload streams into a .part, moves it into place and verifies the size', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'report.txt')
  await writeFile(localPath, 'hello world')
  const { manager, remote } = makeManager(t)

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  const partPath = plannedPart(manager, queued.id)
  assert.match(partPath, TRANSFER_PART_RE)
  assert.equal(partPath.startsWith('/srv/out/report.txt'), true, 'the part sits next to the target')

  const snapshot = await settleOf(manager, queued.id)
  assert.equal(snapshot.state, 'done')
  assert.equal(snapshot.hostId, HOST_ID)
  assert.equal(snapshot.files.done, 1)
  assert.equal(snapshot.progress.transferredBytes, 11)

  // The commit order is the contract: write the part, move it, then stat the
  // target. A size check that ran before the move would bless the wrong file.
  const order = remote.calls.map((call) => call.method)
  const writeAt = order.indexOf('openWriteStream')
  const moveAt = order.indexOf('moveIntoPlace')
  assert.ok(writeAt >= 0 && moveAt > writeAt, 'the write happens before the move')
  assert.ok(order.lastIndexOf('stat') > moveAt, 'the size verify happens after the move')

  assert.equal(remote.read('/srv/out/report.txt'), 'hello world')
  assert.equal(remote.read(partPath), null, 'the .part is gone after the commit')
  assert.deepEqual(remote.callsOf('openWriteStream')[0].request, {
    hostId: HOST_ID,
    path: partPath,
    mode: 0o644,
    flags: 'w'
  })
  assert.deepEqual(remote.callsOf('moveIntoPlace')[0].request, {
    hostId: HOST_ID,
    from: partPath,
    to: '/srv/out/report.txt'
  })
})

test('an upload resumes the .part it finds with flags "a" and a read offset', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'movie.bin')
  await writeFile(localPath, 'ABCDEFGHIJ')
  const { partPath } = await uploadPartFor(localPath, '/srv/out', 'movie.bin')
  // A previous attempt got four bytes in before it died. Seeded before the
  // manager exists, so the first probe already sees it.
  const { manager, remote } = makeManager(t, { core: { files: { [partPath]: 'ABCD' } } })

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  assert.equal(plannedPart(manager, queued.id), partPath, 'the plan re-derives the same part')

  const snapshot = await settleOf(manager, queued.id)
  assert.equal(snapshot.state, 'done')
  assert.equal(snapshot.progress.transferredBytes, 10, 'the four bytes already on disk count as progress')
  assert.equal(remote.read('/srv/out/movie.bin'), 'ABCDEFGHIJ')

  assert.equal(remote.callsOf('openWriteStream')[0].request.flags, 'a', 'a resumed part is appended to')
  assert.equal(remote.callsOf('openWriteStream')[0].request.path, partPath)
  // A resumed part is verified *before* the move, so a short total can never
  // replace the target.
  const order = remote.calls.map((call) => call.method)
  assert.ok(order.indexOf('moveIntoPlace') > order.indexOf('openWriteStream'))
})

test('a stale .part at or past the expected size is dropped and re-sent from zero', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'notes.txt')
  await writeFile(localPath, 'fresh')
  const { partPath } = await uploadPartFor(localPath, '/srv/out', 'notes.txt')
  // A part that is already complete can never be trusted: the file may have
  // changed, so it is unlinked and written again.
  const { manager, remote } = makeManager(t, { core: { files: { [partPath]: 'fresh-and-more' } } })

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  const snapshot = await settleOf(manager, queued.id)
  assert.equal(snapshot.state, 'done')
  assert.equal(remote.callsOf('openWriteStream')[0].request.flags, 'w')
  assert.deepEqual(remote.callsOf('unlink').map((call) => call.request.path), [partPath])
  assert.equal(remote.read('/srv/out/notes.txt'), 'fresh')
})

// ── download ──────────────────────────────────────────────────────────────

test('a download streams into a local .part and renames it into place', async (t) => {
  const dir = await makeTempDir(t)
  const { manager, remote } = makeManager(t, { core: { files: { '/srv/out/report.bin': 'REMOTE DATA' } } })

  const queued = await manager.enqueueDownload({ hostId: HOST_ID, remotePaths: ['/srv/out/report.bin'], localDir: dir })
  const partPath = plannedPart(manager, queued.id)
  assert.equal(partPath.startsWith(join(dir, 'report.bin')), true)

  const snapshot = await settleOf(manager, queued.id)
  assert.equal(snapshot.state, 'done')
  assert.equal(snapshot.op, 'download')
  assert.equal(snapshot.progress.transferredBytes, 11)

  assert.equal(await readFile(join(dir, 'report.bin'), 'utf8'), 'REMOTE DATA')
  assert.deepEqual(await listDir(dir), ['report.bin'], 'the .part was renamed, not left behind')
  // A fresh download sends no `start` at all: the DTO keeps the legacy
  // "open from byte 0" shape instead of an explicit zero.
  assert.deepEqual(remote.callsOf('openReadStream')[0].request, { hostId: HOST_ID, path: '/srv/out/report.bin' })
})

test('a download resumes a local .part with a start offset and appends to it', async (t) => {
  const dir = await makeTempDir(t)
  const content = 'ABCDEFGHIJ'
  const { partPath } = downloadPartFor(dir, 'movie.bin', '/srv/out/movie.bin', content.length)
  await writeFile(partPath, 'ABCD')
  const { manager, remote } = makeManager(t, { core: { files: { '/srv/out/movie.bin': content } } })

  const queued = await manager.enqueueDownload({ hostId: HOST_ID, remotePaths: ['/srv/out/movie.bin'], localDir: dir })
  assert.equal(plannedPart(manager, queued.id), partPath, 'the plan re-derives the same part')

  const snapshot = await settleOf(manager, queued.id)
  assert.equal(snapshot.state, 'done')
  assert.equal(snapshot.progress.transferredBytes, 10)
  assert.equal(await readFile(join(dir, 'movie.bin'), 'utf8'), content)
  assert.deepEqual(remote.callsOf('openReadStream')[0].request, {
    hostId: HOST_ID,
    path: '/srv/out/movie.bin',
    start: 4
  })
})

test('a download of a missing remote file fails at the request with file-missing', async (t) => {
  const dir = await makeTempDir(t)
  const { manager } = makeManager(t)
  await assert.rejects(
    () => manager.enqueueDownload({ hostId: HOST_ID, remotePaths: ['/srv/out/nope.bin'], localDir: dir }),
    (error) => error.code === 'file-missing'
  )
})

// ── the exists() replacement ───────────────────────────────────────────────

test('remoteExists reads file-missing as false and rethrows every other failure', async (t) => {
  const { manager, remote } = makeManager(t)

  // "not there" -> the first candidate is free, no rename suffix is planned.
  assert.equal(await manager.remoteExists(HOST_ID, '/srv/out/a.txt'), false)

  // "there" -> true.
  remote.rows.set('/srv/out/taken.txt', Buffer.from('x'))
  assert.equal(await manager.remoteExists(HOST_ID, '/srv/out/taken.txt'), true)

  // Any other failure must stay an error: answering `false` would plan an
  // overwrite onto a path the manager could not even look at.
  const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' })
  const broken = makeCore({ statAttrs: (path) => (path === '/srv/out/locked.txt' ? denied : null) })
  const guarded = new TransferManager({ core: broken.core, log: () => {}, now: () => BASE_NOW })
  t.after(() => guarded.dispose())
  await assert.rejects(() => guarded.remoteExists(HOST_ID, '/srv/out/locked.txt'), (error) => error.code === 'EACCES')
})

test('a rename conflict plans "dsh (1).log" through the stat probe, not a host record', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'dsh.log')
  await writeFile(localPath, 'new')
  const { manager, remote } = makeManager(t, { core: { files: { '/srv/out/dsh.log': 'old' } } })

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  const snapshot = await settleOf(manager, queued.id)
  assert.equal(snapshot.state, 'done')
  assert.equal(remote.read('/srv/out/dsh (1).log'), 'new', 'the conflict took the suffixed name')
  assert.equal(remote.read('/srv/out/dsh.log'), 'old', 'the existing file is untouched')
  // Every probe went through `stat` with a hostId; there is no `exists` method.
  for (const call of remote.fileCalls()) {
    assert.equal(typeof call.request.hostId, 'string', `${call.method} must be addressed by hostId`)
    assert.equal('host' in call.request, false, `${call.method} must never receive a host record`)
  }
})

// ── the no-stream targets ─────────────────────────────────────────────────

test('a target without a stream channel fails with core\'s own file-missing wording', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'a.txt')
  await writeFile(localPath, 'x')
  const { manager } = makeManager(t, { core: { kind: 'docker' } })

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  const snapshot = await settleOf(manager, queued.id)
  assert.equal(snapshot.state, 'failed')
  assert.equal(snapshot.error.code, 'file-missing', 'core\'s code passes through the classifier untouched')
})

// ── a write that dies mid-stream ──────────────────────────────────────────

test('a write that fails mid-stream fails the task instead of killing the process', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'big.bin')
  await writeFile(localPath, 'AAAABBBBCCCC')
  const boom = Object.assign(new Error('channel died'), { code: 'ECONNRESET' })
  const { manager, remote } = makeManager(t, {
    // Fail on the *second* chunk on purpose: a first-chunk failure rejects through
    // a different Node path and would pass even on a wrapper that is missing the
    // members this case exists to pin (see the file header).
    core: { writeError: boom, failAtChunk: 2 },
    // Scripted source with three explicit chunks, so the failure really lands
    // mid-stream rather than on the only chunk a small file would produce.
    fs: {
      createReadStream: () => Readable.from([Buffer.from('AAAA'), Buffer.from('BBBB'), Buffer.from('CCCC')])
    }
  })

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  const partPath = plannedPart(manager, queued.id)
  const snapshot = await settleOf(manager, queued.id)

  // Reaching this assertion at all is half the point: the failure must arrive as
  // a rejected `pipeline()`, not as an uncaught `TypeError` that ends the process.
  assert.equal(snapshot.state, 'failed')
  assert.equal(snapshot.error.code, 'transfer-connection-lost')
  assert.equal(snapshot.error.retryable, true)
  // The first chunk landed, which is what makes this a mid-stream failure.
  assert.equal(remote.read(partPath), 'AAAA')
  // The target was never opened, and the partial `.part` is kept for a retry.
  assert.equal(remote.read('/srv/out/big.bin'), null)
  assert.deepEqual(remote.callsOf('moveIntoPlace'), [])
})

// ── cancel / retry ────────────────────────────────────────────────────────

test('cancel stops a queued task, keeps its .part and leaves the target alone', async (t) => {
  const dir = await makeTempDir(t)
  const { manager, remote } = makeManager(t, {
    core: { files: { '/srv/out/report.bin': 'REMOTE' } },
    // `global: 0` keeps the task queued, so cancel never races a running write.
    limits: { global: 0, perHost: 0 }
  })

  const queued = await manager.enqueueDownload({ hostId: HOST_ID, remotePaths: ['/srv/out/report.bin'], localDir: dir })
  const partPath = plannedPart(manager, queued.id)
  await writeFile(partPath, 'REM')

  const cancelled = manager.cancel(queued.id)
  assert.equal(cancelled.state, 'cancelled')
  assert.equal(cancelled.error.code, 'transfer-cancelled')
  assert.equal(await readFile(partPath, 'utf8'), 'REM', 'the part is kept for the retry')
  assert.equal(existsSync(join(dir, 'report.bin')), false, 'a cancelled download never creates the target')
  assert.deepEqual(remote.callsOf('openReadStream'), [], 'a cancelled task never opened the source')
})

test('retry clones only the uncommitted items and reuses the same .part', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'a.bin')
  await writeFile(localPath, 'payload')
  const { partPath } = await uploadPartFor(localPath, '/srv/out', 'a.bin')
  // The first attempt dies on the write; the retry must resume the same part.
  const { manager, remote } = makeManager(t, {
    core: { writeError: Object.assign(new Error('boom'), { code: 'ECONNRESET' }) }
  })

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  assert.equal(plannedPart(manager, queued.id), partPath)
  const failed = await settleOf(manager, queued.id)
  assert.equal(failed.state, 'failed')
  assert.equal(failed.error.code, 'transfer-connection-lost')
  assert.equal(remote.read(partPath), '', 'the failed attempt left its empty part behind')

  // Second attempt succeeds: the injected failure is healed and three bytes are
  // already on the remote, so only the missing tail crosses.
  remote.hooks.writeError = null
  remote.rows.set(partPath, Buffer.from('pay'))
  const retried = await manager.retry(queued.id)
  assert.ok(retried, 'retry returned the new snapshot')
  assert.notEqual(retried.id, queued.id)

  const second = await settleOf(manager, retried.id)
  assert.equal(second.state, 'done')
  assert.equal(second.hostId, HOST_ID, 'the clone kept the hostId, not a host record')
  assert.equal(second.progress.totalBytes, 7, 'only the uncommitted item is counted')
  assert.equal(second.progress.transferredBytes, 7)
  assert.equal(remote.read('/srv/out/a.bin'), 'payload')
  assert.equal(remote.read(partPath), null)
  // The clone addressed the same part path: nothing was re-planned.
  assert.equal(plannedPart(manager, retried.id), partPath)
  assert.equal(remote.callsOf('openWriteStream').at(-1).request.flags, 'a', 'the retry appended')
})

test('a retry of a running task answers transfer-busy instead of forking a twin', async (t) => {
  const dir = await makeTempDir(t)
  const { manager } = makeManager(t, {
    core: { files: { '/srv/out/report.bin': 'REMOTE' } },
    limits: { global: 0, perHost: 0 }
  })
  const queued = await manager.enqueueDownload({ hostId: HOST_ID, remotePaths: ['/srv/out/report.bin'], localDir: dir })
  manager.tasks.get(queued.id).state = 'running'
  await assert.rejects(() => manager.retry(queued.id), (error) => {
    assert.equal(error.code, 'transfer-busy')
    assert.match(error.hint, /等它结束/u)
    return true
  })
})

// ── dispose ───────────────────────────────────────────────────────────────

test('dispose settles live tasks, stops every watchdog and closes every stream', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'a.txt')
  await writeFile(localPath, 'x')
  // Watchdogs on, so dispose has timers to clear.
  const { manager, remote } = makeManager(t, { limits: { global: 0, perHost: 0, idleTimeoutMs: 60_000 } })

  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  const record = manager.tasks.get(queued.id)
  // Arm the watchdog by hand: `global: 0` means `runTask` never ran.
  manager.armWatchdogs(record)
  assert.ok(record.watchdog, 'a watchdog is armed before dispose')

  manager.dispose()

  assert.equal(record.watchdog, null, 'dispose clears the watchdog')
  assert.equal(record.state, 'cancelled')
  assert.equal(manager.tasks.size, 0, 'dispose clears the queue')
  assert.doesNotThrow(() => manager.dispose(), 'dispose is idempotent')
  assert.deepEqual(remote.callsOf('unlink'), [], 'a shutdown never touches the remote side')
})

test('dispose destroys the streams of a live task instead of leaving them open', async (t) => {
  const dir = await makeTempDir(t)
  const { manager } = makeManager(t, {
    core: { files: { '/srv/out/report.bin': 'REMOTE' } },
    limits: { global: 0, perHost: 0 }
  })
  const queued = await manager.enqueueDownload({ hostId: HOST_ID, remotePaths: ['/srv/out/report.bin'], localDir: dir })
  const record = manager.tasks.get(queued.id)

  // A hand-made live stream, exactly the shape `record.streams` holds.
  let destroyed = 0
  record.streams.add({ destroy() { destroyed += 1 } })
  record.state = 'running'

  manager.dispose()
  assert.equal(destroyed, 1, 'every tracked stream is destroyed')
})

// ── the frozen contract the port must keep ────────────────────────────────

test('the queue limits and part marker survive the port unchanged', () => {
  assert.deepEqual({ ...DEFAULT_TRANSFER_LIMITS }, {
    perHost: 1,
    global: 2,
    maxTasks: 64,
    totalTimeoutMs: 6 * 60 * 60 * 1000,
    idleTimeoutMs: 180 * 1000,
    terminalRetentionMs: 10 * 60 * 1000,
    rateSlots: 8,
    rateSlotMs: 1000
  })
  assert.equal(TRANSFER_PART_TAG, '.dsh-part-')
  // The resume key formula is a cross-version contract: an old `.part` on disk
  // must still be found by a new build.
  assert.equal(transferResumeKey('/a/b.txt', 3, 1700000000000), transferResumeKey('/a/b.txt', 3, 1700000000000))
  assert.notEqual(transferResumeKey('/a/b.txt', 3, 1700000000000), transferResumeKey('/a/b.txt', 4, 1700000000000))
})

test('the snapshot keeps the frozen field set the client polls', async (t) => {
  const dir = await makeTempDir(t)
  const localPath = join(dir, 'a.txt')
  await writeFile(localPath, 'x')
  const { manager } = makeManager(t)
  const queued = await manager.enqueueUpload({ hostId: HOST_ID, localPaths: [localPath], remoteDir: '/srv/out' })
  const snapshot = await settleOf(manager, queued.id)
  assert.deepEqual(Object.keys(snapshot), [
    'id',
    'op',
    'hostId',
    'state',
    'createdAt',
    'startedAt',
    'endedAt',
    'files',
    'progress',
    'error',
    'attempts'
  ])
  assert.deepEqual(Object.keys(snapshot.progress), [
    'totalBytes',
    'transferredBytes',
    'bytesPerSec',
    'etaSec',
    'filesDone',
    'filesTotal',
    'currentFile'
  ])
  assert.deepEqual(Object.keys(snapshot.error), ['code', 'message', 'hint', 'hintEn', 'retryable'])
})

// ── dependency direction (AGENTS.md §12) ───────────────────────────────────

test('the port imports only node builtins and the shared error catalog', async () => {
  const source = await readFile(new URL('../packages/files/transfer.js', import.meta.url), 'utf8')
  const specs = importSpecifiers(source)
  assert.ok(specs.length > 0, 'the port should still import its real dependencies')
  for (const spec of specs) {
    const allowed = spec.startsWith('node:') || spec.startsWith('./') || spec === '../../lib/errors.js'
    assert.ok(allowed, `packages/files/transfer.js imports a module the package does not own: ${spec}`)
  }
  // The transport seam must not come back: no feature module may reach for the
  // legacy aggregate's state, pool, SSH channel or the legacy transfer engine.
  for (const forbidden of [
    '../lib/transfer.js',
    '../../lib/transfer.js',
    '../../lib/ssh.js',
    '../../lib/ssh/helpers.js',
    '../../lib/targets.js',
    '../../lib/store.js',
    '../../lib/util.js',
    '../../lib/index.js',
    '../../lib/routes/transfer.js'
  ]) {
    assert.equal(specs.includes(forbidden), false, `packages/files/transfer.js must not import ${forbidden}`)
  }
})

test('the port builds no shell command of its own: the atomic move is core\'s', async () => {
  const source = codeOnly(await readFile(new URL('../packages/files/transfer.js', import.meta.url), 'utf8'))
  for (const legacy of ['createSshRemote', 'posixQuote', 'psQuote', 'Move-Item', 'mv -f', 'uname -s']) {
    assert.equal(source.includes(legacy), false, `the port must not keep the legacy ${legacy} seam`)
  }
  // The one `.part` guard must survive: it is what keeps `dropParts` from
  // unlinking a user's committed file.
  assert.equal(source.includes('TRANSFER_PART_RE.test(partPath)'), true)
})
