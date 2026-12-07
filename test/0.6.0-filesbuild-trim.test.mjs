// `node --test test/0.6.0-filesbuild-trim.test.mjs`
//
// W4 B1 regression (analysis/optimize/reports/w4a-build.md §3 B1): the files
// package F-01 stylesheet trim must decide per CSS *rule*, not per line.
//
// A CSS selector list may span lines, and comments may sit between its selectors.
// The first implementation classified only the line that carried `{` as "the
// rule", so when that line's selector classes were all dead it dropped just that
// line and kept the selector continuation lines above it. The survivors then
// merged into the next rule's prelude -- a semantically different but still
// *parseable* sheet, so nothing failed until someone changed the next rule's
// declaration. `packages/files/client/31-styles-atoms.js:210-215` (the shared
// focus-ring rule) is exactly that shape and the committed bundle carried the
// split; the real-build test at the bottom pins it now.
//
// The fixtures drive the exported pure `trimPayload()` so failures name the rule
// contract directly; the last test drives the real `build()` and `buildStylesheet()`
// so the shipped artifact is covered too.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { build, buildStylesheet, trimPayload } from '../packages/files/scripts/build-client.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const FILES_PARTS = path.join(ROOT, 'packages', 'files', 'client')
// Hard budget + the minimum remaining headroom the task requires after the fix.
const FILES_BUDGET = 196_608
const MIN_HEADROOM = 5_000

const sha = (text) => createHash('sha256').update(text).digest('hex')

/**
 * Length-preserving CSS mask (comments and strings -> spaces). Deliberately an
 * independent implementation from the build's own scanner: the test must not
 * "agree with the bug by construction".
 */
function maskCss(css) {
  const masked = css.split('')
  const blank = (from, to) => {
    for (let at = from; at < to; at += 1) masked[at] = ' '
  }
  let at = 0
  while (at < css.length) {
    if (css[at] === '/' && css[at + 1] === '*') {
      const end = css.indexOf('*/', at + 2)
      const stop = end < 0 ? css.length : end + 2
      blank(at, stop)
      at = stop
      continue
    }
    const quote = css[at]
    if (quote === '"' || quote === "'") {
      let end = at + 1
      while (end < css.length) {
        if (css[end] === '\\') { end += 2; continue }
        if (css[end] === quote) { end += 1; break }
        end += 1
      }
      const stop = Math.min(end, css.length)
      blank(at, stop)
      at = stop
      continue
    }
    at += 1
  }
  return masked.join('')
}

/** Every qualified rule in a stylesheet (nested rules inside at-rules included). */
function parseRules(css) {
  const masked = maskCss(css)
  const rules = []
  const matchingClose = (openAt, end) => {
    let depth = 0
    for (let at = openAt; at < end; at += 1) {
      if (masked[at] === '{') depth += 1
      else if (masked[at] === '}') {
        depth -= 1
        if (depth === 0) return at
      }
    }
    return -1
  }
  const scan = (start, end) => {
    let at = start
    let boundary = start
    while (at < end) {
      const char = masked[at]
      if (char === '{') {
        const prelude = masked.slice(boundary, at).trim()
        const close = matchingClose(at, end)
        assert.notEqual(close, -1, `unbalanced CSS block near offset ${at}`)
        if (prelude.startsWith('@')) scan(at + 1, close)
        else rules.push({ selector: prelude, declarations: css.slice(at + 1, close) })
        at = close + 1
        boundary = at
        continue
      }
      if (char === '}' || char === ';') boundary = at + 1
      at += 1
    }
  }
  scan(0, masked.length)
  return rules
}

/**
 * Selector list of a rule, split on top-level commas only (`:where(button,a)`
 * contains commas), whitespace-collapsed (comments are already masked).
 */
function selectorsOf(rule) {
  const parts = []
  let depth = 0
  let start = 0
  for (let at = 0; at < rule.selector.length; at += 1) {
    const char = rule.selector[at]
    if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth -= 1
    else if (char === ',' && depth === 0) {
      parts.push(rule.selector.slice(start, at))
      start = at + 1
    }
  }
  parts.push(rule.selector.slice(start))
  return parts.map((entry) => entry.replace(/\s+/gu, ' ').trim()).filter((entry) => entry !== '')
}

function ruleContaining(rules, selector) {
  return rules.find((rule) => selectorsOf(rule).includes(selector))
}

// ── 1. rule-level judgement on fixtures ───────────────────────────────────

test('a multi-line prelude whose last selector is dead is still judged as one rule', () => {
  // The real shape of 31-styles-atoms.js:210-215 (the shared focus ring): several
  // live selectors, then a dead selector on the line that carries `{`. The old
  // line-based trim dropped only that last line, so the live prelude lines stayed
  // behind and merged into the *next* rule -- which made them inherit the next
  // rule's declaration (visually silent only while both declarations matched).
  const evidence = new Set(['sshR-live-a', 'sshR-live-b', 'sshR-live-c'])
  const payload = [
    '/* shared focus ring */',
    '.sshR-live-a,',
    '/* this comment sits between two selectors */',
    '.sshR-live-b,',
    '.sshR-dead-z{outline:2px solid var(--ring)}',
    '.sshR-live-c{color:blue}',
    '.sshR-dead-rule{color:red}',
    ''
  ].join('\n')
  const { payload: trimmed, droppedRules } = trimPayload(payload, evidence, 'fixture.css')
  assert.equal(droppedRules, 1, 'only the fully dead standalone rule may be dropped')

  // The multi-line prelude must be one rule carrying its *own* declaration; the
  // live selectors must not inherit `color:blue` from the following rule.
  const rules = parseRules(trimmed)
  const shared = ruleContaining(rules, '.sshR-live-a')
  assert.ok(shared, 'the multi-line prelude disappeared')
  assert.deepEqual(selectorsOf(shared), ['.sshR-live-a', '.sshR-live-b', '.sshR-dead-z'])
  assert.match(shared.declarations, /outline:2px solid var\(--ring\)/u)
  assert.doesNotMatch(shared.declarations, /color:blue/u, 'the prelude merged into the next rule')
  assert.equal(rules.filter((rule) => selectorsOf(rule).includes('.sshR-live-b')).length, 1, 'the shared prelude was split')
  assert.deepEqual(selectorsOf(ruleContaining(rules, '.sshR-live-c')), ['.sshR-live-c'])
  assert.match(ruleContaining(rules, '.sshR-live-c').declarations, /color:blue/u)
  assert.ok(trimmed.includes('/* this comment sits between two selectors */'), 'the prelude comment must stay with its rule')
  assert.ok(!trimmed.includes('.sshR-dead-rule'), 'the fully dead rule must be gone with its prelude')
})

test('a dropped multi-line prelude leaves no dangling selector chain behind', () => {
  const payload = [
    '.sshR-dead-a,',
    '.sshR-dead-b,',
    '.sshR-dead-c{color:red}',
    '.sshR-live-a{color:green}',
    ''
  ].join('\n')
  const { payload: trimmed, droppedRules } = trimPayload(payload, new Set(['sshR-live-a']), 'fixture.css')
  assert.equal(droppedRules, 1)
  assert.ok(!trimmed.includes('dead-'), `dangling prelude text survived: ${JSON.stringify(trimmed)}`)
  // Exactly one rule, with exactly the live selector: the continuation lines were
  // not glued onto the next rule.
  const rules = parseRules(trimmed)
  assert.equal(rules.length, 1)
  assert.deepEqual(selectorsOf(rules[0]), ['.sshR-live-a'])
})

test('a multi-line @media body is trimmed per rule and kept while any rule survives', () => {
  const evidence = new Set(['sshR-live-a', 'sshR-live-b', 'sshR-live-c'])
  const payload = [
    '.sshR-live-a{color:red}',
    '@media (max-width:600px){',
    '  .sshR-live-b,',
    '  .sshR-dead-b{color:green}',
    '  .sshR-dead-c{color:blue}',
    '}',
    '.sshR-live-c{color:black}',
    ''
  ].join('\n')
  const { payload: trimmed } = trimPayload(payload, evidence, 'fixture.css')
  assert.ok(trimmed.includes('@media (max-width:600px){'), 'the media block lost a live rule')
  assert.ok(!trimmed.includes('.sshR-dead-c'))
  const rules = parseRules(trimmed)
  assert.deepEqual(selectorsOf(ruleContaining(rules, '.sshR-live-b')), ['.sshR-live-b', '.sshR-dead-b'])
  assert.match(ruleContaining(rules, '.sshR-live-b').declarations, /color:green/u)
  assert.ok(!trimmed.includes('color:blue'), 'the dead rule body survived the trim')
})

test('an @media block with no live rule is removed as a whole', () => {
  const payload = [
    '@media (max-width:600px){',
    '  .sshR-dead-a{color:red}',
    '}',
    '.sshR-live-a{color:green}',
    ''
  ].join('\n')
  const { payload: trimmed, droppedContainers } = trimPayload(payload, new Set(['sshR-live-a']), 'fixture.css')
  assert.equal(droppedContainers, 1)
  assert.ok(!trimmed.includes('@media (max-width:600px)'))
  assert.deepEqual(parseRules(trimmed).map((rule) => selectorsOf(rule)), [['.sshR-live-a']])
})

test('structurally broken CSS fails the trim instead of being guessed around', () => {
  // A prelude that never opens a block (the old line-based path used to keep
  // such lines untouched, which is how the dangling chain arose).
  assert.throws(
    () => trimPayload('.sshR-live-a,\n.sshR-live-b', new Set(['sshR-live-a']), 'fixture.css'),
    /is not closed/u
  )
  // A stray closing brace.
  assert.throws(
    () => trimPayload('.sshR-live-a{color:red}\n}\n', new Set(['sshR-live-a']), 'fixture.css'),
    /unmatched \}/u
  )
  // A selector list that ends with a comma right before its block is invalid CSS
  // and is rejected rather than emitted.
  assert.throws(
    () => trimPayload('.sshR-live-a,.sshR-dead-a,{color:red}\n.sshR-live-a{color:green}\n', new Set(['sshR-live-a']), 'fixture.css'),
    /ends with a comma/u
  )
})

// ── 1b. w5a-buildstrip B3/B4: custom-property and reserved-class contracts ─

test('a rule whose FIRST declaration defines a custom property is kept (w5a B3)', () => {
  // `.sshR-dead{--x:1;...}`: the declaration directly after `{` has no `;`/`^`
  // prefix, so the old CUSTOM_PROPERTY regex missed it and the rule could be
  // dropped as dead -- although a custom property means the rule exposes a token
  // this package must ship. A later declaration was already matched.
  const payload = [
    '.sshR-live{color:blue}',
    '.sshR-dead-first{--local-gap:4px;color:red}',
    '.sshR-dead-plain{color:red}',
    ''
  ].join('\n')
  const { payload: trimmed, droppedRules } = trimPayload(payload, new Set(['sshR-live']), 'fixture.css')
  assert.equal(droppedRules, 1, 'only the rule with no retention reason may be dropped')
  assert.ok(trimmed.includes('.sshR-dead-first{--local-gap:4px;color:red}'), 'a first-declaration custom property rule was deleted')
  assert.ok(!trimmed.includes('.sshR-dead-plain'))
})

test('a rule mixing a reserved surface class with a dead class is kept (w5a B4)', () => {
  // `sshR-panel` is applied by the host on the root node: if ANY selector of the
  // list carries it, the rule can match and must stay. The old block path required
  // EVERY class to be reserved (the inline path already used `some`), so this
  // mixed list was dropped.
  const payload = [
    '.sshR-panel,.sshR-dead-mix{color:red}',
    '.sshR-live{color:green}',
    '.sshR-dead-only{color:blue}',
    ''
  ].join('\n')
  const { payload: trimmed, droppedRules } = trimPayload(payload, new Set(['sshR-live']), 'fixture.css')
  assert.equal(droppedRules, 1)
  assert.ok(trimmed.includes('.sshR-panel,.sshR-dead-mix{color:red}'), 'a mixed reserved-class rule was deleted')
  assert.ok(!trimmed.includes('.sshR-dead-only'))
})

test('the one-line inline path and the block path agree on the retention rules (w5a B4)', () => {
  // The same selector list inside a one-line @media is kept by keepInlineRule; the
  // two paths must not drift apart again.
  const payload = [
    '@media (max-width:600px){.sshR-panel,.sshR-dead-mix{color:red}}',
    '.sshR-live{color:green}',
    '.sshR-dead-only{color:blue}',
    ''
  ].join('\n')
  const { payload: trimmed } = trimPayload(payload, new Set(['sshR-live']), 'fixture.css')
  assert.ok(trimmed.includes('.sshR-panel,.sshR-dead-mix'), 'the inline reserved-class rule was deleted')
  assert.ok(!trimmed.includes('.sshR-dead-only'))
})

// ── 2. the real files build ───────────────────────────────────────────────

test('the real files build keeps the split focus-ring rule intact and ships a parseable bundle', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-filesbuild-'))
  try {
    const first = build({ output: path.join(dir, 'first.js'), log: false })
    const second = build({ output: path.join(dir, 'second.js'), log: false })
    const bundle = readFileSync(first.output, 'utf8')
    // Deterministic, within the hard cap, and with the task's minimum headroom.
    assert.equal(first.bytes, Buffer.byteLength(bundle))
    assert.equal(second.bytes, first.bytes)
    assert.equal(sha(bundle), sha(readFileSync(second.output)), 'two builds must be byte-identical')
    assert.ok(first.bytes <= FILES_BUDGET, `files bundle ${first.bytes} B is over its ${FILES_BUDGET} B cap`)
    assert.ok(
      FILES_BUDGET - first.bytes >= MIN_HEADROOM,
      `only ${FILES_BUDGET - first.bytes} B of budget headroom left (min ${MIN_HEADROOM})`
    )
    // The build already parses before writing (B4 guard); parse here as well so
    // the artifact contract is pinned independently of the guard's code path.
    assert.doesNotThrow(() => new vm.Script(bundle, { filename: 'packages/files/client.js' }))

    // ── the direct B1 regression: the real multi-line selector list ──
    const css = buildStylesheet({ dir: FILES_PARTS })
    const rules = parseRules(css)
    const overlay = '.sshR-dialog-overlay :where(button,a,input,select,textarea,[tabindex]):focus-visible'
    const ring = ruleContaining(rules, overlay)
    assert.ok(ring, 'the shared focus-ring rule is missing from the shipped stylesheet')
    assert.deepEqual(selectorsOf(ring), [
      '.dsh-ssh-files :where(button,a,[tabindex]):focus-visible',
      '.dsh-ssh-file-preview :where(button,a,input,select,textarea,[tabindex]):focus-visible',
      '[data-dsh-ssh-row] :where(button,a,[tabindex]):focus-visible',
      '.sshR-terminal :where(button,a,[tabindex]):focus-visible',
      '.sshR-quick-overlay :where(button,a,input,[tabindex]):focus-visible',
      overlay
    ], 'the focus-ring selector list was split or merged by the trim')
    // The rule must carry its own declaration (the old trim dropped this line and
    // let the next `.rem-dialog:focus-visible` rule's declaration leak onto it).
    assert.match(ring.declarations, /outline:2px solid var\(--dsw-alias-state-business-primary\)/u)
    assert.match(ring.declarations, /outline-offset:2px/u)

    // The multi-line prefers-reduced-motion block is a container too: it survives
    // with its multi-line selector list and declaration in one rule.
    assert.ok(css.includes('@media (prefers-reduced-motion:reduce){'), 'the reduced-motion block was trimmed away')
    const reduced = ruleContaining(rules, '.sshR-import-row')
    assert.ok(reduced, 'the reduced-motion declaration rule is missing')
    assert.match(reduced.declarations, /animation:none!important/u)
    assert.match(reduced.declarations, /transition:none!important/u)

    // The trimmed sheet is balanced and every prelude is complete: no line of it
    // may end a selector list with a comma before its block (dangling prelude).
    for (const rule of rules) {
      assert.ok(selectorsOf(rule).length > 0)
    }
    const opens = (css.match(/\{/gu) ?? []).length
    const closes = (css.match(/\}/gu) ?? []).length
    assert.equal(opens, closes, 'the shipped stylesheet is unbalanced')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
