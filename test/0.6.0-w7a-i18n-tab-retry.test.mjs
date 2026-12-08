// Wave 7B regression tests for two P3 findings of the Wave 7A client audit:
//
//   F-03 (`lib/client/12-i18n-lang.js`): `t(key, vars)` substituted placeholders
//        with `text.replaceAll('{name}', String(value))`. The second argument of
//        `replaceAll` is a *replacement string*, so `$&`, `$'`, `` $` `` and `$$`
//        inside a user-supplied value (a search query, a path, a host name) were
//        read as replace patterns and the UI printed mangled text instead of the
//        literal characters. The fix substitutes via a function, where a return
//        value is inserted literally.
//
//   F-07 (`lib/client/61-terminal-tab.js`): `registerTerminalTabs(ctx)` caught a
//        transient throw from the sidebar-right registry / slot service, printed
//        one warning and returned, so one momentary exception left the page
//        without a terminal tab until a reload. The fix retries a bounded number
//        of times with backoff on the existing tracked single-timer slot, rolls
//        back a partially finished registration before retrying, and still gives
//        up (one warning, no timer left) when the retries are exhausted.
//
// Method: the parts are browser shards of one concatenated classic script and
// cannot be imported by Node, so the tests slice the real source out and run it
// in a `vm` / `new Function` sandbox with fake timers and fake registries.
// Nothing is re-implemented here: the behavior under test is the shipped code.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const readPart = (name) => readFileSync(join(CLIENT_DIR, name), 'utf8')

const ZH = readPart('10-i18n-zh.js')
const EN = readPart('11-i18n-en.js')
const LANG = readPart('12-i18n-lang.js')
const PANEL = readPart('50-panel-store.js')
const TAB = readPart('61-terminal-tab.js')

// ── F-03: `t()` must treat values as data, not replace patterns ───────────

/**
 * Every `Object.assign(DICT.<lang>, { ... })` block of `source`. The blocks end
 * on a line that is just `})`; a brace counter cannot be used because dictionary
 * *values* legitimately contain braces (`'{count} 个需要处理'`), which would end
 * the slice in the middle of a string.
 */
function dictBlocks(source, lang) {
  const lines = source.split('\n')
  const marker = `Object.assign(DICT.${lang}, {`
  const blocks = []
  for (let start = 0; start < lines.length; start += 1) {
    if (!lines[start].includes(marker)) continue
    let end = start + 1
    for (; end < lines.length; end += 1) {
      if (/^\s*\}\)\s*$/u.test(lines[end])) break
    }
    assert.ok(end < lines.length, `unterminated ${marker} block at line ${start + 1}`)
    blocks.push(lines.slice(start, end + 1).join('\n'))
    start = end
  }
  return blocks
}

/**
 * Runs the real dictionaries (10 + 11 + 12 plus 50's key overrides) and returns
 * the real `t()` bound to one language. `window`/`navigator` are the only host
 * objects `readLang()` touches.
 */
function loadI18n(language) {
  const overrides = [
    ...dictBlocks(PANEL, 'zh'),
    ...dictBlocks(PANEL, 'en')
  ].join('\n')
  const body = [
    ZH,
    EN,
    LANG,
    overrides,
    'return { t, DICT, currentLang };'
  ].join('\n')
  const factory = new Function('window', 'navigator', body)
  return factory(
    { localStorage: { getItem: () => null, setItem: () => {} }, location: { reload: () => {} } },
    { language }
  )
}

test("F-03: t() inserts $&, $', $` and $$ literally instead of as replace patterns", () => {
  const zh = loadI18n('zh-CN')
  const en = loadI18n('en-US')
  assert.equal(zh.currentLang(), 'zh')
  assert.equal(en.currentLang(), 'en')

  // One value per replacement-pattern token, each in a real UI sentence
  // (`panel.noMatch`, the panel's "no device matches <query>" empty state).
  const cases = [
    { query: '$&', zh: '没有匹配「$&」的设备', en: 'No device matches “$&”' },
    { query: "$'", zh: "没有匹配「$'」的设备", en: "No device matches “$'”" },
    { query: '$`', zh: '没有匹配「$`」的设备', en: 'No device matches “$`”' },
    { query: '$$', zh: '没有匹配「$$」的设备', en: 'No device matches “$$”' }
  ]
  for (const item of cases) {
    const zhText = zh.t('panel.noMatch', { query: item.query })
    const enText = en.t('panel.noMatch', { query: item.query })
    assert.equal(zhText, item.zh, `zh value ${JSON.stringify(item.query)} must stay literal`)
    assert.equal(enText, item.en, `en value ${JSON.stringify(item.query)} must stay literal`)
    // The tell-tale of the old bug: the replacement pattern echoed the match,
    // so the placeholder (or a slice of the sentence) reappeared in the output.
    assert.doesNotMatch(zhText, /\{query\}/u)
    assert.doesNotMatch(enText, /\{query\}/u)
  }

  // A value mixing a literal `$` with replacement-pattern tokens, mid-sentence:
  // every character is data here, including `$1` (no capture groups exist).
  const mixed = 'C:\\logs\\$&\\$1\\$$\\$`'
  assert.equal(
    zh.t('panel.noMatch', { query: mixed }),
    `没有匹配「${mixed}」的设备`,
    'a Windows path containing $-sequences prints verbatim'
  )
})

test('F-03: multi-placeholder and missing-value semantics are unchanged', () => {
  const zh = loadI18n('zh-CN')
  const en = loadI18n('en-US')

  // Normal substitution still works.
  assert.equal(zh.t('panel.noMatch', { query: 'abc' }), '没有匹配「abc」的设备')
  assert.equal(en.t('panel.noMatch', { query: 'abc' }), 'No device matches “abc”')

  // Missing `vars` (or a missing name) keeps the placeholder text, exactly as
  // before: no substitution, no throw, no "undefined" insertion.
  assert.equal(zh.t('panel.noMatch'), '没有匹配「{query}」的设备')
  assert.equal(zh.t('panel.noMatch', {}), '没有匹配「{query}」的设备')
  assert.equal(zh.t('panel.noMatch', { other: '$&' }), '没有匹配「{query}」的设备')

  // Two placeholders in one sentence: both values are inserted literally,
  // independent of their order in `vars`.
  const summary = zh.t('panel.summary', { projects: "$'", devices: '$&' })
  assert.equal(summary, "$& 台设备 · $' 个工作区")

  // Another real key with a lighter template; the $-pattern rides in the value.
  assert.equal(zh.t('z.hostKeySeen', { fingerprint: 'SHA256:$&' }), '主机密钥指纹 SHA256:$&')
  assert.equal(en.t('z.hostKeySeen', { fingerprint: 'SHA256:$`' }), 'Host key fingerprint SHA256:$`')

  // A missing dictionary key still falls back to the key itself (design behavior).
  assert.equal(zh.t('definitely.not.a.key', { query: '$&' }), 'definitely.not.a.key')
})

// ── F-07: terminal tab registration retries a transient throw ─────────────

/** Source text of one top-level `function name(...) { ... }` declaration. */
function extractFunction(source, name) {
  const match = new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `missing function ${name}`)
  let index = source.indexOf('{', match.index)
  let depth = 0
  for (; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) {
        index += 1
        break
      }
    }
  }
  return source.slice(match.index, index)
}

function numericConstant(name) {
  const match = new RegExp(`^[ \\t]*const ${name} = (\\d+)`, 'mu').exec(TAB)
  assert.ok(match, `61-terminal-tab.js must declare the numeric constant ${name}`)
  return Number(match[1])
}

function stringConstant(name) {
  const match = new RegExp(`^[ \\t]*const ${name} = '([^']*)'`, 'mu').exec(TAB)
  assert.ok(match, `61-terminal-tab.js must declare the string constant ${name}`)
  return match[1]
}

/** Deterministic timer queue: nothing fires until the test advances it. */
function fakeTimers() {
  let nextId = 1
  const pending = new Map()
  return {
    get size() {
      return pending.size
    },
    setTimeout(callback, delay) {
      const id = nextId
      nextId += 1
      pending.set(id, { callback, delay })
      return id
    },
    clearTimeout(id) {
      pending.delete(id)
    },
    /** Runs the oldest pending timer and returns the delay it was scheduled with. */
    runNext() {
      const entry = pending.entries().next()
      assert.equal(entry.done, false, 'expected a scheduled retry timer')
      const [id, timer] = entry.value
      pending.delete(id)
      timer.callback()
      return timer.delay
    }
  }
}

/**
 * Builds the real `registerTerminalTabs()` against a fake ctx. Every disposable
 * the registration acquires is recorded so the tests can prove disposers are
 * collected (and rolled back after a partial failure).
 */
function registrationHarness(options = {}) {
  const timers = fakeTimers()
  const warnings = []
  const disposals = []
  const made = { registerCalls: 0, injectCalls: 0, closeCalls: 0, injectedSlots: [] }

  const disposer = (label) => {
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      disposals.push(label)
    }
  }

  const tabTypes = {
    register(definition) {
      made.registerCalls += 1
      if (made.registerCalls <= (options.registerThrows ?? 0)) {
        throw new Error(`transient tab registry failure #${made.registerCalls}`)
      }
      return disposer(`tab:${definition.id}#${made.registerCalls}`)
    }
  }

  const slots = {
    register() {
      return () => {}
    },
    inject(name, factory) {
      made.injectCalls += 1
      made.injectedSlots.push(name)
      if (made.injectCalls <= (options.injectThrows ?? 0)) {
        throw new Error(`transient slot service failure #${made.injectCalls}`)
      }
      factory()
      return disposer(`slot:${name}`)
    }
  }

  const sidebarRight = {
    registerCloseHandler(kind) {
      made.closeCalls += 1
      return disposer(`close:${kind}`)
    }
  }

  const ctx = {
    get(name) {
      if (name === 'sidebarRightTabs') return tabTypes
      if (name === 'slots') return slots
      if (name === 'sidebarRight') return sidebarRight
      return null
    }
  }

  const factory = new Function(
    'TERMINAL_TAB_ID',
    'TERMINAL_KIND',
    'TERMINAL_ADDRESS_PREFIX',
    'TERMINAL_TAB_RETRY_MS',
    'TERMINAL_TAB_ATTEMPTS',
    'TERMINAL_TAB_REGISTER_RETRIES',
    'parseTerminalAddress',
    'terminalTabTitle',
    'TerminalTabBody',
    'TerminalTabTitle',
    'terminalTabCloseHandler',
    'terminalClearOpenTimers',
    'setTimeout',
    'clearTimeout',
    'console',
    `${extractFunction(TAB, 'registerTerminalTabs')}\nreturn registerTerminalTabs`
  )
  const start = () => factory(
    stringConstant('TERMINAL_TAB_ID'),
    stringConstant('TERMINAL_KIND'),
    stringConstant('TERMINAL_ADDRESS_PREFIX'),
    numericConstant('TERMINAL_TAB_RETRY_MS'),
    numericConstant('TERMINAL_TAB_ATTEMPTS'),
    numericConstant('TERMINAL_TAB_REGISTER_RETRIES'),
    () => ({ hostId: 'h1', sessionId: '', cwd: '/srv/app' }),
    () => 'device · app',
    function TerminalTabBody() {},
    function TerminalTabTitle() {},
    () => {},
    () => {},
    timers.setTimeout,
    timers.clearTimeout,
    { warn: (...args) => warnings.push(args.join(' ')) }
  )(ctx)
  return { ctx, start, timers, warnings, disposals, made }
}

test('F-07: a transient registration throw is retried with backoff and then succeeds', () => {
  const harness = registrationHarness({ registerThrows: 2 })
  const stop = harness.start()

  // The first attempt runs synchronously and throws: the fix must schedule a
  // bounded retry instead of only warning and giving up.
  assert.equal(harness.made.registerCalls, 1)
  assert.equal(harness.timers.size, 1, 'a transient throw must schedule a retry')

  const delays = []
  for (let step = 0; step < 10 && harness.made.closeCalls === 0; step += 1) {
    assert.ok(harness.timers.size > 0, 'registration stopped before it succeeded')
    delays.push(harness.timers.runNext())
  }

  assert.equal(harness.made.registerCalls, 3, 'initial attempt + two retries')
  assert.equal(harness.made.closeCalls, 1, 'the close handler is registered after success')
  assert.deepEqual(
    harness.made.injectedSlots,
    ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'],
    'both tab body/title slots are injected'
  )
  assert.equal(delays.length, 2)
  assert.ok(delays[0] < delays[1], `backoff must grow between retries (got ${delays.join(', ')})`)

  // Uninstall still owns every disposer collected by the successful registration.
  stop()
  assert.equal(harness.timers.size, 0)
  assert.ok(harness.disposals.includes('close:dsh-ssh-remote-terminal'))
  assert.equal(harness.disposals.filter((entry) => entry.startsWith('tab:')).length, 1)
  assert.equal(harness.disposals.filter((entry) => entry.startsWith('slot:')).length, 2)
})

test('F-07: exhausted retries keep the old end state — no tab, one warning, no timer left', () => {
  const harness = registrationHarness({ registerThrows: Number.MAX_SAFE_INTEGER })
  const stop = harness.start()

  for (let step = 0; step < 10 && harness.timers.size > 0; step += 1) harness.timers.runNext()

  assert.equal(harness.timers.size, 0, 'a finite budget leaves no pending retry')
  assert.equal(harness.made.registerCalls, 3, 'registration stops after the bounded retries')
  assert.equal(harness.made.closeCalls, 0)
  assert.equal(harness.made.injectCalls, 0, 'no partial slot registration is left behind')
  assert.equal(harness.warnings.length, 1, 'the persistent failure logs exactly one warning')
  assert.match(harness.warnings[0], /\[dsh-ssh-remote\] terminal tab registration failed/u)
  assert.doesNotThrow(() => stop(), 'giving up must not throw into the caller')
})

test('F-07: uninstalling the plugin cancels a pending retry', () => {
  const harness = registrationHarness({ registerThrows: Number.MAX_SAFE_INTEGER })
  const stop = harness.start()
  assert.equal(harness.made.registerCalls, 1)
  assert.equal(harness.timers.size, 1)

  stop()
  assert.equal(harness.timers.size, 0, 'the tracked retry timer is cleared on uninstall')
  assert.equal(harness.made.registerCalls, 1, 'no retry runs after teardown')
  assert.equal(harness.warnings.length, 0, 'an uninstalled retry chain stays silent')
})

test('F-07: a half-finished registration is rolled back before the retry', () => {
  const harness = registrationHarness({ injectThrows: 1 })
  const stop = harness.start()

  // The tab type was registered, then the first slot injection threw. The
  // partial registration must be undone, otherwise the retry would collide
  // with a duplicate kind and burn its whole budget on a doomed attempt.
  assert.equal(harness.made.registerCalls, 1)
  assert.equal(harness.made.injectCalls, 1)
  assert.deepEqual(harness.disposals, ['tab:dsh-ssh-remote-terminal#1'], 'the partial tab type is disposed')

  assert.equal(harness.timers.size, 1, 'the failed attempt schedules a retry')
  harness.timers.runNext()

  assert.equal(harness.made.registerCalls, 2, 'the retry registers the tab type again')
  assert.equal(harness.made.closeCalls, 1, 'the retry finishes the registration')
  assert.deepEqual(
    harness.made.injectedSlots,
    ['sidebar.right.pane.tab', 'sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'],
    'the retry injects the body slot again and then the title slot'
  )
  assert.equal(harness.warnings.length, 0, 'a recovered failure is not a warning storm')

  stop()
  const tabDisposals = harness.disposals.filter((entry) => entry.startsWith('tab:'))
  assert.deepEqual(tabDisposals, ['tab:dsh-ssh-remote-terminal#1', 'tab:dsh-ssh-remote-terminal#2'], 'the rolled-back attempt and the live registration are both disposed')
})

test('F-07: the retry budget is finite and rides the existing tracked timer slot', () => {
  const retries = numericConstant('TERMINAL_TAB_REGISTER_RETRIES')
  assert.ok(retries >= 1 && retries <= 3, `a bounded retry budget of 1-3, got ${retries}`)
  // The availability wait keeps its own (already tested) 40 x 250 ms budget.
  assert.equal(numericConstant('TERMINAL_TAB_ATTEMPTS'), 40)
  assert.equal(numericConstant('TERMINAL_TAB_RETRY_MS'), 250)

  // No new repeating timer: the retries go through the one `timer` handle that
  // `clearTimer()` / `uninstall()` already clears.
  assert.doesNotMatch(TAB, /setInterval\(/u)
  assert.equal((TAB.match(/console\.warn\('\[dsh-ssh-remote\] terminal tab registration failed'/gu) ?? []).length, 1)

  // Static shape of the fix: the registration catch (the one after
  // `const mark = ...`) rolls the partial registration back and hands the error
  // to the bounded retry helper instead of returning straight away.
  const source = extractFunction(TAB, 'registerTerminalTabs')
  const markAt = source.indexOf('const mark = disposers.length')
  assert.ok(markAt >= 0, 'the attempt must snapshot the disposer list before registering')
  const catchAt = source.indexOf('} catch (error) {', markAt)
  assert.ok(catchAt >= 0, 'missing the registration catch block')
  const catchBlock = source.slice(catchAt, catchAt + 600)
  assert.match(catchBlock, /retryRegistration\(/u, 'the catch path hands the error to the bounded retry helper')
  assert.match(catchBlock, /\.splice\(mark\)/u, 'the catch path rolls back the partial registration')
  // The retry helper is where the bounded backoff lives; it must schedule the
  // existing single `timer` rather than starting its own chain.
  const retryAt = source.indexOf('const retryRegistration = (error) => {')
  assert.ok(retryAt >= 0, 'missing retryRegistration')
  const retryBlock = source.slice(retryAt, retryAt + 700)
  assert.match(retryBlock, /TERMINAL_TAB_REGISTER_RETRIES/u)
  assert.match(retryBlock, /schedule\(TERMINAL_TAB_RETRY_MS \* registerFailures\)/u)
  assert.match(retryBlock, /console\.warn\('\[dsh-ssh-remote\] terminal tab registration failed'/u)
})
