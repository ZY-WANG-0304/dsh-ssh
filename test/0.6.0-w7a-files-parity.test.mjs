// 0.6.0 Wave 7B (audit H-5): the split files package must answer `/remote/*`
// and `/local/*` failures with the same body the legacy monolith sends.
//
// 人话版背景（给不熟悉这条链路的读者）：
//
// * 「单体」= 旧插件把全部路由放在 `lib/routes/*.js` 里跑；「拆分包」= 0.6.0 把
//   文件能力拆成独立包 `packages/files`，远端操作改走一个冻结的 core service。
//   两条链路上同一件事（例如「远端目录没权限」）应该给浏览器**同一个失败体**，
//   否则客户端按字段分支（有没有 code/hint）时，两种安装形态表现不一样。
// * 单体对 `/remote/*`、`/local/*` 的失败统一走 `sendRedactedError`，输出
//   `{ok,error,code,hint,hintEn,retryable}`（code 能对应到错误目录时再带可选
//   `stage`/`action`）。拆分包此前对其中 6 个出口只回 `{ok,error}` 两字段，
//   而且 `sendJson` 的 `enrichFailure` 会按文案猜错误码：本机 fs 的
//   `EACCES: permission denied …` 被猜成 `runtime-permission`，套上「远端目录
//   不可写」的 hint——方向完全反了（本机文件读不了，却让用户去查远端权限）。
// * W7B 的修法：这 7 个出口统一用 core 的 5 字段 `redactError` DTO + `ok`，
//   与单体的 `sendRedactedError` 同形；本机 errno（EACCES/ENOENT/EEXIST…）不是
//   错误目录里的码，所以 **不会** 被补 remote-runtime 的 hint；只有远端运行时
//   类错误（例如 code 为 `runtime-permission`）才会带那条 hint。
//
// 本文件用同一个失败分别驱动两张路由表，再逐字段比较响应体。修复前它是红的：
// 2 字段 vs 6 字段、code 与 hint 也不同。修复后应当全绿。
//
// 假对象说明：单体侧注入假的 `store`/`manager`（远端操作由 manager 抛错）；
// 拆分包侧注入假 core，但 `redactError` 委托给真实的 `redactText` 并按真实
// `packages/host-core/files-access.js` 的规则组 5 字段 DTO，所以这里测的是路由
// 的响应形状，不是一个「怎么答都行」的空壳 stub。

import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { ERROR_CATALOG } from '../lib/errors.js'
import { registerFileRoutes } from '../lib/routes/files.js'
import { redactText } from '../lib/util.js'
import { createFilesRoutes } from '../packages/files/routes.js'

const HOST_ID = 'h-parity'
const REMOTE = '/ssh-remote/remote'
const LOCAL = '/ssh-remote/local'

// The 6-field legacy failure body. `stage`/`action` are optional evidence fields
// and are compared separately, so this is the mandatory core set.
const FAILURE_KEYS = ['code', 'error', 'hint', 'hintEn', 'ok', 'retryable'].sort()

// ── request/response doubles ─────────────────────────────────────────────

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

function payload(res) {
  return JSON.parse(res.body)
}

function bodySpells(res, value) {
  const text = String(value || '')
  if (!text) return false
  return res.body.includes(text) || res.body.includes(JSON.stringify(text).slice(1, -1))
}

function codedError(code, message) {
  const error = new Error(message || code)
  error.code = code
  return error
}

/** Local copy of `lib/util.js` errorText, the one the core DTO uses. */
function errorText(error) {
  if (error instanceof Error) return error.message || String(error)
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

// ── stores ───────────────────────────────────────────────────────────────

/**
 * One store shared by both sides: the legacy routes read `host()` and the fake
 * core uses the same object as the redaction context, which is why the two
 * bodies can be compared byte for byte (same root, same masking).
 */
function makeStore(root) {
  return {
    root,
    hosts: [],
    workspaces: [],
    settings: {},
    host: (id) => (String(id) === HOST_ID ? { id: HOST_ID, name: '构建机', kind: 'ssh' } : null)
  }
}

// ── legacy (monolith) harness ───────────────────────────────────────────

function buildLegacy({ store, manager = {}, ctx = { get: () => null } }) {
  const routes = new Map()
  registerFileRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx,
    store,
    pool: {},
    manager,
    jobs: {},
    bridge: null,
    log: () => {}
  })
  const call = async (path, req) => {
    const res = fakeResponse()
    const handler = routes.get(path)
    assert.ok(handler, `legacy route not registered: ${path}`)
    await handler(req, res)
    return res
  }
  return { call, routes }
}

// ── split package harness ───────────────────────────────────────────────

/**
 * The frozen §18 core surface the routes consume. `redactError` mirrors
 * `packages/host-core/files-access.js:716-734` against the shared store, so a
 * route that forgets to pass its request paths would fail the leak assertions
 * instead of being masked by a helpful stub.
 */
function makeCore({ store, files = {} }) {
  const hosts = { [HOST_ID]: { id: HOST_ID, name: '构建机', kind: 'ssh' } }
  const fallback = async () => {
    throw new Error('unexpected core call')
  }
  return {
    contract: { name: '@looooong/dsh-ssh-core', version: 1 },
    capabilities: { terminal: false, files: true },
    state: {
      async getSettings() {
        return {}
      },
      async listHosts() {
        return Object.values(hosts)
      },
      async getHost(id) {
        if (typeof id !== 'string' || !id.trim()) throw new TypeError('Expected nonempty host ID')
        return hosts[id] ?? null
      }
    },
    files: {
      listDirectory: files.listDirectory ?? fallback,
      readText: files.readText ?? fallback,
      stat: files.stat ?? fallback,
      readBytes: files.readBytes ?? fallback,
      openReadStream: files.openReadStream ?? fallback,
      makeDirectory: files.makeDirectory ?? fallback,
      redactError(error, options = {}) {
        const code = String(error?.code || '')
        const catalog = code ? ERROR_CATALOG[code] : null
        const paths = Array.isArray(options?.paths)
          ? options.paths.filter((value) => typeof value === 'string' && value)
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
}

function fakeEditor() {
  return {
    async openLocal() {
      throw new Error('unexpected editor call')
    }
  }
}

function fakeTransfer() {
  const unused = async () => {
    throw new Error('unexpected transfer call')
  }
  return { enqueueUpload: unused, enqueueDownload: unused }
}

function buildSplit({ store, files, ctx = { get: () => null } }) {
  const routes = createFilesRoutes({
    core: makeCore({ store, files }),
    editor: fakeEditor(),
    transfer: fakeTransfer(),
    ctx,
    log: () => {}
  })
  const byPath = new Map(routes.map((route) => [route.path, route]))
  const call = async (path, req) => {
    const res = fakeResponse()
    const route = byPath.get(path)
    assert.ok(route, `split route not registered: ${path}`)
    await route.handler(req, res)
    return res
  }
  return { call, routes }
}

// ── shared assertions ────────────────────────────────────────────────────

const RUNTIME_PERMISSION_HINT = ERROR_CATALOG['runtime-permission'].hint

/**
 * Both route tables answered the same failure: the body keys, the values and —
 * for the failures whose legacy answer is shaped like this — the whole body
 * must agree. `rawKeys` is the exact expected key list (sorted).
 */
function assertSameFailure(legacyRes, splitRes, { code, expectedKeys = FAILURE_KEYS } = {}) {
  assert.equal(legacyRes.statusCode, 400, 'legacy answers 400')
  assert.equal(splitRes.statusCode, 400, 'split answers 400')
  const legacyBody = payload(legacyRes)
  const splitBody = payload(splitRes)
  assert.deepEqual(Object.keys(legacyBody).sort(), expectedKeys, 'legacy shape is the frozen failure contract')
  assert.deepEqual(Object.keys(splitBody).sort(), expectedKeys, 'split shape must match the monolith exactly')
  assert.equal(splitBody.code, legacyBody.code, 'code parity')
  assert.equal(splitBody.hint, legacyBody.hint, 'hint parity')
  if (code !== undefined) assert.equal(splitBody.code, code, 'expected code')
  assert.deepEqual(splitBody, legacyBody, 'the two failure bodies must be byte-equivalent')
  return { legacyBody, splitBody }
}

/** A local-filesystem / errno failure must not inherit the remote-runtime hint. */
function assertNotRemoteHint(body) {
  assert.notEqual(body.hint, RUNTIME_PERMISSION_HINT, 'local fs failures must not get the remote-runtime hint')
  assert.equal(body.hint, '', 'errno failures have no catalog hint')
}

// ── /remote/* EACCES: the same failure on both sides ────────────────────

test('remote/list EACCES: legacy and split answer the same 6-field body, no remote hint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-remote-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = makeStore(root)
  const secret = join(root, 'remote-secret')
  const denied = () => codedError('EACCES', `EACCES: permission denied, scandir '${secret}'`)

  const legacy = buildLegacy({ store, manager: { listRemoteDirs: async () => { throw denied() } } })
  const split = buildSplit({ store, files: { listDirectory: async () => { throw denied() } } })

  const req = () => getRequest(`${REMOTE}/list?hostId=${HOST_ID}&path=/home/user`)
  const { legacyBody, splitBody } = assertSameFailure(await legacy.call(`${REMOTE}/list`, req()), await split.call(`${REMOTE}/list`, req()), { code: 'EACCES' })
  assertNotRemoteHint(legacyBody)
  assertNotRemoteHint(splitBody)
  assert.equal(bodySpells(await legacy.call(`${REMOTE}/list`, req()), secret), false)
})

test('remote/read EACCES: legacy and split answer the same 6-field body, no remote hint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-read-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = makeStore(root)
  const secret = join(root, 'remote-secret')
  const denied = () => codedError('EACCES', `EACCES: permission denied, open '${secret}'`)

  const legacy = buildLegacy({ store, manager: { readRemoteFile: async () => { throw denied() } } })
  const split = buildSplit({ store, files: { readText: async () => { throw denied() } } })

  const req = () => getRequest(`${REMOTE}/read?hostId=${HOST_ID}&path=/a.txt`)
  const { legacyBody, splitBody } = assertSameFailure(await legacy.call(`${REMOTE}/read`, req()), await split.call(`${REMOTE}/read`, req()), { code: 'EACCES' })
  assertNotRemoteHint(legacyBody)
  assertNotRemoteHint(splitBody)
})

test('remote/mkdir EACCES: legacy and split answer the same 6-field body, no remote hint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-mkdir-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = makeStore(root)
  const secret = join(root, 'remote-secret')
  const denied = () => codedError('EACCES', `EACCES: permission denied, mkdir '${secret}'`)

  const legacy = buildLegacy({ store, manager: { makeRemoteDir: async () => { throw denied() } } })
  const split = buildSplit({ store, files: { makeDirectory: async () => { throw denied() } } })

  const req = () => postRequest(`${REMOTE}/mkdir`, { hostId: HOST_ID, path: '/home/user', name: 'new dir' })
  const { legacyBody, splitBody } = assertSameFailure(await legacy.call(`${REMOTE}/mkdir`, req()), await split.call(`${REMOTE}/mkdir`, req()), { code: 'EACCES' })
  assertNotRemoteHint(legacyBody)
  assertNotRemoteHint(splitBody)
})

// ── /local/* real-filesystem failures ──────────────────────────────────

test('local/list ENOENT: legacy and split answer the same 6-field body, no remote hint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-local-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = makeStore(root)
  const missing = join(root, 'missing-folder')

  const legacy = buildLegacy({ store })
  const split = buildSplit({ store, files: {} })

  const req = () => getRequest(`${LOCAL}/list?path=${encodeURIComponent(missing)}`)
  const { legacyBody, splitBody } = assertSameFailure(await legacy.call(`${LOCAL}/list`, req()), await split.call(`${LOCAL}/list`, req()), { code: 'ENOENT' })
  assertNotRemoteHint(legacyBody)
  assertNotRemoteHint(splitBody)
  assert.equal(bodySpells(await split.call(`${LOCAL}/list`, req()), missing), false)
})

test('local/mkdir EEXIST: legacy and split answer the same 6-field body, no remote hint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-mkdir-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'taken'))
  const store = makeStore(root)

  const legacy = buildLegacy({ store })
  const split = buildSplit({ store, files: {} })

  const req = () => postRequest(`${LOCAL}/mkdir`, { path: root, name: 'taken' })
  const { legacyBody, splitBody } = assertSameFailure(await legacy.call(`${LOCAL}/mkdir`, req()), await split.call(`${LOCAL}/mkdir`, req()), { code: 'EEXIST' })
  assertNotRemoteHint(legacyBody)
  assertNotRemoteHint(splitBody)
})

test('local/pick outer EACCES: legacy and split answer the same 6-field body, no remote hint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-pick-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = makeStore(root)
  const secret = join(root, 'private', 'dialog-target')
  const ctx = {
    get() {
      throw codedError('EACCES', `EACCES: permission denied, open '${secret}'`)
    }
  }

  const legacy = buildLegacy({ store, ctx })
  const split = buildSplit({ store, files: {}, ctx })

  const req = () => postRequest(`${LOCAL}/pick`, {})
  const { legacyBody, splitBody } = assertSameFailure(await legacy.call(`${LOCAL}/pick`, req()), await split.call(`${LOCAL}/pick`, req()), { code: 'EACCES' })
  assertNotRemoteHint(legacyBody)
  assertNotRemoteHint(splitBody)
  assert.equal(bodySpells(await split.call(`${LOCAL}/pick`, req()), secret), false)
})

// ── /local/list-files: already coded, kept as a control ────────────────

test('local/list-files missing folder: legacy and split keep the coded body with file/missing stage', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = makeStore(root)
  const missing = join(root, 'missing-folder')

  const legacy = buildLegacy({ store })
  const split = buildSplit({ store, files: {} })

  const req = () => getRequest(`${LOCAL}/list-files?path=${encodeURIComponent(missing)}`)
  const legacyRes = await legacy.call(`${LOCAL}/list-files`, req())
  const splitRes = await split.call(`${LOCAL}/list-files`, req())
  const { legacyBody, splitBody } = assertSameFailure(legacyRes, splitRes, {
    code: 'file-missing',
    expectedKeys: [...FAILURE_KEYS, 'stage'].sort()
  })
  assert.equal(splitBody.stage, 'file/missing')
  assert.equal(splitBody.stage, legacyBody.stage)
})

// ── positive direction: a real remote-runtime failure keeps its hint ───

test('remote/list runtime-permission: both sides keep the remote-runtime hint', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7b-parity-runtime-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = makeStore(root)
  const denied = () => codedError('runtime-permission', '远端目录不可写')

  const legacy = buildLegacy({ store, manager: { listRemoteDirs: async () => { throw denied() } } })
  const split = buildSplit({ store, files: { listDirectory: async () => { throw denied() } } })

  const req = () => getRequest(`${REMOTE}/list?hostId=${HOST_ID}&path=/home/user`)
  const { legacyBody, splitBody } = assertSameFailure(await legacy.call(`${REMOTE}/list`, req()), await split.call(`${REMOTE}/list`, req()), {
    code: 'runtime-permission',
    expectedKeys: [...FAILURE_KEYS, 'stage'].sort()
  })
  assert.equal(splitBody.hint, RUNTIME_PERMISSION_HINT, 'a remote-runtime failure must keep its hint')
  assert.equal(splitBody.hintEn, ERROR_CATALOG['runtime-permission'].hintEn)
  assert.equal(splitBody.stage, 'remote/runtime')
  assert.equal(splitBody.stage, legacyBody.stage)
})
