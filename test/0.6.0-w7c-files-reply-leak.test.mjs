// 0.6.0 W7C：拆分包 files 的 `/files/*` 失败体脱敏回归（legacy H-4 的 split 收尾）。
//
// 人话版背景（analysis/optimize/reports/w7b-exempt-leaks.md §5.2）：
//
// * 0.6.0 把文件能力拆成 `packages/files`（「拆分包」）。它的 `/remote/*`、
//   `/local/*`、`/transfer/*` 失败出口已经统一用 core 的 5 字段 `redactError`
//   DTO（契约 §18.4）拼出 `{ok,error,code,hint,hintEn,retryable}`，本机布局
//   （如 `C:\Users\alice\...`）进不了响应体。
// * 但 `/files/*` 面板路由的 `replyFailure` 还是旧写法：默认分支直接
//   `sendError(res, 400, 原始 error)`，错误原文照回；`file-is-directory` 分支也
//   直回 `error.message`。`/files/open-local` 正好走这条：本机编辑器启动失败时
//   `packages/files/editor.js` 的 `打开本机编辑器失败：${errorText(error)}` 会带上
//   `spawn C:\Users\alice\...\Code.exe ENOENT`，于是 400 体里出现本机可执行文件
//   路径——与单体 H-4 修掉的是同一类泄漏。
// * 修法只改路由层：`replyFailure` 的默认分支改用与其它出口一致的
//   `sendRedacted`（core `redactError` DTO + `ok`，既有的 `outcome` 附加字段照旧），
//   `file-is-directory` 分支的 message 也过一次 `redact`。`editor.js` 不因此改：
//   原始 message 是内部诊断/日志需要的细节，HTTP 出口脱敏即可（legacy 同款做法）。
//
// 本文件用真实 `createFilesRoutes` 驱动失败路径；假 core 的 `redactError` 委托
// 真实 `redactText` + 真实 `ERROR_CATALOG`（照 `packages/host-core/files-access.js`
// 的 5 字段实现），所以断言测的是「路由有没有把错误交给脱敏通道」，不是一个
// 「怎么答都行」的 stub。另有一条端到端用例用**真实** `EditorManager`（只注入
// fake spawn/fs）制造 `editor.js` 的 spawn 失败，证明这条真实原始 message 经过
// 真实路由后同样不泄漏。
import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { ERROR_CATALOG } from '../lib/errors.js'
import { redactText } from '../lib/util.js'
import { EditorManager } from '../packages/files/editor.js'
import { createFilesRoutes } from '../packages/files/routes.js'

const HOST_ID = 'h1'
// 本机布局的真实形状：Windows 盘符路径。脱敏规则与平台无关（盘符/UNC 规则在
// Linux CI 上也一样识别），所以断言在两个平台都成立。
const EDITOR_PATH = String.raw`C:\Users\alice\AppData\Local\Programs\Code.exe`
const SPAWN_MESSAGE = `spawn ${EDITOR_PATH} ENOENT`
const LOCAL_PLACEHOLDER = '[local path]'
// 失败体必带字段 = §18.4 的 5 字段 DTO + `ok`。`stage`/`action`（spec T 证据字段）
// 与 `outcome`（编辑器写入结果）是既有线上契约的**可选**附加字段，单独断言。
const MANDATORY_KEYS = ['code', 'error', 'hint', 'hintEn', 'ok', 'retryable'].sort()
const ADDITIVE_KEYS = new Set(['action', 'outcome', 'stage'])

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

function codedError(code, message) {
  const error = new Error(message || code)
  error.code = code
  return error
}

/**
 * 响应体是否真的拼出了这个值。Windows 路径在 JSON 里会变成双反斜杠，只查原始
 * 字符串会「看起来没泄漏」，必须同时查转义后的拼法。
 */
function bodySpells(answer, value) {
  const text = String(value || '')
  if (!text) return false
  return answer.body.includes(text) || answer.body.includes(JSON.stringify(text).slice(1, -1))
}

/** 必带 6 字段都在、且没有未声明的第 7/8 个字段。 */
function assertFailureShape(json, label) {
  assert.equal(json?.ok, false, `${label}: ok 必须是 false`)
  for (const key of MANDATORY_KEYS) assert.equal(key in json, true, `${label}: 缺字段 ${key}`)
  const unexpected = Object.keys(json).filter((key) => !MANDATORY_KEYS.includes(key) && !ADDITIVE_KEYS.has(key))
  assert.deepEqual(unexpected, [], `${label}: 出现未声明的附加字段`)
}

/** 失败体（含 JSON 转义形态）不得拼出任何本机路径片段。 */
function assertNoLocalLayout(answer, fragments, label) {
  for (const fragment of fragments) {
    assert.equal(
      bodySpells(answer, fragment),
      false,
      `${label} 泄漏了本机布局 ${JSON.stringify(fragment)}: ${answer.body}`
    )
  }
}

// ── fake core service（§18 表面） ─────────────────────────────────────────

/**
 * 只实现这些用例用得到的 §18 表面。`redactError` 不是 stub：它照
 * `packages/host-core/files-access.js:716-734` 的原样委托真实 `redactText` +
 * 真实 `ERROR_CATALOG`，所以「路由忘了走脱敏通道」一定会被断言抓到。
 */
function makeCore({ root, remoteFiles = {}, localEditor = '' } = {}) {
  const rows = new Map()
  for (const [path, value] of Object.entries(remoteFiles)) {
    rows.set(path, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(String(value)))
  }
  const store = { root, hosts: [], workspaces: [], settings: {} }
  const unused = (name) => {
    throw new Error(`unused core.files.${name} call in this test`)
  }
  const core = {
    contract: { name: '@looooong/dsh-ssh-core', version: 1 },
    capabilities: { terminal: false, files: true },
    state: {
      async getHost(id) {
        // 真实 facade 会拒绝空 id；路由必须先自己守卫，这里保持同样的行为。
        if (typeof id !== 'string' || !id.trim()) throw new TypeError('Expected nonempty host ID')
        return id === HOST_ID ? { id: HOST_ID, name: '构建机', kind: 'ssh' } : null
      },
      async getSettings() {
        return { localEditor }
      }
    },
    files: {
      async localScratchRoot() {
        const scratch = join(root, 'edit')
        await mkdir(scratch, { recursive: true, mode: 0o700 })
        return scratch
      },
      async listDirectory() {
        return unused('listDirectory')
      },
      async readText() {
        return unused('readText')
      },
      async stat(request) {
        const data = rows.get(String(request.path))
        if (!data) throw codedError('file-missing', '文件不存在或不可读')
        return { path: request.path, dir: false, size: data.length, mtimeMs: 0, mode: 0o644 }
      },
      async readBytes(request) {
        const data = rows.get(String(request.path))
        if (!data) throw codedError('file-missing', '文件不存在或不可读')
        return { path: request.path, buffer: Buffer.from(data), size: data.length, mtimeMs: 0, mode: 0o644 }
      },
      async openReadStream() {
        return unused('openReadStream')
      },
      async makeDirectory() {
        return unused('makeDirectory')
      },
      // 本文件只驱动「打开失败」，不写远端；这些方法让 §18 表面完整即可。
      async writeBytes() {},
      async chmod() {},
      async unlink() {},
      async moveIntoPlace() {},
      redactError(error, options = {}) {
        const code = String(error?.code || '')
        const catalog = code ? ERROR_CATALOG[code] : null
        const paths = Array.isArray(options?.paths)
          ? options.paths.filter((value) => typeof value === 'string' && value)
          : []
        const context = { store, paths }
        return Object.freeze({
          code,
          message: redactText(errorText(error), context),
          hint: redactText(error?.hint || catalog?.hint || '', context),
          hintEn: redactText(error?.hintEn || catalog?.hintEn || '', context),
          retryable: error?.retryable === true || catalog?.retryable === true
        })
      }
    }
  }
  return { core, store, rows }
}

/** Mount the real route table and expose one JSON-calling helper. */
function buildRoutes({ core, editor }) {
  const routes = createFilesRoutes({
    core,
    editor,
    transfer: {
      async enqueueUpload() {
        throw new Error('unused transfer call in this test')
      },
      async enqueueDownload() {
        throw new Error('unused transfer call in this test')
      }
    },
    log: () => {}
  })
  const byPath = new Map(routes.map((route) => [route.path, route.handler]))
  const call = async (path, req) => {
    const handler = byPath.get(path)
    assert.ok(handler, `missing route ${path}`)
    const res = fakeResponse()
    await handler(req, res)
    return { status: res.statusCode, body: res.body, json: payload(res) }
  }
  return { call }
}

// ── default branch: `/files/open-local` 的 spawn 失败 ─────────────────────

test('W7C 默认分支：编辑器 spawn 失败的本机可执行文件路径不进 400 失败体', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7c-spawn-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { core } = makeCore({ root })
  const editor = {
    async openLocal() {
      // 与 packages/files/editor.js 的 launch() 拼出的原文同形：含 spawn 的
      // 本机可执行文件路径。
      throw Object.assign(new Error(`打开本机编辑器失败：${SPAWN_MESSAGE}`), { code: 'editor-unavailable' })
    }
  }
  const { call } = buildRoutes({ core, editor })
  const answer = await call(
    '/ssh-remote/files/open-local',
    postRequest('/ssh-remote/files/open-local', { hostId: HOST_ID, path: '/r/a.txt' })
  )

  assert.equal(answer.status, 400)
  assertFailureShape(answer.json, 'open-local spawn')
  assert.equal(answer.json.code, 'editor-unavailable')
  assert.equal(answer.json.retryable, true)
  assert.equal(answer.json.hint, ERROR_CATALOG['editor-unavailable'].hint)
  assert.equal(answer.json.hintEn, ERROR_CATALOG['editor-unavailable'].hintEn)
  // 既有 spec T 证据字段照旧。
  assert.equal(answer.json.stage, 'file/editor-unavailable')
  // 既有附加字段照旧：'' 表示普通失败（没走到「可能已写入」）。
  assert.equal(answer.json.outcome, '')
  assertNoLocalLayout(answer, [EDITOR_PATH, String.raw`C:\Users\alice`, 'AppData', 'Code.exe'], 'open-local spawn')
  // 不是把错误删掉：可读原因仍在，只把本机路径换成共享占位符。
  assert.match(answer.json.error, /打开本机编辑器失败/u)
  assert.match(answer.json.error, /ENOENT/u)
  assert.match(answer.json.error, /\[local path\]/u)
})

// ── 端到端：真实 EditorManager 的 spawn 失败经真实路由 ────────────────────

test('W7C 端到端：真实 EditorManager 的 spawn 失败经真实路由后不泄漏本机路径', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7c-editor-'))
  const made = makeCore({ root, remoteFiles: { '/r/a.txt': 'hello\n' }, localEditor: EDITOR_PATH })
  let cleanupExpected = false
  let finishCleanup
  const cleanupFinished = new Promise((resolve) => { finishCleanup = resolve })
  const manager = new EditorManager({
    core: made.core,
    log: () => {},
    // 同步 throw 正是 launch() 的 try/catch 分支（editor.js 的「打开本机编辑器
    // 失败：${errorText(error)}」出口），也是本用例要覆盖的真实原始 message。
    spawn: () => {
      cleanupExpected = true
      const error = new Error(SPAWN_MESSAGE)
      error.code = 'ENOENT'
      throw error
    },
    spawnSync: () => ({ status: 1 }),
    // 设置里的编辑器路径必须「存在」，否则会先停在 detectEditor 的 probe 分支；
    // watcher 换成惰性对象，避免真 watcher 留在测试进程里。
    fs: {
      existsSync: () => true,
      watch: () => ({ on() {}, close() {} }),
      rm: (...args) => {
        const pending = rm(...args)
        pending.then(() => finishCleanup(), (error) => finishCleanup(error))
        return pending
      }
    },
    platform: 'win32',
    env: {},
    homedir: () => String.raw`C:\Users\alice`,
    now: () => Date.now()
  })
  t.after(async () => {
    await manager.dispose()
    // 打开失败的清理先异步检查目录归属；必须等到其真实 rm 完成，不能依赖固定延时。
    if (cleanupExpected) {
      const error = await cleanupFinished
      if (error) throw error
    }
    await rm(root, { recursive: true, force: true })
  })
  const { call } = buildRoutes({ core: made.core, editor: manager })
  const answer = await call(
    '/ssh-remote/files/open-local',
    postRequest('/ssh-remote/files/open-local', { hostId: HOST_ID, path: '/r/a.txt' })
  )

  assert.equal(answer.status, 400)
  assertFailureShape(answer.json, 'real editor spawn')
  assert.equal(answer.json.code, 'editor-unavailable')
  assertNoLocalLayout(answer, [EDITOR_PATH, String.raw`C:\Users\alice`, 'AppData', 'Code.exe'], 'real editor spawn')
  assert.match(answer.json.error, /打开本机编辑器失败/u)
  assert.match(answer.json.error, /\[local path\]/u)
})

// ── default branch: 本机 fs errno 错误 + outcome 附加字段 ──────────────────

test('W7C 默认分支：本机 fs 错误的 errno 码与原因保留，outcome 附加字段不动', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7c-errno-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const secret = String.raw`C:\Users\alice\AppData\Local\Temp\dsh\scratch\a.txt`
  const { core } = makeCore({ root })
  const editor = {
    async openLocal() {
      throw new Error('unused openLocal call in this test')
    },
    async upload() {
      throw Object.assign(new Error(`EACCES: permission denied, open '${secret}'`), {
        code: 'EACCES',
        outcome: 'unknown'
      })
    }
  }
  const { call } = buildRoutes({ core, editor })
  const answer = await call('/ssh-remote/files/upload', postRequest('/ssh-remote/files/upload', { editId: 'e1' }))

  assert.equal(answer.status, 400)
  assertFailureShape(answer.json, 'upload EACCES')
  // errno 不是错误目录里的码：码保留、没有 catalog hint（与其它出口同一条规则）。
  assert.equal(answer.json.code, 'EACCES')
  assert.equal(answer.json.hint, '')
  assert.equal(answer.json.hintEn, '')
  assert.equal(answer.json.retryable, false)
  // 既有附加字段：客户端靠它区分「没执行过」与「可能已写入」，不能丢。
  assert.equal(answer.json.outcome, 'unknown')
  assertNoLocalLayout(answer, [secret, String.raw`C:\Users\alice`, 'AppData'], 'upload EACCES')
  assert.match(answer.json.error, /permission denied/u)
  assert.match(answer.json.error, /\[local path\]/u)
})

// ── `file-is-directory` 分支：目录文案里的本机路径 ─────────────────────────

test('W7C file-is-directory：目录文案里的本机路径同样被蒙', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7c-directory-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = String.raw`C:\Users\alice\projects\demo`
  const { core } = makeCore({ root })
  const editor = {
    async openLocal() {
      throw Object.assign(new Error(`该路径是目录，不能当作文件打开：${directory}`), { code: 'file-is-directory' })
    }
  }
  const { call } = buildRoutes({ core, editor })
  const answer = await call(
    '/ssh-remote/files/open-local',
    postRequest('/ssh-remote/files/open-local', { hostId: HOST_ID, path: '/r/demo' })
  )

  assert.equal(answer.status, 400)
  assertFailureShape(answer.json, 'file-is-directory')
  // E.2 的目录失败仍是 coded 400：错误码/hint/stage 语义不变。
  assert.equal(answer.json.code, 'file-is-directory')
  assert.equal(answer.json.hint, ERROR_CATALOG['file-is-directory'].hint)
  assert.equal(answer.json.stage, 'file/is-directory')
  assertNoLocalLayout(answer, [directory, String.raw`C:\Users\alice`, 'projects'], 'file-is-directory')
  assert.match(answer.json.error, /^该路径是目录/u)
  assert.match(answer.json.error, /\[local path\]/u)
})

// ── 对照：E.2 的 code-free 404 形状不受影响 ───────────────────────────────

test('W7C 对照：E.2 的纯文本 404 保持原样（非默认分支未被改动）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7c-plain-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { core } = makeCore({ root })
  const editor = {
    async openLocal() {
      throw new Error('unused openLocal call in this test')
    },
    status() {
      throw codedError('edit-not-found')
    }
  }
  const { call } = buildRoutes({ core, editor })

  const status = await call('/ssh-remote/files/edit-status', getRequest('/ssh-remote/files/edit-status?editId=gone'))
  assert.equal(status.status, 404)
  assert.deepEqual(status.json, { ok: false, error: '编辑会话不存在或已结束' })

  const stat = await call('/ssh-remote/files/stat', getRequest(`/ssh-remote/files/stat?hostId=${HOST_ID}&path=/nope`))
  assert.equal(stat.status, 404)
  assert.deepEqual(stat.json, { ok: false, error: '文件不存在或不可读' })
})
