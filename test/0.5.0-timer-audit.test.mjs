// Gate: the client/host timer, observer and listener disposer audit actually works.
//
// `scripts/audit-timers.mjs` is the mechanical form of the 0.5.x rule in
// AGENTS.md §11 ("客户端新增 timer/observer/listener/retry 必须有 disposer；禁止裸
// setInterval 无清理"). A static audit that always returns "clean" is worse than no
// gate at all, so the first tests here build a *deliberately leaking* fixture and
// assert the audit reports it with file, line and snippet. Only then do we assert
// the real repository is clean.
//
// The whitelist is checked from both sides: every entry must carry a real reason,
// must point at a line that still produces a finding (no rot), and must name a
// file that exists. A whole-file exemption is only accepted for build artifacts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  auditTimers,
  checkWhitelistFreshness,
  checkWhitelistShape,
  repoRoot,
  scanSource,
  WHOLE_FILE_WHITELIST,
  WHITELIST
} from '../scripts/audit-timers.mjs'

const here = dirname(fileURLToPath(import.meta.url))

/**
 * Build a throw-away `lib/client` + `lib` tree so the audit sees a fixture repo.
 * The fixture uses the real part naming (`NN-name.js`) so it exercises the same
 * discovery path as the repository.
 */
async function fixture(parts = {}, host = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-timers-'))
  await mkdir(join(root, 'lib', 'client'), { recursive: true })
  for (const [name, source] of Object.entries(parts)) {
    await writeFile(join(root, 'lib', 'client', name), source, 'utf8')
  }
  for (const [name, source] of Object.entries(host)) {
    const target = join(root, 'lib', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, source, 'utf8')
  }
  const result = auditTimers({ root })
  return { ...result, violations: result.violations.map((item) => ({ ...item, file: item.file.replace(/^.*lib\//u, 'lib/') })) }
}

test('a naked setInterval with no cleanup is reported with file, line and snippet', async () => {
  const { violations } = await fixture({
    '60-leaky.js': [
      '// part: 60-leaky -- fixture',
      'function install() {',
      '  setInterval(() => { void refresh() }, 1000)',
      '}'
    ].join('\n')
  })
  assert.equal(violations.length, 1, `expected one violation, got ${JSON.stringify(violations)}`)
  const [violation] = violations
  assert.equal(violation.file, 'lib/client/60-leaky.js')
  assert.equal(violation.line, 3)
  assert.equal(violation.kind, 'timer')
  assert.equal(violation.name, 'setInterval')
  assert.match(violation.snippet, /setInterval\(/u)
  assert.match(violation.detail, /discarded|never be cleared/u)
})

test('the same timer passes once the handle is kept and cleared', async () => {
  const { violations } = await fixture({
    '60-clean.js': [
      '// part: 60-clean -- fixture',
      'let timer = null',
      'function install() {',
      '  timer = setInterval(() => { void refresh() }, 1000)',
      '}',
      'function dispose() { clearInterval(timer) }'
    ].join('\n')
  })
  assert.deepEqual(violations, [])
})

test('a kept-but-never-cleared timer is reported too, not just the bare form', async () => {
  const { violations } = await fixture({
    '60-half.js': [
      '// part: 60-half -- fixture',
      'let timer = null',
      'function install() {',
      '  timer = setTimeout(() => { void refresh() }, 500)',
      '}'
    ].join('\n')
  })
  assert.equal(violations.length, 1)
  assert.match(violations[0].detail, /never calls clearTimeout/u)
})

test('a newly added timer is caught even when the file already clears an older one', async () => {
  // The dangerous shape for this gate: a file that legitimately owns one timer
  // (handle kept + cleared) gets a second, fire-and-forget timer bolted on later.
  // The detector has a cheap "this file clears something" fast path, so the new
  // leak must still be reported on its own line rather than hiding behind the
  // older, correctly disposed timer. A green gate must mean every call site was
  // considered, not that the first `clear*` silenced the file.
  const { violations } = await fixture({
    '60-added.js': [
      '// part: 60-added -- fixture',
      'let polling = null',
      'function install() {',
      '  polling = setInterval(() => { void refresh() }, 1000)',
      '}',
      'function dispose() { clearInterval(polling) }',
      'function nudge() {',
      '  setTimeout(() => { void flush() }, 50)',
      '}'
    ].join('\n')
  })
  assert.deepEqual(
    violations.map((item) => [item.file, item.line, item.kind, item.name]),
    [['lib/client/60-added.js', 8, 'timer', 'setTimeout']],
    `expected the newly added timer to be caught, got ${JSON.stringify(violations)}`
  )
  assert.match(violations[0].detail, /discarded|never be cleared/u)
  assert.match(violations[0].snippet, /setTimeout\(/u)
})

// A requested frame fires once, so the leak is not a repeating handle: it is the
// callback running against a module that has already been disposed. That is what
// installRemoteRowDecorator did -- the disposer cleared the interval, the
// observer and the listener, but not the pending frame, so after unload the
// callback still issued an HTTP request and wrote into detached rows.

test('a bare requestAnimationFrame is reported; capturing the id and cancelling it passes', async () => {
  const bare = await fixture({
    '60-frame-bare.js': [
      '// part: 60-frame-bare -- fixture',
      'function schedule() {',
      '  requestAnimationFrame(() => { void refresh() })',
      '}'
    ].join('\n')
  })
  assert.deepEqual(
    bare.violations.map((item) => [item.line, item.kind, item.name]),
    [[3, 'frame', 'requestAnimationFrame']],
    `expected the bare frame request to be reported, got ${JSON.stringify(bare.violations)}`
  )
  assert.match(bare.violations[0].detail, /discarded|never be cancelled/u)

  const kept = await fixture({
    '60-frame-kept.js': [
      '// part: 60-frame-kept -- fixture',
      'let frame = 0',
      'function schedule() {',
      '  frame = requestAnimationFrame(() => { frame = 0; void refresh() })',
      '}',
      'function dispose() { if (frame) cancelAnimationFrame(frame) }'
    ].join('\n')
  })
  assert.deepEqual(kept.violations, [])
})

test('a frame id that is kept but never cancelled is reported too', async () => {
  const { violations } = await fixture({
    '60-frame-half.js': [
      '// part: 60-frame-half -- fixture',
      'let frame = 0',
      'function schedule() {',
      '  frame = requestAnimationFrame(() => { void refresh() })',
      '}'
    ].join('\n')
  })
  assert.equal(violations.length, 1)
  assert.match(violations[0].detail, /never calls cancelAnimationFrame/u)
})

test('an observer without .disconnect() is reported', async () => {
  const { violations } = await fixture({
    '60-observer.js': [
      '// part: 60-observer -- fixture',
      'const observer = new MutationObserver(() => {})',
      'observer.observe(document.body, { childList: true })'
    ].join('\n')
  })
  assert.deepEqual(violations.map((item) => [item.kind, item.name, item.line]), [['observer', 'MutationObserver', 2]])
})

test('a listener without removeEventListener is reported, matched by event name', async () => {
  const { violations } = await fixture({
    '60-listener.js': [
      '// part: 60-listener -- fixture',
      "window.addEventListener('resize', onResize)",
      "window.addEventListener('scroll', onScroll)",
      "window.removeEventListener('scroll', onScroll)"
    ].join('\n')
  })
  // resize has no remover; scroll does, so only resize is a violation.
  assert.deepEqual(violations.map((item) => [item.name, item.line]), [['resize', 2]])
})

test('the audit reaches the host half, not only the browser parts', async () => {
  const { violations } = await fixture({}, {
    'jobs.js': 'export function boot() { setInterval(() => {}, 1000) }\n'
  })
  assert.deepEqual(violations.map((item) => [item.file, item.kind]), [['lib/jobs.js', 'timer']])
})

test('files with no timers, observers or listeners are reported clean', async () => {
  const { violations, files } = await fixture({
    '60-plain.js': '// part: 60-plain -- fixture\nexport const value = 1\n'
  })
  assert.deepEqual(violations, [])
  assert.ok(files.includes('lib/client/60-plain.js'))
})

test('shapes that cannot leak are never violations', async () => {
  const { violations, exempt } = await fixture({
    '60-shapes.js': [
      '// part: 60-shapes -- fixture',
      'export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))',
      "signal.addEventListener('abort', onAbort, { once: true })"
    ].join('\n')
  })
  assert.deepEqual(violations, [])
  assert.deepEqual(exempt.map((item) => item.shape).sort(), ['once', 'sleep'])
})

test('the generated bundle and vendored parts are skipped as build artifacts', () => {
  const artifacts = WHOLE_FILE_WHITELIST.map((entry) => entry.file)
  assert.ok(artifacts.includes('lib/client.js'), 'the concatenated bundle must be skipped')
  for (const file of artifacts) {
    assert.ok(existsSync(join(repoRoot, file)), `whole-file exemption ${file} does not exist`)
  }
})

test('the real repository is clean', () => {
  const { files, violations, exempt } = auditTimers()
  assert.ok(files.length > 100, `only ${files.length} files scanned — did lib/ move?`)
  assert.deepEqual(
    violations.map((item) => `${item.file}:${item.line} ${item.kind} ${item.name ?? ''} — ${item.detail}`),
    [],
    'uncleaned timer/observer/listener found; add a disposer or a reasoned whitelist entry'
  )
  // The audit must be able to see timers at all, otherwise "clean" is meaningless.
  assert.ok(exempt.length > 0, 'no exemptions recorded — the audit may no longer be matching anything')
})

test('every whitelist entry carries a reason and names an existing file', () => {
  assert.deepEqual(checkWhitelistShape(), [])
  for (const entry of WHITELIST) {
    assert.ok(entry.reason.length > 20, `${entry.file}:${entry.line} needs a real reason`)
    assert.ok(existsSync(join(repoRoot, entry.file)), `whitelist entry ${entry.file} does not exist`)
  }
})

test('the whitelist has not rotted: every entry still matches a finding', () => {
  assert.deepEqual(
    checkWhitelistFreshness(),
    [],
    'a stale whitelist entry hides a future violation at that line — remove or relocate it'
  )
})

test('the reviewed one-shot/flash timers still sit on their whitelisted lines', () => {
  // 0.6.0 Wave 1/2 moved five reviewed call sites; their whitelist entries follow
  // the new line numbers (same shape, same reason, see the "(Line moved …)" notes
  // in scripts/audit-timers.mjs). Pin the shape so the next move has to re-read the
  // exemption instead of silently inheriting it, and so a cleaned-up timer cannot
  // leave an unused exemption behind.
  const anchors = [
    ['lib/client/56-import-dialog.js', 751, /^\s*setTimeout\(\(\) => \{$/u],
    ['lib/client/71-quick-connect.js', 808, /^\s*window\.setTimeout\(\(\) => \{$/u],
    ['lib/client/71-quick-connect.js', 924, /^\s*window\.setTimeout\(\(\) => \{$/u],
    ['lib/client/35-ui-primitives.js', 937, /^\s*window\.setTimeout\(\(\) => setCopied\(false\), 1500\)$/u],
    ['packages/files/client/15-atoms.js', 469, /^\s*window\.setTimeout\(\(\) => setCopied\(false\), 1500\)$/u]
  ]
  for (const [file, line, pattern] of anchors) {
    const lines = readFileSync(join(repoRoot, file), 'utf8').split('\n')
    assert.match(
      lines[line - 1] ?? '',
      pattern,
      `${file}:${line} no longer holds the reviewed timer — re-point its whitelist entry and this anchor`
    )
    assert.ok(
      WHITELIST.some((entry) => entry.file === file && entry.line === line),
      `${file}:${line} must stay whitelisted until the timer itself is cleaned up`
    )
  }
})

test('a whitelist entry is line-precise, so the exemption cannot leak down the file', () => {
  // Two identical calls in one file: only the whitelisted line is excused.
  const source = [
    '// part: 60-two -- fixture',
    'let a = null',
    'a = setTimeout(() => {}, 10)',
    'a = setTimeout(() => {}, 10)'
  ].join('\n')
  const { violations } = scanSource('lib/client/60-two.js', source)
  assert.deepEqual(violations.map((item) => item.line), [3, 4])
  assert.deepEqual(WHITELIST.filter((entry) => entry.file === 'lib/client/60-two.js'), [])
})

test('comments and remote-code strings do not read as call sites', () => {
  const source = [
    '// part: 60-prose -- fixture',
    '// This part used to call setInterval() and addEventListener("x", fn).',
    '/* new MutationObserver(fn) is described here */',
    "export const remote = `const r = require('https'); r.setTimeout(8000, () => r.destroy())`"
  ].join('\n')
  const { violations } = scanSource('lib/client/60-prose.js', source)
  assert.deepEqual(violations, [])
})

// --- masking: neither comments nor literals may forge the other -------------
//
// Masking used to be two independent regex passes (comments blanked first, then
// string literals). Whichever ran first, the other one's syntax could forge it:
// a real `'//'` inside a string literal read as a line comment, which blanked
// the closing quote, left the string open, and blinded every rule for the rest
// of the file -- and that is not hypothetical, 87-hover-patch.js builds a
// terminal address with exactly that literal, which hid two uncleaned timers
// 40 lines below it. Running literals first instead lets an apostrophe in prose
// do the same thing. These fixtures pin both directions: a scanner that can be
// forged from either side reports nothing after the forged line, so each test
// asserts a timer *below* the trap is still found.

test('a string literal containing // does not blind the rest of the file', () => {
  const source = [
    '// part: 60-slash -- fixture',
    'function address(hostId, cwd) {',
    "  return PREFIX + encodeURIComponent(String(hostId)) + '//' + encodeURIComponent(String(cwd))",
    '}',
    'function tick() {',
    '  setInterval(() => { void refresh() }, 1000)',
    '}'
  ].join('\n')
  const { violations } = scanSource('lib/client/60-slash.js', source)
  assert.deepEqual(
    violations.map((item) => [item.line, item.name]),
    [[6, 'setInterval']],
    `the timer below the '//' literal must still be reported, got ${JSON.stringify(violations)}`
  )
})

test('an unmatched apostrophe inside a string does not blind the rest of the file', () => {
  const source = [
    '// part: 60-apostrophe -- fixture',
    `const label = "don't"`,
    'function tick() {',
    '  setInterval(() => { void refresh() }, 1000)',
    '}'
  ].join('\n')
  const { violations } = scanSource('lib/client/60-apostrophe.js', source)
  assert.deepEqual(
    violations.map((item) => [item.line, item.name]),
    [[4, 'setInterval']],
    `the timer below the apostrophe must still be reported, got ${JSON.stringify(violations)}`
  )
})

test('a // inside a string is not a comment: the rest of that same line is still scanned', () => {
  const source = [
    '// part: 60-inline -- fixture',
    "const sep = 'a//b'; setInterval(() => { void refresh() }, 1000)"
  ].join('\n')
  const { violations } = scanSource('lib/client/60-inline.js', source)
  assert.deepEqual(
    violations.map((item) => [item.line, item.name]),
    [[2, 'setInterval']],
    `code after the '//' literal on the same line must still be scanned, got ${JSON.stringify(violations)}`
  )
})

test('a quote inside a // comment does not open a string literal', () => {
  const source = [
    '// part: 60-quote -- fixture',
    "// the client's retry loop is described here, apostrophe and all",
    '/* and so is the host\'s half */',
    'function tick() {',
    '  setInterval(() => { void refresh() }, 1000)',
    '}'
  ].join('\n')
  const { violations } = scanSource('lib/client/60-quote.js', source)
  assert.deepEqual(
    violations.map((item) => [item.line, item.name]),
    [[5, 'setInterval']],
    `the timer below the apostrophe-bearing comments must still be reported, got ${JSON.stringify(violations)}`
  )
})

test('a timer spelled inside remote-command text stays masked', () => {
  // Shaped like lib/preflight.js: an outer template holds the shell line, `${q(`
  // switches back to code, and the inner template is the Node program that runs
  // on the far side of the SSH connection. `setTimeout` there is bare (no
  // receiver), so only the literal masking can keep it out of the findings.
  const source = [
    '// part: 60-remote -- fixture',
    'const registry = String(target)',
    'export const probe = [',
    '  `if command -v node >/dev/null 2>&1; then node -e ${q(`setTimeout(() => done(), 8000); m.get(${JSON.stringify(registry)})`)}`,',
    '  `else printf 000`',
    "].join('\\n')"
  ].join('\n')
  const { violations } = scanSource('lib/client/60-remote.js', source)
  assert.deepEqual(violations, [], `remote-command text must not read as a local timer, got ${JSON.stringify(violations)}`)
})

test('a timer inside a template interpolation is still local code', () => {
  // The flip side of the test above: `${ ... }` is this process's own code, so
  // masking must stop at the interpolation instead of swallowing the whole
  // template (lib/preflight.js and lib/remote/deploy.js both rely on that).
  const source = [
    '// part: 60-interp -- fixture',
    'export const line = `delay ${setInterval(() => { void refresh() }, 1000)} done`'
  ].join('\n')
  const { violations } = scanSource('lib/client/60-interp.js', source)
  assert.deepEqual(
    violations.map((item) => [item.line, item.name]),
    [[2, 'setInterval']],
    `an interpolation is code, not literal text, got ${JSON.stringify(violations)}`
  )
})

test('event names survive masking, so the listener rule still matches by name', () => {
  // Timers read the literal-masked view, listeners read the comment-only view.
  // One scan produces both; collapsing them would make every event name vanish.
  const source = [
    '// part: 60-events -- fixture',
    "host.addEventListener('focusin', onFocusIn)",
    "host.addEventListener('contextmenu', onContextMenu)",
    "host.removeEventListener('contextmenu', onContextMenu)"
  ].join('\n')
  const { violations } = scanSource('lib/client/60-events.js', source)
  assert.deepEqual(violations.map((item) => [item.line, item.name]), [[2, 'focusin']])
})

test('a regex literal holding a quote or a slash does not break the scan', () => {
  // lib/routes/files-extra.js has `/['()*]/gu`: the quote inside the character
  // class used to open a phantom string literal. The slash inside a class must
  // not end the regex either.
  const source = [
    '// part: 60-regex -- fixture',
    "const quoted = (value) => String(value).replace(/['()*]/gu, '-')",
    'const paths = (value) => String(value).split(/[\\\\/]+/u)',
    'function tick() {',
    '  setInterval(() => { void refresh() }, 1000)',
    '}'
  ].join('\n')
  const { violations } = scanSource('lib/client/60-regex.js', source)
  assert.deepEqual(
    violations.map((item) => [item.line, item.name]),
    [[5, 'setInterval']],
    `the timer below the regex literals must still be reported, got ${JSON.stringify(violations)}`
  )
})

test('no audited file ends with the scanner stuck inside a literal or comment', () => {
  // The cheap, repo-wide form of the blindness check. Masking state that is
  // still "inside a string" at the end of a file means every rule saw blanks for
  // the tail of it -- which is exactly how two uncleaned timers in
  // 87-hover-patch.js survived a green gate, and 50-panel-store.js was in the
  // same state from a backtick at line 675. Appending a bare timer to each real
  // file and requiring it to be reported proves the scan reached the end.
  const probe = 'function probeTail() { setInterval(function probeTick(){}, 5) }'
  const skip = new Set(WHOLE_FILE_WHITELIST.map((entry) => entry.file))
  const blind = []
  const { files } = auditTimers()
  for (const file of files) {
    if (skip.has(file)) continue
    const source = readFileSync(join(repoRoot, file), 'utf8')
    const probeLine = source.split('\n').length + 1
    const injected = `${source}\n${probe}\n`
    const found = scanSource(file, injected).violations.some((item) => item.line === probeLine)
    if (!found) blind.push(file)
  }
  assert.deepEqual(blind, [], `the scanner is blind at the end of: ${blind.join(', ')}`)
})

test('the region that used to be blind in 87-hover-patch.js is reachable line by line', () => {
  // The specific regression: a real `'//'` literal at line 1171 blanked the rest
  // of the file, hiding the bare `setTimeout(show, 120)` retries ~40 lines below
  // it. Inject a bare timer at every line from the literal to the end of the
  // file and require each one to be reported.
  const file = 'lib/client/87-hover-patch.js'
  const probe = '    setInterval(function probeTick(){}, 5)'
  const lines = readFileSync(join(repoRoot, file), 'utf8').split('\n')
  const start = lines.findIndex((line) => line.includes("+ '//' +")) + 1
  assert.ok(start > 0, `${file}: the '//' literal this test guards is gone -- re-point or drop this test`)
  const excused = new Set(WHITELIST.filter((entry) => entry.file === file).map((entry) => entry.line))
  const missed = []
  for (let at = start; at <= lines.length; at += 1) {
    const injected = lines.slice()
    injected.splice(at, 0, probe)
    const probeLine = at + 1
    if (excused.has(probeLine)) continue
    if (/^\s*(?:\/\*|\*)/u.test(lines[at - 1] ?? '')) continue
    if (!scanSource(file, injected.join('\n')).violations.some((item) => item.line === probeLine)) missed.push(probeLine)
  }
  assert.deepEqual(missed, [], `${file}: the scanner is blind at line(s) ${missed.join(', ')}`)
})
