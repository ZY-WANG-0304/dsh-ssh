// 0.6.0 Wave 7A 审计 H-3 回归：控制台日志行只允许一个 `[ssh-remote]` 前缀。
//
// 人话版背景：插件每次打日志时，logger 会自动在句子前面加一个 `[ssh-remote] `
// 标签，方便在控制台按标签过滤。可是历史上有 52 处调用点自己又在文案里写了
// 一遍这个标签，控制台就变成 `[ssh-remote] [ssh-remote] ...`（双前缀）。这是
// W7A Host 审计的 H-3：不清真，按前缀 grep / 告警过滤会失效。
//
// 修法不动那 52 处文案（避免无意义的大 diff），而是在 logger 里判断「这条消息
// 是不是已经带前缀了」：带了就不再补。两套 logger 必须行为一致：
//   * 单体（legacy）插件：lib/index.js 的 createPluginLog
//   * 拆分包（split）：packages/host-core/index.js 的 createCoreLog
// 本文件用假 console 直接驱动两个工厂（不启动插件）；真实 apply(ctx) 调用点上
// 的计数断言在 test/0.6.0-w5b-split-fence.test.mjs（F1 connection 诊断行、
// F8 被 Host 围栏拦下的请求行）。
import assert from 'node:assert/strict'
import test from 'node:test'

import { createPluginLog } from '../lib/index.js'
import { createCoreLog } from '../packages/host-core/index.js'
import { REDACTED_PATH } from '../lib/util.js'

const PREFIX = '[ssh-remote]'
const PREFIX_TOKEN = /\[ssh-remote\]/gu
const WINDOWS_STORE = 'C:\\Users\\alice\\.dsh\\ssh-remote'

/**
 * 两个 logger 的统一入口。`create(out, prefix)` 都返回 `(level, message)` 函数；
 * 假 console 让测试直接拿到最终写入的行，不碰真控制台。
 */
const LOGGERS = [
  {
    name: 'legacy createPluginLog',
    create: (out, prefix = PREFIX) => createPluginLog({ context: () => null, out, prefix })
  },
  {
    name: 'split createCoreLog',
    create: (out, prefix = PREFIX) => createCoreLog({ context: () => null, out, prefix })
  }
]

/** 假 console：按 (level, line) 记录，level 用来验证分级路由没被去重逻辑碰坏。 */
function captureSink() {
  const rows = []
  const out = {
    log: (line) => rows.push(['log', line]),
    warn: (line) => rows.push(['warn', line]),
    error: (line) => rows.push(['error', line])
  }
  return { rows, out }
}

/** 一行里 `[ssh-remote]` 这个标签出现了几次。 */
function prefixCount(line) {
  return (String(line).match(PREFIX_TOKEN) || []).length
}

/** H-3 的核心断言：恰好一次，且规范前缀在行首。 */
function assertOnePrefix(line, label) {
  assert.equal(prefixCount(line), 1, `${label}: 一行只能有一个 ${PREFIX} 前缀，实际是：${line}`)
  assert.ok(String(line).startsWith(`${PREFIX} `), `${label}: 规范前缀必须在行首：${line}`)
}

// ---------------------------------------------------------------------------
// 1. 契约：自带前缀的文案不再被 logger 补第二个前缀，不带前缀的照常补
// ---------------------------------------------------------------------------

test('H-3 legacy：自带前缀的调用只出现一次前缀，不带前缀的照常补', () => {
  const sink = captureSink()
  const log = createPluginLog({ context: () => null, out: sink.out })

  // 真实调用点形状（lib/routes.js 的 Host 围栏日志）：文案自带 `[ssh-remote] `。
  log('warn', '[ssh-remote] blocked a host-not-local request to /ssh-remote/terminal/probe')
  // 对照：文案不带前缀，仍必须由 logger 补上。
  log('info', 'terminal open id=tty-1 host=dev-1')

  assert.equal(sink.rows.length, 2)
  assert.equal(sink.rows[0][0], 'warn', '分级路由不能被去重逻辑碰坏')
  assert.equal(
    sink.rows[0][1],
    '[ssh-remote] blocked a host-not-local request to /ssh-remote/terminal/probe',
    '自带前缀的行不能变成双前缀'
  )
  assertOnePrefix(sink.rows[0][1], '自带前缀的 warn')
  assert.equal(sink.rows[1][1], '[ssh-remote] terminal open id=tty-1 host=dev-1')
  assertOnePrefix(sink.rows[1][1], '不带前缀的 info')
})

test('H-3 split：与 legacy 同一契约（自带前缀一行一个，不带前缀照常补）', () => {
  const sink = captureSink()
  const log = createCoreLog({ context: () => null, out: sink.out })

  // 真实调用点形状（packages/host-core/index.js:94 的 connection 诊断）。
  log('warn', '[ssh-remote] connection carrier unavailable: no connection service')
  log('info', 'job 12 done')

  assert.equal(sink.rows.length, 2)
  assert.equal(sink.rows[0][0], 'warn')
  assert.equal(sink.rows[0][1], '[ssh-remote] connection carrier unavailable: no connection service')
  assertOnePrefix(sink.rows[0][1], 'split 自带前缀的 warn')
  assert.equal(sink.rows[1][1], '[ssh-remote] job 12 done')
  assertOnePrefix(sink.rows[1][1], 'split 不带前缀的 info')
})

// ---------------------------------------------------------------------------
// 2. 空白 / 大小写 / 连续重复 / 自定义前缀：两套 logger 用同一张表
// ---------------------------------------------------------------------------

test('H-3 两套 logger：前导空白、大小写变体与连续重复前缀都归一到唯一规范前缀', () => {
  for (const logger of LOGGERS) {
    const sink = captureSink()
    const log = logger.create(sink.out)

    log('info', '  [ssh-remote]   indented body') // 调用点缩进/多打空格
    log('info', '[SSH-Remote] case-folded body') // 大小写不同
    log('info', '[ssh-remote] [ssh-remote] twice-prefixed body') // 已双前缀的存量行

    const [indented, folded, repeated] = sink.rows.map(([, line]) => line)
    assert.equal(indented, '[ssh-remote] indented body', `${logger.name}: 前导空白要吃掉`)
    assert.equal(folded, '[ssh-remote] case-folded body', `${logger.name}: 大小写变体要归一成规范前缀`)
    assert.equal(repeated, '[ssh-remote] twice-prefixed body', `${logger.name}: 连续重复前缀只留一个`)
    for (const [, line] of sink.rows) assertOnePrefix(line, logger.name)
  }
})

test('H-3 两套 logger：去重按 logger 配置的前缀，而不是写死 [ssh-remote]', () => {
  for (const logger of LOGGERS) {
    const sink = captureSink()
    const log = logger.create(sink.out, '[probe]')

    log('info', '[probe] already prefixed')
    log('info', 'plain body')

    assert.equal(sink.rows[0][1], '[probe] already prefixed', logger.name)
    assert.equal(sink.rows[1][1], '[probe] plain body', logger.name)
    assert.equal(
      (sink.rows[0][1].match(/\[probe\]/gu) || []).length,
      1,
      `${logger.name}: 自定义前缀也只出现一次：${sink.rows[0][1]}`
    )
  }
})

// ---------------------------------------------------------------------------
// 3. 去重不能绕开 SEC-08 脱敏，也不能碰唯一的 raw 豁免行
// ---------------------------------------------------------------------------

test('H-3 两套 logger：去重发生在脱敏之后，本机路径仍被抹掉', () => {
  // 同一个 store-root 上下文（脱敏用的本机路径清单）分别喂给两个 logger。
  const factories = [
    { name: 'legacy createPluginLog', create: (out) => createPluginLog({ context: () => ({ paths: [WINDOWS_STORE] }), out }) },
    { name: 'split createCoreLog', create: (out) => createCoreLog({ context: () => ({ paths: [WINDOWS_STORE] }), out }) }
  ]
  for (const { name, create } of factories) {
    const sink = captureSink()
    const log = create(sink.out)
    assert.equal(typeof log, 'function', `${name}: 工厂必须返回 (level, message)`)

    log('warn', `[ssh-remote] store save failed: EPERM, open '${WINDOWS_STORE}\\state.json'`)
    const line = sink.rows.at(-1)[1]
    assertOnePrefix(line, `${name}: 脱敏后的行`)
    assert.equal(line.includes(WINDOWS_STORE), false, `${name}: 本机路径必须被抹掉：${line}`)
    assert.equal(line.includes(REDACTED_PATH), true, `${name}: 抹掉后必须留下占位：${line}`)
    assert.match(line, /EPERM/u, `${name}: 诊断信息要保留：${line}`)
  }
})

test('H-3 legacy：raw 启动豁免行同样只留一个前缀（前缀由 logger 统一加）', () => {
  const sink = captureSink()
  const log = createPluginLog({ context: () => ({ paths: [WINDOWS_STORE] }), out: sink.out })

  // scripts/sandbox.mjs 依赖这一行的字面量；它不走脱敏，但前缀仍归 logger 管。
  log('info', '[ssh-remote] starting (dsh home: /tmp/sandbox-home)', { raw: true })

  assert.equal(sink.rows.length, 1)
  assert.equal(sink.rows[0][1], '[ssh-remote] starting (dsh home: /tmp/sandbox-home)')
  assertOnePrefix(sink.rows[0][1], 'raw 启动行')
})
