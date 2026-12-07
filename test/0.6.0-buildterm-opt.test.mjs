// Regression tests for the 0.6.0 client build/terminal optimisation wave
// (w2-buildterm): F-04 comment stripping, C7/F-02 lazy xterm vendor,
// UI-A11Y-07 screen reader mode and terminal-background-shortpoll.
// C7/F-02 was completed in wave 4 (w4-xtermchunk): the vendor moved out of this
// bundle into `lib/client.xterm.js`, loaded on demand; the tests below pin the
// post-chunk contract, and `0.6.0-xterm-chunk.test.mjs` covers the loader itself.
//
// These are static + pure-function tests: the repo has no jsdom/browser harness,
// so the bundle contract is pinned textually while the transforms themselves are
// exercised as pure functions (and a probe vendor body is evaluated in a vm).
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

import { build, commitArtifacts, renderLazyVendor, stripJsCommentsAndBlankLines } from '../scripts/build-client.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(path.join(repoRoot, file), 'utf8')
const VIEW = read('lib/client/63-terminal-view.js')
const TAB = read('lib/client/61-terminal-tab.js')
const VENDOR = read('lib/client/05-vendor-xterm.js')
const BUNDLE = read('lib/client.js')

/** Extract one top-level `function name(...) { ... }` declaration verbatim. */
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `function ${name} not found`)
  const bodyStart = source.indexOf('{', start)
  assert.notEqual(bodyStart, -1)
  let depth = 0
  for (let at = bodyStart; at < source.length; at += 1) {
    const char = source[at]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, at + 1)
    }
  }
  throw new Error(`function ${name} has no closing brace`)
}

// ── F-04: comment/blank-line stripping ─────────────────────────────────────

test('comment stripper leaves comment-like text inside strings, templates and regexes alone', () => {
  const source = [
    "const url = 'http://example.com/* keep */x'",
    'const other = "// keep this too"',
    'const query = ' + '`a // b /* c */ ${' + 'name}' + '`',
    'const pattern = /[/][/][/*]/u',
    'const half = 10 / 2 / 5',
    'return url'
  ].join('\n')
  const result = stripJsCommentsAndBlankLines(source, 'fixture.js')
  assert.equal(result.skipped, null)
  assert.equal(result.text, source, 'nothing in this fixture is a real comment')
})

test('comment stripper drops trailing and block comments and folds blank lines', () => {
  const source = [
    'const one = 1 // trailing note',
    '',
    '/* whole-line block comment',
    '   still the comment */',
    'const two = 2 /* inline */ + 3',
    '',
    '',
    'const three = 3',
    ''
  ].join('\n')
  const result = stripJsCommentsAndBlankLines(source, 'fixture.js')
  assert.equal(result.skipped, null)
  assert.equal(result.text, 'const one = 1\nconst two = 2   + 3\nconst three = 3')
  assert.ok(!result.text.includes('trailing note'))
  assert.ok(!result.text.includes('block comment'))
  assert.ok(!result.text.includes('\n\n'), 'blank lines are folded')
  // An inline comment separates tokens instead of merging them.
  assert.match(result.text, /const two = 2\s+\+ 3/u)
  assert.ok(result.removedBytes > 0)
})

test('comment stripper keeps ASI line breaks when a block comment spans lines', () => {
  const source = ['function probe() {', 'return /* keep', 'this line terminator */ 5', '}'].join('\n')
  const result = stripJsCommentsAndBlankLines(source, 'fixture.js')
  assert.equal(result.skipped, null)
  assert.match(result.text, /return\n5/u)
  const context = vm.createContext({})
  new vm.Script(`${result.text}\nglobalThis.__probeResult = probe()`).runInContext(context)
  assert.equal(context.__probeResult, undefined, 'return still inserts a semicolon')
})

test('comment stripper is byte-accounted and idempotent', () => {
  const source = 'const a = 1 /* c */\n\n// tail\nconst b = 2\n'
  const once = stripJsCommentsAndBlankLines(source, 'fixture.js')
  assert.equal(once.skipped, null)
  assert.equal(once.removedBytes, Buffer.byteLength(source) - Buffer.byteLength(once.text))
  const twice = stripJsCommentsAndBlankLines(once.text, 'fixture.js')
  assert.equal(twice.text, once.text)
})

test('comment stripper keeps a part with a line-spanning literal byte-for-byte', () => {
  const source = 'const css = `a\nb` // trailing\n'
  const result = stripJsCommentsAndBlankLines(source, 'fixture.js')
  assert.notEqual(result.skipped, null)
  assert.equal(result.text, source)
  assert.equal(result.removedBytes, 0)
})

// ── C7/F-02: lazy xterm vendor ─────────────────────────────────────────────

test('renderLazyVendor executes nothing at definition and loads once on first call', () => {
  const code = renderLazyVendor('globalThis.__probeCalls = (globalThis.__probeCalls || 0) + 1\nmodule.exports = { ok: true }', {
    binding: '__probeVendor'
  })
  const context = vm.createContext({})
  new vm.Script(`${code}\nglobalThis.__probeVendor = __probeVendor`).runInContext(context)
  assert.equal(context.__probeCalls, undefined, 'defining the binding must not run the vendor body')
  const first = context.__probeVendor()
  const second = context.__probeVendor()
  assert.equal(context.__probeCalls, 1, 'the UMD body runs exactly once')
  assert.deepEqual({ ...first }, { ok: true })
  assert.equal(first, second, 'later calls get the memoized module')
})

test('the built bundle carries no xterm body; the vendor lives in a package-local chunk', () => {
  // C7/F-02: the ~290 KB UMD bodies used to be inlined (eagerly, then as lazy
  // factories). They are now a separate package-local chunk, so none of their
  // bytes may survive in the first-screen bundle.
  assert.doesNotMatch(BUNDLE, /const __vendorXterm = /u)
  assert.doesNotMatch(BUNDLE, /const __vendorFit = /u)
  assert.doesNotMatch(BUNDLE, /webpackUniversalModuleDefinition/u)
  assert.ok(BUNDLE.length < 900_000, `the bundle looks too big for a split build: ${BUNDLE.length} B`)

  const chunk = read('lib/client.xterm.js')
  assert.match(chunk, /^\/\/ client\.xterm\.js -- generated by scripts\/build-client\.mjs/u)
  assert.match(chunk, /window\.__ModuleLoader__\.load\(\{\n\s+id: "@looooong\/dsh-ssh",\n\s+chunk: "client\.xterm\.js",/u)
  assert.ok(chunk.length > 250_000, `the chunk looks too small: ${chunk.length} B`)

  // The part exposes the on-demand loader and accepts both eager/lazy shapes.
  assert.match(VENDOR, /function loadTerminalVendor\(\)/u)
  assert.match(VENDOR, /require\.async\(TERMINAL_VENDOR_CHUNK\)/u)
  assert.match(VENDOR, /typeof value === 'function' \? value\(\) : value/u)
  assert.match(VENDOR, /return \{ XTerm: xterm\.Terminal, FitAddon: fit\.FitAddon \}/u)
  // The terminal view asks for the cached engine and wires the loader before it
  // constructs anything (wave 6 moved the direct call into terminalEngineWatch,
  // which owns the deadline and the page-level ready subscription).
  assert.match(VIEW, /const engine = terminalVendorReady\(\)/u)
  assert.match(VIEW, /const \{ XTerm, FitAddon \} = engine/u)
  const loadAt = VIEW.indexOf('load: loadTerminalVendor')
  const constructAt = VIEW.indexOf('new XTerm(')
  assert.ok(loadAt > 0 && constructAt > loadAt, 'the engine must be requested before the terminal is built')
  assert.equal(VIEW.split('new XTerm(').length - 1, 1, 'only the mount effect may create an xterm')
})

test('the vendor accessor accepts the lazy factory and the aggregate eager module alike', () => {
  const moduleOf = extractFunction(VENDOR, 'terminalVendorModule')
  const context = vm.createContext({})
  new vm.Script(moduleOf).runInContext(context)
  const eager = { Terminal: class {}, FitAddon: class {} }
  assert.equal(context.terminalVendorModule(eager), eager, 'a hot-swapped/aggregate eager module passes through')
  let calls = 0
  const lazy = () => {
    calls += 1
    return eager
  }
  assert.equal(context.terminalVendorModule(lazy), eager)
  assert.equal(calls, 1)
  // Exactly one call site: the mount effect wires the loader on first open.
  assert.equal(VIEW.split('load: loadTerminalVendor').length - 1, 1, 'the loader is wired only from the mount effect')
})

test('the committed chunk registers its factory and materializes xterm on demand', () => {
  const chunk = read('lib/client.xterm.js')
  const registrations = []
  const context = vm.createContext({
    window: { __ModuleLoader__: { load: (value) => registrations.push(value) } },
    document: { createElement: () => ({}), head: { appendChild() {} } },
    navigator: { userAgent: 'node', platform: 'win32' }
  })
  new vm.Script(chunk, { filename: 'client.xterm.js' }).runInContext(context)
  assert.equal(registrations.length, 1, 'the chunk registers exactly one factory')
  assert.equal(registrations[0].id, '@looooong/dsh-ssh')
  assert.equal(registrations[0].chunk, 'client.xterm.js')
  const exported = registrations[0].factory()
  assert.equal(typeof exported.__vendorXterm.Terminal, 'function')
  assert.equal(typeof exported.__vendorXterm.Terminal.prototype.open, 'function')
  assert.equal(typeof exported.__vendorFit.FitAddon, 'function')
  // The global fallback (plain-script loading for a shell without require.async)
  // points at the same exports.
  const parked = vm.runInContext('globalThis.__dshSshTerminalVendor', context)
  assert.equal(parked, exported)
})

test('the vendor shape guard rejects a malformed xterm or FitAddon half (w5a F3-C1)', () => {
  // w5a mutation C1: deleting the FitAddon half of this guard kept all 33 tests
  // green. A malformed `__vendorFit` would otherwise reach `new FitAddon()` in the
  // view effect and throw there instead of producing the readable load failure.
  const context = vm.createContext({})
  new vm.Script(
    `${extractFunction(VENDOR, 'terminalVendorModule')}\n${extractFunction(VENDOR, 'terminalVendorShape')}`
  ).runInContext(context)
  const goodTerminal = { Terminal: class Terminal {} }
  const goodFit = { FitAddon: class FitAddon {} }
  const engine = context.terminalVendorShape(goodTerminal, goodFit)
  assert.equal(engine.XTerm, goodTerminal.Terminal)
  assert.equal(engine.FitAddon, goodFit.FitAddon)
  assert.throws(() => context.terminalVendorShape({}, goodFit), /chunk exported no xterm Terminal/u)
  assert.throws(() => context.terminalVendorShape(goodTerminal, {}), /chunk exported no FitAddon/u)
  // Lazy factory shapes are accepted and materialize exactly once.
  let calls = 0
  const lazyFit = () => { calls += 1; return goodFit }
  assert.equal(context.terminalVendorShape(goodTerminal, lazyFit).FitAddon, goodFit.FitAddon)
  assert.equal(calls, 1)
})

// ── atomic writes: a failed build never corrupts the committed artifacts ───
//
// w5a-chunk F2 / w5a-buildstrip B2: the old build wrote lib/client.js first and
// only then validated/rendered the chunk, so a bad `@vendor-chunk` configuration
// left a new but inconsistent bundle on disk. The copies below are fixtures; the
// real lib/ artifacts are never written.

/** A temp copy of the real client parts plus an empty output directory. */
function buildFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-build-atomic-'))
  const parts = path.join(root, 'parts')
  const out = path.join(root, 'out')
  cpSync(path.join(repoRoot, 'lib', 'client'), parts, { recursive: true })
  mkdirSync(out)
  return { root, parts, out, output: path.join(out, 'client.js'), chunk: path.join(out, 'client.xterm.js') }
}

function assertArtifactsUnchanged(fixture, bundleBytes, chunkBytes, label) {
  assert.deepEqual(readFileSync(fixture.output), bundleBytes, `${label}: lib/client.js was rewritten by a failed build`)
  assert.deepEqual(readFileSync(fixture.chunk), chunkBytes, `${label}: lib/client.xterm.js was rewritten by a failed build`)
  assert.deepEqual(readdirSync(fixture.out).sort(), ['client.js', 'client.xterm.js'], `${label}: temp files were left behind`)
}

test('a chunk validation failure leaves both artifacts byte-identical (w5a F2)', () => {
  const fixture = buildFixture()
  try {
    const baseline = build({ output: fixture.output, log: false, dir: fixture.parts })
    const bundleBytes = readFileSync(baseline.output)
    const chunkBytes = readFileSync(baseline.chunk.output)

    // Move `@vendor-chunk:` below the two `@vendor:` lines in the COPY: the vendor
    // bodies fall back to being inlined, so the bundle renders and parses, but the
    // chunk group ends up empty and the chunk phase throws. This is exactly the
    // shape that used to leave a written-but-wrong lib/client.js behind.
    const vendorPart = path.join(fixture.parts, '05-vendor-xterm.js')
    const original = readFileSync(vendorPart, 'utf8')
    const marker = '    // @vendor-chunk: client.xterm.js\n'
    assert.ok(original.includes(marker), 'fixture assumption broken: the chunk marker line moved')
    const moved = original.replace(marker, '')
    writeFileSync(vendorPart, `${moved.trimEnd()}\n${marker}`)

    assert.throws(
      () => build({ output: fixture.output, log: false, dir: fixture.parts }),
      /has no following "\/\/ @vendor:" marker/u
    )
    assertArtifactsUnchanged(fixture, bundleBytes, chunkBytes, 'chunk validation failure')
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('a bundle that fails to parse never rewrites either artifact (w5a F2)', () => {
  const fixture = buildFixture()
  try {
    const baseline = build({ output: fixture.output, log: false, dir: fixture.parts })
    const bundleBytes = readFileSync(baseline.output)
    const chunkBytes = readFileSync(baseline.chunk.output)

    // A hand-written part that cannot be a classic script: the vm parse guard must
    // abort before the two-phase commit.
    writeFileSync(path.join(fixture.parts, '99-broken.js'), '// part: 99-broken -- fixture\nconst broken = (\n')
    assert.throws(
      () => build({ output: fixture.output, log: false, dir: fixture.parts }),
      /does not parse after the build transforms/u
    )
    assertArtifactsUnchanged(fixture, bundleBytes, chunkBytes, 'bundle parse failure')
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('a failed artifact write leaves the target untouched and cleans its temp files', () => {
  // The commit step writes every artifact to a same-directory temp file before
  // renaming any of them. A write error on the second artifact (a missing output
  // directory here) must not have renamed the first target and must not leave the
  // warmed temp file behind.
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-commit-write-'))
  try {
    const output = path.join(root, 'client.js')
    writeFileSync(output, 'old bundle bytes')
    assert.throws(() =>
      commitArtifacts([
        { output, text: 'new bundle bytes' },
        { output: path.join(root, 'missing-dir', 'client.xterm.js'), text: 'chunk bytes' }
      ])
    )
    assert.equal(readFileSync(output, 'utf8'), 'old bundle bytes', 'the first target must not be renamed')
    assert.deepEqual(readdirSync(root), ['client.js'], 'the warmed temp file must be cleaned up')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// ── F-04 measured gain + determinism ───────────────────────────────────────

test('build is deterministic and comment stripping saves a documented byte range', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-buildterm-'))
  try {
    const first = build({ output: path.join(dir, 'first.js'), log: false })
    const second = build({ output: path.join(dir, 'second.js'), log: false })
    const cleaned = readFileSync(first.output, 'utf8')
    assert.equal(readFileSync(second.output, 'utf8'), cleaned, 'two builds must be byte-identical')
    assert.equal(second.bytes, first.bytes)
    assert.doesNotThrow(() => new vm.Script(cleaned))

    // The F-04 transform is the only difference between the two builds, so the
    // measured delta is its exact byte gain (guard a range so drift is noticed).
    const plain = build({ output: path.join(dir, 'plain.js'), log: false, stripComments: false })
    const gain = plain.bytes - first.bytes
    assert.ok(gain >= 15_000, `comment stripping gain ${gain} B is below the expected floor`)
    assert.ok(gain <= 40_000, `comment stripping gain ${gain} B is above the expected ceiling`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ── UI-A11Y-07: screen reader mode ─────────────────────────────────────────

function screenReaderRuntime(windowObject) {
  const enabled = extractFunction(VIEW, 'terminalScreenReaderEnabled')
  const setter = extractFunction(VIEW, 'terminalSetScreenReaderEnabled')
  const store = /const TERMINAL_SCREEN_READER_STORE = '([^']+)'/u.exec(VIEW)
  assert.ok(store, 'the screen-reader preference key must stay a top-level constant')
  const context = vm.createContext({ window: windowObject })
  new vm.Script(`const TERMINAL_SCREEN_READER_STORE = ${JSON.stringify(store[1])}\n${enabled}\n${setter}`).runInContext(context)
  return {
    enabled: context.terminalScreenReaderEnabled,
    setEnabled: context.terminalSetScreenReaderEnabled
  }
}

test('screen reader mode is opt-in and persisted client-locally', () => {
  const storage = new Map()
  const windowObject = {
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key)
    }
  }
  const api = screenReaderRuntime(windowObject)
  assert.equal(api.enabled(), false, 'default is off: the ARIA layer costs rendering time')
  assert.equal(api.setEnabled(true), true)
  assert.equal(storage.get('dsh-ssh-remote.terminal-screen-reader'), '1')
  assert.equal(api.enabled(), true)
  assert.equal(api.setEnabled(false), false)
  assert.equal(storage.has('dsh-ssh-remote.terminal-screen-reader'), false)
  assert.equal(api.enabled(), false)
})

test('screen reader mode tolerates disabled storage', () => {
  const windowObject = {
    localStorage: {
      getItem() { throw new Error('blocked') },
      setItem() { throw new Error('blocked') },
      removeItem() { throw new Error('blocked') }
    }
  }
  const api = screenReaderRuntime(windowObject)
  assert.equal(api.enabled(), false)
  assert.equal(api.setEnabled(true), true, 'the toggle still applies for this page')
})

test('the terminal wires the screen reader option, a runtime toggle and paired i18n', () => {
  assert.match(VIEW, /screenReaderMode: terminalScreenReaderEnabled\(\),/u)
  assert.match(VIEW, /target\.options\.screenReaderMode = enabled/u)
  assert.match(VIEW, /id: 'screenReader'/u)
  assert.match(VIEW, /terminalScreenReaderEnabled\(\) \? t\('terminal\.screenReaderOff'\) : t\('terminal\.screenReaderOn'\)/u)
  // Both languages must pair, like every other feature key.
  for (const key of ['terminal.screenReaderOn', 'terminal.screenReaderOff']) {
    assert.ok(TAB.includes(`'${key}'`), `${key} missing from 61-terminal-tab.js`)
  }
  const zh = TAB.slice(TAB.indexOf('DICT.zh'), TAB.indexOf('DICT.en'))
  const en = TAB.slice(TAB.indexOf('DICT.en'))
  for (const key of ['terminal.screenReaderOn', 'terminal.screenReaderOff']) {
    assert.ok(zh.includes(`'${key}'`) && en.includes(`'${key}'`), `${key} must exist in both DICT.zh and DICT.en`)
  }
  // xterm 5.5 must keep supporting the runtime option setter; a future upgrade
  // that dropped it would make the toggle recreate the terminal instead.
  const xterm = readFileSync(path.join(repoRoot, 'node_modules/@xterm/xterm/lib/xterm.js'), 'utf8')
  assert.ok(xterm.includes('onSpecificOptionChange("screenReaderMode"'), 'xterm no longer supports a runtime screenReaderMode toggle')
})

// ── terminal-background-shortpoll ──────────────────────────────────────────

test('hidden terminal tabs short-poll slower and never hold a global slot', () => {
  assert.match(VIEW, /const TERMINAL_SHORT_WAIT_MS = 1000/u)
  assert.match(VIEW, /const TERMINAL_SHORT_POLL_GAP_MS = 6000/u)
  assert.match(VIEW, /void terminalRead\(poller, TERMINAL_SHORT_WAIT_MS\)/u)
  assert.match(VIEW, /\}, TERMINAL_SHORT_POLL_GAP_MS\)/u)
  // The hidden branch is scheduled on a timer, so it is outside the slot budget
  // (slots are taken only by the foreground long poll).
  const hiddenStart = VIEW.indexOf('// Hidden tab:')
  const hiddenEnd = VIEW.indexOf('}, TERMINAL_SHORT_POLL_GAP_MS)')
  assert.ok(hiddenStart > 0 && hiddenEnd > hiddenStart)
  const hiddenBranch = VIEW.slice(hiddenStart, hiddenEnd)
  assert.ok(!hiddenBranch.includes('.slots'), 'a background short poll must not take a global slot')
  // A visible tab keeps the 15 s long poll.
  assert.match(VIEW, /void terminalRead\(poller, TERMINAL_LONG_WAIT_MS\)/u)
})

test('switching a tab back to visible cancels the background timer and long-polls at once', () => {
  const setVisible = extractFunction(VIEW, 'terminalSetPollerVisible')
  assert.match(setVisible, /if \(next\) \{\n\s+terminalCancelTimer\(poller\)\n\s+terminalKick\(poller\)/u)
  // Going hidden also drops a short read that is in flight.
  assert.match(setVisible, /poller\.inFlight\) \{ try \{ poller\.inFlight\.abort\(\) \}/u)
  // The gap constant is the only cadence knob: one declaration + one timer use.
  assert.equal(VIEW.split('TERMINAL_SHORT_POLL_GAP_MS').length - 1, 2, 'the background gap constant is declared once and used once')
})
