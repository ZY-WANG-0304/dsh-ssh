// 0.6.0 Wave 7C（W7B H-4 余留 / W7A H-4 的 split 对应面）回归：terminal 拆分包
// 的**非日志出口**也必须脱敏。
//
// 人话版背景（先解释概念，再往下读）：
// - 「脱敏」= 把一句话里属于**这台电脑**的目录布局（例如 `C:\Users\alice\.ssh\id_rsa`
//   这种绝对路径）换成占位符 `[local path]`，但保留错误码、errno、句子本身，方便排查。
// - 「出口」= 一段文本离开插件进程、被用户或页面看到的地方。日志是一个出口，
//   HTTP 失败响应体（页面上那条红色提示、用户复制到 issue 的错误）是另一个出口。
// - 本包 terminal 是「拆分包」：它不 import 仓库根 `lib/`，但 vendored 了一份
//   `lib/util.js`（生成副本 `packages/terminal/vendor/util.js`），脱敏实现只有那一份。
//
// 要钉住的两处泄漏面：
// 1. `packages/terminal/manager.js` 的 `offlineError` 会把底层错误原文拼进
//    `terminal-offline` 消息（`终端打开失败：<原文>`），`packages/terminal/routes.js`
//    的 `sendError` 原样回包 → HTTP 400 响应体可带本机绝对路径。连不上设备时
//    ssh 的报错就长这样：`connect ECONNREFUSED … (identityFile 'C:\Users\alice\.ssh\id_rsa')`。
// 2. manager 记住的 `session.errorText`（通道断开的原文）属于同一类原始错误文本；
//    它目前只在日志行里用，但它是「以后任何 DTO/诊断把它带出去」时的源头，所以
//    从写入那一刻就必须是脱敏后的文本。
//
// 修法（与 files 包对等）：包入口 `packages/terminal/index.js` 把同一个永不抛的
// `redactText` 包装注入两处——manager 的 `redact`（清洗 `offlineError` 与
// `session.errorText`）与 routes 的 `redact`（清洗失败体）。manager/routes 里的
// `redact` **默认恒等**：不注入时行为与本轮之前逐字相同（既有 fake 测试、直接
// splice routes 的集成方都不受影响）；只有包入口的 `apply()` 装配注入真脱敏。
// 不允许 manager/routes import `vendor/util.js` 的原因：manager 的 import 白名单
// 被 `test/core-terminal-manager.test.mjs:232-242` 冻结成「node: builtins + 两个
// xterm 包」，routes 的 import 白名单被 `test/core-terminal-routes.test.mjs:159-174`
// 冻结成只有 `./vendor/http-routes.js`。
//
// 已知取舍（root 已接受）：拆分包拿不到 store 上下文，`redactText` 会把**远端**
// Windows 盘符路径也一起抹掉（例如 remotePath `D:\work\a`）——安全优先。
//
// 本文件不启动插件、不连真机、不读写磁盘、不碰 50502/50931：fake core + 真实
// TerminalManager / 真实 routes / 真实 apply() 装配。

import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'

import { apply as applyTerminal } from '../packages/terminal/index.js'
import { TerminalManager } from '../packages/terminal/manager.js'
import { createTerminalRoutes } from '../packages/terminal/routes.js'
import { REDACTED_PATH, redactText } from '../lib/util.js'

const PREFIX = '/ssh-remote/terminal'
const HOST_ID = 'host-1'
const WINDOWS_KEY = 'C:\\Users\\alice\\.ssh\\id_rsa'
/** A drive-letter absolute path, either separator: the shape a leak would carry. */
const DRIVE_PATH = /[A-Za-z]:[\\/]/u

/**
 * The exact function the package entry injects (`redactText` in a never-throw
 * wrapper). Tests pass it explicitly to the manager/routes so a direct-use
 * integrator and `apply()` behave the same way.
 */
const mask = (value) => redactText(String(value ?? ''))

// ---------------------------------------------------------------------------
// Failure shapes
// ---------------------------------------------------------------------------

/** The ssh failure that made this defect real: it names the local private key. */
function keyFailure() {
  return Object.assign(
    new Error(`connect ECONNREFUSED 192.0.2.10:22 (identityFile '${WINDOWS_KEY}')`),
    { code: 'ECONNREFUSED' }
  )
}

/** Leaked local layout in any user-visible text is a hard failure here. */
function assertNoLocalPath(text, label) {
  const value = String(text ?? '')
  assert.equal(value.includes(WINDOWS_KEY), false, `${label} 泄漏了原始私钥路径：${value}`)
  assert.equal(value.includes('C:\\Users'), false, `${label} 泄漏了本机用户目录：${value}`)
  assert.equal(DRIVE_PATH.test(value), false, `${label} 泄漏了盘符绝对路径：${value}`)
}

/** Masked text must also *prove* the mask ran (a bare "no path" could be luck). */
function assertMasked(text, label) {
  assertNoLocalPath(text, label)
  assert.equal(
    String(text ?? '').includes(REDACTED_PATH),
    true,
    `${label} 应留下 ${REDACTED_PATH} 占位（证明脱敏真的执行过）：${text}`
  )
}

// ---------------------------------------------------------------------------
// Fake core seams (only the methods TerminalManager validates/uses)
// ---------------------------------------------------------------------------

const CORE_CONTRACT = Object.freeze({ name: '@looooong/dsh-ssh-core', version: 1 })

function contextOf(hostId) {
  return { hostId, cwd: '/srv/app', title: 'dev-1' }
}

/** A device whose PTY open always fails with the local-key ssh error. */
function failingCore() {
  return {
    terminal: {
      async resolveContext({ hostId }) {
        return contextOf(hostId)
      },
      async openPty() {
        throw keyFailure()
      }
    },
    events: { onHostRemoved: () => () => {} }
  }
}

/**
 * A device whose first PTY opens fine and every later open fails (reconnect
 * coverage). Returns the created streams so the test can simulate a channel blip.
 */
function flakyReconnectCore() {
  const streams = []
  let opens = 0
  const core = {
    terminal: {
      async resolveContext({ hostId }) {
        return contextOf(hostId)
      },
      async openPty({ hostId }) {
        opens += 1
        if (opens > 1) throw keyFailure()
        const stream = new EventEmitter()
        stream.written = []
        stream.write = (chunk) => {
          stream.written.push(Buffer.from(chunk))
          return true
        }
        stream.close = () => {
          if (stream.closed) return
          stream.closed = true
          stream.emit('close')
        }
        const channel = {
          stream,
          setWindow() {},
          close() {
            stream.close()
          }
        }
        streams.push(stream)
        return { context: contextOf(hostId), channel }
      }
    },
    events: { onHostRemoved: () => () => {} }
  }
  return { core, streams }
}

/** A compatible core for the real `apply()` wiring; records the route table. */
function applicableCore() {
  const registered = []
  const core = {
    contract: CORE_CONTRACT,
    capabilities: { terminal: true },
    terminal: {
      async resolveContext({ hostId }) {
        return contextOf(hostId)
      },
      async openPty() {
        throw keyFailure()
      }
    },
    events: { onHostRemoved: () => () => {} },
    routes: {
      register(owner, definitions) {
        registered.push({ owner, definitions })
        return () => {}
      }
    }
  }
  return { core, registered }
}

// ---------------------------------------------------------------------------
// Minimal HTTP helpers, same shapes as test/core-terminal-routes.test.mjs
// ---------------------------------------------------------------------------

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

function payload(res) {
  return JSON.parse(res.body)
}

/** Fake terminal manager: `open` fails exactly like the real manager now does. */
function throwingTerminal() {
  return {
    async list() {
      return []
    },
    async open() {
      // The real manager wraps transport failures in `terminal-offline`; the raw
      // text still comes from the ssh failure above.
      const error = Object.assign(new Error(`终端打开失败：${keyFailure().message}`), {
        code: 'terminal-offline'
      })
      throw error
    },
    async read(id, options) {
      return { cursor: options.cursor, data: [], state: 'live', title: 'dev-1' }
    },
    input() {},
    resize() {
      return { cols: 80, rows: 24 }
    },
    async snapshot() {
      return { snapshot: { base64: '' }, cursor: 0, title: 'dev-1', state: 'live' }
    },
    close() {
      return { id: 't1', state: 'closed' }
    }
  }
}

function routesByPath(definitions) {
  return new Map(definitions.map((route) => [route.path, route]))
}

async function waitFor(predicate, label, ms = 1500) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

// ---------------------------------------------------------------------------
// 1) routes：HTTP 400 错误体
// ---------------------------------------------------------------------------

test('H-2 余留 split terminal：注入脱敏后 routes 的 400 错误体不含本机路径', async () => {
  const routes = createTerminalRoutes({
    terminal: throwingTerminal(),
    // This is what packages/terminal/index.js now passes to the route table.
    redact: mask
  })
  const open = routesByPath(routes).get(`${PREFIX}/open`)
  const res = fakeResponse()
  await open.handler(postRequest(`${PREFIX}/open`, { hostId: HOST_ID }), res)

  assert.equal(res.statusCode, 400)
  const body = payload(res)
  assert.equal(body.ok, false)
  assert.equal(body.code, 'terminal-offline')
  assertMasked(body.error, 'terminal routes /open 400')
  // Diagnosis survives: the code and the Chinese sentence stay readable.
  assert.match(body.error, /终端打开失败/u)
  assert.match(body.error, /ECONNREFUSED/u)
})

// ---------------------------------------------------------------------------
// 2) manager：terminal-offline 错误文本
// ---------------------------------------------------------------------------

test('H-2 余留 split terminal：manager 的 terminal-offline 错误文本经注入脱敏', async () => {
  const terminal = new TerminalManager({ core: failingCore(), redact: mask, autoReap: false })
  try {
    await assert.rejects(terminal.open(HOST_ID), (error) => {
      assert.equal(error.code, 'terminal-offline')
      assertMasked(error.message, 'TerminalManager.open 的 terminal-offline')
      assert.match(error.message, /终端打开失败/u)
      return true
    })
    assert.equal(terminal.size, 0, 'a failed open leaves no session behind')
  } finally {
    terminal.dispose()
  }
})

// ---------------------------------------------------------------------------
// 3) 真实 apply() 装配：同一个脱敏函数进入 manager 与 routes
// ---------------------------------------------------------------------------

test('H-2 余留 split terminal：真实 apply() 装配后 HTTP 400 体已脱敏', async () => {
  const { core, registered } = applicableCore()
  const dispose = applyTerminal({ get: () => core, logger: { warn() {} } })
  try {
    assert.equal(registered.length, 1, 'the wired package must register its route table')
    assert.equal(registered[0].owner, '@looooong/dsh-ssh-terminal')
    const open = routesByPath(registered[0].definitions).get(`${PREFIX}/open`)
    assert.ok(open, 'the open route must be part of the registered table')

    const res = fakeResponse()
    await open.handler(postRequest(`${PREFIX}/open`, { hostId: HOST_ID }), res)

    // The real manager wraps the raw ssh failure, and the real route table
    // redacts the body: neither layer may let the key path through.
    assert.equal(res.statusCode, 400)
    const body = payload(res)
    assert.equal(body.code, 'terminal-offline')
    assertMasked(body.error, 'apply() 装配的 terminal /open 400')
  } finally {
    dispose()
  }
})

// ---------------------------------------------------------------------------
// 4) manager：session.errorText（通道错误 / 输入写失败 / 重连失败）
// ---------------------------------------------------------------------------

test('H-2 余留 split terminal：session.errorText 从写入起就是脱敏文本，read/snapshot DTO 不含本机路径', async () => {
  const { core, streams } = flakyReconnectCore()
  const terminal = new TerminalManager({ core, redact: mask, autoReap: false })
  try {
    const opened = await terminal.open(HOST_ID)
    streams.at(-1).emit('error', keyFailure())

    const session = terminal.sessions.get(opened.id)
    // D.2：`errorText` 记录断开原因（内部字段）。它不进 D.3 DTO，但它是原始错误
    // 文本的第一个落点，日志行/未来诊断都从这里取；所以源头就必须是脱敏后的。
    assertMasked(session.errorText, 'session.errorText')

    // 当前 read/snapshot 的 D.3 DTO 不序列化 errorText（见报告 §事实核对），这里
    // 仍然钉住「出去的那份 JSON 不含本机路径」，防止以后把该字段透传出去。
    const read = await terminal.read(opened.id, { cursor: 0, waitMs: 0 })
    assertNoLocalPath(JSON.stringify(read), 'read DTO')
    const snapshot = await terminal.snapshot(opened.id)
    assertNoLocalPath(JSON.stringify(snapshot), 'snapshot DTO')
  } finally {
    terminal.dispose()
  }
})

test('H-2 余留 split terminal：输入写失败时 session.errorText 同样脱敏', async () => {
  const { core, streams } = flakyReconnectCore()
  const terminal = new TerminalManager({ core, redact: mask, autoReap: false })
  try {
    const opened = await terminal.open(HOST_ID)
    // The channel dies between the state check and the write: input() remembers
    // the cause and starts a blip reconnect instead of failing the keystroke.
    streams.at(-1).write = () => {
      throw keyFailure()
    }
    terminal.input(opened.id, Buffer.from('x').toString('base64'))
    assertMasked(terminal.sessions.get(opened.id).errorText, 'input 写失败后的 session.errorText')
  } finally {
    terminal.dispose()
  }
})

test('H-2 余留 split terminal：重连失败时的 session.errorText 也脱敏', async () => {
  const { core, streams } = flakyReconnectCore()
  const terminal = new TerminalManager({
    core,
    redact: mask,
    autoReap: false,
    limits: { reconnectDelays: [2, 2, 2] }
  })
  try {
    const opened = await terminal.open(HOST_ID)
    // A channel close without a remote exit is a blip: the manager re-opens the
    // PTY. The fake core fails that re-open with the local-key ssh error.
    streams.at(-1).emit('close')
    await waitFor(() => terminal.sessions.get(opened.id)?.state === 'dead', 'the reconnect to give up')
    assertMasked(terminal.sessions.get(opened.id).errorText, '重连失败后的 session.errorText')
  } finally {
    terminal.dispose()
  }
})

// ---------------------------------------------------------------------------
// 5) 默认恒等：未注入 redact 的 fake 宿主/直接集成保持旧行为
// ---------------------------------------------------------------------------

test('H-2 余留 split terminal：未注入脱敏时行为逐字不变（默认恒等，fake 宿主兼容）', async () => {
  // manager：不传 redact 时，session.errorText 仍然是原文（既有测试靠它断言）。
  const { core, streams } = flakyReconnectCore()
  const plain = new TerminalManager({ core, autoReap: false })
  try {
    const opened = await plain.open(HOST_ID)
    streams.at(-1).emit('error', new Error('ssh channel closed'))
    assert.equal(plain.sessions.get(opened.id).errorText, 'ssh channel closed')
  } finally {
    plain.dispose()
  }

  // manager：不传 redact 时，offlineError 消息与旧版逐字一致（路径原样）。
  const failing = new TerminalManager({ core: failingCore(), autoReap: false })
  try {
    await assert.rejects(failing.open(HOST_ID), (error) => {
      assert.equal(error.code, 'terminal-offline')
      assert.equal(error.message, `终端打开失败：connect ECONNREFUSED 192.0.2.10:22 (identityFile '${WINDOWS_KEY}')`)
      return true
    })
  } finally {
    failing.dispose()
  }

  // routes：不注入 redact 时，失败体仍按旧规则回原文（splice 集成方兼容）。
  const routes = createTerminalRoutes({ terminal: throwingTerminal() })
  const res = fakeResponse()
  await routesByPath(routes)
    .get(`${PREFIX}/input`)
    .handler(postRequest(`${PREFIX}/input`, { id: 't1', data: '***' }), res)
  assert.equal(res.statusCode, 400)
  assert.match(payload(res).error, /data 必须是 base64 字符串/u)
  const open = routesByPath(routes).get(`${PREFIX}/open`)
  const openRes = fakeResponse()
  await open.handler(postRequest(`${PREFIX}/open`, { hostId: HOST_ID }), openRes)
  assert.equal(openRes.statusCode, 400)
  assert.equal(payload(openRes).error.includes(WINDOWS_KEY), true, '默认恒等：未注入时不脱敏，保持旧行为')
})
