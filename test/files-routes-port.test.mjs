// Coverage for the split files package's ported route table
// (`packages/files/routes.js`) and its wiring entry (`packages/files/index.js`).
//
// The legacy suites keep covering `lib/routes/files.js`, `lib/routes/files-extra.js`
// and `lib/routes/transfer.js`; this file proves the same wire contract on the
// package side, plus the deliberate differences the port documents in the module
// header:
//
//   * remote work goes through the frozen core service (§18) instead of
//     `store`/`pool`/`manager`, so `core.state.getHost(id)` replaces
//     `store.host(id)` and `core.files.*` replaces `RemoteManager`/`TargetPool`;
//   * `/files/*` panel routes keep legacy's coded failure body: the 5 fields of
//     `core.files.redactError()` (plus `stage`/`action` derived from the code),
//     the same body legacy `sendError` produced through `enrichFailure`. E.2's
//     `file-missing` / `edit-not-found` are the deliberate code-free 404s
//     written by `sendPlainJson`;
//   * `/remote/*` and `/local/*` failures use that same coded body (0.6.0 Wave 7B,
//     audit H-5): `{ok,error,code,hint,hintEn,retryable}` plus optional
//     `stage`/`action`, exactly like legacy `sendRedactedError`. The old
//     text-only `{ok,error}` shape is gone; a real errno (`EACCES`, `ENOENT`,
//     `EEXIST`, …) is the code and gets no catalog hint, so a local filesystem
//     failure is never dressed up as a remote-runtime one;
//   * `/ssh-remote/jobs` is not ported: §18.10 decision 1 gives it to the core.
//
// The fake core implements the frozen §18 surface and delegates `redactError` to
// the real `redactText` (exactly like `packages/host-core/files-access.js` does),
// so the redaction assertions below test the routes' `paths` plumbing rather than
// a stub that could pass vacuously. Requests/responses use the same shapes as the
// legacy suites: `Readable` for bodies, `EventEmitter` for GETs, and an object
// with `setHeader`/`end` for JSON answers.

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile as readTextFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { ERROR_CATALOG } from '../lib/errors.js'
import { redactText } from '../lib/util.js'
import {
  DOWNLOAD_FALLBACK_MAX,
  PREVIEW_MAX_BYTES,
  PREVIEW_MIN_BYTES,
  REMOTE_READ_DEFAULT_BYTES,
  REMOTE_READ_MAX_BYTES,
  REMOTE_READ_MIN_BYTES,
  createFilesRoutes,
  registerFilesRoutes
} from '../packages/files/routes.js'

const PREFIXES = ['/ssh-remote/remote', '/ssh-remote/local', '/ssh-remote/files', '/ssh-remote/transfer']
const HERE = path.dirname(fileURLToPath(import.meta.url))
const HOST_ID = 'h1'
const CORE_NAME = '@looooong/dsh-ssh-core'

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

function codedError(code, message = code) {
  const error = new Error(message)
  error.code = code
  return error
}

/** Local copy of `lib/util.js` errorText, the one the core's DTO uses. */
function errorText(error) {
  if (error instanceof Error) return error.message || String(error)
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function getRequest(url) {
  const req = new EventEmitter()
  req.method = 'GET'
  req.url = url
  return req
}

function postRequest(url, body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body ?? {}))])
  stream.method = 'POST'
  stream.url = url
  return stream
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

/** A JSON response that is also a real writable, for the raw download stream. */
class StreamResponse extends Writable {
  constructor() {
    super()
    this.statusCode = 0
    this.headers = {}
    this.chunks = []
  }

  setHeader(name, value) {
    this.headers[String(name).toLowerCase()] = value
  }

  _write(chunk, _encoding, callback) {
    this.chunks.push(Buffer.from(chunk))
    callback()
  }

  get body() {
    return Buffer.concat(this.chunks).toString('utf8')
  }
}

function payload(res) {
  return JSON.parse(res.body)
}

/**
 * Does the JSON body spell this value? A Windows path reaches the wire with
 * doubled backslashes, so `body.includes(path)` would pass vacuously and a leak
 * would go unnoticed — hence the escaped spelling is checked too.
 */
function bodySpells(res, value) {
  const text = String(value || '')
  if (!text) return false
  return res.body.includes(text) || res.body.includes(JSON.stringify(text).slice(1, -1))
}

// ── fake core service (§18) ──────────────────────────────────────────────

/**
 * The frozen core surface the routes consume, with an in-memory remote tree.
 *
 * `redactError` is not a stub: it delegates to the real `redactText` with the
 * same `{ store, paths }` context `packages/host-core/files-access.js` builds, so
 * a route that forgets to pass its request paths fails the leak assertions.
 */
function makeCore(options = {}) {
  const calls = {
    listDirectory: [], stat: [], readText: [], readBytes: [],
    openReadStream: [], makeDirectory: [], redactError: []
  }
  const hosts = options.hosts ?? { [HOST_ID]: { id: HOST_ID, name: '构建机', kind: 'ssh' } }
  const store = {
    root: options.root ?? join(tmpdir(), 'dsh-files-routes-store'),
    hosts: [],
    workspaces: [],
    settings: {}
  }
  const core = {
    contract: { name: CORE_NAME, version: 1 },
    capabilities: { terminal: false, files: true },
    // Recording arrays, so a test that keeps only `core` can still see the calls.
    calls,
    state: {
      async getSettings() {
        return {}
      },
      async listHosts() {
        return Object.values(hosts)
      },
      async getHost(id) {
        // The real facade rejects an empty id; the routes must guard before this.
        if (typeof id !== 'string' || !id.trim()) throw new TypeError('Expected nonempty host ID')
        return hosts[id] ?? null
      }
    },
    files: {
      async listDirectory(request) {
        calls.listDirectory.push(request)
        if (options.listDirectory) return options.listDirectory(request)
        return {
          path: request.path === '~' ? '/home/user' : request.path,
          home: '/home/user',
          parent: '/home',
          entries: [{ name: 'src', path: '/home/user/src', dir: true, hidden: false, size: null, mtime: null }]
        }
      },
      async stat(request) {
        calls.stat.push(request)
        if (options.stat) return options.stat(request)
        return { path: request.path, dir: false, size: 12, mtimeMs: 1_700_000_000_000, mode: 0o644 }
      },
      async readText(request) {
        calls.readText.push(request)
        if (options.readText) return options.readText(request)
        return {
          path: request.path,
          text: 'hello',
          bytes: 5,
          truncated: false,
          binary: false,
          size: 5,
          mtimeMs: 1_700_000_000_000
        }
      },
      async readBytes(request) {
        calls.readBytes.push(request)
        if (options.readBytes) return options.readBytes(request)
        return { path: request.path, buffer: Buffer.from('abc'), size: 3, mtimeMs: 1_700_000_000_000, mode: 0o644 }
      },
      async openReadStream(request) {
        calls.openReadStream.push(request)
        if (options.openReadStream) return options.openReadStream(request)
        let closed = 0
        return {
          stream: Readable.from([Buffer.from('streamed-bytes')]),
          size: 14,
          close() {
            closed += 1
            return closed
          }
        }
      },
      async makeDirectory(request) {
        calls.makeDirectory.push(request)
        if (options.makeDirectory) return options.makeDirectory(request)
        // Mirrors `packages/host-core/files-access.js`: separators are stripped,
        // then an empty or dotted remainder is refused as `file-missing`.
        const clean = String(request.name || '').trim().replace(/[\\/]+/gu, '')
        if (!clean || clean === '.' || clean === '..') throw codedError('file-missing', '目录名不合法')
        return { path: `${request.path}/${clean}` }
      },
      async localScratchRoot() {
        if (options.localScratchRoot) return options.localScratchRoot()
        return join(store.root, 'edit')
      },
      redactError(error, redactOptions = {}) {
        calls.redactError.push({ error, redactOptions })
        const code = String(error?.code || '')
        const catalog = code ? ERROR_CATALOG[code] : null
        const paths = Array.isArray(redactOptions?.paths)
          ? redactOptions.paths.filter((value) => typeof value === 'string' && value)
          : []
        const context = { store, paths }
        return {
          code,
          message: redactText(errorText(error), context),
          hint: redactText(error?.hint || catalog?.hint || '', context),
          hintEn: redactText(error?.hintEn || catalog?.hintEn || '', context),
          retryable: error?.retryable === true || catalog?.retryable === true
        }
      }
    }
  }
  return { core, calls, hosts, store }
}
// ── fake managers ────────────────────────────────────────────────────────

function fakeEditor(overrides = {}) {
  const calls = { openLocal: [], status: [], conflictDiff: [], upload: [], discardLocal: [], stop: [] }
  return {
    calls,
    async openLocal(hostId, remotePath) {
      calls.openLocal.push({ hostId, path: remotePath })
      if (overrides.openLocal) return overrides.openLocal(hostId, remotePath)
      return { editId: 'e1', remotePath, localPath: 'C:\\temp\\e1.txt' }
    },
    status(id) {
      calls.status.push(id)
      if (overrides.status) return overrides.status(id)
      return { editId: id, state: 'open' }
    },
    conflictDiff(id) {
      calls.conflictDiff.push(id)
      if (overrides.conflictDiff) return overrides.conflictDiff(id)
      return { available: false, reason: 'no-conflict' }
    },
    async upload(id, force) {
      calls.upload.push({ id, force })
      if (overrides.upload) return overrides.upload(id, force)
      return { editId: id, saved: true }
    },
    async discardLocal(id) {
      calls.discardLocal.push(id)
      if (overrides.discardLocal) return overrides.discardLocal(id)
      return { editId: id, discarded: true }
    },
    async stop(id) {
      calls.stop.push(id)
      if (overrides.stop) return overrides.stop(id)
      return { stopped: true }
    }
  }
}

/** The frozen W4a snapshot, exactly as `TransferManager.project()` returns it. */
function snapshot(overrides = {}) {
  return {
    id: 'transfer-m1-aa11',
    op: 'upload',
    hostId: HOST_ID,
    state: 'queued',
    createdAt: '2026-01-01T12:00:00.000Z',
    startedAt: null,
    endedAt: null,
    files: { total: 2, done: 0 },
    progress: {
      totalBytes: 4096,
      transferredBytes: 0,
      bytesPerSec: 0,
      etaSec: null,
      filesDone: 0,
      filesTotal: 2,
      currentFile: ''
    },
    error: { code: '', message: '', hint: '', hintEn: '', retryable: false },
    attempts: 0,
    ...overrides
  }
}

function fakeTransfer(overrides = {}) {
  const calls = { enqueueUpload: [], enqueueDownload: [], snapshot: [], list: 0, cancel: [], retry: [] }
  return {
    calls,
    async enqueueUpload(options) {
      calls.enqueueUpload.push(options)
      if (overrides.enqueueUpload) return overrides.enqueueUpload(options)
      return snapshot()
    },
    async enqueueDownload(options) {
      calls.enqueueDownload.push(options)
      if (overrides.enqueueDownload) return overrides.enqueueDownload(options)
      return snapshot({ id: 'transfer-m2-bb22', op: 'download' })
    },
    snapshot(id) {
      calls.snapshot.push(id)
      if (overrides.snapshot) return overrides.snapshot(id)
      return id === 'gone' ? null : snapshot({ id })
    },
    list() {
      calls.list += 1
      if (overrides.list) return overrides.list()
      return [snapshot(), snapshot({ id: 'transfer-m2-bb22', hostId: 'h2', op: 'download' })]
    },
    cancel(id) {
      calls.cancel.push(id)
      if (overrides.cancel) return overrides.cancel(id)
      return id === 'gone' ? null : snapshot({ id, state: 'cancelled' })
    },
    async retry(id) {
      calls.retry.push(id)
      if (overrides.retry) return overrides.retry(id)
      return id === 'gone' ? null : snapshot({ id, attempts: 1 })
    }
  }
}

function build(options = {}) {
  const made = makeCore({ ...(options.core ?? {}), ...(options.hosts ? { hosts: options.hosts } : {}) })
  const editor = options.editor ?? fakeEditor()
  const transfer = options.transfer ?? fakeTransfer()
  const logs = []
  const routes = createFilesRoutes({
    core: made.core,
    editor,
    transfer,
    ctx: options.ctx,
    log: (level, message) => logs.push({ level, message })
  })
  const byPath = new Map(routes.map((route) => [route.path, route]))
  const call = async (routePath, req, { stream = false } = {}) => {
    const response = stream ? new StreamResponse() : fakeResponse()
    await byPath.get(routePath).handler(req, response)
    return response
  }
  return { ...made, editor, transfer, routes, byPath, call, logs }
}

// ── the route table ──────────────────────────────────────────────────────

test('the route table is exactly the 21 ported endpoints with their verbs', () => {
  const { routes } = build()
  assert.equal(routes.length, 21)
  assert.deepEqual(
    routes.map((route) => [route.path, route.methods.join(',')]),
    [
      ['/ssh-remote/remote/list', 'GET'],
      ['/ssh-remote/remote/read', 'GET'],
      ['/ssh-remote/remote/mkdir', 'POST'],
      ['/ssh-remote/local/pick', 'POST'],
      ['/ssh-remote/local/list', 'GET'],
      ['/ssh-remote/local/list-files', 'GET'],
      ['/ssh-remote/local/mkdir', 'POST'],
      ['/ssh-remote/files/stat', 'GET'],
      ['/ssh-remote/files/preview', 'GET'],
      ['/ssh-remote/files/download', 'GET'],
      ['/ssh-remote/files/open-local', 'POST'],
      ['/ssh-remote/files/edit-status', 'GET'],
      ['/ssh-remote/files/conflict-diff', 'GET'],
      ['/ssh-remote/files/upload', 'POST'],
      ['/ssh-remote/files/discard-local', 'POST'],
      ['/ssh-remote/files/stop-edit', 'POST'],
      ['/ssh-remote/transfer/enqueue', 'POST'],
      ['/ssh-remote/transfer/status', 'GET'],
      ['/ssh-remote/transfer/list', 'GET'],
      ['/ssh-remote/transfer/cancel', 'POST'],
      ['/ssh-remote/transfer/retry', 'POST']
    ]
  )
  for (const route of routes) {
    assert.equal(route.kind, 'exact')
    assert.equal(typeof route.handler, 'function')
    assert.ok(PREFIXES.some((prefix) => route.path.startsWith(`${prefix}/`)), `unowned prefix: ${route.path}`)
  }
  // The core owns the job snapshot (§18.10 decision 1); the files package must
  // not claim it, or two owners would race for the same path.
  assert.ok(!routes.some((route) => route.path === '/ssh-remote/jobs'))
})

test('the package routes import only the neutral helpers and the error catalog', async () => {
  const source = await readTextFile(join(HERE, '..', 'packages', 'files', 'routes.js'), 'utf8')
  const specs = importSpecifiers(source)
  // `./vendor/util.js` is the vendored copy of `lib/util.js` (pure node helpers,
  // no legacy plugin module): it is where the one `redactText` implementation
  // lives, and `packages/files/index.js` already imports it for the log sink.
  // The routes use it for the `/files/edit-status` 200 body (W7E F-D); allowing
  // it does not weaken the legacy-graph guard below.
  const allowed = new Set([
    'node:buffer',
    'node:fs/promises',
    'node:os',
    'node:path',
    './vendor/errors.js',
    './vendor/http-routes.js',
    './vendor/util.js'
  ])
  for (const spec of specs) assert.ok(allowed.has(spec), `unexpected import: ${spec}`)
  // `sendRedactedError` must stay in `lib/routes/transfer.js` for
  // `hosts-extra.js`/`ssh-config-routes.js`; a package import of that module
  // would drag the whole legacy route graph in.
  assert.ok(!specs.some((spec) => spec.includes('routes/transfer.js')))
  assert.ok(!specs.some((spec) => spec.includes('routes/support.js')))
  // No call site, only the header comment that explains why it is absent.
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n')
  assert.doesNotMatch(withoutComments, /sendRedactedError/u)
})

test('every handler answers 405 for the wrong verb without touching a manager', async () => {
  const ctx = build()
  for (const route of ctx.routes) {
    const wrong = route.methods.includes('GET')
      ? postRequest(route.path, {})
      : getRequest(route.path)
    const res = await ctx.call(route.path, wrong)
    assert.equal(res.statusCode, 405, `405 for ${wrong.method} ${route.path}`)
    assert.deepEqual(payload(res), { ok: false, error: 'method not allowed' })
  }
  for (const [name, calls] of Object.entries(ctx.core.calls)) {
    assert.deepEqual(calls, [], `core.${name} must not run for a rejected verb`)
  }
  assert.deepEqual(ctx.editor.calls, { openLocal: [], status: [], conflictDiff: [], upload: [], discardLocal: [], stop: [] })
  assert.equal(ctx.transfer.calls.list, 0)
})

// ── /ssh-remote/remote/* ─────────────────────────────────────────────────

test('remote/list answers the frozen listing shape through the core', async () => {
  const { call, core } = build()
  const res = await call('/ssh-remote/remote/list', getRequest(`/ssh-remote/remote/list?hostId=${HOST_ID}&path=/home/user`))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(core.calls.listDirectory, [{ hostId: HOST_ID, path: '/home/user' }])
  assert.deepEqual(payload(res), {
    ok: true,
    path: '/home/user',
    home: '/home/user',
    parent: '/home',
    entries: [{ name: 'src', path: '/home/user/src', dir: true, hidden: false, size: null, mtime: null }]
  })
})

test('remote/list defaults the path to ~ and answers an unknown device with the legacy 400', async () => {
  const { call, core } = build()
  const ok = await call('/ssh-remote/remote/list', getRequest(`/ssh-remote/remote/list?hostId=${HOST_ID}`))
  assert.equal(ok.statusCode, 200)
  assert.equal(core.calls.listDirectory[0].path, '~')

  const missing = await call('/ssh-remote/remote/list', getRequest('/ssh-remote/remote/list?hostId=nope'))
  assert.equal(missing.statusCode, 400)
  // The wording is legacy's plain 400 (never a coded 404), but the body carries
  // the full error contract: legacy `describeError` finds no pattern for this
  // sentence, so the extra fields are present but empty. Wave 7B (H-5) aligned
  // this body with the monolith's six fields.
  assert.deepEqual(payload(missing), {
    ok: false,
    error: 'host not found',
    code: '',
    hint: '',
    hintEn: '',
    retryable: false
  })

  const blank = await call('/ssh-remote/remote/list', getRequest('/ssh-remote/remote/list'))
  assert.equal(blank.statusCode, 400)
  assert.equal(payload(blank).error, 'host not found')
  assert.deepEqual(Object.keys(payload(blank)).sort(), ['code', 'error', 'hint', 'hintEn', 'ok', 'retryable'])
  // A blank id must be refused by the route, not by the core's own guard.
  assert.equal(core.calls.listDirectory.length, 1)
})

test('remote/read keeps the legacy window and the four-field answer', async () => {
  const { call, core } = build()
  const cases = [
    ['', REMOTE_READ_DEFAULT_BYTES],
    ['?maxBytes=4096', 4096],
    ['?maxBytes=1', REMOTE_READ_MIN_BYTES],
    ['?maxBytes=99999999', REMOTE_READ_MAX_BYTES],
    ['?maxBytes=abc', REMOTE_READ_DEFAULT_BYTES],
    ['?maxBytes=0', REMOTE_READ_DEFAULT_BYTES],
    ['?maxBytes=-5', REMOTE_READ_MIN_BYTES]
  ]
  for (const [query, expected] of cases) {
    core.calls.readText.length = 0
    const res = await call('/ssh-remote/remote/read', getRequest(`/ssh-remote/remote/read?hostId=${HOST_ID}&path=/a.txt${query ? `&${query.slice(1)}` : ''}`))
    assert.equal(res.statusCode, 200, `status for ${query || 'no query'}`)
    assert.equal(core.calls.readText[0].maxBytes, expected, `window for ${query || 'no query'}`)
  }
  // Exactly the four legacy fields: `bytes`/`size`/`mtimeMs` are core extras
  // this endpoint never promised.
  const res = await call('/ssh-remote/remote/read', getRequest(`/ssh-remote/remote/read?hostId=${HOST_ID}&path=/a.txt`))
  assert.deepEqual(Object.keys(payload(res)).sort(), ['binary', 'ok', 'path', 'text', 'truncated'])
})

test('remote/read reports a missing device as a plain 400', async () => {
  const { call } = build()
  const res = await call('/ssh-remote/remote/read', getRequest('/ssh-remote/remote/read?hostId=nope&path=/a.txt'))
  assert.equal(res.statusCode, 400)
  assert.deepEqual(payload(res), {
    ok: false,
    error: 'host not found',
    code: '',
    hint: '',
    hintEn: '',
    retryable: false
  })
})

test('remote/mkdir creates through the core and reports an illegal name with the coded body', async () => {
  const { call, core } = build()
  const ok = await call('/ssh-remote/remote/mkdir', postRequest('/ssh-remote/remote/mkdir', {
    hostId: HOST_ID,
    path: '/home/user',
    name: 'new dir'
  }))
  assert.equal(ok.statusCode, 200)
  assert.deepEqual(core.calls.makeDirectory, [{ hostId: HOST_ID, path: '/home/user', name: 'new dir' }])
  assert.deepEqual(payload(ok), { ok: true, path: '/home/user/new dir' })

  // §18.3 freezes the rejection as `file-missing`. Wave 7B (H-5) sends the same
  // coded contract as every other failure; the core's code (rather than a
  // re-classification of the Chinese sentence) supplies `code`/`hint`/`stage`.
  const bad = await call('/ssh-remote/remote/mkdir', postRequest('/ssh-remote/remote/mkdir', {
    hostId: HOST_ID,
    path: '/home/user',
    name: '..'
  }))
  assert.equal(bad.statusCode, 400)
  assert.equal(payload(bad).ok, false)
  assert.equal(payload(bad).error, '目录名不合法')
  assert.equal(payload(bad).code, 'file-missing')
  assert.equal(payload(bad).stage, 'file/missing')
  assert.equal(typeof payload(bad).hint, 'string')
})

// ── /ssh-remote/local/* ──────────────────────────────────────────────────

test('local/list lists folders only, with home and parent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-local-list-'))
  try {
    await writeFile(join(root, 'file.txt'), 'x')
    await readdir(root) // ensure the directory exists before the request
    const { call } = build()
    const res = await call('/ssh-remote/local/list', getRequest(`/ssh-remote/local/list?path=${encodeURIComponent(root)}`))
    assert.equal(res.statusCode, 200)
    const body = payload(res)
    assert.equal(body.ok, true)
    assert.equal(resolve(body.path), resolve(root))
    assert.equal(typeof body.home, 'string')
    // A plain file is not a folder: `/local/list` walks folders only.
    assert.ok(!body.entries.some((entry) => entry.name === 'file.txt'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('local/mkdir rejects a dotted name and creates a real folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-local-mkdir-'))
  try {
    const { call } = build()
    const bad = await call('/ssh-remote/local/mkdir', postRequest('/ssh-remote/local/mkdir', { path: root, name: '..' }))
    assert.equal(bad.statusCode, 400)
    assert.equal(payload(bad).error, '目录名不合法')

    const ok = await call('/ssh-remote/local/mkdir', postRequest('/ssh-remote/local/mkdir', { path: root, name: 'made' }))
    assert.equal(ok.statusCode, 200)
    assert.equal(resolve(payload(ok).path), resolve(join(root, 'made')))
    const rows = await readdir(root, { withFileTypes: true })
    assert.ok(rows.some((row) => row.name === 'made' && row.isDirectory()))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('local/list-files answers one folder\'s plain files and nothing else', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-local-files-'))
  try {
    await writeFile(join(root, 'b.txt'), 'bb')
    await writeFile(join(root, 'a.txt'), 'a')
    await writeFile(join(root, '.hidden'), 'h')
    const { call } = build()
    const res = await call('/ssh-remote/local/list-files', getRequest(`/ssh-remote/local/list-files?path=${encodeURIComponent(root)}`))
    assert.equal(res.statusCode, 200)
    const body = payload(res)
    assert.equal(body.ok, true)
    assert.equal(resolve(body.path), resolve(root))
    // Sorted by name, dotfiles included (they are ordinary files here), no
    // folders, no content — only name/path/size/mtime.
    assert.deepEqual(body.entries.map((entry) => entry.name), ['.hidden', 'a.txt', 'b.txt'])
    for (const entry of body.entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['mtime', 'name', 'path', 'size'])
      assert.equal(resolve(entry.path), resolve(join(root, entry.name)))
      assert.equal(typeof entry.size, 'number')
    }
    assert.equal(body.entries.find((entry) => entry.name === 'a.txt').size, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('local/list-files refuses a missing, relative or unreadable folder without spelling it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-local-files-bad-'))
  try {
    const { call } = build()

    const blank = await call('/ssh-remote/local/list-files', getRequest('/ssh-remote/local/list-files'))
    assert.equal(blank.statusCode, 400)
    assert.equal(payload(blank).code, 'file-missing')
    assert.equal(payload(blank).error, '缺少目录路径 path')

    const relative = await call('/ssh-remote/local/list-files', getRequest('/ssh-remote/local/list-files?path=sub/dir'))
    assert.equal(relative.statusCode, 400)
    assert.equal(payload(relative).code, 'file-missing')
    assert.equal(payload(relative).error, '只能列出本机的绝对路径目录')

    // A path that exists but is not a folder: the reason is named, the path is not.
    const filePath = join(root, 'plain.txt')
    await writeFile(filePath, 'x')
    const notDir = await call('/ssh-remote/local/list-files', getRequest(`/ssh-remote/local/list-files?path=${encodeURIComponent(filePath)}`))
    assert.equal(notDir.statusCode, 400)
    assert.equal(payload(notDir).code, 'file-missing')
    assert.equal(payload(notDir).error, '这个本机目录不存在或不可读')
    assert.equal(bodySpells(notDir, filePath), false, 'the failure body must not spell the requested folder')

    // A folder that does not exist takes the same path-free answer.
    const gonePath = join(root, 'never-created')
    const gone = await call('/ssh-remote/local/list-files', getRequest(`/ssh-remote/local/list-files?path=${encodeURIComponent(gonePath)}`))
    assert.equal(gone.statusCode, 400)
    assert.equal(payload(gone).error, '这个本机目录不存在或不可读')
    assert.equal(bodySpells(gone, gonePath), false)
    // The frozen 5-field DTO plus the stage derived from the code.
    assert.deepEqual(Object.keys(payload(gone)).sort(), ['action', 'code', 'error', 'hint', 'hintEn', 'ok', 'retryable', 'stage'].filter((key) => key in payload(gone)).sort())
    assert.equal(payload(gone).stage, 'file/missing')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('local/pick reports the four documented answers', async () => {
  // 1. no picker at all -> browse
  const bare = build()
  const browse = await bare.call('/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))
  assert.deepEqual(payload(browse), { ok: true, kind: 'browse' })

  // 2. a native capability that answers a path
  const native = build({
    ctx: {
      get: () => ({
        async capability() {
          return { kind: 'native', pick: async () => '/picked/dir' }
        }
      })
    }
  })
  const picked = await native.call('/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))
  assert.deepEqual(payload(picked), { ok: true, path: '/picked/dir' })

  // 3. a native capability that the user cancelled
  const cancelled = build({
    ctx: {
      get: () => ({
        async capability() {
          return { kind: 'native', pick: async () => '' }
        }
      })
    }
  })
  const cancelledRes = await cancelled.call('/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))
  assert.deepEqual(payload(cancelledRes), { ok: true, cancelled: true })

  // 4. a native capability that throws -> browse with the reason
  const failing = build({
    ctx: {
      get: () => ({
        async capability() {
          return {
            kind: 'native',
            pick: async () => {
              throw new Error('no OS dialog here')
            }
          }
        }
      })
    }
  })
  const fellBack = await failing.call('/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))
  assert.equal(fellBack.statusCode, 200)
  assert.equal(payload(fellBack).ok, true)
  assert.equal(payload(fellBack).kind, 'browse')
  assert.equal(payload(fellBack).reason, 'no OS dialog here')

  // A non-native capability also answers browse.
  const hosted = build({
    ctx: {
      get: () => ({
        async capability() {
          return { kind: 'host', pick: async () => '/nope' }
        }
      })
    }
  })
  const hostedRes = await hosted.call('/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))
  assert.deepEqual(payload(hostedRes), { ok: true, kind: 'browse' })
})

// ── /ssh-remote/files/* ──────────────────────────────────────────────────

test('files/stat renders the metadata the preview toolbar needs', async () => {
  const { call, core } = build()
  const res = await call('/ssh-remote/files/stat', getRequest(`/ssh-remote/files/stat?hostId=${HOST_ID}&path=/home/user/a.sh`))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(core.calls.stat, [{ hostId: HOST_ID, path: '/home/user/a.sh' }])
  const body = payload(res)
  assert.deepEqual(body, {
    ok: true,
    name: 'a.sh',
    // The requested spelling, not the resolved path: legacy echoed the request.
    path: '/home/user/a.sh',
    size: 12,
    mtime: '2023-11-14T22:13:20.000Z',
    // Integer bits in, three-digit octal text out.
    mode: '644',
    dir: false
  })
})

test('files/stat keeps the code-free 404 for a missing file and the 400 for a folder', async () => {
  const missing = build({ core: { stat: () => { throw codedError('file-missing', '文件不存在或不可读') } } })
  const missingRes = await missing.call('/ssh-remote/files/stat', getRequest(`/ssh-remote/files/stat?hostId=${HOST_ID}&path=/nope`))
  assert.equal(missingRes.statusCode, 404)
  assert.deepEqual(payload(missingRes), { ok: false, error: '文件不存在或不可读' })

  const noHost = await missing.call('/ssh-remote/files/stat', getRequest('/ssh-remote/files/stat?hostId=nope&path=/nope'))
  assert.equal(noHost.statusCode, 404)
  assert.deepEqual(payload(noHost), { ok: false, error: '文件不存在或不可读' })

  const directory = build({ core: { stat: () => { throw codedError('file-is-directory', '该路径是目录，不能当作文件打开') } } })
  const directoryRes = await directory.call('/ssh-remote/files/stat', getRequest(`/ssh-remote/files/stat?hostId=${HOST_ID}&path=/home`))
  assert.equal(directoryRes.statusCode, 400)
  assert.equal(payload(directoryRes).error, '该路径是目录，不能当作文件打开')
})

test('files/preview clamps its window and reports the full preview shape', async () => {
  const { call, core } = build()
  const cases = [
    ['', PREVIEW_MAX_BYTES],
    ['?maxBytes=4096', 4096],
    ['?maxBytes=1', PREVIEW_MIN_BYTES],
    ['?maxBytes=99999999', PREVIEW_MAX_BYTES],
    ['?maxBytes=abc', PREVIEW_MAX_BYTES]
  ]
  for (const [query, expected] of cases) {
    core.calls.readText.length = 0
    const res = await call('/ssh-remote/files/preview', getRequest(`/ssh-remote/files/preview?hostId=${HOST_ID}&path=/a.txt${query ? `&${query.slice(1)}` : ''}`))
    assert.equal(res.statusCode, 200, `status for ${query || 'no query'}`)
    assert.equal(core.calls.readText[0].maxBytes, expected, `window for ${query || 'no query'}`)
    assert.equal(payload(res).limit, expected)
  }
  const res = await call('/ssh-remote/files/preview', getRequest(`/ssh-remote/files/preview?hostId=${HOST_ID}&path=/a.txt`))
  assert.deepEqual(payload(res), {
    ok: true,
    limit: PREVIEW_MAX_BYTES,
    name: 'a.txt',
    path: '/a.txt',
    text: 'hello',
    bytes: 5,
    size: 5,
    mtime: '2023-11-14T22:13:20.000Z',
    truncated: false,
    binary: false
  })
})

test('files/download streams raw bytes for an SSH device and closes the stream', async () => {
  let closes = 0
  const { call, core } = build({
    core: {
      openReadStream: () => ({
        stream: Readable.from([Buffer.from('hello '), Buffer.from('world')]),
        size: 11,
        close: () => {
          closes += 1
        }
      })
    }
  })
  const res = await call('/ssh-remote/files/download', getRequest(`/ssh-remote/files/download?hostId=${HOST_ID}&path=/home/user/报告.txt`), { stream: true })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body, 'hello world')
  assert.equal(res.headers['content-type'], 'application/octet-stream')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.headers['content-length'], '11')
  // RFC 5987: the UTF-8 filename survives the header, `'()*` are escaped.
  assert.match(res.headers['content-disposition'], /^attachment; filename\*=UTF-8''/u)
  assert.match(res.headers['content-disposition'], /%E6%8A%A5%E5%91%8A\.txt/u)
  assert.equal(closes, 1)
  assert.deepEqual(core.calls.openReadStream, [{ hostId: HOST_ID, path: '/home/user/报告.txt' }])
})

test('files/download answers base64 for a device that cannot stream', async () => {
  const { call, core } = build({
    hosts: { [HOST_ID]: { id: HOST_ID, name: '容器', kind: 'docker' } },
    core: { readBytes: () => ({ path: '/a.bin', buffer: Buffer.from('abc'), size: 3, mtimeMs: 0, mode: 0o644 }) }
  })
  const res = await call('/ssh-remote/files/download', getRequest(`/ssh-remote/files/download?hostId=${HOST_ID}&path=/a.bin`), { stream: true })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), { ok: true, name: 'a.bin', size: 3, data: Buffer.from('abc').toString('base64') })
  assert.deepEqual(core.calls.readBytes, [{ hostId: HOST_ID, path: '/a.bin', maxBytes: DOWNLOAD_FALLBACK_MAX }])
  // No raw channel is opened for a non-SSH device (§18: WSL/Docker refuse it).
  assert.deepEqual(core.calls.openReadStream, [])
})

test('files/download keeps the JSON carrier even for SSH when the response cannot stream', async () => {
  const { call, core } = build()
  const res = await call('/ssh-remote/files/download', getRequest(`/ssh-remote/files/download?hostId=${HOST_ID}&path=/a.bin`))
  assert.equal(res.statusCode, 200)
  assert.equal(payload(res).ok, true)
  assert.equal(core.calls.readBytes.length, 1)
  assert.deepEqual(core.calls.openReadStream, [])
})

test('files/download maps an unknown SFTP failure to the code-free 404', async () => {
  const { call } = build({
    core: {
      readBytes: () => {
        throw Object.assign(new Error('No such file'), { code: 2 })
      }
    }
  })
  const res = await call('/ssh-remote/files/download', getRequest(`/ssh-remote/files/download?hostId=${HOST_ID}&path=/nope`))
  assert.equal(res.statusCode, 404)
  assert.deepEqual(payload(res), { ok: false, error: '文件不存在或不可读' })
})

test('files/open-local resolves the device and keeps the legacy unknown-device wording', async () => {
  const { call, editor } = build()
  const ok = await call('/ssh-remote/files/open-local', postRequest('/ssh-remote/files/open-local', { hostId: HOST_ID, path: '/a.txt' }))
  assert.equal(ok.statusCode, 200)
  assert.deepEqual(editor.calls.openLocal, [{ hostId: HOST_ID, path: '/a.txt' }])
  assert.deepEqual(payload(ok), { ok: true, editId: 'e1', remotePath: '/a.txt', localPath: 'C:\\temp\\e1.txt' })

  const unknown = await call('/ssh-remote/files/open-local', postRequest('/ssh-remote/files/open-local', { hostId: 'nope', path: '/a.txt' }))
  assert.equal(unknown.statusCode, 400)
  assert.equal(payload(unknown).code, 'editor-unavailable')
  assert.equal(payload(unknown).error, '设备不存在或已删除')
  assert.equal(payload(unknown).stage, 'file/editor-unavailable')
})

test('files/edit-status and files/conflict-diff pass the id straight through', async () => {
  const { call, editor } = build()
  const status = await call('/ssh-remote/files/edit-status', getRequest('/ssh-remote/files/edit-status?editId=e1'))
  assert.equal(status.statusCode, 200)
  assert.deepEqual(payload(status), { ok: true, editId: 'e1', state: 'open' })
  assert.deepEqual(editor.calls.status, ['e1'])

  const diff = await call('/ssh-remote/files/conflict-diff', getRequest('/ssh-remote/files/conflict-diff?editId=e1'))
  assert.equal(diff.statusCode, 200)
  // A session that cannot be diffed is still a 200 with `available:false`.
  assert.deepEqual(payload(diff), { ok: true, available: false, reason: 'no-conflict' })
  assert.deepEqual(editor.calls.conflictDiff, ['e1'])

  const gone = build({ editor: fakeEditor({ status: () => { throw codedError('edit-not-found') } }) })
  const goneRes = await gone.call('/ssh-remote/files/edit-status', getRequest('/ssh-remote/files/edit-status?editId=gone'))
  assert.equal(goneRes.statusCode, 404)
  assert.deepEqual(payload(goneRes), { ok: false, error: '编辑会话不存在或已结束' })
})

test('files/upload reports the conflict as a 409 with both sides\' fingerprints', async () => {
  const conflict = Object.assign(codedError('file-remote-changed'), {
    localSha256: 'aaa',
    localSize: 10,
    remoteSha256: 'bbb',
    remoteMtimeMs: 1700000000000,
    remoteSize: 12
  })
  const { call, editor } = build({ editor: fakeEditor({ upload: () => { throw conflict } }) })
  const res = await call('/ssh-remote/files/upload', postRequest('/ssh-remote/files/upload', { editId: 'e1' }))
  assert.equal(res.statusCode, 409)
  const body = payload(res)
  assert.deepEqual(body, {
    ok: false,
    code: 'file-remote-changed',
    error: '远端文件已变化，未覆盖',
    message: '远端文件已变化，未覆盖',
    localSha256: 'aaa',
    localSize: 10,
    remoteSha256: 'bbb',
    remoteMtimeMs: 1700000000000,
    remoteSize: 12,
    // The catalog half is `enrichFailure`'s work on an explicit code — the same
    // addition the legacy body got, because both go through `sendJson`.
    hint: ERROR_CATALOG['file-remote-changed'].hint,
    hintEn: ERROR_CATALOG['file-remote-changed'].hintEn,
    retryable: ERROR_CATALOG['file-remote-changed'].retryable,
    stage: 'file/remote-changed'
  })

  const ok = build()
  const okRes = await ok.call('/ssh-remote/files/upload', postRequest('/ssh-remote/files/upload', { editId: 'e1', force: true }))
  assert.equal(okRes.statusCode, 200)
  assert.deepEqual(ok.editor.calls.upload, [{ id: 'e1', force: true }])
})

test('files/upload and files/stop-edit keep their generic failure mapping', async () => {
  const failure = build({
    editor: fakeEditor({
      upload: () => {
        const error = Object.assign(new Error('写入失败'), { code: 'runtime-permission', outcome: 'unknown' })
        throw error
      }
    })
  })
  const res = await failure.call('/ssh-remote/files/upload', postRequest('/ssh-remote/files/upload', { editId: 'e1' }))
  assert.equal(res.statusCode, 400)
  assert.equal(payload(res).code, 'runtime-permission')
  // `outcome` is additive: the client uses it to avoid a blind retry.
  assert.equal(payload(res).outcome, 'unknown')

  // A malformed JSON body is a request error, not an editor failure.
  const malformed = Readable.from([Buffer.from('{not json')])
  malformed.method = 'POST'
  malformed.url = '/ssh-remote/files/stop-edit'
  const { call } = build()
  const bad = await call('/ssh-remote/files/stop-edit', malformed)
  assert.equal(bad.statusCode, 400)
  assert.equal(payload(bad).ok, false)
})

test('files/discard-local and files/stop-edit answer the legacy success shapes', async () => {
  const { call, editor } = build()
  const discarded = await call('/ssh-remote/files/discard-local', postRequest('/ssh-remote/files/discard-local', { editId: 'e1' }))
  assert.equal(discarded.statusCode, 200)
  assert.deepEqual(payload(discarded), { ok: true, editId: 'e1', discarded: true })

  const stopped = await call('/ssh-remote/files/stop-edit', postRequest('/ssh-remote/files/stop-edit', { editId: 'e1' }))
  assert.equal(stopped.statusCode, 200)
  assert.deepEqual(payload(stopped), { ok: true, stopped: true })
  assert.deepEqual(editor.calls.stop, ['e1'])
  assert.deepEqual(editor.calls.discardLocal, ['e1'])
})

// ── /ssh-remote/transfer/* ───────────────────────────────────────────────

test('transfer/enqueue forwards an upload as paths only', async () => {
  const { call, transfer } = build()
  const localPath = join(tmpdir(), 'dsh-enqueue', 'a.txt')
  const res = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    hostId: HOST_ID,
    op: 'upload',
    localPaths: [localPath],
    remoteDir: '/home/user',
    conflict: 'overwrite'
  }))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(transfer.calls.enqueueUpload, [{
    hostId: HOST_ID,
    localPaths: [localPath],
    remoteDir: '/home/user',
    conflict: 'overwrite'
  }])
  assert.equal(payload(res).task.id, 'transfer-m1-aa11')

  const download = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    hostId: HOST_ID,
    op: 'download',
    remotePaths: ['/home/user/a.txt'],
    localDir: join(tmpdir(), 'dsh-downloads')
  }))
  assert.equal(download.statusCode, 200)
  assert.deepEqual(transfer.calls.enqueueDownload, [{
    hostId: HOST_ID,
    remotePaths: ['/home/user/a.txt'],
    localDir: join(tmpdir(), 'dsh-downloads'),
    conflict: ''
  }])
  assert.equal(payload(download).task.op, 'download')
})

test('transfer/enqueue refuses inline content, a relative source and a bad op', async () => {
  const { call, transfer } = build()
  const inline = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    hostId: HOST_ID,
    op: 'upload',
    localPaths: ['/tmp/a.txt'],
    remoteDir: '/home/user',
    content: 'aGVsbG8='
  }))
  assert.equal(inline.statusCode, 400)
  assert.equal(payload(inline).error, '上传只接受本机路径，不接受文件内容（字节由 Host 侧流式读取）')

  const relative = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    hostId: HOST_ID,
    op: 'upload',
    localPaths: ['a.txt'],
    remoteDir: '/home/user'
  }))
  assert.equal(relative.statusCode, 400)
  assert.equal(payload(relative).code, 'transfer-source-missing')
  assert.equal(payload(relative).error, '上传只接受本机的绝对路径')
  assert.equal(payload(relative).stage, 'file/transfer-source-missing')

  const badOp = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    hostId: HOST_ID,
    op: 'move'
  }))
  assert.equal(badOp.statusCode, 400)
  assert.equal(payload(badOp).error, 'op 只能是 upload 或 download')

  const noHost = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    op: 'upload',
    localPaths: ['/tmp/a.txt']
  }))
  assert.equal(noHost.statusCode, 400)
  assert.equal(payload(noHost).error, '缺少设备 id')

  const unknownHost = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    hostId: 'nope',
    op: 'upload',
    localPaths: ['/tmp/a.txt'],
    remoteDir: '/home/user'
  }))
  assert.equal(unknownHost.statusCode, 404)
  assert.equal(payload(unknownHost).code, 'host-not-found')
  assert.equal(payload(unknownHost).error, '设备不存在或已被删除')

  assert.deepEqual(transfer.calls.enqueueUpload, [])
  assert.deepEqual(transfer.calls.enqueueDownload, [])
})

test('transfer/enqueue masks a local path that leaks into a manager failure', async () => {
  const localDir = join(tmpdir(), 'dsh-secret-folder', 'inside')
  const { call, logs } = build({
    transfer: fakeTransfer({
      enqueueUpload: () => {
        throw Object.assign(new Error(`ENOENT: no such file or directory, stat '${localDir}'`), { code: 'transfer-source-missing' })
      }
    })
  })
  const res = await call('/ssh-remote/transfer/enqueue', postRequest('/ssh-remote/transfer/enqueue', {
    hostId: HOST_ID,
    op: 'upload',
    localPaths: [localDir],
    remoteDir: '/home/user'
  }))
  assert.equal(res.statusCode, 400)
  assert.equal(payload(res).code, 'transfer-source-missing')
  assert.equal(bodySpells(res, localDir), false, 'the failure body must not spell a local path')
  assert.match(payload(res).error, /\[local path\]/u)
  // The plugin log line goes through the same masking, so it cannot leak either.
  assert.equal(logs.length, 1)
  assert.equal(logs[0].level, 'warn')
  assert.ok(!logs[0].message.includes(localDir), `log leaked the path: ${logs[0].message}`)
})

test('transfer/status, cancel and retry answer the snapshot or the gone 404', async () => {
  const { call, transfer } = build()
  const status = await call('/ssh-remote/transfer/status', getRequest('/ssh-remote/transfer/status?id=t1'))
  assert.equal(status.statusCode, 200)
  assert.equal(payload(status).task.id, 't1')
  assert.deepEqual(transfer.calls.snapshot, ['t1'])

  const cancel = await call('/ssh-remote/transfer/cancel', postRequest('/ssh-remote/transfer/cancel', { id: 't1' }))
  assert.equal(cancel.statusCode, 200)
  assert.equal(payload(cancel).task.state, 'cancelled')

  const retry = await call('/ssh-remote/transfer/retry', postRequest('/ssh-remote/transfer/retry', { id: 't1' }))
  assert.equal(retry.statusCode, 200)
  assert.equal(payload(retry).task.attempts, 1)

  for (const [routePath, req] of [
    ['/ssh-remote/transfer/status', getRequest('/ssh-remote/transfer/status?id=gone')],
    ['/ssh-remote/transfer/cancel', postRequest('/ssh-remote/transfer/cancel', { id: 'gone' })],
    ['/ssh-remote/transfer/retry', postRequest('/ssh-remote/transfer/retry', { id: 'gone' })]
  ]) {
    const res = await call(routePath, req)
    assert.equal(res.statusCode, 404, `404 for ${routePath}`)
    assert.equal(payload(res).code, 'transfer-not-found')
    assert.equal(payload(res).error, '传输任务不存在或已过期')
  }

  for (const [routePath, req] of [
    ['/ssh-remote/transfer/status', getRequest('/ssh-remote/transfer/status')],
    ['/ssh-remote/transfer/cancel', postRequest('/ssh-remote/transfer/cancel', {})],
    ['/ssh-remote/transfer/retry', postRequest('/ssh-remote/transfer/retry', {})]
  ]) {
    const res = await call(routePath, req)
    assert.equal(res.statusCode, 400, `400 for ${routePath}`)
    assert.equal(payload(res).error, '缺少任务 id')
  }
})

test('transfer/retry maps a busy task to 409', async () => {
  const { call } = build({
    transfer: fakeTransfer({
      retry: () => {
        throw codedError('transfer-busy', '这个任务还在传输中')
      }
    })
  })
  const res = await call('/ssh-remote/transfer/retry', postRequest('/ssh-remote/transfer/retry', { id: 't1' }))
  assert.equal(res.statusCode, 409)
  assert.equal(payload(res).code, 'transfer-busy')
})

test('transfer/list filters by host and masks a snapshot failure', async () => {
  const localDir = join(tmpdir(), 'dsh-list-secret')
  const { call } = build({
    transfer: fakeTransfer({
      list: () => [
        snapshot(),
        snapshot({ id: 'transfer-m2-bb22', hostId: 'h2', op: 'download' }),
        snapshot({
          id: 'transfer-m3-cc33',
          hostId: 'h2',
          state: 'failed',
          error: {
            code: 'transfer-permission-denied',
            message: `EACCES: permission denied, open '${localDir}'`,
            hint: '',
            hintEn: '',
            retryable: false
          }
        })
      ]
    })
  })
  const all = await call('/ssh-remote/transfer/list', getRequest('/ssh-remote/transfer/list'))
  assert.equal(all.statusCode, 200)
  assert.equal(payload(all).tasks.length, 3)
  // The frozen snapshot key is `task`/`tasks`, never `job`.
  assert.equal('job' in payload(all), false)

  const one = await call('/ssh-remote/transfer/list', getRequest(`/ssh-remote/transfer/list?hostId=${HOST_ID}`))
  assert.deepEqual(payload(one).tasks.map((task) => task.id), ['transfer-m1-aa11'])

  const failed = payload(all).tasks.find((task) => task.id === 'transfer-m3-cc33')
  assert.equal(failed.error.code, 'transfer-permission-denied')
  assert.equal(bodySpells(all, localDir), false, 'a snapshot failure must not spell a local path')
})

// ── wiring entry ─────────────────────────────────────────────────────────

/** A core good enough for `apply()` to build both real managers. */
function wiringCore(overrides = {}) {
  const made = makeCore()
  const registered = []
  const released = []
  const root = overrides.root
  const service = {
    ...made.core,
    files: {
      ...made.core.files,
      async writeBytes() {},
      async openWriteStream() {
        throw codedError('file-missing', '这个通道不支持流式写入')
      },
      async moveIntoPlace() {},
      async chmod() {},
      async unlink() {},
      async localScratchRoot() {
        return join(root, 'edit')
      }
    },
    routes: {
      register(owner, definitions) {
        registered.push({ owner, definitions })
        let active = true
        return () => {
          if (!active) return
          active = false
          released.push('routes')
        }
      }
    }
  }
  return { service, registered, released }
}

test('the files entry wires 21 routes under its own owner and stays dormant without a core', async () => {
  const module = await import('../packages/files/index.js')
  assert.equal(module.CORE_SERVICE, CORE_NAME)

  const events = []
  const logger = { warn: (message, payload) => events.push({ message, payload }) }

  // No core at all.
  let lookups = 0
  const disposeMissing = module.apply({
    get() {
      lookups += 1
      return null
    },
    logger
  })
  assert.equal(lookups, 1)
  assert.equal(typeof disposeMissing, 'function')
  assert.doesNotThrow(() => disposeMissing())
  assert.equal(events.at(-1).payload.reason, 'core-service-unavailable')

  // Incompatible contract / missing capability.
  for (const invalidCore of [
    { contract: { name: CORE_NAME, version: 2 }, capabilities: { files: true } },
    { contract: { name: CORE_NAME, version: 1 }, capabilities: { files: false } },
    { contract: { name: CORE_NAME, version: 1 }, capabilities: {} }
  ]) {
    const dispose = module.apply({ get: () => invalidCore, logger })
    assert.equal(typeof dispose, 'function')
    assert.doesNotThrow(() => dispose())
    assert.equal(events.at(-1).payload.state, 'dormant')
  }

  // A compatible core: the real managers are built and the routes mounted.
  const root = await mkdtemp(join(tmpdir(), 'dsh-files-entry-'))
  try {
    const { service, registered, released } = wiringCore({ root })
    const before = events.length
    const dispose = module.apply({ get: () => service, logger })
    assert.equal(typeof dispose, 'function')
    assert.equal(events.length, before, 'a wired core reports no dormant diagnostic')
    assert.equal(registered.length, 1)
    assert.equal(registered[0].owner, '@looooong/dsh-ssh-files')
    assert.equal(registered[0].definitions.length, 21)
    for (const definition of registered[0].definitions) {
      assert.equal(definition.kind, 'exact')
      assert.equal(typeof definition.handler, 'function')
      assert.ok(PREFIXES.some((prefix) => definition.path.startsWith(`${prefix}/`)), `unowned prefix: ${definition.path}`)
    }
    assert.doesNotThrow(() => dispose())
    assert.deepEqual(released, ['routes'])
    assert.doesNotThrow(() => dispose(), 'the disposer is idempotent')
    assert.deepEqual(released, ['routes'], 'a second dispose must not release anything twice')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the files entry reports a failed wiring instead of half-activating', async () => {
  const module = await import('../packages/files/index.js')
  const events = []
  const root = await mkdtemp(join(tmpdir(), 'dsh-files-entry-bad-'))
  try {
    const { service, released } = wiringCore({ root })
    // A registry that forgets the disposer is a wiring bug, not a runtime state.
    const broken = {
      ...service,
      routes: {
        register(owner, definitions) {
          assert.equal(owner, '@looooong/dsh-ssh-files')
          assert.equal(definitions.length, 21)
          return undefined
        }
      }
    }
    const dispose = module.apply({ get: () => broken, logger: { warn: (message, payload) => events.push({ message, payload }) } })
    assert.equal(typeof dispose, 'function')
    assert.equal(events.at(-1).payload.state, 'dormant')
    assert.equal(events.at(-1).payload.reason, 'files-wiring-failed')
    assert.doesNotThrow(() => dispose())
    assert.deepEqual(released, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('registerFilesRoutes forwards path, handler and methods to a route carrier', () => {
  const mounted = []
  const made = makeCore()
  const routes = registerFilesRoutes({
    core: made.core,
    editor: fakeEditor(),
    transfer: fakeTransfer(),
    route(routePath, handler, methods) {
      mounted.push({ path: routePath, handler, methods })
    }
  })
  assert.equal(routes.length, 21)
  assert.equal(mounted.length, 21)
  for (const [index, item] of mounted.entries()) {
    assert.equal(item.path, routes[index].path)
    assert.equal(typeof item.handler, 'function')
    assert.deepEqual(item.methods, routes[index].methods)
  }
})

test('createFilesRoutes rejects an incomplete core or a missing manager', () => {
  const made = makeCore()
  assert.throws(() => createFilesRoutes({}), /core service/u)
  assert.throws(() => createFilesRoutes({ core: { files: {}, state: {} }, editor: fakeEditor(), transfer: fakeTransfer() }), /core\.files\./u)
  assert.throws(() => createFilesRoutes({ core: made.core, transfer: fakeTransfer() }), /EditorManager/u)
  assert.throws(() => createFilesRoutes({ core: made.core, editor: fakeEditor() }), /TransferManager/u)
})
