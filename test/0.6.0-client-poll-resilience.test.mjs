// 0.6.0 W9-5: background poll resilience.
//
// W9-2 installed a *global* guard for escaped async failures: one redacted console
// line, one counter and at most one quiet notice every 30 s. That is a safety net,
// not a fix: a poll whose tick rejects on a flaky moment used to reach that guard
// and show the user「后台有操作没成功」even though the next tick recovers on its own.
// This round makes the five background polls handle their own rejection: one
// redacted `console.warn` line per label per 30 s, a counter object
// (`window.__dshSshPollFailures`) and NO notice, NO `unhandledState` entry.
//
// Method, same as `0.6.0-client-unhandled-guard.test.mjs`: the `pollFailure` block
// is a contiguous slice of the real `90-apply.js` (plus the W9-2 helper functions it
// reuses for redaction), compiled here with a fake `window` / `console` / `Date` and
// a recording `showFilesNotice`. No copy of the logic lives in this test: the
// real throttle, counter and redaction code runs. What a behaviour cannot show --
// that the five tick call sites are wired and that no tick still has a naked
// `void` -- is asserted statically against the parts' source.
//
// Not covered here: a real poll failing inside the running Web GUI. That needs a
// live SSH host; this file is behaviour + static evidence only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const PART = /^\d\d-[a-z0-9-]+\.js$/u
const readPart = (name) => readFileSync(join(CLIENT_DIR, name), 'utf8')

const APPLY = readPart('90-apply.js')
const PART_NAMES = readdirSync(CLIENT_DIR).filter((name) => PART.test(name)).sort()
const SOURCES = new Map(PART_NAMES.map((name) => [name, readPart(name)]))

// ── 1. the real pollFailure block, compiled out of 90-apply.js ───────────

const POLL_START = '// ── W9-5: background poll resilience'
// End of the slice: the notice component has no business in a log-only path, so
// the slice stops right before `showUnhandledNotice` and keeps only the shared
// reason/redaction helpers the poll path reuses.
const POLL_END = "// 84's `showFilesNotice` is the only notice path"
const POLL_BLOCK = (() => {
  const from = APPLY.indexOf(POLL_START)
  const to = APPLY.indexOf(POLL_END)
  assert.ok(from >= 0, 'the pollFailure block is missing from 90-apply.js')
  assert.ok(to > from, 'the pollFailure block must come before showUnhandledNotice')
  return APPLY.slice(from, to)
})()

const EXPORTS = [
  'pollFailure',
  'pollFailureState',
  'POLL_FAILURE_GLOBAL',
  'POLL_FAILURE_MIN_MS',
  'POLL_FAILURE_LOG_PREFIX',
  'unhandledState',
  'describeUnhandled',
  'redactClientText'
]

/**
 * Compiles the real block against a stub host. `showFilesNotice` and `t` are
 * recorders: the whole point is that a poll failure never reaches them.
 */
function loadPoll(options = {}) {
  const warns = []
  const notices = []
  const tCalls = []
  const fakeWindow = {}
  const fakeConsole = { warn: (...args) => warns.push(args.join(' ')) }
  const factory = new Function(
    'window',
    'console',
    'DICT',
    't',
    'showFilesNotice',
    'Date',
    `${POLL_BLOCK}\nreturn { ${EXPORTS.join(', ')} }`
  )
  const internals = factory(
    fakeWindow,
    fakeConsole,
    { zh: {}, en: {} },
    (key) => { tCalls.push(key); return `T:${key}` },
    (text) => { notices.push(text) },
    options.Date || Date
  )
  return { internals, fakeWindow, warns, notices, tCalls }
}

function clock(start = 1_000_000) {
  const state = { now: start }
  return {
    Date: { now: () => state.now },
    advance(ms) { state.now += ms }
  }
}

// ── 2. behaviour: count, redact, throttle, and stay off the guard path ───

test('第一次失败：warn 一次、计数 +1、不弹通知、不进 unhandledState', () => {
  const { internals, fakeWindow, warns, notices, tCalls } = loadPoll()
  internals.pollFailure(new Error('boom'), 'health')
  assert.equal(warns.length, 1, 'one console line')
  assert.ok(warns[0].startsWith([internals.POLL_FAILURE_LOG_PREFIX, 'health'].join('')), warns[0])
  assert.match(warns[0], /boom/u)
  assert.equal(internals.pollFailureState.health, 1)
  assert.equal(internals.pollFailureState.last, 'boom')
  // The counter is published by reference, like `__dshSshUnhandled`.
  assert.equal(fakeWindow[internals.POLL_FAILURE_GLOBAL], internals.pollFailureState)
  // NO notification path: neither the notice helper nor a user-visible i18n key.
  assert.deepEqual(notices, [], 'a handled poll failure must not show a notice')
  assert.deepEqual(tCalls, [], 'no user-visible copy is produced')
  // NO global-guard accounting: those counters mean "escaped with nobody listening".
  assert.deepEqual({ ...internals.unhandledState }, { rejections: 0, errors: 0, last: '' })
})

test('30s 内同 label 再来：计数继续涨，warn 不再出现；不同 label 各自独立', () => {
  const time = clock()
  const { internals, warns } = loadPoll({ Date: time.Date })
  internals.pollFailure(new Error('first'), 'health')
  assert.equal(warns.length, 1)
  time.advance(29_999)
  internals.pollFailure(new Error('second'), 'health')
  assert.equal(warns.length, 1, 'still inside the 30 s window')
  assert.equal(internals.pollFailureState.health, 2, 'but every failure is counted')
  assert.equal(internals.pollFailureState.last, 'second', 'last reason stays current')
  // The debounce is per label: a different poll's first failure logs immediately.
  internals.pollFailure(new Error('forward broke'), 'forwards')
  assert.equal(warns.length, 2, 'a different label has its own window')
  assert.ok(warns[1].includes('forwards'))
  assert.equal(internals.pollFailureState.forwards, 1)
  assert.equal(internals.pollFailureState.health, 2)
})

test('超过 30s 再失败：warn 再次出现（只对日志去抖，不阻止计数）', () => {
  const time = clock()
  const { internals, warns } = loadPoll({ Date: time.Date })
  assert.equal(internals.POLL_FAILURE_MIN_MS, 30000)
  internals.pollFailure(new Error('a'), 'transfers')
  time.advance(29_999)
  internals.pollFailure(new Error('b'), 'transfers')
  assert.equal(warns.length, 1)
  time.advance(1)
  internals.pollFailure(new Error('c'), 'transfers')
  assert.equal(warns.length, 2, 'one line per 30 s per label')
  time.advance(30_000)
  internals.pollFailure(new Error('d'), 'transfers')
  assert.equal(warns.length, 3)
  assert.equal(internals.pollFailureState.transfers, 4)
})

test('失败信息里的本机路径与凭据在 warn 文本里已脱敏（真实 redactClientText）', () => {
  const { internals, warns } = loadPoll()
  internals.pollFailure(
    new Error('read C:\\Users\\alice\\secret\\key.txt failed with Authorization: Bearer abc.def-123'),
    'files'
  )
  assert.equal(warns.length, 1)
  const line = warns[0]
  assert.doesNotMatch(line, /alice\\secret\\key\.txt/u, `path leaked: ${line}`)
  assert.doesNotMatch(line, /Bearer abc\.def-123/u, `credential leaked: ${line}`)
  assert.match(line, /\[local path\]/u)
  assert.match(line, /Bearer \[redacted\]/u)
  // The same redacted sentence is what the diagnostic counter carries.
  assert.equal(internals.pollFailureState.last, internals.describeUnhandled(new Error('read C:\\Users\\alice\\secret\\key.txt failed with Authorization: Bearer abc.def-123')))
  assert.doesNotMatch(internals.pollFailureState.last, /alice/u)
})

test('全局守卫计数不因轮询失败而增加（两条路径分开）', () => {
  const { internals } = loadPoll()
  for (const label of ['health', 'forwards', 'transfers', 'files', 'decorate']) {
    internals.pollFailure(new Error(`${label} down`), label)
  }
  internals.pollFailure(null, 'health')
  assert.equal(internals.pollFailureState.health, 2)
  assert.equal(internals.pollFailureState.decorate, 1)
  assert.deepEqual({ ...internals.unhandledState }, { rejections: 0, errors: 0, last: '' })
})

test('上报路径本身绝不二次抛错：坏 reason、坏 label、坏 console 都吃得下', () => {
  const explodingConsole = { warn() { throw new Error('console exploded') } }
  const factory = new Function(
    'window', 'console', 'DICT', 't', 'showFilesNotice', 'Date',
    `${POLL_BLOCK}\nreturn { pollFailure, pollFailureState, unhandledState }`
  )
  const internals = factory({}, explodingConsole, { zh: {}, en: {} }, (key) => key, () => {}, Date)
  const circular = { message: '' }
  circular.self = circular
  const explosive = Object.defineProperty({}, 'message', { get() { throw new Error('getter blew up') } })
  for (const reason of [null, undefined, '', circular, explosive, 10n, Symbol('s')]) {
    assert.doesNotThrow(() => internals.pollFailure(reason, 'health'))
  }
  assert.doesNotThrow(() => internals.pollFailure(new Error('x'), null))
  assert.equal(internals.pollFailureState.health, 7, 'every failure is counted')
  // A missing label still counts somewhere, under `unknown`.
  assert.equal(internals.pollFailureState.unknown, 1)
  assert.deepEqual({ ...internals.unhandledState }, { rejections: 0, errors: 0, last: '' })
})

// ── 3. the five call sites are wired, and only the background ticks ───────

test('五处后台 tick 各自 catch 并带自己的 label', () => {
  const wanted = [
    // metrics-fresh-amplify: the health tick still handles its own rejection;
    // the share window is part of the load call, not part of the catch.
    ['45-device-ops.js', /void load\(\{ fresh: true, minAgeMs: HEALTH_SHARE_MS \}\)\.catch\(\(error\) => pollFailure\(error, 'health'\)\)/u],
    ['65-forward-pane.js', /void refresh\(\{ silent: true \}\)\.catch\(\(error\) => pollFailure\(error, 'forwards'\)\)/u],
    ['83-transfers.js', /void refreshRef\.current\(\{ silent: true \}\)\.catch\(\(error\) => pollFailure\(error, 'transfers'\)\)/u],
    ['84-remote-files.js', /void poll\(\)\.catch\(\(error\) => pollFailure\(error, 'files'\)\)/u],
    // W1 (opt-rowhover): the 5 s tick no longer force-refreshes /overview; it goes
    // through the freshness cache (`false`) and skips the request when there is no
    // remote row to decorate. The try/catch + own label shape is unchanged.
    ['86-row-decoration.js', /try \{ scheduleRowDecorate\(false\) \} catch \(error\) \{ pollFailure\(error, 'decorate'\) \}/u]
  ]
  for (const [name, shape] of wanted) {
    assert.match(SOURCES.get(name), shape, `${name} does not handle its background tick`)
  }
  // 86 also owns the async tail of its own tick: scheduleRowDecorate() is sync,
  // but the `run()` it schedules starts `void loadRowMeta(...)`.
  assert.match(
    SOURCES.get('86-row-decoration.js'),
    /\}\)\.catch\(\(error\) => pollFailure\(error, 'decorate'\)\)/u,
    'the loadRowMeta promise inside run() must also be handled'
  )
  // 83 re-polls when the tab comes back: same background class, same treatment.
  const transfers = SOURCES.get('83-transfers.js')
  assert.equal([...transfers.matchAll(/pollFailure\(/gu)].length, 2)
  // The other parts touch exactly one background call each.
  for (const name of ['45-device-ops.js', '65-forward-pane.js', '84-remote-files.js']) {
    assert.equal(
      [...SOURCES.get(name).matchAll(/pollFailure\(/gu)].length,
      1,
      `${name} should only route its background tick through pollFailure`
    )
  }
})

test('pollFailure 不弹通知、不写 unhandledState，脱敏走 W9-2 的同一条管道', () => {
  const start = POLL_BLOCK.indexOf('function pollFailure(error, label)')
  assert.ok(start >= 0, 'pollFailure is missing')
  const body = POLL_BLOCK.slice(start, POLL_BLOCK.indexOf('\n    // ── W9-2', start))
  assert.doesNotMatch(body, /showFilesNotice\(/u, 'a handled poll failure must not show a notice')
  assert.doesNotMatch(body, /unhandledState|reportUnhandled\(/u, 'it must not feed the global guard counters')
  // Redaction is reused, not re-implemented: pollFailure -> describeUnhandled ->
  // redactClientText (single rule for paths, tokens and userinfo).
  assert.match(body, /describeUnhandled\(error\)/u)
  const describeAt = POLL_BLOCK.indexOf('function describeUnhandled(')
  assert.ok(describeAt >= 0)
  assert.match(POLL_BLOCK.slice(describeAt), /redactClientText\(unhandledReasonText\(reason\)\)/u)
  assert.match(POLL_BLOCK, /const POLL_FAILURE_MIN_MS = 30000/u)
  // The log prefix is its own constant; there is no user-visible copy.
  assert.match(POLL_BLOCK, /const POLL_FAILURE_LOG_PREFIX = '\[dsh-ssh-remote\] /u)
})

// ── 4. static: no background tick keeps a naked `void` ───────────────────

/** Index of the `)`/`}`/`]` closing the bracket at `openIndex`, or -1. */
function findClose(source, openIndex) {
  const open = source[openIndex]
  const close = open === '(' ? ')' : open === '{' ? '}' : ']'
  let depth = 0
  let quote = null
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue }
    if (char === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') index += 1
      continue
    }
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2)
      index = end < 0 ? source.length : end + 1
      continue
    }
    if (char === open) depth += 1
    else if (char === close) {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

/** Text of the first argument of a call whose `(` is at `openIndex`. */
function firstArgument(source, openIndex) {
  const close = findClose(source, openIndex)
  assert.ok(close > openIndex, `unbalanced call at offset ${openIndex}`)
  const inside = source.slice(openIndex + 1, close)
  let depth = 0
  let quote = null
  for (let index = 0; index < inside.length; index += 1) {
    const char = inside[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue }
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') depth -= 1
    else if (char === ',' && depth === 0) return inside.slice(0, index)
  }
  return inside
}

/**
 * The tick body of every `setInterval` in `source`. An inline arrow/function is
 * used as-is; a named tick (`setInterval(tick, ...)`) is resolved to its
 * `const tick = ... => { ... }` definition in the same part, because the naked
 * `void` lives in that body (this is 83's shape).
 */
function intervalTicks(source) {
  const ticks = []
  const re = /(?:\b(?:window|globalThis)\s*\.\s*)?\bsetInterval\s*\(/gu
  for (const match of source.matchAll(re)) {
    const open = match.index + match[0].length - 1
    const first = firstArgument(source, open).trim()
    if (/^(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|^(?:async\s+)?function\b/u.test(first)) {
      ticks.push({ name: null, body: first })
      continue
    }
    if (!/^[A-Za-z_$][\w$]*$/u.test(first)) {
      assert.fail(`unrecognised setInterval first argument: ${first.slice(0, 60)}`)
    }
    const definition = new RegExp(
      `(?:const|let|var)\\s+${first}\\s*=\\s*(?:async\\s+)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>`,
      'u'
    ).exec(source)
    assert.ok(definition, `setInterval(${first}, ...) has no inline arrow definition`)
    const bodyOpen = source.indexOf('{', definition.index + definition[0].length)
    const bodyClose = findClose(source, bodyOpen)
    assert.ok(bodyClose > bodyOpen, `cannot find the body of ${first}`)
    ticks.push({ name: first, body: source.slice(bodyOpen, bodyClose + 1) })
  }
  return ticks
}

/** The statement starting at `index`: to `;`, or end of line, or a continuing `.`. */
function statementAt(source, index) {
  let depth = 0
  let quote = null
  for (let at = index; at < source.length; at += 1) {
    const char = source[at]
    if (quote) {
      if (char === '\\') { at += 1; continue }
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue }
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') depth -= 1
    else if (depth === 0 && char === ';') return source.slice(index, at)
    else if (depth === 0 && char === '\n') {
      const rest = source.slice(at + 1)
      const next = rest.match(/^\s*(\S)/u)
      const continues = next && next[1] === '.'
      if (!continues) return source.slice(index, at)
    }
  }
  return source.slice(index)
}

/** Is `index` inside a `try { ... } catch` block of `source`? */
function insideTryCatch(source, index) {
  let depth = 0
  for (let at = index - 1; at >= 0; at -= 1) {
    const char = source[at]
    if (char === '}' || char === ')' || char === ']') depth += 1
    else if (char === '{' || char === '(' || char === '[') {
      if (depth > 0) { depth -= 1; continue }
      if (char !== '{') return false
      if (!/\btry$/u.test(source.slice(0, at).trimEnd())) return false
      const close = findClose(source, at)
      return close > index && /^\s*catch\b/u.test(source.slice(close + 1))
    }
  }
  return false
}

/**
 * `void <call>(...)` statements of a tick body that have no rejection handler.
 *
 * Allowed shapes: `void f().catch(handler)` (the handler sits in the same
 * statement, continuation lines included) and `try { void f() } catch {}`.
 * Rejected shape: a naked `void f()`, the exact thing that punches through to
 * the global guard.
 */
function nakedVoidsInTick(tickBody) {
  const naked = []
  const re = /(?<![\w$.])void\s+[A-Za-z_$][\w$]*(?:\s*(?:\?\.|\.)\s*[A-Za-z_$][\w$]*)*\s*\(/gu
  for (const match of tickBody.matchAll(re)) {
    const statement = statementAt(tickBody, match.index)
    if (/(?:\?\.|\.)\s*catch\s*(?:\?\.)?\s*\(/u.test(statement)) continue
    if (insideTryCatch(tickBody, match.index)) continue
    naked.push(statement.trim().slice(0, 140))
  }
  return naked
}

test('检测器本身有效：允许 void…catch / try-catch，拒绝裸 void', () => {
  const allowed = "() => { void load(true).catch((error) => pollFailure(error, 'health')) }"
  const tryWrapped = "() => { try { void load(true) } catch (error) { pollFailure(error, 'health') } }"
  const naked = '() => { void load(true) }'
  const multiLine = "() => {\n  void load(true)\n    .catch((error) => pollFailure(error, 'health'))\n}"
  assert.deepEqual(nakedVoidsInTick(allowed), [])
  assert.deepEqual(nakedVoidsInTick(tryWrapped), [])
  assert.deepEqual(nakedVoidsInTick(multiLine), [])
  assert.equal(nakedVoidsInTick(naked).length, 1)
  // A plain synchronous tick is not a candidate at all (67-dialog-flow's clock).
  assert.deepEqual(nakedVoidsInTick('() => setClock(Date.now())'), [])
})

test('客户端所有 setInterval 的 tick 里都没有裸 void', () => {
  const intervals = []
  const naked = []
  for (const [name, source] of SOURCES) {
    for (const tick of intervalTicks(source)) {
      intervals.push(`${name}${tick.name ? ` (${tick.name})` : ''}`)
      for (const statement of nakedVoidsInTick(tick.body)) {
        naked.push(`${name}: ${statement}`)
      }
    }
  }
  // Guard against a vacuous pass: the repo really does have these polls.
  assert.equal(intervals.length, 6, `expected 6 setInterval sites, found: ${intervals.join(', ')}`)
  assert.ok(intervals.some((entry) => entry.startsWith('45-device-ops.js')))
  assert.ok(intervals.some((entry) => entry.startsWith('65-forward-pane.js')))
  assert.ok(intervals.some((entry) => entry.startsWith('67-dialog-flow.js')))
  assert.ok(intervals.some((entry) => entry.startsWith('83-transfers.js (tick)')))
  assert.ok(intervals.some((entry) => entry.startsWith('84-remote-files.js')))
  assert.ok(intervals.some((entry) => entry.startsWith('86-row-decoration.js')))
  assert.deepEqual(naked, [], `a background tick still has an unhandled void:\n${naked.join('\n')}`)
})

test('67 的纯同步时钟没有被误改（没有 void 也没有 pollFailure）', () => {
  const dialog = SOURCES.get('67-dialog-flow.js')
  assert.match(dialog, /setInterval\(\(\) => setClock\(Date\.now\(\)\), 1000\)/u)
  assert.doesNotMatch(dialog, /pollFailure/u)
})

test('用户主动触发的调用保持原样：只有后台 tick 走 pollFailure', () => {
  // 45: the mount load and every click path still surface their own error state.
  const deviceOps = SOURCES.get('45-device-ops.js')
  assert.match(deviceOps, /if \(hostId\) void load\(\{ fresh: true, minAgeMs: HEALTH_SHARE_MS \}\)/u, 'the mount load shares a recent sample')
  // A manual refresh keeps forcing a sample: it is a click path, not a tick.
  assert.match(deviceOps, /onClick: \(\) => \{ void load\(\{ fresh: true \}\) \}/u, 'the refresh button forces a sample')
  // 84: the initial poll of the status effect is unchanged; only the interval tick is wrapped.
  const files = SOURCES.get('84-remote-files.js')
  assert.match(files, /void poll\(\)\n {8}const timer = setInterval/u)
  // The failure helper is never wired into a click/submit handler: the only
  // call sites are the six tick lines asserted above (90-apply.js is where the
  // helper is declared, not a caller).
  const calls = [...SOURCES.entries()]
    .filter(([name]) => name !== '90-apply.js')
    .flatMap(([name, source]) => [...source.matchAll(/pollFailure\(/gu)].map(() => name))
    .sort()
  assert.deepEqual(calls, [
    '45-device-ops.js',
    '65-forward-pane.js',
    '83-transfers.js',
    '83-transfers.js',
    '84-remote-files.js',
    '86-row-decoration.js',
    '86-row-decoration.js'
  ])
})
