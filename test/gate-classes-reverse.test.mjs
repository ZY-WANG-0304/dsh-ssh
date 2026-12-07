// 0.6.0 F-08 reverse class gate: the stylesheet must not keep styling what the
// client no longer renders.
//
// The forward gate (`auditClasses`) catches a class the markup builds with no
// rule. The reverse gate answers the other half -- a rule nobody builds any more
// is dead CSS, and a rename leaves the old rules behind -- which is how
// `rem-pill`, `rem-search`, `rem-badge-warning`, `sshR-err` and
// `sshR-panel-project-empty` survived their components. This file proves the
// gate's five judgement calls on fixtures, because a gate that only ever says
// "clean" is worse than none:
//   1. an exact literal mention is evidence; a longer name is not (`rem-pill`
//      is not excused by `rem-pill-extra`);
//   2. a dynamic family is evidence only when its enumerated suffix is one the
//      code can build and its template still exists;
//   3. reserved surfaces (`sshR-root` and friends) are evidence by contract;
//   4. declared verbatim aggregate copies are excluded as a pack, so the split
//      package can keep its copied sheet until F-01 decides its bytes;
//   5. comments never count in either direction, and the known-debt ledger is a
//      ratchet: a new dead selector fails, a stale entry fails.
// The last section checks the real wiring: all three client part sets are
// audited and the CLI/ledger agree with the exported ledgers.
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import {
  auditClasses,
  auditReverseClasses,
  classDirs,
  DYNAMIC_CLASS_FAMILIES,
  KNOWN_DEAD_CLASSES,
  packageClientDirs,
  repoRoot,
  RESERVED_CLASSES,
  reverseClassesFor,
  stylePartNames,
  VERBATIM_STYLE_PARTS
} from '../scripts/classes.mjs'

const CLASSES_GATE = join(repoRoot, 'scripts', 'classes.mjs')
const tempRoots = []
after(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true })
})

/** A throw-away client part directory from `{ 'NN-*.js': content }`. */
function clientParts(files) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-classes-'))
  tempRoots.push(dir)
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content, 'utf8')
  }
  return dir
}

/** Reverse-audit a fixture with the given options. */
function reverse(files, options = {}) {
  return auditReverseClasses(clientParts(files), options)
}

const STYLE = (rules) => `addCss(\`${rules}\`)\n`
const REF = (classes) => `const element = { className: '${classes}' }\n`

// ── 1. exact literal mentions are evidence, longer names are not ─────────

test('a class built by a className literal in a functional part is referenced', () => {
  const result = reverse({
    '30-styles.js': STYLE('.rem-alpha { color: var(--dsw-alias-fg) }'),
    '10-a.js': REF('rem-alpha')
  })
  assert.equal(result.styled, 1)
  assert.equal(result.referenced, 1)
  assert.deepEqual(result.dead, [])
})

test('a longer class name does not reference the shorter selector (word boundary)', () => {
  const result = reverse({
    '30-styles.js': STYLE('.rem-pill { color: var(--dsw-alias-fg) }'),
    '10-a.js': REF('rem-pill-extra')
  })
  assert.deepEqual(result.dead, ['rem-pill'], 'rem-pill must not be satisfied by rem-pill-extra')
  assert.equal(result.referenced, 0)
})

// ── 2. dynamic families: finite suffix set plus live template ────────────

test('a dynamic family references only its enumerated suffixes, and only while its template exists', () => {
  const style = STYLE(
    '.rem-badge-success { color: var(--dsw-alias-success) }\n' +
      '.rem-badge-warning { color: var(--dsw-alias-warning) }'
  )
  const live = reverse({ '30-styles.js': style, '10-a.js': 'const cls = `rem-badge-${tone}`\n' })
  assert.deepEqual(live.dead, ['rem-badge-warning'], 'warning is not one of the buildable suffixes')
  assert.equal(live.referenced, 1)

  // Deleting the template orphans the whole family again: the evidence regex must
  // still be present, or the enumerated suffixes stop being evidence.
  const orphaned = reverse({
    '30-styles.js': style,
    '10-a.js': 'const cls = "rem-badge-" + tone\n'
  })
  assert.deepEqual(orphaned.dead, ['rem-badge-success', 'rem-badge-warning'])
})

test('the exported family enumerates every suffix the code may build', () => {
  const badge = DYNAMIC_CLASS_FAMILIES.find((family) => family.prefix === 'rem-badge-')
  assert.ok(badge, 'the rem-badge- family must stay registered')
  for (const suffix of ['neutral', 'success', 'danger', 'progress', 'ssh', 'wsl', 'docker']) {
    assert.ok(badge.suffixes.includes(suffix), `rem-badge-${suffix} must be enumerable`)
  }
})

// ── 3. reserved surfaces ─────────────────────────────────────────────────

test('the reserved surface names are referenced by contract, not by markup', () => {
  const result = reverse({
    '30-styles.js': STYLE('.sshR-root { color: var(--dsw-alias-fg) }\n.sshR-page { color: var(--dsw-alias-fg) }'),
    '10-a.js': 'const element = { }\n'
  })
  assert.deepEqual(result.dead, [])
  assert.equal(result.referenced, 2)
  for (const name of ['sshR-root', 'sshR-page', 'sshR-panel']) {
    assert.ok(RESERVED_CLASSES.has(name), `${name} must stay reserved`)
  }
})

// ── 4. verbatim aggregate copies are excluded as a pack ──────────────────

test('a declared verbatim stylesheet part is excluded from the package reverse check', () => {
  const result = reverse(
    {
      '31-styles-atoms.js': STYLE('.rem-copied { color: var(--dsw-alias-fg) }'),
      '30-styles.js': STYLE('.rem-owned { color: var(--dsw-alias-fg) }'),
      '10-a.js': 'const element = { }\n'
    },
    { verbatimParts: { '31-styles-atoms.js': 'verbatim copy of an aggregate sheet' } }
  )
  assert.deepEqual(result.excluded, ['rem-copied'])
  assert.deepEqual(result.dead, ['rem-owned'], 'package-owned shards stay strict')
})

// ── 5. comments never count, and the debt ledger is a ratchet ────────────

test('comments do not style a class and do not reference one', () => {
  const dir = clientParts({
    '30-styles.js': STYLE('/* .rem-comment-only { color: var(--dsw-alias-fg) } */\n.rem-real { color: var(--dsw-alias-fg) }'),
    // The only mention of rem-real is a full-line comment: a comment is not a
    // render site, so the rule is dead.
    '10-a.js': `// className: 'rem-real'\nconst unrelated = 1\n`
  })
  const reverseResult = auditReverseClasses(dir)
  assert.deepEqual(reverseResult.dead, ['rem-real'])
  assert.deepEqual(reverseResult.excluded, [])
  // Forward direction masks its own comments too: the commented selector is not
  // a rule, and a commented className is not a render site.
  const forward = auditClasses(dir)
  assert.deepEqual([...forward.styled].sort(), ['rem-real'])
  assert.deepEqual(forward.missing, [])
})

test('the known-debt ledger excuses reviewed dead selectors and fails when an entry goes stale', () => {
  const files = { '30-styles.js': STYLE('.rem-known { color: var(--dsw-alias-fg) }'), '10-a.js': 'const element = { }\n' }
  const excused = reverse(files, { knownDead: { 'rem-known': 'reviewed: F-06 removes this rule' } })
  assert.deepEqual(excused.dead, [], 'a reviewed entry is debt, not a new finding')
  assert.deepEqual(excused.knownDebt, ['rem-known'])
  assert.deepEqual(excused.staleDebt, [])

  const stale = reverse(files, { knownDead: { 'rem-gone': 'reviewed: the rule was removed without this entry' } })
  assert.deepEqual(stale.dead, ['rem-known'], 'the unknown dead selector still fails')
  assert.deepEqual(stale.staleDebt, ['rem-gone'], 'an entry that no longer excuses anything must fail')
})

// ── real wiring: all three part sets, the ledgers, and the CLI ───────────

test('classDirs covers the aggregate client and both split client halves', () => {
  const dirs = classDirs().map((dir) => relative(repoRoot, dir).split(sep).join('/'))
  assert.deepEqual(dirs.sort(), ['lib/client', 'packages/files/client', 'packages/terminal/client'])
  assert.deepEqual(
    packageClientDirs().map((dir) => relative(repoRoot, dir).split(sep).join('/')).sort(),
    ['packages/files/client', 'packages/terminal/client']
  )
  for (const dir of classDirs()) {
    assert.ok(stylePartNames(dir).length >= 1, `${dir} has no stylesheet part`)
  }
})

test('the real ledgers match their exports: known debt is reviewed, verbatim copies are declared', () => {
  const aggregate = reverseClassesFor(join(repoRoot, 'lib', 'client'))
  assert.deepEqual(aggregate.knownDebt, Object.keys(KNOWN_DEAD_CLASSES['lib/client']).sort())
  assert.deepEqual(aggregate.staleDebt, [])
  assert.ok(aggregate.styled > 600, `aggregate styled ${aggregate.styled} class(es) looks too small -- did the stylesheet move?`)
  assert.ok(aggregate.referenced > 0)

  const filesDir = join(repoRoot, 'packages', 'files', 'client')
  const files = reverseClassesFor(filesDir)
  assert.deepEqual(files.dead, [])
  assert.deepEqual(files.staleDebt, [])
  assert.ok(
    files.excluded.length > 100,
    `${files.excluded.length} verbatim-excluded class(es) is too few for the declared copy parts`
  )
  for (const part of Object.keys(VERBATIM_STYLE_PARTS['packages/files/client'])) {
    assert.ok(stylePartNames(filesDir).includes(part), `${part} is declared verbatim but is not a stylesheet part`)
  }

  const terminal = reverseClassesFor(join(repoRoot, 'packages', 'terminal', 'client'))
  assert.deepEqual(terminal.dead, [])
  assert.deepEqual(terminal.staleDebt, [])
  assert.equal(terminal.styled, terminal.referenced + terminal.knownDebt.length + terminal.excluded.length)
})

test('CLI: the real class gate exits 0 and reports every part set', () => {
  const result = spawnSync(process.execPath, [CLASSES_GATE], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(result.status, 0, `stdout: ${result.stdout}\nstderr: ${result.stderr}`)
  assert.match(result.stdout, /classes: lib\/client: \d+ used, \d+ styled across \d+ stylesheet part\(s\)/u)
  assert.match(result.stdout, /classes: packages\/terminal\/client: /u)
  assert.match(result.stdout, /classes: packages\/files\/client: /u)
  assert.match(result.stdout, /classes: \d+ class reference\(s\) checked across 3 client part set\(s\)/u)
  assert.doesNotMatch(result.stderr, /dead selector|unstyled class|stale known-dead/u)
})
