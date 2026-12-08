// 0.6.0 Wave 7A 审计 H-2 回归：拆分包 files/terminal 的 Host 日志必须自己脱敏。
//
// 人话版背景：单体插件（lib/index.js）的日志只有一个出口 createPluginLog，
// 它会先拿本机已知路径（DSH home、store root、workspace 的 anchor 路径）和密钥
// 形状把一句话里「本机的目录布局」抹成 `[local path]`，再打给控制台。拆出来的
// files/terminal 包是独立入口，它们的 createLog 之前直接把 manager 拼好的原文
// 交给宿主 logger：一次本机侧失败（上传源不存在、私钥文件不存在、本机编辑器
// 拉不起来）就会把 `C:\Users\<用户名>\...` 原样写进 DSH 控制台日志。这正是
// H-2：不进 HTTP 响应，但日志会被用户复制进 issue，等于泄漏本机布局。
//
// 本文件不启动插件、不连真机、不碰控制台：用假的宿主 logger 驱动真实 manager 的
// 失败路径，断言最终交给宿主 logger 的每一行都已经过插件自己的 redactText
//（同一个仓库根 `lib/util.js` 的生成副本，不是第三份脱敏实现）。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { apply as applyFiles, createLog as createFilesLog } from '../packages/files/index.js'
import { TransferManager } from '../packages/files/transfer.js'
import { apply as applyTerminal, createLog as createTerminalLog } from '../packages/terminal/index.js'
import { TerminalManager } from '../packages/terminal/manager.js'
import { REDACTED_PATH } from '../lib/util.js'

const WINDOWS_KEY = 'C:\\Users\\alice\\.ssh\\id_rsa'
/** A drive-letter absolute path, either separator: the shape a leak would carry. */
const DRIVE_PATH = /[A-Za-z]:[\\/]/u
const HOST_ID = 'host-1'

// ---------------------------------------------------------------------------
// Host logger shapes
//
// 真实 DSH 宿主给插件的是 cordis 的 LoggerService：它本身是**可调用函数**
//（`ctx.logger(name)` 返回一个具名 logger），同时带 info/warn/error/debug 方法。
// 之前 createLog 先判断 `typeof logger === 'function'` 就走 `logger(level, ...)`，
// 对 cordis 来说这等于「建了个名叫 warn 的 logger」，日志被静默丢弃。另一些宿主/
// 测试集成传的是普通函数 `(level, message)`。两种形状都要在测试里钉住。
// ---------------------------------------------------------------------------

/** Plain-function Host log sink: `(level, message, payload)`. */
function functionSink() {
  const rows = []
  const sink = (level, message) => {
    rows.push({ level: String(level), message: String(message) })
  }
  return { sink, rows }
}

/**
 * Cordis-shaped sink: callable service + one method per level. Calls to the
 * service itself only create a named logger (recorded, never printed), exactly
 * like `packages/host-core/vendor/` is called from a real DSH plugin context.
 */
function cordisSink() {
  const rows = []
  const named = []
  const service = (name) => {
    named.push(String(name))
    return { warn() {}, info() {}, error() {}, debug() {} }
  }
  for (const level of ['error', 'info', 'warn', 'debug']) {
    service[level] = (message) => {
      rows.push({ level, message: String(message) })
    }
  }
  return { sink: service, rows, named }
}

// ---------------------------------------------------------------------------
// Fake core seams (only the methods the managers validate/use)
// ---------------------------------------------------------------------------

function transferCore() {
  return {
    files: {
      stat: async () => ({ size: 0 }),
      openReadStream: async () => {
        throw new Error('not used')
      },
      openWriteStream: async () => {
        throw new Error('not used')
      },
      moveIntoPlace: async () => {},
      unlink: async () => {}
    }
  }
}

/** `openPty` fails with a message carrying a local private-key path. */
function terminalCore() {
  return {
    terminal: {
      async resolveContext({ hostId }) {
        return { hostId, cwd: '/srv/app', title: 'dev-1' }
      },
      async openPty() {
        const error = new Error(`connect ECONNREFUSED 192.0.2.10:22 (identityFile '${WINDOWS_KEY}')`)
        error.code = 'ECONNREFUSED'
        throw error
      }
    },
    events: { onHostRemoved: () => () => {} }
  }
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve))
}

/** One captured log line leaked the local layout (kept for a readable failure). */
function assertMaskedLine(line, label) {
  assert.equal(line.message.includes(WINDOWS_KEY), false, `${label} 泄漏了原始私钥路径：${line.message}`)
  assert.equal(line.message.includes('C:\\Users'), false, `${label} 泄漏了本机用户目录：${line.message}`)
  assert.equal(DRIVE_PATH.test(line.message), false, `${label} 泄漏了盘符绝对路径：${line.message}`)
  assert.equal(
    line.message.includes(REDACTED_PATH),
    true,
    `${label} 应当留下 ${REDACTED_PATH} 占位（证明脱敏真的跑过，而不是恰好没有路径）：${line.message}`
  )
}

// ---------------------------------------------------------------------------
// H-2 files：pump 的 `failed to start` 出口
// ---------------------------------------------------------------------------

test('H-2 split files：transfer 启动失败交给宿主 logger 的行不含本机路径', async (t) => {
  const { sink, rows } = functionSink()
  const manager = new TransferManager({
    core: transferCore(),
    // The package entry's real adapter: this is what apply() passes to the manager.
    log: createFilesLog({ logger: sink })
  })
  t.after(() => manager.dispose())

  // `packages/files/transfer.js` logs `failed to start` for a fault that escapes
  // `runTask` before its own try block (arming). Stub that exact seam: the line
  // under test is the log call in `pump()`, not the transport.
  manager.runTask = async () => {
    throw new Error(`ENOENT: no such file or directory, stat '${WINDOWS_KEY}'`)
  }
  await manager.createTask({ op: 'download', hostId: HOST_ID, items: [], totalBytes: 0 })
  await tick()

  const line = rows.find((row) => row.message.includes('failed to start'))
  assert.ok(line, `启动失败诊断必须到达宿主 logger：${JSON.stringify(rows)}`)
  assert.equal(line.level, 'warn')
  assertMaskedLine(line, 'files failed-to-start')
  // Diagnosis survives redaction: the errno and the sentence are still there.
  assert.match(line.message, /ENOENT/u)
  assert.match(line.message, /failed to start/u)
})

// ---------------------------------------------------------------------------
// H-2 terminal：open 失败出口（manager.js:311 的原始 errorText）
// ---------------------------------------------------------------------------

test('H-2 split terminal：open 失败交给宿主 logger 的行不含本机路径', async () => {
  const { sink, rows } = functionSink()
  const manager = new TerminalManager({
    core: terminalCore(),
    log: createTerminalLog({ logger: sink }),
    autoReap: false
  })
  try {
    await assert.rejects(manager.open(HOST_ID), (error) => error.code === 'terminal-offline')
  } finally {
    manager.dispose()
  }

  const line = rows.find((row) => row.message.includes('terminal open failed'))
  assert.ok(line, `open 失败诊断必须到达宿主 logger：${JSON.stringify(rows)}`)
  assert.equal(line.level, 'warn')
  assertMaskedLine(line, 'terminal open-failed')
  assert.match(line.message, /terminal open failed/u)
})

test('H-2 split：真实 cordis 形状的 ctx.logger 走分级方法而不是被当函数调用丢行', async () => {
  const { sink, rows, named } = cordisSink()
  const manager = new TerminalManager({
    core: terminalCore(),
    log: createTerminalLog({ logger: sink }),
    autoReap: false
  })
  try {
    await assert.rejects(manager.open(HOST_ID), (error) => error.code === 'terminal-offline')
  } finally {
    manager.dispose()
  }

  // cordis 的 `logger('warn', message)` 只会造一个具名 logger，消息永远不打印：
  // 任何 named 记录都说明日志被静默丢弃，而不是被记下来。
  assert.deepEqual(named, [], `宿主 logger 被当普通函数调用（日志会被丢弃）：${JSON.stringify(named)}`)
  const line = rows.find((row) => row.message.includes('terminal open failed'))
  assert.ok(line, `分级方法必须真的收到日志行：${JSON.stringify(rows)}`)
  assertMaskedLine(line, 'cordis-shaped terminal open-failed')
})

// ---------------------------------------------------------------------------
// H-2 包入口自己的诊断（report）也不能把原始错误交给宿主
// ---------------------------------------------------------------------------

test('H-2 split：两个包的激活失败诊断（report）同样脱敏', () => {
  const packages = [
    ['files', applyFiles],
    ['terminal', applyTerminal]
  ]
  for (const [name, apply] of packages) {
    const events = []
    const dispose = apply({
      get() {
        throw new Error(`core service lookup failed: ENOENT, open '${WINDOWS_KEY}'`)
      },
      logger: {
        warn: (message, payload) => events.push({ message, payload })
      }
    })
    assert.equal(typeof dispose, 'function', `${name}: the dormant entry must return a no-op disposer`)
    assert.equal(events.length, 1, `${name}: the dormant diagnostic must reach the Host logger`)
    const [{ message, payload }] = events
    assert.equal(message.includes(WINDOWS_KEY), false, `${name}: the report message leaked a local path`)
    assert.equal(DRIVE_PATH.test(message), false, `${name}: the report message leaked a drive path: ${message}`)
    assert.equal(payload.reason, 'core-service-lookup-failed')
    assert.equal(typeof payload.error, 'string', `${name}: the error detail stays a string`)
    assert.equal(payload.error.includes(WINDOWS_KEY), false, `${name}: the report detail leaked a local path：${payload.error}`)
    assert.equal(DRIVE_PATH.test(payload.error), false, `${name}: the report detail leaked a drive path：${payload.error}`)
    assert.equal(payload.error.includes(REDACTED_PATH), true, `${name}: the report detail must carry the mask：${payload.error}`)
    dispose()
  }
})

// ---------------------------------------------------------------------------
// 静态 pin：脱敏来自 vendor 的同一份 lib/util.js 副本，不是第三份实现
// ---------------------------------------------------------------------------

test('H-2 static：两个包入口都从 vendor/util.js 取 redactText 并导出 createLog', async () => {
  for (const file of ['packages/files/index.js', 'packages/terminal/index.js']) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8')
    assert.match(
      source,
      /import \{ redactText \} from '\.\/vendor\/util\.js'/u,
      `${file}: 脱敏必须用 vendor 的 lib/util.js 副本（唯一事实源）`
    )
    assert.match(source, /redactText\(/u, `${file}: createLog/report 必须调用 redactText`)
    assert.match(source, /export function createLog\(/u, `${file}: createLog 需要导出给本回归驱动`)
  }
})
