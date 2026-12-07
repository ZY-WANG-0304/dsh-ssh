// Regression tests for the Wave-4B build fix (audit B2): the whole-line
// `//` comment stripper was not regex-aware.
//
// `scripts/build-client.mjs` drops whole-line comments from every non-vendor
// part (bundle budget). The old scanner tracked quotes, templates and block
// comments only; a regular expression literal containing a backtick (for
// example /`/ ) flipped the template parity, and a template payload line that
// starts with `//` was then silently deleted while the build still succeeded
// (the one fail-open transform in the pipeline). The fix replaces the scanner
// with a regex-aware one (string/template/line/block/regex modes, `${...}`
// nesting, escapes, `[...]` classes, the same "can an expression start after
// the previous token?" regex-vs-division rule the other passes use) and makes
// every unprovable part fail closed: its bytes are kept verbatim and the build
// counts it in `budget.wholeLineSkipped`, it never guesses and deletes.
//
// These are fixture tests on the exported pure functions plus one build
// integration test (determinism + accounting). The XML/HTML/JSX-looking payload
// here is data inside template literals; it is never evaluated as a program.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

import { build, stripWholeLineComments, stripWholeLineCommentsDetailed, wholeLineDropUnproven } from '../scripts/build-client.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')
const lines = (...parts) => parts.join('\n')
const has = (text, needle) => text.includes(needle)

/** A line array with the given lines removed, joined with `\n`. */
function withoutLines(source, removable) {
  return source
    .split('\n')
    .filter((line) => !removable.includes(line))
    .join('\n')
}

// ── the reported B2 fail-open fixture ──────────────────────────────────────

test('a backtick inside a regex literal no longer flips the template parity', () => {
  // Audit B2 fixture: the old scanner opened a template at the regex backtick,
  // closed it at the real template opener, and deleted the payload `//` line.
  const source = lines(
    'const fence = /[`]/',
    'const TEXT = `',
    '  // payload line that must survive (it is inside the template literal)',
    '  <div class="x">keep</div>',
    '  `',
    'const again = /`/g',
    'const tail = 1'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-audit.js')
  assert.equal(result.skipped, null)
  assert.equal(result.text, source, 'the whole part must be byte-identical (no line is a code comment)')
  assert.equal(result.removedLines, 0)
  assert.ok(has(result.text, '// payload line that must survive'), 'the template payload line must not be deleted')
  assert.equal(stripWholeLineComments(source, 'fixture-audit.js'), source)
})

// ── w5a-buildstrip B1: regex-after-operand fail-closed fixtures ──────────
//
// The scanner's regex-vs-division heuristic treats `)`, `]` and every value as an
// operand, so `if (ok) /[`]/.test(name)` (a legal regex expression statement) is
// read as a division. The bogus reading then opens a template at the regex body's
// backtick, flips the parity and silently deletes the next template payload line
// that starts with `//` -- the build still succeeds and no gate notices (w5a
// fixture A2/A4/A5). These legal-JS fixtures must now fail closed: the part is
// kept byte-for-byte, `removedLines` is 0, and no payload marker may disappear.

const REGEX_AFTER_OPERAND_FIXTURES = [
  [
    'A2 regex after a control-flow paren',
    lines(
      'if (ok) /[`]/.test(name)',
      'const TEXT = `',
      '  // PAYLOAD_A2',
      '  hello',
      '  `',
      'const again = /`/g',
      'const tail = 1'
    )
  ],
  [
    'A4 regex after a returned paren',
    lines(
      'function check(value) { return (value) }',
      'if (check(1)) /[`]/.test(name)',
      'const TEXT = `',
      '  // PAYLOAD_A4',
      '  hello',
      '  `',
      'const again = /`/g'
    )
  ],
  [
    'A5 regex body with a bare backtick',
    lines(
      'if (ok) /x`y/.test(name)',
      'const TEXT = `',
      '  // PAYLOAD_A5',
      '  `',
      'const again = /`/g',
      'const tail = 1'
    )
  ]
]

for (const [label, source] of REGEX_AFTER_OPERAND_FIXTURES) {
  test(`${label}: the part is kept intact instead of guessing division vs regex`, () => {
    const result = stripWholeLineCommentsDetailed(source, 'fixture-b1.js')
    assert.notEqual(result.skipped, null, 'an ambiguous division/regex decision must fail closed')
    assert.match(result.skipped, /ambiguous between division and a regex literal/u)
    assert.equal(result.text, source, 'the whole part must be byte-identical')
    assert.equal(result.removedLines, 0)
    assert.equal(stripWholeLineComments(source, 'fixture-b1.js'), source)
    for (const payload of source.split('\n').filter((line) => line.trimStart().startsWith('//') && !line.trimStart().startsWith('// @'))) {
      assert.ok(has(result.text, payload), `payload line lost: ${payload}`)
    }
  })
}

test('A6 division after an object literal is not read as a regex (template parity flip)', () => {
  // `const r = {} / `x/y` / z`: the scanner reads the `/` after `}` as a regex and
  // closes it on the `/` inside the template payload, flipping the parity so the
  // following `// PAYLOAD` line looks like a code comment (w5a fixture A6).
  const source = lines(
    'const r = {} / `x/y` / z',
    'const TEXT = `',
    '  // PAYLOAD_A6_MUST_SURVIVE',
    '  hello',
    '  `',
    'const again = /`/g',
    'const tail = 1'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-b1-a6.js')
  assert.notEqual(result.skipped, null)
  assert.match(result.skipped, /after "\}" is ambiguous between division and a regex literal/u)
  assert.equal(result.text, source)
  assert.equal(result.removedLines, 0)
  assert.ok(has(result.text, 'PAYLOAD_A6_MUST_SURVIVE'))
})

test('a division inside a template substitution is not mistaken for an ambiguous regex', () => {
  // The real-tree shape from lib/client/69-dialog-body.js: a division inside a
  // `${...}` substitution with the enclosing template closing at the end of the
  // same line. A backtick blindly searched for after the `/` would make this part
  // fail closed and give the bundle budget back; the gate only fires on an ODD
  // backtick count before a closing same-line `/`.
  const source = lines(
    'const label = `${(bytes / 1048576).toFixed(1)} MB`',
    '// real comment to drop',
    'const tail = 1'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-subdivision.js')
  assert.equal(result.skipped, null)
  assert.equal(result.removedLines, 1)
  assert.equal(result.text, lines('const label = `${(bytes / 1048576).toFixed(1)} MB`', 'const tail = 1'))
})

test('the template-payload cross-check reports a dropped line that starts inside a template', () => {
  // w5a mutation R3: gutting wholeLineDropUnproven kept all 10 tests green. It is
  // the second scanner pass over a dropped line; it must report the disagreement
  // (drop candidate inside a template payload) and stay silent for real comments.
  const source = lines(
    'const css = `',
    '  // payload line inside the template',
    '  .a{color:red}',
    '`',
    '// real code comment',
    'const tail = 1'
  )
  const payloadStart = source.indexOf('\n  // payload line inside the template') + 1
  const commentStart = source.indexOf('// real code comment')
  assert.match(
    wholeLineDropUnproven(source, 'fixture-crosscheck.js', [{ line: 2, start: payloadStart }]) ?? '',
    /starts inside a template literal payload/u
  )
  assert.equal(
    wholeLineDropUnproven(source, 'fixture-crosscheck.js', [{ line: 5, start: commentStart }]),
    null,
    'a real code comment must not be reported as a payload line'
  )
})

// ── regex vs division ─────────────────────────────────────────────────────

test('regex literals stay literals, division stays code, real comments still drop', () => {
  const comment = '// a real whole-line comment'
  const source = lines(
    'const quoted = /["\']/u',
    'const slashes = /[//]/u',
    'const divided = total / 2 / 5',
    'const path = /a\\/b/u',
    'const fence = /[`]/g',
    'const other = /[`\'"]/u',
    comment,
    'const after = divided / 3'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-regex.js')
  assert.equal(result.skipped, null)
  assert.equal(result.removedLines, 1)
  assert.equal(result.text, withoutLines(source, [comment]))
  assert.equal(result.removedBytes, Buffer.byteLength(source) - Buffer.byteLength(result.text))
})

// ── quoted strings carrying comment markers ───────────────────────────────

test('comment markers inside quoted strings are payload, not comments', () => {
  const source = lines(
    "const url = 'http://example.com//double'",
    'const marker = "// not a comment"',
    "const block = '/* not a comment */'",
    '// real comment to drop',
    'const keep = url + marker + block'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-string.js')
  assert.equal(result.skipped, null)
  assert.equal(result.removedLines, 1)
  assert.ok(has(result.text, "const url = 'http://example.com//double'"))
  assert.ok(has(result.text, 'const marker = "// not a comment"'))
  assert.ok(has(result.text, "const block = '/* not a comment */'"))
  assert.ok(!has(result.text, 'real comment to drop'))
})

// ── `${...}` substitutions ────────────────────────────────────────────────

test('template payload after a substitution is kept; a comment inside one is real code', () => {
  const source = lines(
    "const label = `prefix ${'// in a string'} suffix`",
    'const card = `',
    '  ${title}',
    '  // payload line after a substitution (keep it)',
    '  <span>${value}</span>',
    '`',
    'const nested = `${(',
    '  // a real comment inside the substitution expression',
    '  value',
    ')}`',
    '// code comment to drop',
    'const after = label + card + nested'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-substitution.js')
  assert.equal(result.skipped, null)
  // The payload line and the string literal are data: byte-for-byte.
  assert.ok(has(result.text, '// payload line after a substitution (keep it)'))
  assert.ok(has(result.text, "const label = `prefix ${'// in a string'} suffix`"))
  // The comment inside the substitution expression is ordinary JS: dropped.
  assert.ok(!has(result.text, '// a real comment inside the substitution expression'))
  assert.ok(!has(result.text, '// code comment to drop'))
  assert.equal(result.removedLines, 2)
})

// ── failure direction: keep bytes, or abort; never guess ─────────────────

test('an unclosed template aborts the pass instead of silently editing it', () => {
  const truncated = lines('const css = `', '.a{color:red}', '// dangling payload line')
  assert.throws(() => stripWholeLineComments(truncated, 'fixture-truncated.js'), /comment strip ended in "template"/u)
  assert.throws(() => stripWholeLineCommentsDetailed(truncated, 'fixture-truncated.js'), /comment strip ended/u)
})

test('an unclassifiable line break in a one-line literal keeps the whole part intact', () => {
  // A raw line break cannot occur inside a valid one-line string/regex; either
  // the source is broken or the scanner misread it. The pass must not guess.
  const broken = lines("const broken = 'first line", "second line'", '// would-be comment', 'const after = 1')
  const result = stripWholeLineCommentsDetailed(broken, 'fixture-broken-string.js')
  assert.notEqual(result.skipped, null)
  assert.match(result.skipped, /runs past a line break/u)
  assert.equal(result.text, broken, 'the part must be returned byte-for-byte')
  assert.equal(result.removedLines, 0)
  assert.equal(stripWholeLineComments(broken, 'fixture-broken-string.js'), broken)
})

test('parts using eval/Function are kept intact and reported as skipped', () => {
  for (const [keyword, name] of [['eval', 'fixture-eval.js'], ['Function', 'fixture-function.js']]) {
    const source = lines(`const run = ${keyword}`, '// comment that would otherwise drop', 'const after = 1')
    const result = stripWholeLineCommentsDetailed(source, name)
    assert.notEqual(result.skipped, null)
    assert.match(result.skipped, /eval\/Function/u)
    assert.equal(result.text, source)
    assert.equal(stripWholeLineComments(source, name), source)
  }
})

// ── normal parts keep the Wave-2 gain ─────────────────────────────────────

test('ordinary whole-line comments are still stripped and byte-accounted', () => {
  const source = lines(
    '// part header-ish comment',
    'function add(a, b) {',
    '  // explain the sum',
    '  return a + b',
    '}',
    '',
    '// trailing comment',
    'const value = add(1, 2)'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-normal.js')
  assert.equal(result.skipped, null)
  assert.equal(result.removedLines, 3)
  assert.equal(result.text, lines('function add(a, b) {', '  return a + b', '}', '', 'const value = add(1, 2)'))
  assert.equal(result.removedBytes, Buffer.byteLength(source) - Buffer.byteLength(result.text))
  // Idempotent: a second pass finds nothing left.
  const second = stripWholeLineCommentsDetailed(result.text, 'fixture-normal.js')
  assert.equal(second.text, result.text)
  assert.equal(second.removedLines, 0)
})

// ── marked-payload property: no payload line may ever disappear ───────────

test('every marked payload line survives a regex/template/substitution combo', () => {
  const source = lines(
    'const head = 1',
    'const reA = /[`]/',
    'const tpl = `',
    '  // PAYLOAD_MARK_1',
    '  text PAYLOAD_MARK_2',
    '  `',
    'const reB = /`/g',
    'const mid = `',
    '  ${value}',
    '  // PAYLOAD_MARK_3',
    '  tail ${other} // not a comment: template payload',
    '  `',
    'const pattern = /`\\$\\{/u',
    'const CSS = `',
    '  .a::before{content:"PAYLOAD_MARK_4"}',
    '  // CSS comment has to stay (it is template payload)',
    '  .b{color:red}',
    '`',
    '// REAL_COMMENT_LINE',
    'const foot = 2'
  )
  const result = stripWholeLineCommentsDetailed(source, 'fixture-markers.js')
  assert.equal(result.skipped, null)
  for (const marker of ['PAYLOAD_MARK_1', 'PAYLOAD_MARK_2', 'PAYLOAD_MARK_3', 'PAYLOAD_MARK_4']) {
    assert.ok(has(result.text, marker), `payload marker lost: ${marker}`)
  }
  assert.ok(!has(result.text, 'REAL_COMMENT_LINE'), 'the one real comment line must still drop')
  assert.equal(result.removedLines, 1)
})

// ── build integration: deterministic, accounting, fail-closed on this tree ─

test('the build is deterministic and reports whole-line accounting without skips', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-buildstrip-'))
  try {
    const firstDir = path.join(root, 'first')
    const secondDir = path.join(root, 'second')
    mkdirSync(firstDir)
    mkdirSync(secondDir)
    const first = build({ output: path.join(firstDir, 'client.js'), log: false })
    const second = build({ output: path.join(secondDir, 'client.js'), log: false })
    const firstText = readFileSync(first.output, 'utf8')
    const secondText = readFileSync(second.output, 'utf8')
    assert.equal(secondText, firstText, 'two builds must be byte-identical')
    assert.equal(second.bytes, first.bytes)

    // The accounting exists and the current tree needs no fail-closed skip: if a
    // future part legitimately becomes unclassifiable, update this assertion with
    // the reason (a silent skip would quietly give back bundle budget).
    assert.ok(Array.isArray(first.budget.wholeLineSkipped))
    assert.deepEqual(first.budget.wholeLineSkipped, [])
    assert.ok(first.budget.wholeLineLines >= 2_000, `whole-line lines ${first.budget.wholeLineLines} below the ratchet`)
    assert.ok(first.budget.wholeLineBytes >= 150_000, `whole-line bytes ${first.budget.wholeLineBytes} below the ratchet`)
    assert.ok(first.budget.wholeLineParts >= 40, `whole-line parts ${first.budget.wholeLineParts} below the ratchet`)
    // The built bundle parses (the build itself already proves this).
    assert.doesNotThrow(() => new vm.Script(firstText))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
