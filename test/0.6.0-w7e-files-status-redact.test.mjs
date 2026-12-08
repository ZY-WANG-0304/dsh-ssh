// 0.6.0 W7E：拆分包 files 的 `/files/edit-status` 200 成功体 message 脱敏回归
// （W7C 复审 F-D 的收尾；来源 analysis/optimize/reports/w7c-review-host2.md §3 F-D、
// w7c-files-reply-leak.md §6.1）。
//
// 人话版背景：
//
// * `edit-status` 不是「失败响应」，它是编辑器会话的状态快照，HTTP 状态码是 **200**。
//   当会话进入 `state:'error'`（本机文件同步失败 / 远端写入失败）时，快照里的
//   `message` 由 `packages/files/editor.js` 的 `markError()` 用**原始** `errorText`
//   拼出（`${text}（${code}）`，editor.js:1240）。本机 fs 错误会把临时目录/用户目录
//   的绝对路径带进这句话（例如 `EACCES: permission denied, open
//   'C:\Users\alice\AppData\Local\Temp\...'`），远端同步错误也可能带凭据形状的细节。
// * 同一条路由的**失败出口**已经在 W7C 统一走 `replyFailure`/`sendRedacted`（core 的
//   5 字段脱敏 DTO，见 `test/0.6.0-w7c-files-reply-leak.test.mjs`），但 **200 成功体**
//   是这条链上最后一个没有脱敏的文本出口。浏览器/截图/issue 里因此仍可能看到本机布局。
// * 修法只在路由层：出 200 前用本包 vendor 的 `redactText`（与
//   `packages/files/index.js` 的日志脱敏是同一份实现，不是第二份脱敏规则）掩码
//   `message`；正常文案（没有本机布局的句子）原样返回。
//
// 本文件两类用例：
//   1. 假 editor 直接返回 status 快照，锁「路由契约」：含本机盘符/UNC 路径与凭据形状的
//      message 被换成共享占位符，正常文案例句与其余字段逐字节不变；
//   2. 一条端到端用例：用**真实** `EditorManager` 打开一次编辑会话，再让生产代码的
//      `markError()` 拼出真实错误 message，经真实路由取回 200 快照——证明实际形状也
//      被脱敏，而不是只对测试 stub 生效。
import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { EditorManager } from '../packages/files/editor.js'
import { createFilesRoutes } from '../packages/files/routes.js'

const HOST_ID = 'h1'
// 本机布局的真实形状：Windows 盘符路径。脱敏规则与平台无关（盘符/UNC 规则在 Linux
// CI 上也一样识别），所以断言在两个平台都成立。
const EDITOR_PATH = String.raw`C:\Users\alice\AppData\Local\Programs\Code.exe`
const LOCAL_FILE = String.raw`C:\Users\alice\AppData\Local\Temp\dsh\edit\edit-1\a.txt`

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

/** 200 成功体（含 JSON 转义形态）不得拼出任何本机路径片段。 */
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
 * 只实现这些用例用得到的 §18 表面。`redactError` 照
 * `packages/host-core/files-access.js:716-734` 委托真实 `redactText` +
 * `ERROR_CATALOG`（失败出口既有用例已覆盖）；本文件要测的是**成功体**脱敏，
 * 所以断言只依赖真实路由 + 真实 `redactText`。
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
      async writeBytes() {},
      async chmod() {},
      async unlink() {},
      async moveIntoPlace() {},
      redactError(error, options = {}) {
        const code = String(error?.code || '')
        const paths = Array.isArray(options?.paths)
          ? options.paths.filter((value) => typeof value === 'string' && value)
          : []
        // 与本文件无关（成功体不该走这个出口），但 createFilesRoutes 要求它有；
        // 保底实现：拼出带路径的文本，任何继续用它的路径都会在断言里暴露泄漏。
        return Object.freeze({
          code,
          message: `${errorText(error)} ${paths.join(' ')}`.trim(),
          hint: '',
          hintEn: '',
          retryable: false
        })
      }
    }
  }
  return { core }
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

/** A publicStatus-shaped snapshot with one overridable message. */
function statusSnapshot(message) {
  return {
    state: message ? 'error' : 'clean',
    localMtimeMs: 1700000000000,
    remoteMtimeMs: 1700000000001,
    message,
    lastSyncedAt: '',
    outcome: message ? 'not-executed' : '',
    code: message ? 'EACCES' : '',
    hint: '',
    hintEn: '',
    baseline: { mtimeMs: 1700000000001, size: 3, sha256: 'abc123' },
    conflict: null
  }
}

/** The one manager method `createFilesRoutes` requires, plus the overrides. */
function fakeEditor(overrides = {}) {
  return {
    async openLocal() {
      throw new Error('unused openLocal call in this test')
    },
    ...overrides
  }
}

function editStatusCall(call) {
  return call('/ssh-remote/files/edit-status', getRequest('/ssh-remote/files/edit-status?editId=edit-1'))
}

// ── 1. 本机绝对路径：盘符 + 用户目录 + 临时目录 ───────────────────────────

test('W7E edit-status 200：错误态 message 里的本机绝对路径被替换为共享占位符', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7e-path-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { core } = makeCore({ root })
  const snapshot = statusSnapshot(`EACCES: permission denied, open '${LOCAL_FILE}'（EACCES）`)
  const editor = fakeEditor({
    status(editId) {
      assert.equal(editId, 'edit-1')
      return { ...snapshot }
    }
  })
  const { call } = buildRoutes({ core, editor })
  const answer = await editStatusCall(call)

  assert.equal(answer.status, 200)
  assert.equal(answer.json.ok, true)
  // 这是状态快照，不是失败体：HTTP 200 与业务字段都不变。
  assert.equal(answer.json.state, 'error')
  assert.equal(answer.json.code, 'EACCES')
  assert.equal(answer.json.outcome, 'not-executed')
  assert.deepEqual(answer.json.baseline, snapshot.baseline)
  // message 不再是原文：本机布局被共享占位符替换，可读原因与码保留。
  assertNoLocalLayout(answer, [LOCAL_FILE, String.raw`C:\Users\alice`, 'AppData', 'edit-1'], 'edit-status path')
  assert.match(answer.json.message, /\[local path\]/u)
  assert.match(answer.json.message, /permission denied/u)
  assert.match(answer.json.message, /EACCES/u)
  // 只有 message 变了，快照其余字段逐项不变。
  assert.deepEqual(answer.json, { ok: true, ...snapshot, message: answer.json.message })
})

// ── 2. UNC 路径与凭据形状（本机布局之外的敏感细节） ───────────────────────

test('W7E edit-status 200：UNC 路径与 URL/Bearer 凭据形状同样被掩码', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7e-secret-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const unc = String.raw`\\fileserver\share\secret.txt`
  const message = `同步失败：${unc} 不可读；远端回显 Bearer eyJhbGciOiJIUzI1NiJ9.token.sig，凭据 ssh://alice:hunter2@example.com:22`
  const { core } = makeCore({ root })
  const editor = fakeEditor({
    status() {
      return statusSnapshot(message)
    }
  })
  const { call } = buildRoutes({ core, editor })
  const answer = await editStatusCall(call)

  assert.equal(answer.status, 200)
  assertNoLocalLayout(answer, [unc, String.raw`\\fileserver`, 'secret.txt'], 'edit-status UNC')
  assert.equal(bodySpells(answer, 'hunter2'), false, `凭据值泄漏: ${answer.body}`)
  assert.equal(bodySpells(answer, 'eyJhbGciOiJIUzI1NiJ9'), false, `Bearer 值泄漏: ${answer.body}`)
  assert.match(answer.json.message, /\[local path\]/u)
  assert.match(answer.json.message, /\[redacted\]/u)
  assert.match(answer.json.message, /ssh:\/\/\[redacted\]@example\.com:22/u)
  // 可读部分保留，客户端仍能向用户说明发生了什么。
  assert.match(answer.json.message, /同步失败/u)
})

// ── 3. 对照：正常文案、远端路径与空 message 原样返回 ──────────────────────

test('W7E edit-status 200：正常文案例句、远端路径与空 message 不被改写', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7e-prose-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { core } = makeCore({ root })

  const cases = [
    // 冲突提示：既有正常文案必须逐字节不变。
    '远端文件已变化，未覆盖',
    // 远端路径不是本机布局：脱敏规则只掩本机（keep 远端路径），不能把可读信息抹掉。
    '/srv/app/data.txt 读取失败，请重试',
    // 空 message 是 clean/syncing 的常态，不能凭空塞一个占位符。
    ''
  ]
  for (const message of cases) {
    const snapshot = statusSnapshot(message)
    const editor = fakeEditor({ status: () => ({ ...snapshot }) })
    const { call } = buildRoutes({ core, editor })
    const answer = await editStatusCall(call)

    assert.equal(answer.status, 200, JSON.stringify(message))
    assert.equal(answer.json.message, message, `message 被改写: ${JSON.stringify(message)}`)
    assert.deepEqual(answer.json, { ok: true, ...snapshot }, `快照形状被改写: ${JSON.stringify(message)}`)
  }
})

// ── 4. 端到端：真实 EditorManager.markError 拼出的原文经真实路由 ──────────

test('W7E 端到端：真实 EditorManager 的 markError 原文经真实路由后不泄漏本机路径', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7e-editor-'))
  const made = makeCore({ root, remoteFiles: { '/r/a.txt': 'hello\n' }, localEditor: EDITOR_PATH })
  const manager = new EditorManager({
    core: made.core,
    log: () => {},
    // 打开成功即可：本用例要的是会话进入 error 后的 status 快照。
    spawn: () => ({ on() {}, unref() {} }),
    spawnSync: () => ({ status: 0 }),
    fs: {
      existsSync: () => true,
      // 测试不留真 watcher；轮询 fallback 的 timer 由 dispose() 清掉。
      watch: () => ({ on() {}, close() {} })
    },
    platform: 'win32',
    env: {},
    homedir: () => String.raw`C:\Users\alice`,
    now: () => Date.now()
  })
  t.after(async () => {
    await manager.dispose()
    await new Promise((resolve) => setTimeout(resolve, 20))
    await rm(root, { recursive: true, force: true })
  })
  const { call } = buildRoutes({ core: made.core, editor: manager })

  const opened = await call(
    '/ssh-remote/files/open-local',
    postRequest('/ssh-remote/files/open-local', { hostId: HOST_ID, path: '/r/a.txt' })
  )
  assert.equal(opened.status, 200)
  const record = manager.edits.get(opened.json.editId)
  assert.ok(record, 'the real manager opened one edit session')

  // 生产路径同形：本机 fs 错误被 markError() 原样拼进 record.message。
  const localError = new Error(`EACCES: permission denied, open '${LOCAL_FILE}'`)
  localError.code = 'EACCES'
  manager.markError(record, localError, 'not-executed')
  assert.match(record.message, /permission denied/u)
  assert.ok(record.message.includes(LOCAL_FILE), 'the real manager built the leaking message')

  const answer = await call(
    '/ssh-remote/files/edit-status',
    getRequest(`/ssh-remote/files/edit-status?editId=${record.editId}`)
  )
  assert.equal(answer.status, 200)
  assert.equal(answer.json.ok, true)
  assert.equal(answer.json.state, 'error')
  assert.equal(answer.json.code, 'EACCES')
  assert.equal(answer.json.outcome, 'not-executed')
  assertNoLocalLayout(answer, [LOCAL_FILE, String.raw`C:\Users\alice`, 'AppData'], 'edit-status real editor')
  assert.match(answer.json.message, /\[local path\]/u)
  assert.match(answer.json.message, /permission denied/u)
})

// ── 5. 对照：未知 editId 的 404 纯文本形状不受影响 ────────────────────────

test('W7E 对照：未知 editId 仍是 E.2 的纯文本 404', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w7e-missing-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { core } = makeCore({ root })
  const editor = fakeEditor({
    status() {
      throw codedError('edit-not-found')
    }
  })
  const { call } = buildRoutes({ core, editor })
  const answer = await editStatusCall(call)

  assert.equal(answer.status, 404)
  assert.deepEqual(answer.json, { ok: false, error: '编辑会话不存在或已结束' })
})
