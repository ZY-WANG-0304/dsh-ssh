// Coverage for the split files package's ported EditorManager
// (`packages/files/editor.js`). The legacy suite (`test/editor.test.mjs`,
// `test/0.6.0-editor-conflict-diff.test.mjs`, `test/0.5.0-feature-files.test.mjs`)
// keeps covering `lib/editor.js`; this file proves the same behaviour when the
// remote seam is the frozen core service (§18) instead of `{ store, targets, ssh }`.
//
// The fake core implements only the §18 surface the editor consumes:
// `files.{localScratchRoot,stat,readBytes,writeBytes,chmod,unlink,moveIntoPlace}`
// and `state.{getHost,getSettings}`. It keeps an in-memory remote filesystem and
// records EVERY call so the tests can assert the seam contract: every call is
// addressed by `hostId` string and no call ever receives a host record.
//
// The local filesystem is real (temp dirs, modes, TTL cleanup are asserted
// against actual files); only `fs.watch`, `spawn`, `spawnSync` and the clock are
// faked, exactly like the legacy suite does.

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile as nodeReadFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BINARY_SAMPLE_BYTES,
  EDIT_ID_RE,
  EDIT_TTL_MS,
  EditorManager,
  MAX_EDIT_BYTES
} from '../packages/files/editor.js'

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

const POSIX_MODES = process.platform !== 'win32'
const HOST_ID = 'h-1'

// The exact §18 request shapes the editor is allowed to send. Anything else --
// most importantly a `host` record -- is a seam violation.
const FILES_REQUEST_KEYS = new Set(['hostId', 'path', 'content', 'mode', 'maxBytes', 'binaryCheck', 'from', 'to'])

/**
 * An in-memory remote filesystem behind a fake core service.
 *
 * `failMove` / `failMoveDefinitive` make `moveIntoPlace` throw the way core does:
 * a rejected rename carries `definitive: true` (the target file is provably
 * untouched), a transport loss does not.
 */
function makeCore(options = {}) {
  const rows = new Map()
  const calls = []
  const events = []
  let clock = Date.now() - 60_000
  const bump = () => {
    clock += 2000
    return clock
  }
  const put = (path, data, mode = 0o644) => {
    rows.set(String(path), { data: Buffer.from(data), mode, mtime: bump() })
  }
  for (const [path, value] of Object.entries(options.files || {})) {
    if (typeof value === 'string') put(path, value)
    else if (Buffer.isBuffer(value)) put(path, value)
    else if (value && value.dir) rows.set(path, { dir: true, data: Buffer.alloc(0), mode: 0o755, mtime: bump() })
    else put(path, value?.data ?? '', value?.mode ?? 0o644)
  }

  const hostKind = options.kind || 'ssh'
  const record = (method, request) => {
    calls.push({ method, request })
    // Every request must be a plain object addressed by a non-empty hostId
    // string, and must not carry anything outside the frozen §18 shape.
    if (request !== undefined) {
      assert.equal(typeof request, 'object', `${method} must take one request object`)
      assert.equal(typeof request.hostId, 'string', `${method} must address the target by hostId string`)
      assert.ok(request.hostId.length > 0, `${method} must receive a nonempty hostId`)
      for (const key of Object.keys(request)) {
        assert.ok(FILES_REQUEST_KEYS.has(key), `${method} sent an unexpected request key: ${key}`)
      }
    }
    return request
  }
  const rowFor = (path, method) => {
    const row = rows.get(String(path))
    if (!row || row.dir) {
      const error = new Error('No such file')
      error.code = 'file-missing'
      events.push([method, String(path), 'missing'])
      throw error
    }
    return row
  }
  const statFor = (path) => {
    const row = rows.get(String(path))
    if (!row) {
      const error = new Error('No such file')
      error.code = 'file-missing'
      throw error
    }
    return Object.freeze({
      path: String(path),
      dir: row.dir === true,
      size: row.dir === true ? null : row.data.length,
      mtimeMs: row.mtime,
      mode: row.mode
    })
  }

  const core = {
    contract: Object.freeze({ name: '@looooong/dsh-ssh-core', version: 1 }),
    capabilities: Object.freeze({ terminal: false, files: true }),
    files: {
      async localScratchRoot() {
        calls.push({ method: 'localScratchRoot', request: undefined })
        // §18.4: core owns the `<store root>/edit` path and creates it, so the
        // feature never learns where the store lives. The fake mirrors that
        // exactly instead of handing back a bare temp root.
        const root = join(options.root, 'edit')
        await mkdir(root, { recursive: true, mode: 0o700 })
        return root
      },
      async stat(request = {}) {
        record('stat', request)
        const info = statFor(request.path)
        if (info.dir) {
          const error = new Error('该路径是目录，不能当作文件打开')
          error.code = 'file-is-directory'
          throw error
        }
        return info
      },
      async readBytes(request = {}) {
        record('readBytes', request)
        const info = statFor(request.path)
        if (info.dir) {
          const error = new Error('该路径是目录，不能当作文件打开')
          error.code = 'file-is-directory'
          throw error
        }
        const row = rows.get(String(request.path))
        const maxBytes = Number(request.maxBytes)
        if (Number.isFinite(maxBytes) && row.data.length > maxBytes) {
          const error = new Error('文件太大，无法通过这个通道读取')
          error.code = 'file-too-large'
          throw error
        }
        const buffer = Buffer.from(row.data)
        // §18.2: `binaryCheck` defaults to false; the editor passes true.
        if (request.binaryCheck === true && buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0)) {
          const error = new Error('这是二进制文件（含 NUL 字节），不能当文本编辑')
          error.code = 'file-binary'
          throw error
        }
        return Object.freeze({
          path: String(request.path),
          buffer,
          size: row.data.length,
          mtimeMs: row.mtime,
          mode: row.mode
        })
      },
      async writeBytes(request = {}) {
        record('writeBytes', request)
        events.push(['write', String(request.path)])
        put(request.path, request.content, request.mode ?? 0o600)
      },
      async chmod(request = {}) {
        record('chmod', request)
        events.push(['chmod', String(request.path), request.mode])
        const row = rowFor(request.path, 'chmod')
        row.mode = request.mode
      },
      async unlink(request = {}) {
        record('unlink', request)
        events.push(['unlink', String(request.path)])
        rows.delete(String(request.path))
      },
      async moveIntoPlace(request = {}) {
        record('moveIntoPlace', request)
        if (options.failMove) {
          const error = new Error('mv: cannot stat')
          error.code = 'file-missing'
          if (options.failMoveDefinitive) error.definitive = true
          events.push(['move-failed', String(request.from), String(request.to)])
          throw error
        }
        const row = rows.get(String(request.from))
        if (!row) {
          const error = new Error('mv: cannot stat')
          error.code = 'file-missing'
          error.definitive = true
          throw error
        }
        rows.delete(String(request.from))
        rows.set(String(request.to), { ...row, mtime: bump() })
        events.push(['move', String(request.from), String(request.to)])
      }
    },
    state: {
      async getHost(hostId) {
        calls.push({ method: 'getHost', request: { hostId } })
        assert.equal(typeof hostId, 'string')
        if (options.missingHost) return null
        // §18 facade shape: exactly { id, name, kind }.
        return Object.freeze({ id: hostId, name: 'dev-1', kind: hostKind })
      },
      async getSettings() {
        calls.push({ method: 'getSettings', request: undefined })
        return Object.freeze({ defaultHostId: '', dshVersion: '', nodeVersion: '', localEditor: options.localEditor || '' })
      }
    }
  }

  return {
    core,
    rows,
    calls,
    events,
    read(path) {
      const row = rows.get(String(path))
      return row ? row.data.toString('utf8') : null
    },
    mode(path) {
      return rows.get(String(path))?.mode ?? null
    },
    mutate(path, data, mode = rows.get(String(path))?.mode ?? 0o644) {
      put(path, data, mode)
      return rows.get(String(path))
    },
    fileCalls() {
      return calls.filter((call) => call.request !== undefined && 'hostId' in call.request)
    }
  }
}

async function makeHarness(options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ssh-files-editor-'))
  const remote = makeCore({ root, files: options.files || {}, ...options })
  const probes = []
  const launches = []
  const probe = options.probe || ((command, args) => `${command}:${args[0]}` === 'which:code')
  const manager = new EditorManager({
    core: remote.core,
    spawn: (command, args, spawnOptions) => {
      launches.push({ command, args, options: spawnOptions })
      return { on() {}, unref() {} }
    },
    spawnSync: (command, args, spawnOptions) => {
      probes.push({ command, args, options: spawnOptions })
      return { status: probe(command, args) ? 0 : 1 }
    },
    // The watcher is the only fs call replaced: real temp files are written so
    // permissions and cleanup are asserted against the actual filesystem.
    fs: { watch: () => ({ on() {}, close() {} }) },
    log: () => {},
    platform: options.platform || 'linux',
    env: {},
    homedir: () => root,
    now: options.now || (() => Date.now())
  })
  return { root, remote, manager, probes, launches }
}

async function editRootEntries(root) {
  try {
    return await readdir(join(root, 'edit'))
  } catch {
    return []
  }
}

async function changeLocal(file, text) {
  await writeFile(file, text, 'utf8')
  const when = new Date(Date.now() + 5000)
  await utimes(file, when, when)
}

// ── seam: host records became hostIds ──────────────────────────────────────

test('the manager holds only core: no store, targets or ssh seam survives the port', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })

  assert.equal(harness.manager.core, harness.remote.core)
  for (const legacy of ['store', 'targets', 'ssh', 'platformByHost']) {
    assert.equal(legacy in harness.manager, false, `the port must not keep the legacy ${legacy} seam`)
  }
  await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  for (const call of harness.remote.fileCalls()) {
    assert.equal(typeof call.request.hostId, 'string', `${call.method} must take a hostId string`)
  }
})

test('a missing core surface is a wiring error, not a late failure', () => {
  assert.throws(() => new EditorManager(), /core service/u)
  assert.throws(
    () => new EditorManager({ core: { files: {}, state: {} } }),
    /core\.files\.localScratchRoot|core\.files\.stat/u
  )
  const files = {
    localScratchRoot: async () => '/tmp',
    stat: async () => ({}),
    readBytes: async () => ({}),
    writeBytes: async () => {},
    chmod: async () => {},
    unlink: async () => {},
    moveIntoPlace: async () => {}
  }
  assert.throws(() => new EditorManager({ core: { files, state: {} } }), /core\.state\.getHost/u)
})

// ── openLocal ──────────────────────────────────────────────────────────────

test('openLocal reads the remote, writes a 0600 local copy and launches the editor', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': { data: 'hello\n', mode: 0o640 } } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })

  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')

  // openResult keeps the exact E.2 field set the client depends on.
  assert.deepEqual(Object.keys(result).sort(), ['baseline', 'editId', 'editor', 'localPath', 'mtime', 'size'])
  assert.match(result.editId, EDIT_ID_RE)
  assert.deepEqual(Object.keys(result.baseline).sort(), ['mtimeMs', 'sha256', 'size'])
  assert.deepEqual(Object.keys(result.editor).sort(), ['command', 'kind', 'name'])
  assert.equal(result.editor.kind, 'code')
  assert.equal(result.editor.command, 'code')
  assert.equal(result.editor.name, 'VS Code')
  assert.equal(result.size, 6)
  assert.equal(result.localPath, join(harness.root, 'edit', result.editId, 'a.txt'))
  assert.equal(existsSync(result.localPath), true)
  if (POSIX_MODES) assert.equal((await stat(result.localPath)).mode & 0o777, 0o600)
  if (POSIX_MODES) assert.equal((await stat(join(harness.root, 'edit', result.editId))).mode & 0o777, 0o700)

  // The bytes went through exactly one core read, in one call (§18.2: stat and
  // bytes share one SFTP session inside core).
  const reads = harness.remote.calls.filter((call) => call.method === 'readBytes')
  assert.equal(reads.length, 1)
  assert.equal(reads[0].request.hostId, HOST_ID)
  assert.equal(reads[0].request.path, '/r/a.txt')
  assert.equal(reads[0].request.maxBytes, MAX_EDIT_BYTES)
  assert.equal(reads[0].request.binaryCheck, true)
  assert.equal(harness.remote.calls.some((call) => call.method === 'stat'), false)

  // The host view is only read for `kind`; nothing else about the device is used.
  assert.deepEqual(harness.remote.calls.find((call) => call.method === 'getHost').request, { hostId: HOST_ID })

  assert.equal(harness.launches.length, 1)
  assert.equal(harness.launches[0].command, 'code')
  assert.deepEqual(harness.launches[0].args, [result.localPath])
  assert.deepEqual(harness.launches[0].options, { detached: true, stdio: 'ignore', windowsHide: true })
  // status() is the same read-only projection as legacy.
  assert.equal(harness.manager.status(result.editId).state, 'clean')
})

test('openLocal rejects binary, oversized, missing and directory targets', async (t) => {
  const harness = await makeHarness({
    files: {
      '/r/binary.dat': Buffer.from([0x41, 0x42, 0x00, 0x43]),
      '/r/huge.txt': { data: Buffer.alloc(MAX_EDIT_BYTES + 1), mode: 0o644 },
      '/r/dir': { dir: true }
    }
  })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })

  await assert.rejects(() => harness.manager.openLocal(HOST_ID, '/r/binary.dat'), (error) => error.code === 'file-binary')
  await assert.rejects(() => harness.manager.openLocal(HOST_ID, '/r/huge.txt'), (error) => error.code === 'file-too-large')
  await assert.rejects(() => harness.manager.openLocal(HOST_ID, '/r/missing.txt'), (error) => error.code === 'file-missing')
  await assert.rejects(() => harness.manager.openLocal(HOST_ID, '/r/dir'), (error) => error.code === 'file-is-directory')
  assert.deepEqual(await editRootEntries(harness.root), [])
})

test('WSL and Docker targets are refused as editor-unavailable', async (t) => {
  for (const kind of ['wsl', 'docker']) {
    const harness = await makeHarness({ files: { '/r/a.txt': 'x' }, kind })
    t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
    await assert.rejects(() => harness.manager.openLocal(HOST_ID, '/r/a.txt'), (error) => {
      assert.equal(error.code, 'editor-unavailable')
      assert.match(error.hint, /WSL/u)
      return true
    })
    // The refusal happens before any remote read.
    assert.equal(harness.remote.calls.some((call) => call.method === 'readBytes'), false)
    assert.deepEqual(await editRootEntries(harness.root), [])
  }
})

test('a device that vanished is editor-unavailable, not a target-kind error', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' }, missingHost: true })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  await assert.rejects(() => harness.manager.openLocal(HOST_ID, '/r/a.txt'), (error) => {
    assert.equal(error.code, 'editor-unavailable')
    assert.match(error.message, /设备不存在/u)
    return true
  })
})

test('the configured local editor comes from core.state.getSettings', async (t) => {
  const custom = join(tmpdir(), 'dsh-ssh-fake-editor')
  await writeFile(custom, '#!/bin/sh\n', { mode: 0o755 }).catch(() => {})
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' }, localEditor: custom, platform: 'linux' })
  t.after(async () => {
    await harness.manager.dispose()
    await rm(harness.root, { recursive: true, force: true })
    await rm(custom, { force: true })
  })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  assert.equal(result.editor.command, custom)
  assert.equal(result.editor.kind, 'system')
  assert.equal(harness.remote.calls.some((call) => call.method === 'getSettings'), true)
})

// ── sync state machine ─────────────────────────────────────────────────────
//
// The legacy vocabulary is `clean` / `saved` / `conflict` / `error`; the design
// doc's `dirty`/`syncing` are not states the code ever sets (a pending write is
// tracked by the per-record promise chain instead). This port keeps the code's
// real vocabulary.

test('a local edit round-trips: clean -> saved, through temp file + move', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': { data: 'hello\n', mode: 0o640 } } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  assert.equal(harness.manager.status(result.editId).state, 'clean')

  await changeLocal(result.localPath, 'changed!\n')
  const uploaded = await harness.manager.upload(result.editId)
  assert.equal(uploaded.state, 'saved')
  assert.equal(uploaded.bytes, 9)
  assert.equal(harness.remote.read('/r/a.txt'), 'changed!\n')
  assert.equal(harness.remote.mode('/r/a.txt'), 0o640)

  const writes = harness.remote.events.filter((event) => event[0] === 'write')
  assert.equal(writes.length, 1)
  const tempPath = writes[0][1]
  assert.match(tempPath, /^\/r\/a\.txt\.dsh-ssh-edit-[A-Za-z0-9_-]{5}$/u)
  assert.deepEqual(harness.remote.events.filter((event) => event[0] === 'move'), [['move', tempPath, '/r/a.txt']])
  // chmod restores the original mode on the destination, via core.files.chmod.
  assert.deepEqual(harness.remote.events.filter((event) => event[0] === 'chmod'), [['chmod', '/r/a.txt', 0o640]])
  const chmod = harness.remote.calls.find((call) => call.method === 'chmod')
  assert.deepEqual(chmod.request, { hostId: HOST_ID, path: '/r/a.txt', mode: 0o640 })

  // A second pass with no local change is a read-only no-op; legacy keeps the
  // sticky `saved` state (only `clean`/`conflict` are reset there).
  const settled = await harness.manager.upload(result.editId)
  assert.equal(settled.state, 'saved')
  assert.equal(harness.remote.events.filter((event) => event[0] === 'write').length, 1)
})

test('an unchanged local file never writes the remote', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'hello\n' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  const before = harness.remote.rows.get('/r/a.txt').mtime
  const uploaded = await harness.manager.upload(result.editId)
  assert.equal(uploaded.state, 'clean')
  assert.equal(harness.remote.rows.get('/r/a.txt').mtime, before)
  assert.deepEqual(harness.remote.events.filter((event) => event[0] === 'write' || event[0] === 'move'), [])
})

test('a remote change turns the session into a conflict and the diff has content', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'one\ntwo\nthree\n' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')

  // Both sides moved: a local save and an external remote write.
  await changeLocal(result.localPath, 'one\ntwo local\nthree\n')
  harness.remote.mutate('/r/a.txt', 'one\ntwo remote\nthree\n')

  await assert.rejects(() => harness.manager.upload(result.editId), (error) => {
    assert.equal(error.code, 'file-remote-changed')
    assert.equal(error.localSha256.length, 64)
    assert.equal(error.remoteSha256.length, 64)
    return true
  })
  const status = harness.manager.status(result.editId)
  assert.equal(status.state, 'conflict')
  assert.equal(status.conflict.localSize, 20)
  assert.equal(status.conflict.remoteSha256.length, 64)

  // B-06: the diff is baseline-vs-remote (what the session started from against
  // what the remote became), not local-vs-remote -- the local file is still
  // intact on disk, so the user needs to see what the *remote* changed.
  const diff = harness.manager.conflictDiff(result.editId)
  assert.equal(diff.available, true)
  assert.ok(diff.hunks.length > 0)
  const removed = diff.hunks.filter((hunk) => hunk.op === 'del').map((hunk) => hunk.text)
  const added = diff.hunks.filter((hunk) => hunk.op === 'add').map((hunk) => hunk.text)
  assert.deepEqual(removed, ['two'])
  assert.deepEqual(added, ['two remote'])
  assert.equal(harness.remote.read('/r/a.txt'), 'one\ntwo remote\nthree\n')
  assert.deepEqual(harness.remote.events.filter((event) => event[0] === 'write' || event[0] === 'move'), [])

  // A forced upload overwrites and settles the session.
  const forced = await harness.manager.upload(result.editId, true)
  assert.equal(forced.state, 'saved')
  assert.equal(harness.remote.read('/r/a.txt'), 'one\ntwo local\nthree\n')
})

test('a remote change that matches the local bytes is not a conflict', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'one\n' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  await changeLocal(result.localPath, 'same\n')
  harness.remote.mutate('/r/a.txt', 'same\n')
  const uploaded = await harness.manager.upload(result.editId)
  assert.equal(uploaded.state, 'clean')
  assert.equal(harness.remote.events.filter((event) => event[0] === 'move').length, 0)
})

test('discardLocal pulls the remote bytes back and clears the conflict', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'one\n' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  await changeLocal(result.localPath, 'local\n')
  harness.remote.mutate('/r/a.txt', 'remote\n')
  await assert.rejects(() => harness.manager.upload(result.editId), (error) => error.code === 'file-remote-changed')
  assert.equal(harness.manager.status(result.editId).state, 'conflict')

  const status = await harness.manager.discardLocal(result.editId)
  assert.equal(status.state, 'clean')
  assert.equal(status.conflict, null)
  assert.equal(harness.manager.conflictDiff(result.editId).reason, 'not-in-conflict')
})

// ── definitive semantics survive the seam ──────────────────────────────────

test('a rename rejected with definitive:true is not-executed', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'one\n' }, failMove: true, failMoveDefinitive: true })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  await changeLocal(result.localPath, 'two\n')

  await assert.rejects(() => harness.manager.upload(result.editId), (error) => {
    assert.equal(error.outcome, 'not-executed')
    return true
  })
  const status = harness.manager.status(result.editId)
  assert.equal(status.state, 'error')
  assert.equal(status.outcome, 'not-executed')
  // The temp file was cleaned up because the rename never landed.
  assert.equal(harness.remote.events.filter((event) => event[0] === 'unlink').length, 1)
  // The remote file is provably untouched.
  assert.equal(harness.remote.read('/r/a.txt'), 'one\n')
})

test('a transport loss during the rename is unknown', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'one\n' }, failMove: true, failMoveDefinitive: false })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  await changeLocal(result.localPath, 'two\n')

  await assert.rejects(() => harness.manager.upload(result.editId), (error) => {
    assert.equal(error.outcome, 'unknown')
    return true
  })
  assert.equal(harness.manager.status(result.editId).outcome, 'unknown')
})

test('failureOutcome keeps the committed and phase rules', async (t) => {
  const harness = await makeHarness({ files: {} })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const definitive = Object.assign(new Error('nope'), { definitive: true })
  const soft = new Error('reset')
  assert.equal(harness.manager.failureOutcome('move', false, definitive), 'not-executed')
  assert.equal(harness.manager.failureOutcome('move', false, soft), 'unknown')
  assert.equal(harness.manager.failureOutcome('temp-write', false, soft), 'not-executed')
  assert.equal(harness.manager.failureOutcome('confirm', true, soft), 'unknown')
})

// ── dependency direction (AGENTS.md §12) ───────────────────────────────────

test('the port imports only node builtins and the shared error catalog', async () => {
  const source = await nodeReadFile(new URL('../packages/files/editor.js', import.meta.url), 'utf8')
  const specs = importSpecifiers(source)
  assert.ok(specs.length > 0, 'the port should still import its real dependencies')
  for (const spec of specs) {
    const allowed = spec.startsWith('node:') || spec.startsWith('./') ||
      spec === '../../lib/errors.js' || spec === '../../lib/util.js'
    assert.ok(allowed, `packages/files/editor.js imports a module the package does not own: ${spec}`)
  }
  // The transport seam must not come back: no feature module may reach for the
  // legacy aggregate's state, pool, SSH channel or the legacy editor itself.
  for (const forbidden of [
    '../lib/editor.js',
    '../../lib/store.js',
    '../../lib/targets.js',
    '../../lib/ssh.js',
    '../../lib/index.js',
    '../../lib/routes/files-extra.js'
  ]) {
    assert.equal(specs.includes(forbidden), false, `packages/files/editor.js must not import ${forbidden}`)
  }
})

// ── cleanup / dispose ──────────────────────────────────────────────────────

test('cleanup removes expired edit dirs and keeps live and fresh ones', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const open = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  const liveDir = join(harness.root, 'edit', open.editId)

  const stale = join(harness.root, 'edit', 'stale-edit-1')
  const fresh = join(harness.root, 'edit', 'fresh-edit-1')
  const outside = join(harness.root, 'not-an-edit-dir')
  await mkdir(stale, { recursive: true })
  await mkdir(fresh, { recursive: true })
  await mkdir(outside, { recursive: true })
  const old = new Date(Date.now() - EDIT_TTL_MS - 60_000)
  await utimes(stale, old, old)
  await utimes(liveDir, old, old)

  const result = await harness.manager.cleanup()
  assert.equal(result.removed, 1)
  assert.equal(existsSync(stale), false)
  assert.equal(existsSync(fresh), true)
  assert.equal(existsSync(liveDir), true, 'an open session keeps its directory')
  assert.equal(existsSync(outside), true, 'paths outside <root>/edit are never touched')
})

test('cleanup is a no-op while the scratch root is unavailable', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const closed = Object.assign(new Error('Core facade is disposed'), { code: 'files-closed' })
  harness.remote.core.files.localScratchRoot = async () => {
    throw closed
  }
  assert.deepEqual(await harness.manager.cleanup(), { removed: 0 })
})

test('dispose stops the session and rejects later opens', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' } })
  t.after(async () => { await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  const dir = join(harness.root, 'edit', result.editId)
  assert.equal(existsSync(dir), true)

  await harness.manager.dispose()
  assert.equal(existsSync(dir), false)
  assert.deepEqual(await editRootEntries(harness.root), [])
  await assert.rejects(() => harness.manager.openLocal(HOST_ID, '/r/a.txt'), (error) => error.code === 'editor-unavailable')
  assert.throws(() => harness.manager.status(result.editId), (error) => error.code === 'edit-not-found')
})

test('stop is idempotent and unknown edit ids are rejected', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  assert.deepEqual(await harness.manager.stop(result.editId), { stopped: true })
  assert.deepEqual(await harness.manager.stop(result.editId), { stopped: true })
  assert.deepEqual(await harness.manager.stop('nope'), { stopped: true })
  assert.throws(() => harness.manager.status(result.editId), (error) => error.code === 'edit-not-found')
  assert.throws(() => harness.manager.status('x'), (error) => error.code === 'edit-not-found')
})

test('status polling is read-only', async (t) => {
  const harness = await makeHarness({ files: { '/r/a.txt': 'x' } })
  t.after(async () => { await harness.manager.dispose(); await rm(harness.root, { recursive: true, force: true }) })
  const result = await harness.manager.openLocal(HOST_ID, '/r/a.txt')
  const before = harness.remote.calls.length
  for (let index = 0; index < 3; index += 1) harness.manager.status(result.editId)
  assert.equal(harness.remote.calls.length, before)
})
