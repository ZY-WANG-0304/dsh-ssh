// 0.6.0 Wave 5B P2-F1：拆分包 files 路由在「核心已关闭」窗口里的失败处理不能二次抛错。
//
// 人话版背景（给不熟悉拆分包/安全术语的读者）：
//
// * 「拆分包」（split profile）里，files 路由不直接拿 store/pool 干活，而是通过一个
//   冻结的 core service（契约 §18）做远端文件操作。这个 service 有 open/closed 两态：
//   插件被禁用、热重载或退出时它会被 dispose，之后每个方法都先自己检查「我还开着
//   吗」，关了就抛 `files-closed`（files-access.js）或 `Core facade is disposed`
//   （facade.js）。
// * 「脱敏」（F-05，Wave 4B）指失败体先把本机绝对路径换成 `[local path]` 再回给
//   客户端，否则 fs 错误会把 `C:\Users\alice\...` 这类本机目录结构带回浏览器。
//   脱敏这一步本身也要经 core 的 `redactError`。
// * P2-F1 的坑：`redactError` 第一行也是「我还开着吗」检查。于是「请求在关闭前进来、
//   失败发生在关闭之后」时，catch 里生成失败响应这一步会**再抛一次**。路由处理器是
//   async 函数，carrier（拆分包载体）把它的 promise 交回宿主时不套 catch；没人接的
//   rejection 就是 unhandled rejection —— Node 15+ 默认把它当致命错误，一条就能把
//   整个 DSH 进程杀掉。
// * 修法（Wave 5B，选路由层兜底、不动 §18.4 契约）：脱敏统一收进一个 never-throws
//   的 `redact`；core 关闭时它返回固定的无码句子，于是所有失败出口（7 个
//   `/remote/*`、`/local/*` 站点、5 字段 coded 体、picker 的 browse reason、
//   transfer 的日志行）共用同一层保护。Wave 7B（H-5）把 7 个站点也统一成
//   `sendRedacted` 的 6 字段契约后，关闭窗口里的兜底响应同样保持 6 字段
//   （code/hint/hintEn 为空、retryable 为 false），只是句子固定且无码。
//
// 本文件用一个「可 dispose 的假 core」驱动**真实**路由：dispose 后 state 与 files
// 全部抛错、`redactError` 也抛（镜像 files-access.js/facade.js 的双层 assertOpen），
// 然后像 carrier 一样**不 await** handler 的 promise，给 Node 一个事件循环的机会去
// 报告 unhandledRejection，断言计数为 0、响应仍是 400 且失败体可读。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { createFilesRoutes } from '../packages/files/routes.js'

const FILES_HOST = 'h1'

// 路由层给「core 已关闭」准备的那句固定文案。测试独立拼一遍：如果实现改了句子，
// 这里会红并逼人同步（断言的是「固定、无码、可读」，不是恰好某个措辞）。
const CLOSED_TEXT = '文件服务已经停止，等插件重新加载后再试。'

// ── 通用假对象 ───────────────────────────────────────────────────────────

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    completed: false,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
      this.completed = true
    }
  }
}

function payload(res) {
  return JSON.parse(res.body)
}

/**
 * 响应体是否真的拼出了这个值。Windows 路径在 JSON 里会变成双反斜杠，只查原始
 * 字符串会「看起来没泄漏」，必须同时查转义后的拼法。
 */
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

/**
 * 可 dispose 的假 core。关闭后 `state.*` 与 `files.*` 全部抛错（像 facade 那样先
 * 检查再干活），`redactError` 同样抛——这是真实 `files-access.js:716-717` 的
 * `assertOpen()` 与 `facade.js:117-120` 包装在关闭窗口里的行为。
 *
 * 未关闭时 `redactError` 做一个诚实的最小实现（只把请求命名的路径换成
 * `[local path]`），所以「对照」用例能证明本文件的假 core 两态确实不同、断言不空转。
 */
function makeCore(options = {}) {
  const store = {
    root: options.root ?? join(tmpdir(), 'dsh-w5b-files-store'),
    hosts: [],
    workspaces: [],
    settings: {}
  }
  let closed = false
  const assertOpen = () => {
    if (closed) throw codedError('files-closed', '文件服务已经停止')
  }
  const unused = (name) => {
    throw new Error(`unexpected core.files.${name} call in this test`)
  }
  return {
    store,
    close() {
      closed = true
    },
    core: {
      contract: { name: '@looooong/dsh-ssh-core', version: 1 },
      capabilities: { terminal: false, files: true },
      state: {
        async getSettings() {
          assertOpen()
          return {}
        },
        async getHost(id) {
          assertOpen()
          return id === FILES_HOST ? { id: FILES_HOST, name: '构建机', kind: 'ssh' } : null
        }
      },
      files: {
        async listDirectory() {
          assertOpen()
          return unused('listDirectory')
        },
        async readText() {
          assertOpen()
          return unused('readText')
        },
        async stat() {
          assertOpen()
          return unused('stat')
        },
        async readBytes() {
          assertOpen()
          return unused('readBytes')
        },
        async openReadStream() {
          assertOpen()
          return unused('openReadStream')
        },
        async makeDirectory() {
          assertOpen()
          return unused('makeDirectory')
        },
        redactError(error, redactOptions = {}) {
          assertOpen()
          let message = String(error?.message || error || '')
          for (const path of Array.isArray(redactOptions.paths) ? redactOptions.paths : []) {
            if (typeof path === 'string' && path) message = message.split(path).join('[local path]')
          }
          return {
            code: String(error?.code || ''),
            message,
            hint: String(error?.hint || ''),
            hintEn: String(error?.hintEn || ''),
            retryable: error?.retryable === true
          }
        }
      }
    }
  }
}

function buildFiles(options = {}) {
  const made = makeCore(options)
  const logs = []
  const routes = createFilesRoutes({
    core: made.core,
    editor: {
      async openLocal() {
        throw new Error('unused by this test')
      }
    },
    transfer: {
      async enqueueUpload() {
        throw new Error('unused by this test')
      },
      async enqueueDownload() {
        throw new Error('unused by this test')
      }
    },
    ctx: options.ctx,
    log: (level, message) => logs.push(`${level} ${message}`)
  })
  return { ...made, logs, routes }
}

function getRequest(url) {
  const req = new Readable({ read() {} })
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

/**
 * 像拆分包 carrier 一样触发一条路由：把 handler 的 promise 直接丢掉，不 await、
 * 不 catch（`packages/host-core/route-carriers.js` 的 `mountOn` 就是这么把返回值
 * 交给宿主的）。若 handler 变成 rejection，Node 会发 unhandledRejection，本调用把
 * 它收集起来交给用例断言。
 */
async function callLikeCarrier(routes, path, req, { timeoutMs = 500 } = {}) {
  const route = routes.find((item) => item.path === path)
  assert.ok(route, `路由未注册：${path}`)
  const res = fakeResponse()
  const unhandled = []
  const onUnhandled = (reason) => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  try {
    route.handler(req, res)
    const deadline = Date.now() + timeoutMs
    while (!res.completed && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
    // unhandledRejection 在微任务清空之后才发；再等一小会，让回归实现有机会暴露。
    await new Promise((resolve) => setTimeout(resolve, 15))
    return { res, unhandled }
  } finally {
    process.removeListener('unhandledRejection', onUnhandled)
  }
}

// ── 关闭窗口：原先的 6 个 text-only 站点（Wave 7B 起同样是 6 字段体） ────

test('W5B P2-F1: core 关闭后这 6 个失败站点回 400 固定句，handler 不 reject', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w5b-closed-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'taken'))
  const missing = join(root, 'missing-folder')

  // F-05 的 7 个失败站点里，这里覆盖回 400 的 6 个入口（/local/pick 的 browse
  // 分支单独在下一个用例里断言，它回 200 不是 400）。Wave 7B（H-5）起 7 个站点
  // 都走同一个 `sendRedacted`，所以关闭窗口里也回 6 字段体。
  const cases = [
    ['/ssh-remote/remote/list', () => getRequest(`/ssh-remote/remote/list?hostId=${FILES_HOST}&path=/home/user`)],
    ['/ssh-remote/remote/read', () => getRequest(`/ssh-remote/remote/read?hostId=${FILES_HOST}&path=/a.txt`)],
    ['/ssh-remote/remote/mkdir', () => postRequest('/ssh-remote/remote/mkdir', { hostId: FILES_HOST, path: '/home/user', name: 'x' })],
    ['/ssh-remote/local/pick', () => postRequest('/ssh-remote/local/pick', {})],
    ['/ssh-remote/local/list', () => getRequest(`/ssh-remote/local/list?path=${encodeURIComponent(missing)}`)],
    ['/ssh-remote/local/mkdir', () => postRequest('/ssh-remote/local/mkdir', { path: root, name: 'taken' })]
  ]

  for (const [path, makeRequest] of cases) {
    // /local/pick 的 ctx.get 抛错走外层 catch（同一个 sendRedacted）。
    const ctx = path === '/ssh-remote/local/pick'
      ? {
          get() {
            throw new Error(`ENOENT: picker unavailable for '${join(root, 'dialog')}'`)
          }
        }
      : undefined
    const { routes, close } = buildFiles({ ctx })
    close()

    const { res, unhandled } = await callLikeCarrier(routes, path, makeRequest())

    assert.equal(res.statusCode, 400, `${path} 应回 400`)
    // Wave 7B（H-5）：兜底句仍是固定、无码的，但失败体保持路由的正常 6 字段
    // 契约（code/hint/hintEn 为空、retryable 为 false），客户端不必为关闭窗口
    // 再写一套 2 字段分支。
    assert.deepEqual(
      payload(res),
      { ok: false, error: CLOSED_TEXT, code: '', hint: '', hintEn: '', retryable: false },
      `${path} 的失败体形状`
    )
    assert.equal(bodySpells(res, root), false, `${path} 的失败体不能回显本机目录`)
    assert.deepEqual(unhandled, [], `${path} 的 handler 不能 reject（未处理 rejection 会杀进程）`)
  }
})

test('W5B P2-F1: core 关闭后 /local/pick 的 browse 原因走兜底句（200 形状不变）', async () => {
  const secret = join(tmpdir(), 'dsh-w5b-store', 'private', 'dialog-target')
  const ctx = {
    get: () => ({
      async capability() {
        return {
          kind: 'native',
          async pick() {
            throw new Error(`EACCES: permission denied, open '${secret}'`)
          }
        }
      }
    })
  }
  const { routes, close } = buildFiles({ ctx })
  close()

  const { res, unhandled } = await callLikeCarrier(routes, '/ssh-remote/local/pick', postRequest('/ssh-remote/local/pick', {}))

  // browse 是「选择器不可用」的**成功**答案，形状（200 + ok/kind/reason）不变。
  assert.equal(res.statusCode, 200)
  assert.deepEqual(payload(res), { ok: true, kind: 'browse', reason: CLOSED_TEXT })
  assert.equal(bodySpells(res, secret), false, 'reason 不能回显本机路径')
  assert.deepEqual(unhandled, [])
})

// ── 关闭窗口：coded 失败站点（sendRedacted） ────────────────────────────

test('W5B P2-F1: core 关闭后 coded 失败站点回 400 可读体，不凭空造错误码', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w5b-closed-redact-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const missing = join(root, 'missing-folder')

  const { routes, close } = buildFiles()
  close()

  // /local/list-files 的失败走 sendRedacted（5 字段 DTO）；Wave 7B（H-5）起所有
  // /remote/*、/local/* 站点与它同形，这里验证 coded 路径的关闭兜底。
  const { res, unhandled } = await callLikeCarrier(
    routes,
    '/ssh-remote/local/list-files',
    getRequest(`/ssh-remote/local/list-files?path=${encodeURIComponent(missing)}`)
  )

  assert.equal(res.statusCode, 400)
  const body = payload(res)
  assert.equal(body.ok, false)
  assert.equal(body.error, CLOSED_TEXT)
  // 兜底句没有目录码：`files-closed` 不在 55 条错误目录里，不能临时造一个。
  assert.equal(body.code, '')
  assert.equal(body.hint, '')
  assert.equal(body.hintEn, '')
  assert.equal(body.retryable, false)
  assert.equal(bodySpells(res, root), false, '失败体不能回显本机目录')
  assert.deepEqual(unhandled, [])
})

test('W5B P2-F1: core 关闭后 /files/* 的失败路径也不产生 rejection（replyFailure 走 never-throws 的 redact）', async () => {
  // 0.6.0 Wave 7C 起 /files/* 面板路由的 catch 也走 replyFailure → sendRedacted，
  // 和别的出口一样经 core 的 `redactError`；core 已关闭时 `redact` 的 try/catch
  // 兜底成固定句（不二次抛错），所以关闭窗口里 handler 依然不会变成 rejection。
  const { routes, close } = buildFiles()
  close()

  const { res, unhandled } = await callLikeCarrier(
    routes,
    '/ssh-remote/files/stat',
    getRequest(`/ssh-remote/files/stat?hostId=${FILES_HOST}&path=/a.txt`)
  )

  assert.equal(res.statusCode, 400)
  const body = payload(res)
  assert.equal(body.ok, false)
  // 与其它出口同一个关闭兜底：固定句、无码、6 字段形状。
  assert.equal(body.error, CLOSED_TEXT)
  assert.equal(body.code, '')
  assert.equal(body.hint, '')
  assert.equal(body.hintEn, '')
  assert.equal(body.retryable, false)
  assert.equal(bodySpells(res, join(tmpdir(), 'dsh-w5b-files-store')), false, '失败体不能回显本机目录')
  assert.deepEqual(unhandled, [])
})

test('W5B P2-F1: core 关闭后 transfer 失败路径的日志行与失败体也不抛错', async () => {
  const secret = join(tmpdir(), 'dsh-w5b-store', 'uploads', 'a.txt')
  const { routes, logs, close } = buildFiles()
  close()

  const { res, unhandled } = await callLikeCarrier(
    routes,
    '/ssh-remote/transfer/enqueue',
    postRequest('/ssh-remote/transfer/enqueue', {
      hostId: FILES_HOST,
      op: 'upload',
      localPaths: [secret],
      remoteDir: '/srv'
    })
  )

  assert.equal(res.statusCode, 400)
  const body = payload(res)
  assert.equal(body.ok, false)
  assert.equal(body.error, CLOSED_TEXT)
  assert.equal(bodySpells(res, secret), false, '失败体不能回显本机上传源路径')
  // 日志行同样先过脱敏：关闭时它也不会把 handler 带成 rejection。
  assert.ok(
    logs.some((line) => line.startsWith('warn ') && line.includes(CLOSED_TEXT)),
    `日志行也要用兜底句：${logs.join(' | ')}`
  )
  for (const line of logs) assert.equal(line.includes(secret), false, `日志行不能回显本机路径：${line}`)
  assert.deepEqual(unhandled, [])
})

// ── 对照：core 未关闭时仍走真脱敏 ──────────────────────────────────────

test('对照：core 未关闭时同一失败请求仍走真脱敏（假 core 的两态确实不同）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-w5b-open-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const missing = join(root, 'missing-folder')

  // 不 close：redactError 正常返回，ENOENT 原因保留、请求命名的路径被蒙。
  const { routes } = buildFiles()
  const { res, unhandled } = await callLikeCarrier(
    routes,
    '/ssh-remote/local/list',
    getRequest(`/ssh-remote/local/list?path=${encodeURIComponent(missing)}`)
  )

  assert.equal(res.statusCode, 400)
  const body = payload(res)
  assert.equal(body.ok, false)
  assert.match(body.error, /ENOENT/u, '正常路径的 errno 原因必须保留')
  assert.equal(bodySpells(res, root), false, '正常路径也不能回显本机目录')
  assert.match(body.error, /\[local path\]/u, '正常路径应使用统一脱敏占位符')
  assert.deepEqual(unhandled, [])
})
