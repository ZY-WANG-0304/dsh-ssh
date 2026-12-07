// 0.6.0 (W4a B-01/B-04): TransferManager core.
//
// `lib/transfer.js` is the whole transfer engine: planning (stat + conflict
// resolution), the queue gates, the two streaming directions with their
// `.part`-then-commit protocol, progress/ETA, the byte watchdog and the frozen
// snapshot the client polls. This file pins that engine through the seams the
// plugin injects — a fake SFTP-shaped `remote`, a fake clock, real temp
// directories for the local side — so no test opens a socket or touches a real
// machine. The resume path itself (deterministic `.part` names, offsets, sweep
// cleanup) is pinned in `0.6.0-transfer-resume.test.mjs`.
//
// The cases, in the order the engine meets them:
//   * enqueue validation (bad arguments fail at the request, not mid-queue);
//   * upload success (write `.part` → atomic move → size check → no residue);
//   * upload rollback (a failed write never replaces the target and keeps the
//     `.part` for the next attempt);
//   * download success and the three conflict strategies;
//   * cancel (queued and running): no target, the `.part` kept until `sweep()`;
//   * progress/ETA (bytes through the pipe, the rate ring on the fake clock);
//   * the frozen snapshot field set;
//   * the per-host / global / maxTasks gates;
//   * terminal retention (`sweep`) and the idle-byte watchdog;
//   * `classifyTransferError`'s pure mapping;
//   * `createSshRemote`'s SFTP/exec seam (stat, close, move quoting, caching).
import assert from 'node:assert/strict'
import { createReadStream as nodeCreateReadStream } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import test from 'node:test'

import { ERROR_CATALOG } from '../lib/errors.js'
import {
  DEFAULT_TRANSFER_LIMITS,
  TRANSFER_CONFLICTS,
  TRANSFER_OPS,
  TRANSFER_PART_RE,
  TRANSFER_PART_TAG,
  TRANSFER_STATES,
  TransferManager,
  baseNameOf,
  classifyTransferError,
  createSshRemote,
  isMissingError,
  joinRemotePath,
  suffixedName
} from '../lib/transfer.js'

// ── shared fixtures ───────────────────────────────────────────────────────

// A fixed clock makes every rate/ETA number an exact, readable expectation
// instead of a range. The `.part` suffix is no longer random: it is a digest of
// the source identity + expected size (+ mtime), so the tests read the planned
// part path off the record (`manager.tasks.get(id).items[0].partPath`) instead
// of hard-coding a suffix. The formula itself is pinned in the resume test.
const BASE_NOW = Date.UTC(2026, 0, 1, 12, 0, 0)

// The snapshot shape is a client contract (W4b polls it); these lists are the
// contract, not an incidental observation, so they are spelled out here.
const SNAPSHOT_FIELDS = [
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
]
const FILES_FIELDS = ['total', 'done']
const PROGRESS_FIELDS = [
  'totalBytes',
  'transferredBytes',
  'bytesPerSec',
  'etaSec',
  'filesDone',
  'filesTotal',
  'currentFile'
]
const ERROR_FIELDS = ['code', 'message', 'hint', 'hintEn', 'retryable']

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
  const dir = await mkdtemp(join(tmpdir(), 'dsh-transfer-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function makeManager(t, options = {}) {
  const manager = new TransferManager({ log: () => {}, ...options })
  t.after(() => manager.dispose())
  return manager
}

/** The `.part` path the plan chose for one item (already known at enqueue). */
function plannedPart(manager, id, index = 0) {
  return manager.tasks.get(id).items[index].partPath
}

/** Resolve with the final snapshot once the task settles (done/failed/cancelled). */
async function settleOf(manager, id) {
  const snapshot = await manager.whenSettled(id)
  assert.ok(snapshot, `task ${id} settled with a snapshot`)
  return snapshot
}

/** A bounded poll for async cleanup that happens after `settle()` resolves. */
async function waitFor(predicate, { label = 'condition', timeoutMs = 2000, stepMs = 5 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, stepMs))
  }
}

function missingError(path) {
  return Object.assign(new Error(`no such file or directory: ${path}`), { code: 2 })
}

function stalledReader(firstChunk) {
  let sent = false
  return new Readable({
    read() {
      if (sent) return
      sent = true
      if (firstChunk) this.push(firstChunk)
    }
  })
}

function idleReader() {
  return new Readable({ read() {} })
}

function bufferReader(content) {
  let sent = false
  return new Readable({
    read() {
      if (sent) return
      sent = true
      this.push(content)
      this.push(null)
    }
  })
}

/**
 * An in-memory SFTP-shaped remote: target paths are Map keys, so a test can
 * assert both "the target now holds exactly these bytes" and "no `.part`
 * survived". `options.statAttrs` lets a case lie about an attribute (size
 * mismatch, remote is a directory); `options.writeError` makes the sink fail.
 */
function memoryRemote(options = {}) {
  const files = new Map()
  for (const [path, content] of Object.entries(options.files || {})) {
    files.set(path, Buffer.from(content))
  }
  const calls = []
  const record = (...entry) => calls.push(entry)
  const statAttrs = options.statAttrs
  return {
    files,
    calls,
    callsOf(name) {
      return calls.filter(([call]) => call === name)
    },
    async stat(host, remotePath) {
      record('stat', remotePath)
      if (typeof statAttrs === 'function') {
        const attrs = statAttrs(remotePath)
        if (attrs instanceof Error) throw attrs
        if (attrs) return attrs
      }
      const content = files.get(remotePath)
      if (content === undefined) throw missingError(remotePath)
      return { size: content.length, dir: false, mode: 0o644 }
    },
    async exists(host, remotePath) {
      record('exists', remotePath)
      return files.has(remotePath)
    },
    async openRead(host, remotePath) {
      record('openRead', remotePath)
      const content = files.get(remotePath)
      if (content === undefined) throw missingError(remotePath)
      const stream = bufferReader(content)
      return {
        stream,
        close() {
          stream.destroy()
        }
      }
    },
    async openWrite(host, remotePath) {
      record('openWrite', remotePath)
      // Register the `.part` at open time so a cancel can prove it was cleaned.
      files.set(remotePath, Buffer.alloc(0))
      const chunks = []
      let stream = null
      stream = new Writable({
        write(chunk, _encoding, callback) {
          if (options.writeError) {
            callback(options.writeError)
            return
          }
          chunks.push(Buffer.from(chunk))
          callback()
        },
        final(callback) {
          files.set(remotePath, Buffer.concat(chunks))
          callback()
        }
      })
      return {
        stream,
        close() {
          stream.destroy()
        }
      }
    },
    async moveIntoPlace(host, from, to) {
      record('moveIntoPlace', from, to)
      const content = files.get(from)
      if (content === undefined) throw new Error(`mv: cannot stat '${from}'`)
      files.delete(from)
      files.set(to, content)
    },
    async unlink(host, remotePath) {
      record('unlink', remotePath)
      files.delete(remotePath)
    },
    async platform() {
      return options.platform || 'posix'
    }
  }
}

/** A fake ssh2 client/sftp pair, for the real `createSshRemote` seam. */
function fakeSftp(handlers = {}) {
  const sftp = {
    ended: 0,
    statCalls: [],
    unlinkCalls: [],
    writeCalls: [],
    stat(path, callback) {
      sftp.statCalls.push(path)
      const result = handlers.stat?.(path)
      if (result instanceof Error) {
        callback(result)
        return
      }
      callback(null, result || { size: 0, mode: 0o644, isDirectory: () => false })
    },
    unlink(path, callback) {
      sftp.unlinkCalls.push(path)
      const result = handlers.unlink?.(path)
      if (result instanceof Error) {
        callback(result)
        return
      }
      callback(null)
    },
    createWriteStream(path, options) {
      sftp.writeCalls.push({ path, options })
      return handlers.writeStream?.(path, options) || new Writable({ write(_chunk, _encoding, cb) { cb() } })
    },
    createReadStream(path) {
      return handlers.readStream?.(path) || bufferReader(Buffer.from('x'))
    },
    end() {
      sftp.ended += 1
    }
  }
  return sftp
}

function fakeSsh(sftp, { clientError } = {}) {
  const hosts = []
  return {
    hosts,
    async client(host) {
      hosts.push(host)
      if (clientError) throw clientError
      return {
        sftp(callback) {
          callback(null, sftp)
        }
      }
    }
  }
}

function fakeTargets(handler) {
  const calls = []
  return {
    calls,
    async exec(host, command, options) {
      calls.push({ host, command, options })
      return handler ? handler(command, calls.length) : { code: 0, stdout: '' }
    }
  }
}

// ── enqueue validation ────────────────────────────────────────────────────

test('enqueueUpload rejects bad arguments at the request, not mid-queue', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'report.txt')
  await writeFile(sourcePath, 'report')
  const remote = memoryRemote()
  const manager = makeManager(t, { remote })

  const cases = [
    ['no local paths', { host: { id: 'h1' }, localPaths: [], remoteDir: '/srv/out' }],
    ['a blank remote dir', { host: { id: 'h1' }, localPaths: [sourcePath], remoteDir: '   ' }],
    ['a source that does not exist', { host: { id: 'h1' }, localPaths: [join(dir, 'nope.txt')], remoteDir: '/srv/out' }],
    // A directory has no byte stream to upload; the same "pick a file" code.
    ['a source that is a directory', { host: { id: 'h1' }, localPaths: [dir], remoteDir: '/srv/out' }]
  ]
  for (const [label, args] of cases) {
    await assert.rejects(
      manager.enqueueUpload(args),
      (error) => error.code === 'transfer-source-missing',
      label
    )
  }

  // Nothing was planned, queued or started: a bad request leaves no trace.
  assert.deepEqual(manager.list(), [])
  assert.deepEqual(remote.callsOf('openWrite'), [])
})

test('enqueueDownload rejects bad arguments at the request', async (t) => {
  const dir = await makeTempDir(t)
  const remote = memoryRemote({
    files: { '/srv/out/report.txt': 'payload' },
    statAttrs: (path) =>
      path === '/srv/out/folder' ? { size: 0, dir: true, mode: 0o755 } : undefined
  })
  const manager = makeManager(t, { remote })

  const cases = [
    ['no remote paths', { host: { id: 'h1' }, remotePaths: [], localDir: join(dir, 'in') }],
    ['a blank local dir', { host: { id: 'h1' }, remotePaths: ['/srv/out/report.txt'], localDir: '   ' }],
    ['a remote source that does not exist', { host: { id: 'h1' }, remotePaths: ['/srv/out/nope.txt'], localDir: join(dir, 'in') }],
    ['a remote source that is a directory', { host: { id: 'h1' }, remotePaths: ['/srv/out/folder'], localDir: join(dir, 'in') }]
  ]
  for (const [label, args] of cases) {
    await assert.rejects(manager.enqueueDownload(args), (error) => error.code === 'file-missing', label)
  }

  assert.deepEqual(manager.list(), [])
  assert.deepEqual(remote.callsOf('openRead'), [])
})

// ── upload commit protocol ────────────────────────────────────────────────

test('upload writes a .part first, then commits it and leaves no residue', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'report.txt')
  const content = Buffer.from('hello transfer 0.6.0')
  await writeFile(sourcePath, content)
  const remote = memoryRemote()
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  const partPath = plannedPart(manager, created.id)
  assert.match(partPath, TRANSFER_PART_RE)
  assert.match(partPath, /^\/srv\/out\/report\.txt\.dsh-part-[0-9a-f]{8}$/u)

  const final = await settleOf(manager, created.id)
  assert.equal(final.state, 'done')
  assert.match(final.id, /^transfer-/u)
  assert.deepEqual(Object.keys(final), SNAPSHOT_FIELDS)
  assert.equal(final.error.code, '')
  assert.deepEqual(final.files, { total: 1, done: 1 })
  assert.equal(final.progress.totalBytes, content.length)
  assert.equal(final.progress.transferredBytes, content.length)
  assert.equal(final.attempts, 1)
  assert.notEqual(final.startedAt, null)
  assert.notEqual(final.endedAt, null)

  // The target holds the whole file and the `.part` name is gone.
  assert.equal(remote.files.get('/srv/out/report.txt').toString(), content.toString())
  assert.deepEqual(
    [...remote.files.keys()].filter((path) => path.includes(TRANSFER_PART_TAG)),
    []
  )

  // Ordering: bytes to the `.part`, then the move, then the size check on the
  // committed target. The three steps are the safety story of the upload.
  const openIndex = remote.calls.findIndex(([call, path]) => call === 'openWrite' && path === partPath)
  const moveIndex = remote.calls.findIndex(([call]) => call === 'moveIntoPlace')
  const statIndex = remote.calls.findIndex(
    ([call, path]) => call === 'stat' && path === '/srv/out/report.txt'
  )
  assert.ok(openIndex >= 0, 'opened the .part path')
  assert.ok(moveIndex > openIndex, 'the atomic move happened after the bytes')
  assert.ok(statIndex > moveIndex, 'the size check ran on the committed target')
  assert.deepEqual(remote.calls[moveIndex], ['moveIntoPlace', partPath, '/srv/out/report.txt'])
  assert.deepEqual(remote.callsOf('unlink'), [], 'a committed upload has nothing to clean up')
})

test('a failed upload write keeps the old target and its .part for the next attempt', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'report.txt')
  await writeFile(sourcePath, 'new payload')
  const writeError = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
  const remote = memoryRemote({
    files: { '/srv/out/report.txt': 'SENTINEL' },
    writeError
  })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out',
    conflict: 'overwrite'
  })
  const partPath = plannedPart(manager, created.id)
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'failed')
  assert.equal(final.error.code, 'transfer-remote-disk-full')
  assert.equal(final.error.retryable, true)
  assert.equal(final.error.message, '远端磁盘空间不足')
  assert.ok(final.error.hint.length > 0, 'the catalog hint is carried on the snapshot')
  // A classified failure must never echo a local absolute path (spec S.8).
  assert.ok(!JSON.stringify(final.error).includes(dir), 'no local path in the failure body')

  // The whole point: the sentinel was never replaced by a partial file.
  assert.equal(remote.files.get('/srv/out/report.txt').toString(), 'SENTINEL')
  // 0.6.0 W4c: the failed attempt must NOT delete the `.part`. It is the only
  // resumable state the next attempt has, and `sweep()` is what removes it.
  assert.equal(remote.files.has(partPath), true, 'the failed .part is kept for a retry')
  assert.deepEqual(remote.callsOf('unlink'), [], 'a failure does not delete the .part')
  assert.deepEqual(remote.callsOf('moveIntoPlace'), [], 'a failed write never commits')
})

test('an upload whose committed size does not match fails with transfer-verify-failed', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'report.txt')
  await writeFile(sourcePath, 'exact bytes')
  const remote = memoryRemote({
    statAttrs: (path) =>
      path === '/srv/out/report.txt' ? { size: 999, dir: false, mode: 0o644 } : undefined
  })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'failed')
  assert.equal(final.error.code, 'transfer-verify-failed')
  assert.equal(final.error.retryable, false)
  // Current implementation verifies *after* the atomic move (see report): the
  // target already holds the new bytes when the size check fails.
  assert.equal(remote.files.get('/srv/out/report.txt').toString(), 'exact bytes')
})

// ── download commit protocol + conflicts ──────────────────────────────────

test('download streams into a local .part, verifies, then renames it into place', async (t) => {
  const localDir = await makeTempDir(t)
  const content = 'downloaded bytes'
  const remote = memoryRemote({ files: { '/srv/out/report.txt': content } })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueDownload({
    host: { id: 'h1' },
    remotePaths: ['/srv/out/report.txt'],
    localDir
  })
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'done')
  assert.deepEqual(Object.keys(final), SNAPSHOT_FIELDS)
  assert.deepEqual(final.files, { total: 1, done: 1 })
  assert.equal(final.progress.totalBytes, Buffer.byteLength(content))
  assert.equal(final.progress.transferredBytes, Buffer.byteLength(content))
  assert.equal(await readFile(join(localDir, 'report.txt'), 'utf8'), content)
  // `.part` is renamed, never left next to the target.
  assert.deepEqual(await readdir(localDir), ['report.txt'])
})

test('download conflict rename picks "name (1).ext" and leaves the original alone', async (t) => {
  const localDir = await makeTempDir(t)
  await writeFile(join(localDir, 'report.txt'), 'OLD')
  const remote = memoryRemote({ files: { '/srv/out/report.txt': 'NEW' } })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueDownload({
    host: { id: 'h1' },
    remotePaths: ['/srv/out/report.txt'],
    localDir,
    conflict: 'rename'
  })
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'done')
  assert.equal(await readFile(join(localDir, 'report.txt'), 'utf8'), 'OLD')
  assert.equal(await readFile(join(localDir, 'report (1).txt'), 'utf8'), 'NEW')
  assert.deepEqual((await readdir(localDir)).sort(), ['report (1).txt', 'report.txt'])
})

test('upload conflict rename writes the .part beside the suffixed target', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'report.txt')
  const content = 'uploaded payload'
  await writeFile(sourcePath, content)
  // The target already exists on the remote: `rename` must resolve to
  // `report (1).txt` and the `.part` has to sit in `/srv/out`, next to it.
  const remote = memoryRemote({ files: { '/srv/out/report.txt': 'REMOTE OLD' } })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out',
    conflict: 'rename'
  })
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'done')
  assert.equal(final.error.code, '')
  // The `.part` path is derived from the plan's directory, not from slicing
  // `targetPath` with `name.length` (which produced `/srv/out/rep/...`).
  const partPath = plannedPart(manager, created.id)
  assert.match(partPath, /^\/srv\/out\/report \(1\)\.txt\.dsh-part-[0-9a-f]{8}$/u)
  assert.ok(remote.calls.some(([call, path]) => call === 'openWrite' && path === partPath), 'wrote the planned .part')
  assert.deepEqual(remote.callsOf('moveIntoPlace'), [
    ['moveIntoPlace', partPath, '/srv/out/report (1).txt']
  ])
  assert.equal(remote.files.get('/srv/out/report.txt').toString(), 'REMOTE OLD')
  assert.equal(remote.files.get('/srv/out/report (1).txt').toString(), content)
  assert.deepEqual(
    [...remote.files.keys()].filter((path) => path.includes(TRANSFER_PART_TAG)),
    []
  )
})

test('a target directory that does not exist fails with a coded transfer error', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'report.txt')
  await writeFile(sourcePath, 'payload')
  // The remote refuses the `.part` write with ENOENT: the snapshot must carry
  // a `transfer-*` code with a hint, never the raw `ENOENT` (which has none).
  const remote = memoryRemote({ writeError: missingError('/srv/missing/report.txt.dsh-part-abcd') })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/missing'
  })
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'failed')
  assert.equal(final.error.code, 'transfer-permission-denied')
  assert.equal(final.error.retryable, false)
  assert.ok(final.error.hint.length > 0)
  assert.ok(!final.error.message.includes('/srv/missing'), 'the raw fs text does not leak as the message')
})

test('download conflict overwrite replaces the existing file', async (t) => {
  const localDir = await makeTempDir(t)
  await writeFile(join(localDir, 'report.txt'), 'OLD')
  const remote = memoryRemote({ files: { '/srv/out/report.txt': 'NEW' } })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueDownload({
    host: { id: 'h1' },
    remotePaths: ['/srv/out/report.txt'],
    localDir,
    conflict: 'overwrite'
  })
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'done')
  assert.equal(await readFile(join(localDir, 'report.txt'), 'utf8'), 'NEW')
  assert.deepEqual(await readdir(localDir), ['report.txt'])
})

test('download conflict skip settles done without touching disk or the remote', async (t) => {
  const localDir = await makeTempDir(t)
  await writeFile(join(localDir, 'report.txt'), 'KEEP')
  const remote = memoryRemote({ files: { '/srv/out/report.txt': 'NEW REMOTE' } })
  const manager = makeManager(t, { remote })

  const created = await manager.enqueueDownload({
    host: { id: 'h1' },
    remotePaths: ['/srv/out/report.txt'],
    localDir,
    conflict: 'skip'
  })
  const final = await settleOf(manager, created.id)

  assert.equal(final.state, 'done')
  assert.deepEqual(final.files, { total: 1, done: 1 })
  // Skipped bytes count as transferred so the panel's progress is not stuck
  // half done on a queue that finished.
  assert.equal(final.progress.transferredBytes, Buffer.byteLength('NEW REMOTE'))
  assert.equal(await readFile(join(localDir, 'report.txt'), 'utf8'), 'KEEP')
  assert.deepEqual(remote.callsOf('openRead'), [], 'a skipped file is never opened')
  assert.deepEqual(await readdir(localDir), ['report.txt'])
})

// ── cancel ────────────────────────────────────────────────────────────────

test('cancel stops a running upload: no target, the .part is kept until sweep', { timeout: 8000 }, async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'slow.bin')
  await writeFile(sourcePath, 'some bytes to stall on')
  const clock = makeClock()
  const remote = memoryRemote()
  const manager = makeManager(t, {
    remote,
    now: clock.now,
    limits: { terminalRetentionMs: 1000 },
    fs: { createReadStream: () => stalledReader(Buffer.from('stalled')) }
  })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  const partPath = plannedPart(manager, created.id)
  await waitFor(() => remote.files.has(partPath), { label: 'the .part to be opened' })

  const cancelled = manager.cancel(created.id)
  assert.equal(cancelled.state, 'cancelled')
  assert.equal(cancelled.error.code, 'transfer-cancelled')
  assert.equal(cancelled.error.retryable, false)

  const final = await settleOf(manager, created.id)
  assert.equal(final.state, 'cancelled')
  // 0.6.0 W4c: a cancel no longer deletes the `.part`. Those bytes are exactly
  // what a retry of the same source resumes from; `sweep()` owns the cleanup.
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(remote.files.has(partPath), true, 'the cancelled .part is kept for a retry')
  assert.equal(remote.files.has('/srv/out/slow.bin'), false, 'the target was never created')
  assert.deepEqual(remote.callsOf('unlink'), [], 'a cancel does not delete the .part')

  // Cancelling a terminal task is a no-op that returns the settled snapshot.
  const again = manager.cancel(created.id)
  assert.equal(again.state, 'cancelled')

  // Once the terminal record expires, the sweep removes its `.part`.
  clock.advance(1000)
  assert.equal(manager.snapshot(created.id), null)
  await waitFor(() => !remote.files.has(partPath), { label: 'the sweep .part cleanup' })
  assert.deepEqual(remote.callsOf('unlink').map(([, path]) => path), [partPath])
  assert.equal(manager.cancel('transfer-missing'), null)
})

test('cancel settles a queued task without ever opening its target', async (t) => {
  const dir = await makeTempDir(t)
  const firstPath = join(dir, 'first.bin')
  const secondPath = join(dir, 'second.bin')
  await writeFile(firstPath, 'first')
  await writeFile(secondPath, 'second')
  const remote = memoryRemote()
  const manager = makeManager(t, {
    remote,
    limits: { perHost: 1, global: 2 },
    fs: {
      createReadStream: (path) =>
        path === firstPath ? stalledReader(Buffer.from('x')) : nodeCreateReadStream(path)
    }
  })

  const first = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [firstPath],
    remoteDir: '/srv/out'
  })
  assert.equal(first.state, 'running')
  const queued = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [secondPath],
    remoteDir: '/srv/out'
  })
  assert.equal(queued.state, 'queued')

  const cancelled = manager.cancel(queued.id)
  assert.equal(cancelled.state, 'cancelled')
  assert.equal(cancelled.error.code, 'transfer-cancelled')
  assert.equal(remote.files.has('/srv/out/second.bin'), false)
  assert.ok(
    !remote.calls.some(([call, path]) => call === 'openWrite' && path.includes('second.bin')),
    'a cancelled queued task never opened a .part'
  )
  // The running task is untouched and still owns the host slot.
  assert.equal(manager.snapshot(first.id).state, 'running')
})

// ── progress + rate/ETA ───────────────────────────────────────────────────

test('progress advances with the pipe and reports filesDone/currentFile', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'paced.bin')
  const chunks = [Buffer.alloc(100, 'a'), Buffer.alloc(100, 'b'), Buffer.alloc(100, 'c')]
  await writeFile(sourcePath, Buffer.concat(chunks))
  const clock = makeClock()
  const snapshots = []
  // A source that advances the fake clock between chunks: the counter then
  // sees three different rate slots instead of one.
  let index = 0
  const pacedReader = () =>
    new Readable({
      highWaterMark: 1,
      read() {
        if (index >= chunks.length) {
          this.push(null)
          return
        }
        const chunk = chunks[index]
        index += 1
        clock.advance(1000)
        this.push(chunk)
      }
    })
  const remote = memoryRemote()
  const manager = makeManager(t, {
    remote,
    now: clock.now,
    fs: { createReadStream: pacedReader },
    onProgress: (snapshot) => snapshots.push(snapshot)
  })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  const final = await settleOf(manager, created.id)
  assert.equal(final.state, 'done')
  assert.equal(final.progress.transferredBytes, 300)
  assert.equal(final.progress.totalBytes, 300)

  // Byte progress is monotonic and every running snapshot names the file.
  assert.deepEqual(
    snapshots.slice(0, 3).map((snapshot) => snapshot.progress.transferredBytes),
    [100, 200, 300]
  )
  for (const snapshot of snapshots.slice(0, 3)) {
    assert.equal(snapshot.progress.currentFile, 'paced.bin')
    assert.equal(snapshot.progress.filesTotal, 1)
    assert.ok(snapshot.progress.bytesPerSec > 0, 'the rate is measured, not zero')
  }
  // ETA starts positive while bytes remain and reaches zero at the end.
  const first = snapshots[0].progress
  assert.ok(first.etaSec > 0)
  assert.equal(snapshots[2].progress.etaSec, 0)
  // Once the item completes, filesDone catches up before the task settles.
  const completed = snapshots.filter((snapshot) => snapshot.progress.filesDone === 1)
  assert.ok(completed.length > 0)
  assert.equal(completed.at(-1).progress.transferredBytes, 300)
})

test('the rate ring and ETA use the injected clock (sliding window)', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'rate.bin')
  await writeFile(sourcePath, Buffer.alloc(1000))
  const clock = makeClock()
  // `global: 0` keeps the task queued, so the ring can be fed by hand — this is
  // the white-box test of noteBytes/bytesPerSec/etaSec, not of the pipe.
  const manager = makeManager(t, { remote: memoryRemote(), now: clock.now, limits: { global: 0 } })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  const record = manager.tasks.get(created.id)
  assert.ok(record, 'the queued record is inspectable')
  assert.equal(manager.snapshot(created.id).state, 'queued')
  assert.equal(manager.bytesPerSec(record), 0)
  assert.equal(manager.etaSec(record), null)

  // t0: 500 B in the first slot.
  record.progress.transferredBytes = 500
  manager.noteBytes(record, 500)
  assert.equal(manager.bytesPerSec(record), 500)
  assert.equal(manager.etaSec(record), 1)

  // t0+1s: 250 B in the second slot; the window averages over 2 slots.
  clock.advance(1000)
  record.progress.transferredBytes = 750
  manager.noteBytes(record, 250)
  assert.equal(manager.bytesPerSec(record), 375)
  assert.equal(manager.etaSec(record), 1)

  // t0+2s: the third slot averages to 1000 / 3 slots.
  clock.advance(1000)
  record.progress.transferredBytes = 1000
  manager.noteBytes(record, 250)
  assert.equal(manager.bytesPerSec(record), 333)
  assert.equal(manager.etaSec(record), 0)
  // The polled snapshot reports the same numbers.
  assert.equal(manager.snapshot(created.id).progress.bytesPerSec, 333)
  assert.equal(manager.snapshot(created.id).progress.etaSec, 0)

  // After 8 idle seconds every bucket has slid out of the window: 0 rate and
  // an unknown ETA rather than a stale number.
  clock.advance(8000)
  assert.equal(manager.bytesPerSec(record), 0)
  assert.equal(manager.etaSec(record), null)
})

// ── frozen snapshot shape ─────────────────────────────────────────────────

test('the snapshot field set is frozen', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'shape.txt')
  await writeFile(sourcePath, 'shape')
  const manager = makeManager(t, { remote: memoryRemote(), limits: { global: 0 } })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  const snapshot = manager.snapshot(created.id)
  assert.deepEqual(Object.keys(snapshot), SNAPSHOT_FIELDS)
  assert.deepEqual(Object.keys(snapshot.files), FILES_FIELDS)
  assert.deepEqual(Object.keys(snapshot.progress), PROGRESS_FIELDS)
  assert.deepEqual(Object.keys(snapshot.error), ERROR_FIELDS)
  // A queued snapshot spells out "not started yet" instead of omitting fields.
  assert.equal(snapshot.state, 'queued')
  assert.equal(snapshot.startedAt, null)
  assert.equal(snapshot.endedAt, null)
  assert.equal(snapshot.attempts, 0)
  assert.equal(snapshot.error.code, '')
  assert.equal(manager.snapshot('transfer-missing'), null)
})

test('the exported vocabularies and queue limits keep their frozen shape', () => {
  assert.deepEqual(TRANSFER_STATES, ['queued', 'running', 'done', 'failed', 'cancelled'])
  assert.deepEqual(TRANSFER_OPS, ['upload', 'download'])
  assert.deepEqual(TRANSFER_CONFLICTS, ['rename', 'overwrite', 'skip'])
  assert.equal(Object.isFrozen(TRANSFER_STATES), true)
  assert.equal(Object.isFrozen(TRANSFER_OPS), true)
  assert.equal(Object.isFrozen(TRANSFER_CONFLICTS), true)
  assert.equal(Object.isFrozen(DEFAULT_TRANSFER_LIMITS), true)
  assert.equal(DEFAULT_TRANSFER_LIMITS.perHost, 1)
  assert.equal(DEFAULT_TRANSFER_LIMITS.global, 2)
  assert.equal(DEFAULT_TRANSFER_LIMITS.maxTasks, 64)
  assert.ok(DEFAULT_TRANSFER_LIMITS.idleTimeoutMs > 0)
  assert.equal(TRANSFER_PART_TAG, '.dsh-part-')
  assert.equal(TRANSFER_PART_RE.test('report.txt.dsh-part-abcd1234'), true)
  assert.equal(TRANSFER_PART_RE.test('report.txt'), false)
})

test('the path helpers keep remote and local spellings apart', () => {
  assert.equal(baseNameOf('/srv/out/report.txt'), 'report.txt')
  assert.equal(baseNameOf('C:\\Users\\me\\report.txt'), 'report.txt')
  assert.equal(joinRemotePath('/srv/out/', 'report.txt'), '/srv/out/report.txt')
  assert.equal(joinRemotePath('  ', 'report.txt'), 'report.txt')
  assert.equal(suffixedName('report.txt', 2), 'report (2).txt')
  assert.equal(suffixedName('report', 2), 'report (2)')
  assert.equal(isMissingError({ code: 'ENOENT' }), true)
  assert.equal(isMissingError({ code: 2 }), true)
  assert.equal(isMissingError(new Error('Permission denied')), false)
})

// ── queue gates ───────────────────────────────────────────────────────────

test('the gates hold one running task per host and the global ceiling', async (t) => {
  const dir = await makeTempDir(t)
  const paths = {}
  for (const name of ['a', 'b', 'c', 'd']) {
    paths[name] = join(dir, `${name}.bin`)
    await writeFile(paths[name], name)
  }
  const manager = makeManager(t, {
    remote: memoryRemote(),
    limits: { perHost: 1, global: 2 },
    fs: { createReadStream: () => stalledReader(Buffer.from('x')) }
  })

  const a = await manager.enqueueUpload({ host: { id: 'h1' }, localPaths: [paths.a], remoteDir: '/srv/out' })
  assert.equal(a.state, 'running')
  // Same host: queues even though the global slot is free.
  const b = await manager.enqueueUpload({ host: { id: 'h1' }, localPaths: [paths.b], remoteDir: '/srv/out' })
  assert.equal(b.state, 'queued')
  // Different host: takes the second global slot.
  const c = await manager.enqueueUpload({ host: { id: 'h2' }, localPaths: [paths.c], remoteDir: '/srv/out' })
  assert.equal(c.state, 'running')
  // Third host: global ceiling reached, so it queues too.
  const d = await manager.enqueueUpload({ host: { id: 'h3' }, localPaths: [paths.d], remoteDir: '/srv/out' })
  assert.equal(d.state, 'queued')

  // Freeing h1 promotes the per-host waiter, not the later global waiter.
  manager.cancel(a.id)
  assert.equal(manager.snapshot(b.id).state, 'running')
  assert.equal(manager.snapshot(d.id).state, 'queued')
})

test('a global ceiling of one queues even a different host', async (t) => {
  const dir = await makeTempDir(t)
  const firstPath = join(dir, 'g1.bin')
  const secondPath = join(dir, 'g2.bin')
  await writeFile(firstPath, 'g1')
  await writeFile(secondPath, 'g2')
  const manager = makeManager(t, {
    remote: memoryRemote(),
    limits: { perHost: 5, global: 1 },
    fs: { createReadStream: () => stalledReader(Buffer.from('x')) }
  })

  const first = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [firstPath],
    remoteDir: '/srv/out'
  })
  const second = await manager.enqueueUpload({
    host: { id: 'h2' },
    localPaths: [secondPath],
    remoteDir: '/srv/out'
  })
  assert.equal(first.state, 'running')
  assert.equal(second.state, 'queued')

  manager.cancel(first.id)
  assert.equal(manager.snapshot(second.id).state, 'running')
})

test('maxTasks answers transfer-busy instead of growing the queue', async (t) => {
  const dir = await makeTempDir(t)
  const firstPath = join(dir, 'full.bin')
  const secondPath = join(dir, 'extra.bin')
  await writeFile(firstPath, 'full')
  await writeFile(secondPath, 'extra')
  const manager = makeManager(t, {
    remote: memoryRemote(),
    limits: { maxTasks: 1 },
    fs: { createReadStream: () => stalledReader(Buffer.from('x')) }
  })

  const first = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [firstPath],
    remoteDir: '/srv/out'
  })
  assert.equal(first.state, 'running')

  await assert.rejects(
    manager.enqueueUpload({ host: { id: 'h2' }, localPaths: [secondPath], remoteDir: '/srv/out' }),
    (error) => error.code === 'transfer-busy'
  )
  // Backpressure is retryable; the catalog says so and the panel shows it.
  assert.equal(ERROR_CATALOG['transfer-busy'].retryable, true)
  assert.equal(manager.list().length, 1)
})

// ── retention + watchdog ──────────────────────────────────────────────────

test('sweep drops terminal records only after their retention window', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'retained.txt')
  await writeFile(sourcePath, 'retained')
  const clock = makeClock()
  const manager = makeManager(t, {
    remote: memoryRemote(),
    now: clock.now,
    limits: { terminalRetentionMs: 1 }
  })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  const final = await settleOf(manager, created.id)
  assert.equal(final.state, 'done')
  // Still inside the retention window: the poller can read a terminal task.
  assert.notEqual(manager.snapshot(created.id), null)

  clock.advance(2)
  assert.equal(manager.snapshot(created.id), null)
  assert.deepEqual(manager.list(), [])
})

test('a queued task is never swept by the terminal retention', async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'waiting.txt')
  await writeFile(sourcePath, 'waiting')
  const clock = makeClock()
  const manager = makeManager(t, {
    remote: memoryRemote(),
    now: clock.now,
    limits: { terminalRetentionMs: 1, global: 0 }
  })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  assert.equal(created.state, 'queued')
  clock.advance(1000)
  assert.equal(manager.snapshot(created.id).state, 'queued')
  assert.equal(manager.snapshot(created.id).startedAt, null)
})

test('a transfer that sends no bytes is failed by the idle watchdog', { timeout: 8000 }, async (t) => {
  const dir = await makeTempDir(t)
  const sourcePath = join(dir, 'idle.bin')
  await writeFile(sourcePath, 'bytes that never flow')
  const clock = makeClock()
  const remote = memoryRemote()
  const manager = makeManager(t, {
    remote,
    now: clock.now,
    limits: { idleTimeoutMs: 5, totalTimeoutMs: 0 },
    fs: { createReadStream: () => idleReader() }
  })

  const created = await manager.enqueueUpload({
    host: { id: 'h1' },
    localPaths: [sourcePath],
    remoteDir: '/srv/out'
  })
  assert.equal(created.state, 'running')
  assert.equal(manager.snapshot(created.id).progress.transferredBytes, 0)

  // Zero bytes arrive while the clock moves past idleTimeoutMs: the watchdog
  // fails the task with the transport code, not a generic timeout.
  clock.advance(10)
  const final = await settleOf(manager, created.id)
  assert.equal(final.state, 'failed')
  assert.equal(final.error.code, 'transfer-connection-lost')
  assert.equal(final.error.retryable, true)
  assert.ok(final.error.hint.length > 0)
  assert.equal(remote.files.has('/srv/out/idle.bin'), false, 'the target was never created')
  // 0.6.0 W4c: the watchdog failure keeps the (empty) `.part` for a retry; only
  // the sweep deletes it.
  const partPath = plannedPart(manager, created.id)
  assert.equal(remote.files.has(partPath), true, 'the failed .part survives the watchdog')
  assert.equal(manager.snapshot(created.id).state, 'failed')
})

// ── classifyTransferError (pure) ──────────────────────────────────────────

test('classifyTransferError maps the raw failures onto the transfer family', () => {
  const classify = (error, side) => classifyTransferError(error, side)

  // Disk full: the side decides whose disk the hint names.
  const diskFull = { code: 'ENOSPC', message: 'no space left on device' }
  assert.equal(classify(diskFull).code, 'transfer-remote-disk-full')
  assert.equal(classify(diskFull, 'local').code, 'transfer-local-disk-full')
  assert.equal(classify({ message: 'disk full' }).code, 'transfer-remote-disk-full')
  assert.equal(classify({ code: 'EDQUOT' }).code, 'transfer-remote-disk-full')

  // Permission: no side dependency — the path is the user's to fix.
  for (const raw of [
    { code: 'EACCES' },
    { code: 'EPERM' },
    { message: 'permission denied' },
    { message: 'read-only file system' }
  ]) {
    assert.equal(classify(raw).code, 'transfer-permission-denied')
  }

  // A missing path mid-stream is the destination directory the plan named
  // (never created, or not the directory the plan expected). It must not
  // surface as a bare `ENOENT` with no hint.
  for (const raw of [
    { code: 'ENOENT' },
    { code: 2 },
    { message: 'no such file or directory' }
  ]) {
    assert.equal(classify(raw).code, 'transfer-permission-denied')
  }

  // Transport loss: the channel, not the disk, died.
  for (const raw of [
    { code: 'ECONNRESET' },
    { code: 'ECONNABORTED' },
    { code: 'EPIPE' },
    { code: 'ETIMEDOUT' },
    { code: 'remote-connection-closed' },
    { message: 'connection lost' },
    { message: 'channel open failure' }
  ]) {
    assert.equal(classify(raw).code, 'transfer-connection-lost')
  }

  // A coded failure is already the answer and is returned as the same object.
  const alreadyBusy = Object.assign(new Error('queue full'), { code: 'transfer-busy' })
  assert.equal(classify(alreadyBusy), alreadyBusy)
  const remoteMissing = Object.assign(new Error('gone'), { code: 'file-missing' })
  assert.equal(classify(remoteMissing), remoteMissing)

  // Unknown failures keep their own code: classifying is not guessing.
  const unknown = Object.assign(new Error('weird'), { code: 'EIO' })
  assert.equal(classify(unknown), unknown)

  // `retryable` comes from the catalog, not from the raw error.
  assert.equal(ERROR_CATALOG[classify(diskFull).code].retryable, true)
  assert.equal(ERROR_CATALOG[classify({ code: 'EACCES' }).code].retryable, false)
  assert.equal(ERROR_CATALOG[classify({ code: 'ECONNRESET' }).code].retryable, true)
  assert.equal(ERROR_CATALOG[classify(alreadyBusy).code].retryable, true)
})

// ── createSshRemote (the real SFTP/exec seam) ─────────────────────────────

test('createSshRemote.stat shapes SFTP attrs and keeps one shared channel', async () => {
  const sftp = fakeSftp({
    stat: () => ({ size: '42', mode: 0o600, isDirectory: () => false })
  })
  const ssh = fakeSsh(sftp)
  const remote = createSshRemote({ ssh, targets: fakeTargets() })

  const attrs = await remote.stat({ id: 'h1' }, '/srv/a.txt')
  assert.deepEqual(attrs, { size: 42, dir: false, mode: 0o600 })
  assert.deepEqual(ssh.hosts, [{ id: 'h1' }])
  assert.deepEqual(sftp.statCalls, ['/srv/a.txt'])
  // PERF-02: the channel is shared and parked (not closed) after one stat, so a
  // second operation on the same host does not pay the 3-RTT open again.
  assert.equal(sftp.ended, 0, 'the shared SFTP channel is still open')
  await remote.dispose()
  assert.equal(sftp.ended, 1, 'dispose closes the channel it borrowed')
})

test('createSshRemote.exists turns "no such file" into false and rethrows real errors', async () => {
  const missingSftp = fakeSftp({ stat: () => missingError('/srv/none.txt') })
  const missingRemote = createSshRemote({ ssh: fakeSsh(missingSftp), targets: fakeTargets() })
  assert.equal(await missingRemote.exists({ id: 'h1' }, '/srv/none.txt'), false)

  const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' })
  const deniedSftp = fakeSftp({ stat: () => denied })
  const deniedRemote = createSshRemote({ ssh: fakeSsh(deniedSftp), targets: fakeTargets() })
  await assert.rejects(
    deniedRemote.exists({ id: 'h1' }, '/srv/x'),
    (error) => error.code === 'EACCES'
  )
  await missingRemote.dispose()
  await deniedRemote.dispose()
})

test('createSshRemote.openWrite passes path/mode/flags and close() only releases the lease', async () => {
  const sftp = fakeSftp()
  const remote = createSshRemote({ ssh: fakeSsh(sftp), targets: fakeTargets() })

  const sink = await remote.openWrite({ id: 'h1' }, '/srv/out/a.dsh-part-x', { mode: 0o600 })
  const resumed = await remote.openWrite({ id: 'h1' }, '/srv/out/a.dsh-part-x', { mode: 0o600, flags: 'a' })
  assert.deepEqual(sftp.writeCalls, [
    // The default flags truncate; a resumed part is opened with `'a'`.
    { path: '/srv/out/a.dsh-part-x', options: { mode: 0o600, flags: 'w' } },
    { path: '/srv/out/a.dsh-part-x', options: { mode: 0o600, flags: 'a' } }
  ])
  sink.close()
  resumed.close()
  // close() releases the lease only; the shared channel survives for reuse.
  assert.equal(sftp.ended, 0)
  await remote.dispose()
  assert.ok(sftp.ended >= 1, 'dispose closes the channels this seam opened')
})

test('createSshRemote.moveIntoPlace uses mv -f on posix and caches the platform probe', async () => {
  const targets = fakeTargets((command) =>
    command === 'uname -s' ? { code: 0, stdout: 'Linux\n' } : { code: 0 }
  )
  const remote = createSshRemote({ ssh: fakeSsh(fakeSftp()), targets })
  const host = { id: 'h1' }

  await remote.moveIntoPlace(host, '/srv/out/a.txt.dsh-part-abcd', '/srv/out/a.txt')
  await remote.moveIntoPlace(host, '/srv/out/b.txt.dsh-part-abcd', '/srv/out/b.txt')

  // The platform probe runs once per host, not once per commit.
  assert.equal(targets.calls.filter((call) => call.command === 'uname -s').length, 1)
  const moves = targets.calls.filter((call) => call.command.startsWith('mv -f'))
  assert.deepEqual(
    moves.map((call) => call.command),
    [
      "mv -f '/srv/out/a.txt.dsh-part-abcd' '/srv/out/a.txt'",
      "mv -f '/srv/out/b.txt.dsh-part-abcd' '/srv/out/b.txt'"
    ]
  )
  assert.equal(moves[0].options.timeoutMs, 20000)
})

test('createSshRemote.moveIntoPlace switches to Move-Item -Force on Windows targets', async () => {
  const targets = fakeTargets((command) =>
    command === 'uname -s' ? { code: 0, stdout: 'MINGW64_NT-10.0-19045' } : { code: 0 }
  )
  const remote = createSshRemote({ ssh: fakeSsh(fakeSftp()), targets })

  await remote.moveIntoPlace({ id: 'w1' }, '/c/out/a.txt.dsh-part-abcd', '/c/out/a.txt')
  const move = targets.calls.find((call) => call.command.startsWith('powershell'))
  assert.ok(move, 'used the target shell, not SFTP rename')
  assert.match(move.command, /^powershell -NoProfile -NonInteractive -Command "Move-Item -Force -LiteralPath '/u)
  assert.match(move.command, /-Destination '\/c\/out\/a\.txt'"$/u)
})

test('createSshRemote.moveIntoPlace surfaces the shell detail on a failed move', async () => {
  const targets = fakeTargets((command) =>
    command === 'uname -s'
      ? { code: 0, stdout: 'Linux' }
      : { code: 1, stderr: 'mv: cannot move: permission denied' }
  )
  const remote = createSshRemote({ ssh: fakeSsh(fakeSftp()), targets })
  await assert.rejects(
    remote.moveIntoPlace({ id: 'h1' }, '/srv/out/a.dsh-part-x', '/srv/out/a.txt'),
    /permission denied/u
  )
})

test('createSshRemote.unlink never throws (best effort)', async () => {
  const sftp = fakeSftp({ unlink: () => missingError('/srv/out/a.dsh-part-x') })
  const remote = createSshRemote({ ssh: fakeSsh(sftp), targets: fakeTargets() })
  await remote.unlink({ id: 'h1' }, '/srv/out/a.dsh-part-x')
  assert.deepEqual(sftp.unlinkCalls, ['/srv/out/a.dsh-part-x'])
})
