// Wave 7C regression tests for the SPLIT-PACKAGE copies of two Wave 7B fixes.
//
// The split packages (`packages/terminal`, `packages/files`) carry hand-ported
// copies of aggregate-client parts. They do not share code, so a bug fixed in
// the aggregate stays broken in a package until both copies are edited. Wave 7B
// fixed two such bugs and recorded the stale split copies as follow-up work:
//
//   F-03 (aggregate `lib/client/12-i18n-lang.js`)
//        `t(key, vars)` substituted `{name}` placeholders with
//        `text.replaceAll('{name}', String(value))`. In a *replacement string*
//        the sequences `$&`, `$'`, `` $` `` and `$$` are patterns that echo
//        parts of the match, so a user value containing them (a path, a host
//        name, a search query) printed mangled text. The fix substitutes via a
//        function (`() => String(value)`) whose return value is literal.
//        Stale copies: `packages/terminal/client/10-locale.js` and
//        `packages/files/client/10-locale.js`.
//
//   F-07 (aggregate `lib/client/61-terminal-tab.js`)
//        `registerTerminalTabs(ctx)` caught a throw from the sidebar-right
//        registry / slot service, printed one warning and returned, so one
//        transient exception left the page without a terminal tab until a
//        reload. The fix retries a bounded number of times (2 retries, 250 ms
//        then 500 ms) on the existing single tracked timer slot, rolls back a
//        partially finished registration before retrying, and still gives up
//        with one warning and no timer when the budget is exhausted.
//        Stale copy: `packages/terminal/client/40-tab.js`.
//
// Method: the client parts are browser shards of one concatenated classic
// script and cannot be imported by Node, so the tests slice the REAL function
// source out of the REAL files and execute it in a `node:vm` sandbox with fake
// storage, fake registries and a deterministic timer queue. Nothing is
// re-implemented in the test: the code under test is byte-for-byte the shipped
// source, and the dictionaries loaded for the literal-output cases are the real
// shipped dictionaries.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const AGGREGATE = join(ROOT, 'lib', 'client')
const readAggregate = (name) => readFileSync(join(AGGREGATE, name), 'utf8')
const readSplit = (pkg, name) => readFileSync(join(ROOT, 'packages', pkg, 'client', name), 'utf8')

const ZH = readAggregate('10-i18n-zh.js')
const EN = readAggregate('11-i18n-en.js')
const LANG_PART = readAggregate('12-i18n-lang.js')
// `common.minutesAgo` / `terminal.dead` are also defined by these two aggregate
// parts (byte-identical to the split dictionaries), so they give the parity
// cases a real shared key with a real `{placeholder}` template.
const PRIMITIVES = readAggregate('35-ui-primitives.js')
const TAB_ROOT = readAggregate('61-terminal-tab.js')
const TERMINAL_LOCALE = readSplit('terminal', '10-locale.js')
const FILES_LOCALE = readSplit('files', '10-locale.js')
const TAB_SPLIT = readSplit('terminal', '40-tab.js')

/** A `vm` context that only provides what the extracted locale/registration code reads. */
function scriptContext(extra = {}) {
  return vm.createContext({
    console,
    setTimeout: (callback, delay) => setTimeout(callback, delay),
    clearTimeout: (id) => clearTimeout(id),
    ...extra
  })
}

/** Runs `body` as one classic script and returns its completion value. */
function runScript(body, context, filename) {
  return vm.runInContext(body, context, { filename })
}

/** The minimal `window`/`navigator` pair `readLang()` touches. */
function browserGlobals(language) {
  return {
    window: {
      localStorage: { getItem: () => null, setItem: () => {} },
      location: { reload: () => {} }
    },
    navigator: { language }
  }
}

// ── helpers: source extraction ────────────────────────────────────────────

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

function numericConstant(source, name) {
  const match = new RegExp(`^[ \\t]*const ${name} = (\\d+)`, 'mu').exec(source)
  assert.ok(match, `source must declare the numeric constant ${name}`)
  return Number(match[1])
}

function stringConstant(source, name) {
  const match = new RegExp(`^[ \\t]*const ${name} = '([^']*)'`, 'mu').exec(source)
  assert.ok(match, `source must declare the string constant ${name}`)
  return match[1]
}

/** A function body normalized to one line, comments dropped, dict name unified. */
function normalizedFunction(source, name, dictName) {
  const code = extractFunction(source, name)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//'))
    .join('\n')
  return code.replaceAll(dictName, 'DICT').replace(/\s+/gu, ' ')
}

/**
 * Every `Object.assign(DICT.<lang>, { ... })` block of `source`. The blocks end
 * on a line that is just `})`; a brace counter cannot be used because dictionary
 * *values* legitimately contain braces (`'{count} 分钟前'`).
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

// ── F-03: the split `t()` copies must treat values as data ────────────────

/**
 * Loads one split locale part for real: the shipped source with the shipped
 * dictionary in a sandbox that fakes only `window`/`navigator`.
 */
function loadSplitLocale(pkg, filename, language) {
  const source = pkg === 'terminal' ? TERMINAL_LOCALE : FILES_LOCALE
  const dictName = pkg === 'terminal' ? 'TERMINAL_DICT' : 'DICT'
  const context = scriptContext(browserGlobals(language))
  return runScript(
    `${source}\n;({ t: t, dict: ${dictName}, lang: LANG })`,
    context,
    `packages/${pkg}/client/${filename}`
  )
}

/**
 * Loads the aggregate `t()` with the real aggregate dictionaries (10 + 11 + 12)
 * plus the `Object.assign(DICT.zh/en, …)` overrides of the requested parts, so
 * it resolves the same real keys as the split dictionaries.
 */
function loadAggregateLocale(language, parts) {
  const overrides = parts.flatMap((source) => [...dictBlocks(source, 'zh'), ...dictBlocks(source, 'en')])
  const context = scriptContext(browserGlobals(language))
  return runScript(
    [ZH, EN, LANG_PART, ...overrides, ';({ t: t, lang: LANG })'].join('\n'),
    context,
    'lib/client/i18n-parity.js'
  )
}

/** `$&`, `$'`, `` $` `` and `$$` are replacement patterns; they must stay literal. */
const REPLACEMENT_TOKENS = ['$&', "$'", '$`', '$$']

test("F-03 (terminal split copy): t() keeps $&, $', $` and $$ literal", () => {
  const zh = loadSplitLocale('terminal', '10-locale.js', 'zh-CN')
  const en = loadSplitLocale('terminal', '10-locale.js', 'en-US')
  assert.equal(zh.lang, 'zh')
  assert.equal(en.lang, 'en')

  const expected = {
    '$&': { zh: '远端进程已结束（exit $&）', en: 'Remote process ended (exit $&)' },
    "$'": { zh: "远端进程已结束（exit $'）", en: "Remote process ended (exit $')" },
    '$`': { zh: '远端进程已结束（exit $`）', en: 'Remote process ended (exit $`)' },
    '$$': { zh: '远端进程已结束（exit $$）', en: 'Remote process ended (exit $$)' }
  }
  for (const token of REPLACEMENT_TOKENS) {
    const zhText = zh.t('terminal.dead', { code: token })
    const enText = en.t('terminal.dead', { code: token })
    assert.equal(zhText, expected[token].zh, `zh value ${JSON.stringify(token)} must stay literal`)
    assert.equal(enText, expected[token].en, `en value ${JSON.stringify(token)} must stay literal`)
    assert.doesNotMatch(zhText, /\{code\}/u, 'the placeholder must be replaced, not echoed')
    assert.doesNotMatch(enText, /\{code\}/u, 'the placeholder must be replaced, not echoed')
  }

  // A value that mixes a literal `$` with pattern tokens and a Windows path.
  const mixed = 'C:\\logs\\$&\\$1\\$$\\$`'
  assert.equal(
    zh.t('terminal.dead', { code: mixed }),
    `远端进程已结束（exit ${mixed}）`,
    'a Windows path containing $-sequences prints verbatim'
  )
  // A template without placeholders is untouched even when vars are passed.
  assert.equal(zh.t('terminal.deadUnknown', { code: '$&' }), '远端进程已结束')
})

test('F-03 (files split copy): t() keeps $&, $\', $` and $$ literal', () => {
  const zh = loadSplitLocale('files', '10-locale.js', 'zh-CN')
  const en = loadSplitLocale('files', '10-locale.js', 'en-US')
  assert.equal(zh.lang, 'zh')
  assert.equal(en.lang, 'en')

  const expected = {
    '$&': { zh: '$& 分钟前', en: '$& min ago' },
    "$'": { zh: "$' 分钟前", en: "$' min ago" },
    '$`': { zh: '$` 分钟前', en: '$` min ago' },
    '$$': { zh: '$$ 分钟前', en: '$$ min ago' }
  }
  for (const token of REPLACEMENT_TOKENS) {
    const zhText = zh.t('common.minutesAgo', { count: token })
    const enText = en.t('common.minutesAgo', { count: token })
    assert.equal(zhText, expected[token].zh, `zh value ${JSON.stringify(token)} must stay literal`)
    assert.equal(enText, expected[token].en, `en value ${JSON.stringify(token)} must stay literal`)
    assert.doesNotMatch(zhText, /\{count\}/u, 'the placeholder must be replaced, not echoed')
    assert.doesNotMatch(enText, /\{count\}/u, 'the placeholder must be replaced, not echoed')
  }

  // Normal substitution and the other count phrases still work.
  assert.equal(zh.t('common.minutesAgo', { count: 3 }), '3 分钟前')
  assert.equal(en.t('common.hoursAgo', { count: 3 }), '3 hr ago')
  assert.equal(zh.t('files.title'), '文件')
  assert.equal(zh.t('definitely.not.a.key'), 'definitely.not.a.key')
})

test('F-03: split copies and the aggregate resolve the same real keys identically (parity)', () => {
  const root = loadAggregateLocale('zh-CN', [PRIMITIVES, TAB_ROOT])
  const terminalLocale = loadSplitLocale('terminal', '10-locale.js', 'zh-CN')
  const filesLocale = loadSplitLocale('files', '10-locale.js', 'zh-CN')

  // Real shipped keys: 61 defines `terminal.dead`, 35 defines `common.minutesAgo`
  // — byte-identical text in the split dictionaries (pinned by i18n2-opt), so
  // both functions must produce the same string for every value.
  const keys = [
    { key: 'terminal.dead', name: 'code', split: terminalLocale },
    { key: 'common.minutesAgo', name: 'count', split: filesLocale }
  ]
  const values = [...REPLACEMENT_TOKENS, 'C:\\logs\\$&\\$1\\$$\\$`', 7, null, 'plain']
  for (const { key, name, split } of keys) {
    for (const value of values) {
      const vars = { [name]: value }
      assert.equal(
        split.t(key, vars),
        root.t(key, vars),
        `${key} with ${name}=${JSON.stringify(value)} must match the aggregate`
      )
    }
  }

  // Missing vars / missing names / unknown keys keep the same fallbacks.
  for (const vars of [undefined, {}, { other: '$&' }]) {
    assert.equal(
      terminalLocale.t('terminal.dead', vars),
      root.t('terminal.dead', vars),
      'missing placeholder values must fall back identically'
    )
  }
  assert.equal(filesLocale.t('definitely.not.a.key', { count: '$&' }), root.t('definitely.not.a.key', { count: '$&' }))
})

// A tiny dictionary used to prove the three `t()` implementations are the same
// *function*, independent of which real dictionary they load: identical input,
// identical output, no matter which source file the function was sliced from.
const PARITY_DICT = {
  zh: {
    'parity.one': '{first} / {second}',
    'parity.plain': '没有占位符',
    'parity.many': '{a}{b}{a}'
  },
  en: {
    'parity.one': '{first} / {second}',
    'parity.plain': 'No placeholders',
    'parity.many': '{a}{b}{a}'
  }
}

/** Extracts `t()` from `source` and binds it to a synthetic dictionary. */
function loadExtractedT(source, dictName, language) {
  const context = scriptContext({ [dictName]: PARITY_DICT, LANG: language })
  return runScript(`${extractFunction(source, 't')}\n;t`, context, `extracted-${dictName}-t.js`)
}

test('F-03: the two split t() functions behave exactly like the aggregate t() (synthetic matrix)', () => {
  for (const language of ['zh', 'en']) {
    const rootT = loadExtractedT(LANG_PART, 'DICT', language)
    const terminalT = loadExtractedT(TERMINAL_LOCALE, 'TERMINAL_DICT', language)
    const filesT = loadExtractedT(FILES_LOCALE, 'DICT', language)

    const matrix = [
      undefined,
      {},
      { first: '$&' },
      { first: "$'", second: '$`' },
      { first: '$$', second: 'x' },
      { first: '$1', second: '$2' },
      { first: 'C:\\a\\$&\\$1', second: 7 },
      { other: '$&' },
      { first: 0, second: false },
      { first: null, second: undefined }
    ]
    for (const key of ['parity.one', 'parity.plain', 'parity.many', 'parity.missing']) {
      for (const vars of matrix) {
        const expected = rootT(key, vars)
        assert.equal(terminalT(key, vars), expected, `terminal copy diverged for ${key} / ${JSON.stringify(vars)}`)
        assert.equal(filesT(key, vars), expected, `files copy diverged for ${key} / ${JSON.stringify(vars)}`)
      }
    }
  }
})

test('F-03: every split t() copy is structurally the aggregate t() (static parity)', () => {
  // The fixed aggregate implementation, normalized: one line per statement,
  // comments dropped, then the only allowed difference (the dictionary variable
  // name) unified. Anything else — a string replacement, a different loop, a
  // changed fallback — fails this comparison in both directions.
  const root = normalizedFunction(LANG_PART, 't', 'DICT')
  assert.match(root, /\(\) => String\(value\)/u, 'the aggregate t() must substitute through a function')
  assert.equal(normalizedFunction(TERMINAL_LOCALE, 't', 'TERMINAL_DICT'), root, 'terminal 10-locale t() drifted from the aggregate')
  assert.equal(normalizedFunction(FILES_LOCALE, 't', 'DICT'), root, 'files 10-locale t() drifted from the aggregate')

  for (const [name, source] of [['terminal', TERMINAL_LOCALE], ['files', FILES_LOCALE]]) {
    assert.equal((source.match(/replaceAll\(/gu) ?? []).length, 1, `${name} 10-locale must have exactly one replaceAll`)
    assert.match(source, /replaceAll\(`\{\$\{name\}\}`, \(\) => String\(value\)\)/u, `${name} 10-locale must use the function form`)
    assert.doesNotMatch(source, /replaceAll\([^\n]*, String\(value\)\)/u, `${name} 10-locale still uses the replacement-string form`)
  }
})

// ── F-07: the split terminal tab registration retries transient throws ────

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
 * Builds the real `registerTerminalTabs()` from `source` (the aggregate 61 part
 * or the split 40-tab part) against a fake ctx. Every disposable the
 * registration acquires is recorded so the tests can prove disposers are
 * collected (and rolled back after a partial failure).
 */
function registrationHarness(source, options = {}) {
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

  const sandbox = scriptContext({
    console: { warn: (...args) => warnings.push(args.join(' ')) },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    TERMINAL_TAB_ID: stringConstant(source, 'TERMINAL_TAB_ID'),
    TERMINAL_KIND: stringConstant(source, 'TERMINAL_KIND'),
    TERMINAL_ADDRESS_PREFIX: stringConstant(source, 'TERMINAL_ADDRESS_PREFIX'),
    TERMINAL_TAB_RETRY_MS: numericConstant(source, 'TERMINAL_TAB_RETRY_MS'),
    TERMINAL_TAB_ATTEMPTS: numericConstant(source, 'TERMINAL_TAB_ATTEMPTS'),
    TERMINAL_TAB_REGISTER_RETRIES: numericConstant(source, 'TERMINAL_TAB_REGISTER_RETRIES'),
    parseTerminalAddress: () => ({ hostId: 'h1', sessionId: '', cwd: '/srv/app' }),
    terminalTabTitle: () => 'device · app',
    TerminalTabBody: function TerminalTabBody() {},
    TerminalTabTitle: function TerminalTabTitle() {},
    terminalTabCloseHandler() {},
    terminalClearOpenTimers() {}
  })
  const register = runScript(
    `${extractFunction(source, 'registerTerminalTabs')}\n;registerTerminalTabs`,
    sandbox,
    'registerTerminalTabs.js'
  )
  return { timers, warnings, disposals, made, start: () => register(ctx) }
}

/** Drives the "two throws, then success" path and returns everything observed. */
function observeTransientRegistration(source) {
  const harness = registrationHarness(source, { registerThrows: 2 })
  const stop = harness.start()
  const firstRegisterCalls = harness.made.registerCalls
  const pendingAfterFirstAttempt = harness.timers.size
  const delays = []
  for (let step = 0; step < 10 && harness.made.closeCalls === 0; step += 1) {
    assert.ok(harness.timers.size > 0, 'registration stopped before it succeeded')
    delays.push(harness.timers.runNext())
  }
  const observation = {
    firstRegisterCalls,
    pendingAfterFirstAttempt,
    delays,
    registerCalls: harness.made.registerCalls,
    injectCalls: harness.made.injectCalls,
    closeCalls: harness.made.closeCalls,
    injectedSlots: [...harness.made.injectedSlots],
    warnings: [...harness.warnings],
    disposalsBeforeStop: [...harness.disposals]
  }
  stop()
  observation.pendingAfterStop = harness.timers.size
  observation.disposalsAfterStop = [...harness.disposals]
  return observation
}

/** Drives the "always throws" path; every failure scenario ends in one warning. */
function observeExhaustedRegistration(source) {
  const harness = registrationHarness(source, { registerThrows: Number.MAX_SAFE_INTEGER })
  const stop = harness.start()
  for (let step = 0; step < 10 && harness.timers.size > 0; step += 1) harness.timers.runNext()
  const observation = {
    registerCalls: harness.made.registerCalls,
    injectCalls: harness.made.injectCalls,
    closeCalls: harness.made.closeCalls,
    warnings: [...harness.warnings],
    pendingBeforeStop: harness.timers.size
  }
  assert.doesNotThrow(() => stop(), 'giving up must not throw into the caller')
  observation.pendingAfterStop = harness.timers.size
  return observation
}

/** Drives "tab type registered, first slot injection throws" (rollback path). */
function observeRolledBackRegistration(source) {
  const harness = registrationHarness(source, { injectThrows: 1 })
  const stop = harness.start()
  const afterFirstFailure = {
    registerCalls: harness.made.registerCalls,
    injectCalls: harness.made.injectCalls,
    disposals: [...harness.disposals],
    pending: harness.timers.size
  }
  assert.equal(harness.timers.size, 1, 'the failed attempt schedules a retry')
  harness.timers.runNext()
  const afterRetry = {
    registerCalls: harness.made.registerCalls,
    closeCalls: harness.made.closeCalls,
    injectedSlots: [...harness.made.injectedSlots],
    warnings: [...harness.warnings],
    disposals: [...harness.disposals]
  }
  stop()
  return {
    afterFirstFailure,
    afterRetry,
    tabDisposalsAfterStop: harness.disposals.filter((entry) => entry.startsWith('tab:')),
    pendingAfterStop: harness.timers.size
  }
}

/** Starts the registration with a permanently throwing registry, then uninstalls. */
function observeUninstalledRegistration(source) {
  const harness = registrationHarness(source, { registerThrows: Number.MAX_SAFE_INTEGER })
  const stop = harness.start()
  assert.equal(harness.made.registerCalls, 1)
  assert.equal(harness.timers.size, 1)
  stop()
  return {
    registerCallsAfterStop: harness.made.registerCalls,
    pendingAfterStop: harness.timers.size,
    warnings: [...harness.warnings]
  }
}

test('F-07 (split copy): a transient registration throw is retried with backoff and then succeeds', () => {
  const observed = observeTransientRegistration(TAB_SPLIT)
  assert.equal(observed.firstRegisterCalls, 1, 'the first attempt runs synchronously')
  assert.equal(observed.pendingAfterFirstAttempt, 1, 'a transient throw must schedule a retry')
  assert.equal(observed.registerCalls, 3, 'initial attempt + two retries')
  assert.equal(observed.closeCalls, 1, 'the close handler is registered after success')
  assert.deepEqual(
    observed.injectedSlots,
    ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'],
    'both tab body/title slots are injected'
  )
  assert.equal(observed.delays.length, 2)
  assert.ok(observed.delays[0] < observed.delays[1], `backoff must grow between retries (got ${observed.delays.join(', ')})`)
  assert.equal(observed.warnings.length, 0, 'a recovered failure is not a warning storm')
  assert.equal(observed.pendingAfterStop, 0, 'uninstall clears the tracked timer slot')
  assert.ok(observed.disposalsAfterStop.includes('close:dsh-ssh-remote-terminal'))
  assert.equal(observed.disposalsAfterStop.filter((entry) => entry.startsWith('tab:')).length, 1)
  assert.equal(observed.disposalsAfterStop.filter((entry) => entry.startsWith('slot:')).length, 2)
})

test('F-07 (split copy): exhausted retries keep the old end state — no tab, one warning, no timer left', () => {
  const observed = observeExhaustedRegistration(TAB_SPLIT)
  assert.deepEqual(observed, {
    registerCalls: 3,
    injectCalls: 0,
    closeCalls: 0,
    warnings: ['[dsh-ssh-remote] terminal tab registration failed Error: transient tab registry failure #3'],
    pendingBeforeStop: 0,
    pendingAfterStop: 0
  })
})

test('F-07 (split copy): a half-finished registration is rolled back before the retry', () => {
  const observed = observeRolledBackRegistration(TAB_SPLIT)
  // The tab type was registered, then the first slot injection threw: the
  // partial registration must be undone so the retry starts from a clean
  // registry instead of colliding with a duplicate kind.
  assert.deepEqual(observed.afterFirstFailure, {
    registerCalls: 1,
    injectCalls: 1,
    disposals: ['tab:dsh-ssh-remote-terminal#1'],
    pending: 1
  })
  assert.equal(observed.afterRetry.registerCalls, 2, 'the retry registers the tab type again')
  assert.equal(observed.afterRetry.closeCalls, 1, 'the retry finishes the registration')
  assert.deepEqual(observed.afterRetry.injectedSlots, [
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab.title'
  ], 'the retry injects the body slot again and then the title slot')
  assert.equal(observed.afterRetry.warnings.length, 0, 'a recovered failure is not a warning storm')
  assert.deepEqual(observed.tabDisposalsAfterStop, [
    'tab:dsh-ssh-remote-terminal#1',
    'tab:dsh-ssh-remote-terminal#2'
  ], 'the rolled-back attempt and the live registration are both disposed')
  assert.equal(observed.pendingAfterStop, 0)
})

test('F-07 (split copy): uninstalling the plugin cancels a pending retry', () => {
  assert.deepEqual(observeUninstalledRegistration(TAB_SPLIT), {
    registerCallsAfterStop: 1,
    pendingAfterStop: 0,
    warnings: []
  })
})

test('F-07: the split registration behaves exactly like the aggregate one (parity)', () => {
  // Identical fake ctx + fake timers; the only variable is which source file the
  // real `registerTerminalTabs` was sliced from. Every observable event — timer
  // delays, registry calls, rollback disposal order, warnings — must match.
  assert.deepEqual(observeTransientRegistration(TAB_SPLIT), observeTransientRegistration(TAB_ROOT), 'transient-throw path diverged')
  assert.deepEqual(observeExhaustedRegistration(TAB_SPLIT), observeExhaustedRegistration(TAB_ROOT), 'exhausted-retries path diverged')
  assert.deepEqual(observeRolledBackRegistration(TAB_SPLIT), observeRolledBackRegistration(TAB_ROOT), 'rollback path diverged')
  assert.deepEqual(observeUninstalledRegistration(TAB_SPLIT), observeUninstalledRegistration(TAB_ROOT), 'uninstall path diverged')
})

test('F-07: the split retry budget is finite and rides the existing tracked timer slot (static)', () => {
  // The retry budget must be small and finite (AGENTS §11 forbids unbounded
  // retries) and must not disturb the availability wait's own 40 x 250 ms budget.
  const retries = numericConstant(TAB_SPLIT, 'TERMINAL_TAB_REGISTER_RETRIES')
  assert.ok(retries >= 1 && retries <= 3, `a bounded retry budget of 1-3, got ${retries}`)
  assert.equal(numericConstant(TAB_SPLIT, 'TERMINAL_TAB_ATTEMPTS'), 40)
  assert.equal(numericConstant(TAB_SPLIT, 'TERMINAL_TAB_RETRY_MS'), 250)
  for (const name of ['TERMINAL_TAB_ID', 'TERMINAL_KIND', 'TERMINAL_ADDRESS_PREFIX']) {
    assert.equal(stringConstant(TAB_SPLIT, name), stringConstant(TAB_ROOT, name), `${name} must stay in sync with the aggregate`)
  }
  assert.doesNotMatch(TAB_SPLIT, /setInterval\(/u, 'no repeating timer may be added')
  // Exactly one warn site for the registration failure, reached only after the
  // bounded retries are exhausted.
  assert.equal((TAB_SPLIT.match(/console\.warn\('\[dsh-ssh-remote\] terminal tab registration failed'/gu) ?? []).length, 1)

  // Static shape of the fix: the registration catch snapshots the disposer list
  // before registering, rolls the partial registration back, and hands the error
  // to the bounded retry helper instead of returning straight away.
  const source = extractFunction(TAB_SPLIT, 'registerTerminalTabs')
  const markAt = source.indexOf('const mark = disposers.length')
  assert.ok(markAt >= 0, 'the attempt must snapshot the disposer list before registering')
  const catchAt = source.indexOf('} catch (error) {', markAt)
  assert.ok(catchAt >= 0, 'missing the registration catch block')
  const catchBlock = source.slice(catchAt, catchAt + 600)
  assert.match(catchBlock, /retryRegistration\(/u, 'the catch path hands the error to the bounded retry helper')
  assert.match(catchBlock, /\.splice\(mark\)/u, 'the catch path rolls back the partial registration')
  // The retry helper schedules the existing single `timer` slot, not its own chain.
  const retryAt = source.indexOf('const retryRegistration = (error) => {')
  assert.ok(retryAt >= 0, 'missing retryRegistration')
  const retryBlock = source.slice(retryAt, retryAt + 700)
  assert.match(retryBlock, /schedule\(TERMINAL_TAB_RETRY_MS \* registerFailures\)/u)
  // The availability wait keeps its own budget via a dedicated helper; only that
  // helper may touch `attempts`, so a throw cannot eat the ~10 s wait budget.
  assert.match(source, /const scheduleAvailabilityRetry = \(\) => \{/u)
  assert.equal((source.match(/attempts \+= 1/gu) ?? []).length, 1, 'only the availability wait consumes its budget')
  const availabilityAt = source.indexOf('const scheduleAvailabilityRetry = () => {')
  assert.match(source.slice(availabilityAt, availabilityAt + 200), /attempts \+= 1/u)
  assert.match(source.slice(availabilityAt, availabilityAt + 200), /schedule\(\)/u)
  assert.doesNotMatch(retryBlock, /attempts/u, 'the throw retry must not consume the availability budget')
})
