// Regression tests for the 0.6.0 Wave-3 client build optimisation: CSS
// comment / blank-line compaction (audit F-04 remainder).
//
// The stylesheet parts are template literals, and the F-04 JS passes
// (`stripCodeIndent` / `stripJsCommentsAndBlankLines`) deliberately skip every
// part holding a line-spanning literal, so the sheets used to ship ~14 KB of
// explanatory CSS comments plus their blank separator lines. `compactCssPart`
// removes them at build time. This file pins the transform itself (pure
// functions on fixtures), its failure modes, and the measured byte gain.
//
// The P0 protection against an unescaped backtick inside a CSS comment is split
// between this file, `test/client-styles-template.test.mjs` (source scan + bundle
// eval) and the build (`compactCssPart` throws, the build parses before writing).
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { assertCssCompaction, build, compactCssPart } from '../scripts/build-client.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')
const tempDir = () => mkdtempSync(path.join(os.tmpdir(), 'dsh-buildcss-'))

/** Every template literal body (backtick to backtick) in a compacted fixture. */
function templateBodies(source) {
  const bodies = []
  let at = 0
  while (at < source.length) {
    const open = source.indexOf('`', at)
    if (open === -1) break
    let end = open + 1
    while (end < source.length) {
      if (source[end] === '\\') { end += 2; continue }
      if (source[end] === '`') break
      end += 1
    }
    bodies.push(source.slice(open + 1, end))
    at = end + 1
  }
  return bodies
}

/** `{}`, `()`, `[]` counts outside quoted CSS strings. */
function delimiterCounts(text) {
  const counts = { curly: 0, paren: 0, bracket: 0 }
  let at = 0
  while (at < text.length) {
    const char = text[at]
    if (char === '"' || char === "'") {
      let end = at + 1
      while (end < text.length) {
        if (text[end] === '\\') { end += 2; continue }
        if (text[end] === char) { end += 1; break }
        end += 1
      }
      at = end
      continue
    }
    if (char === '{') counts.curly += 1
    else if (char === '}') counts.curly -= 1
    else if (char === '(') counts.paren += 1
    else if (char === ')') counts.paren -= 1
    else if (char === '[') counts.bracket += 1
    else if (char === ']') counts.bracket -= 1
    at += 1
  }
  return counts
}

// ── the transform ──────────────────────────────────────────────────────────

test('CSS comments and blank lines are dropped, byte-accounted and idempotent', () => {
  const source = [
    'const CSS = `',
    '',
    '/* one line */',
    '.a{color:var(--x)}',
    '',
    '',
    '/* multi',
    '   line */',
    '.b{gap:4px  8px}',
    '',
    '`',
    'addCss(CSS, "fixture")',
    ''
  ].join('\n')
  const result = compactCssPart(source, 'fixture.js')
  assert.equal(result.templates, 1)
  assert.equal(result.comments, 2)
  assert.ok(!result.text.includes('/* one line */'))
  assert.ok(!result.text.includes('multi'))
  assert.ok(result.text.includes('.a{color:var(--x)}'))
  // Inner whitespace of a shorthand/value is NOT reflowed (only trailing space
  // and whole blank lines are removed).
  assert.ok(result.text.includes('.b{gap:4px  8px}'), 'the double space inside a value must survive')
  // The sheet lost only the comments/blank lines; the declarations opened and
  // closed in the same order.
  assert.deepEqual(delimiterCounts(result.text), delimiterCounts('.a{color:var(--x)}.b{gap:4px  8px}'))
  assert.equal(result.removedBytes, Buffer.byteLength(source) - Buffer.byteLength(result.text))
  // A second pass changes nothing.
  assert.equal(compactCssPart(result.text, 'fixture.js').text, result.text)
  assert.equal(compactCssPart(result.text, 'fixture.js').templates, 0)
})

test('a `/*` inside a CSS string is payload, not a comment', () => {
  const source = [
    'const CSS = `',
    '.a::before{content:"a /* b */ c"}',
    ".b::after{content:'x  y'}",
    '/* real comment */',
    '.c{color:red}',
    '`',
    ''
  ].join('\n')
  const result = compactCssPart(source, 'fixture.js')
  assert.equal(result.comments, 1, 'only the real CSS comment may be counted')
  assert.ok(result.text.includes('content:"a /* b */ c"'), 'a comment-like string must stay byte-identical')
  assert.ok(result.text.includes("content:'x  y'"), 'string whitespace must stay byte-identical')
  assert.ok(!result.text.includes('real comment'))
})

test('a comment between two tokens becomes one space; at a line boundary it disappears', () => {
  const inline = compactCssPart('const CSS = `\n.a{color:red/*x*/;background:blue}\n`\n', 'fixture.js')
  assert.equal(inline.comments, 1)
  assert.ok(inline.text.includes('.a{color:red ;background:blue}'), 'tokens must never merge into `red;`')
  const lineBoundary = compactCssPart('const CSS = `\n.a{color:red}\n/* separator */\n.b{color:blue}\n`\n', 'fixture.js')
  assert.ok(lineBoundary.text.includes('.a{color:red}\n.b{color:blue}'), 'a whole-line comment leaves no blank line')
})

test('@media / @container / @keyframes structure survives the pass', () => {
  const source = [
    'const CSS = `',
    '/* section */',
    '@media (max-width:560px){',
    '  .a{flex-wrap:wrap}',
    '}',
    '@container (max-width:560px){',
    '  .a{flex-wrap:wrap}',
    '}',
    '@keyframes slide{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}',
    '`',
    ''
  ].join('\n')
  const result = compactCssPart(source, 'fixture.js')
  assert.deepEqual(delimiterCounts(result.text), delimiterCounts(source.slice(source.indexOf('`') + 1, source.lastIndexOf('`'))))
  for (const needle of ['@media (max-width:560px){', '@container (max-width:560px){', '@keyframes slide{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}']) {
    assert.ok(result.text.includes(needle), `lost ${needle}`)
  }
  assert.ok(result.text.includes('  .a{flex-wrap:wrap}'), 'the indented declarations stay byte-identical')
})

test('string.raw and addCss(...) sheets are handled; escapes outside comments survive', () => {
  const raw = compactCssPart('addCss(String.raw`\n/* note */\n.a{color:red}\n`)\n', 'fixture.js')
  assert.equal(raw.templates, 1)
  assert.ok(raw.text.includes('addCss(String.raw`.a{color:red}`)'))
  assert.ok(!raw.text.includes('/* note */'))
  // A plain template escapes its closing backtick: the escape sequence is outside
  // any comment, so it must survive the pass untouched.
  const escaped = compactCssPart(['const CSS = `', '.a::before{content:"\\`"}', '`', ''].join('\n'), 'fixture.js')
  assert.ok(escaped.text.includes('content:"\\`"'), 'the source escape must not be rewritten')
})

test('non-CSS templates and ${...} sheets are left byte-for-byte', () => {
  const source = [
    'const html = `',
    '<div>/* not a css comment */</div>',
    '',
    '`',
    'const CSS = `${color}`',
    'const TEXT = `a  b`',
    ''
  ].join('\n')
  const result = compactCssPart(source, 'fixture.js')
  assert.equal(result.text, source, 'nothing classifiable as a static CSS sheet may be edited')
  assert.equal(result.templates, 0)
  assert.equal(result.substitutions, 1, 'a CSS declaration with a substitution is reported, not edited')
})

// ── failure modes (the build must abort, never ship a broken sheet) ────────

test('a truncated CSS template aborts the build (P0 failure mode)', () => {
  // Unescaped backtick inside a CSS comment closes the template early, leaving an
  // unterminated CSS comment behind -- exactly the 0.6.0 P0 bug.
  const truncated = ['const CSS = `', '.a{color:red}', '/* the `.b` class */', '.c{color:blue}', '`', ''].join('\n')
  assert.throws(() => compactCssPart(truncated, 'p0-fixture.js'), /never closed/u)
  // Unterminated comment with no truncation still aborts.
  assert.throws(() => compactCssPart('const CSS = `\n.a{color:red}\n/* dangling\n`\n', 'fixture.js'), /never closed/u)
  // A stray `*/` means the template was cut somewhere else.
  assert.throws(() => compactCssPart('const CSS = `\n*/ .a{color:red}\n`\n', 'fixture.js'), /stray "\*\/"/u)
  // An unterminated CSS string would also silently corrupt the sheet.
  assert.throws(() => compactCssPart('const CSS = `\n.a{content:"open}\n`\n', 'fixture.js'), /never closed/u)
})

// ── the CSSOM equivalence guard itself (mutation R6 used to stay green) ────

test('the CSSOM equivalence guard rejects compactions that changed CSS text', () => {
  // w5a mutation R6: deleting the `assertCssCompaction` call from compactCssPart
  // kept all 9 tests green. The guard is exercised directly here so a broken
  // oracle cannot silently accept a text-changing compaction.
  const kind = { variable: 'CSS', raw: false }
  const before = '.a{color:red}\n/* comment */\n.b{color:blue}'
  assert.doesNotThrow(() => assertCssCompaction(before, '.a{color:red}\n.b{color:blue}', kind, 'fixture.js'))
  // A value changed: the compaction removed more than comments/blank lines.
  assert.throws(
    () => assertCssCompaction(before, '.a{color:green}\n.b{color:blue}', kind, 'fixture.js'),
    /changed CSS text/u
  )
  // A comment survived the compaction: it may be reported as changed text (the
  // normalised oracle sees the comment characters) or by the direct comment check;
  // either way the guard must throw.
  assert.throws(
    () => assertCssCompaction(before, '.a{color:red}\n/* comment */\n.b{color:blue}', kind, 'fixture.js'),
    /changed CSS text|CSS comments survived/u
  )
  // The sheet is unbalanced after the compaction (same normalised text, one brace
  // missing is caught by the delimiter check).
  assert.throws(
    () => assertCssCompaction('.a{color:red', '.a{color:red', kind, 'fixture.js'),
    /unbalanced/u
  )
})

// ── measured build integration ─────────────────────────────────────────────

test('the build saves the documented CSS bytes and is byte-identical across runs', () => {
  const dir = tempDir()
  try {
    const off = build({ output: path.join(dir, 'off.js'), log: false, stripCssComments: false })
    const on = build({ output: path.join(dir, 'on.js'), log: false })
    const again = build({ output: path.join(dir, 'again.js'), log: false })
    const offText = readFileSync(off.output, 'utf8')
    const onText = readFileSync(on.output, 'utf8')
    assert.equal(readFileSync(again.output, 'utf8'), onText, 'two builds must be byte-identical (deterministic)')
    assert.equal(again.bytes, on.bytes)

    // The A/B difference is exactly the bytes the CSS pass reports it removed.
    const gain = off.bytes - on.bytes
    assert.equal(gain, on.budget.cssBytes, 'the measured A/B gain must equal the reported cssBytes')
    assert.ok(gain >= 13_000, `CSS compaction gain ${gain} B is below the expected floor (comments lost from the source?)`)
    assert.ok(gain <= 40_000, `CSS compaction gain ${gain} B is implausibly large (did the pass remove CSS text?)`)
    assert.ok(on.budget.cssComments >= 70, `expected ~76 CSS comments, got ${on.budget.cssComments}`)
    assert.ok(on.budget.cssTemplates >= 10, `expected 10 stylesheet templates, got ${on.budget.cssTemplates}`)
    assert.equal(on.budget.cssParts, 10)

    // Comment text is gone from the built sheet, the rules stay.
    for (const phrase of [
      'files tab renders outside',
      'One progress bar for the whole plugin',
      'panel shell',
      'two-line grid once the surface is wide enough'
    ]) {
      assert.ok(offText.includes(phrase), `fixture assumption broken: ${phrase} is not in the uncompressed build`)
      assert.ok(!onText.includes(phrase), `CSS comment survived the build: ${phrase}`)
    }
    for (const selector of ['.sshR-panel-page{', '.sshR-transfer-bar{', '.sshR-root,', '.dsh-ssh-files{']) {
      assert.ok(onText.includes(selector), `CSS rule lost by the compaction: ${selector}`)
    }
    // Vendored xterm CSS is third-party: its license comments must survive.
    assert.ok(onText.includes('Copyright (c) 2014 The xterm.js authors'), 'vendored xterm CSS license comment was stripped')
    assert.ok(offText.includes('Copyright (c) 2014 The xterm.js authors'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the committed lib/client.js was built with the CSS pass (bundle has no owned CSS comments)', () => {
  const bundle = readFileSync(path.join(repoRoot, 'lib', 'client.js'), 'utf8')
  // Every hand-written sheet is a `const X_CSS = ...` template; the vendored
  // xterm sheet is the only CSS allowed to keep `/*`.
  for (const phrase of ['files tab renders outside', 'One progress bar for the whole plugin', 'The dialog palette is the DSH alias set']) {
    assert.ok(!bundle.includes(phrase), `lib/client.js still carries a CSS comment: ${phrase}`)
  }
  assert.ok(bundle.includes('Copyright (c) 2014 The xterm.js authors'), 'vendored CSS license comment missing from the bundle')
  // The xterm CSS body still carries its comments, so this is a real vendor skip,
  // not "all comments happened to be gone".
  const vendorAt = bundle.indexOf('const VENDOR_CSS = String.raw`')
  assert.ok(vendorAt > 0, 'the vendored sheet must be inlined at its marker')
  assert.ok(bundle.slice(vendorAt, vendorAt + 8_000).includes('/*'), 'vendored sheet lost its comments')
})
