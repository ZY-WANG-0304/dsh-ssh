// `node --test test/gate-test-floors.test.mjs`
//
// 0.6.0 verify fake-green hardening (w3-tests audit §8 item 1 and §8 item 8):
// the suite gate used to look at the exit code only, so converting a failing
// test to `skip`, deleting a test, or gutting its assertions kept
// `npm run verify` green. `scripts/verify.mjs` now checks two layers of
// evidence from the same run:
//   1. static corpus floors read from `test/` before the suite starts: a file
//      count floor, an assertion count floor and a cap on static skip sites
//      (`t.skip(`, `test.skip(`, `describe.skip(`, `it.skip(`, `{ skip:`);
//   2. the TAP trailer of the suite run: test count >= floor, skipped <= cap,
//      and the summary must be internally consistent.
// This file pins the parser/floor predicates on fixtures (a floor that cannot
// go red is not a floor), pins the actual floor numbers (lowering one to make a
// red suite green is a reviewable gate change, not a one-line edit), asserts the
// live corpus meets the floors, and pins the gate-machinery self-protection:
// `scripts/check.mjs` now parse-checks `test/gate-*.test.mjs`, and the required
// gate tests cannot silently disappear.
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkRequiredTestFiles,
  checkTestCorpus,
  checkTestSummary,
  measureTestCorpus,
  parseTestSummary,
  REQUIRED_TEST_FILES,
  TEST_FLOORS
} from '../scripts/verify.mjs'
import { collectFiles, gateTestFiles, repoRoot } from '../scripts/check.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const VERIFY_SOURCE = readFileSync(join(ROOT, 'scripts', 'verify.mjs'), 'utf8')
const tempRoots = []
after(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true })
})

/** A throw-away `test/` tree from `{ 'relative/path': content }`. */
function fixtureTestDir(files) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-test-corpus-'))
  tempRoots.push(root)
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, 'test', name)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, 'utf8')
  }
  return root
}

/** A healthy TAP recap as `node --test --test-reporter=tap` writes it. */
const TAP_TRAILER = [
  'TAP version 13',
  '# Subtest: test/fixture.test.mjs',
  'ok 1 - a passing test',
  '  ---',
  '  duration_ms: 1.2',
  "  type: 'test'",
  '  ...',
  '# tests 4',
  '# suites 0',
  '# pass 3',
  '# fail 0',
  '# cancelled 0',
  '# skipped 1',
  '# todo 0',
  '# duration_ms 12.5',
  ''
].join('\n')

// ── TAP trailer parsing ───────────────────────────────────────────────────

test('parseTestSummary reads the TAP trailer node --test writes', () => {
  assert.deepEqual(parseTestSummary(TAP_TRAILER), {
    tests: 4,
    pass: 3,
    fail: 0,
    skipped: 1,
    cancelled: 0,
    todo: 0
  })
})

test('parseTestSummary takes the last summary (a nested report cannot win)', () => {
  // The outer trailer is the truth; an earlier `# tests` block must not shadow it.
  const nested = ['# tests 99', '# pass 99', '# fail 0', '# skipped 0', TAP_TRAILER].join('\n')
  assert.equal(parseTestSummary(nested).tests, 4)
})

test('parseTestSummary tolerates CRLF and missing zero-only optional lines', () => {
  const crlf = '# tests 2\r\n# pass 2\r\n# fail 0\r\n# skipped 0\r\n'
  assert.deepEqual(parseTestSummary(crlf), { tests: 2, pass: 2, fail: 0, skipped: 0, cancelled: 0, todo: 0 })
})

test('a missing or partial trailer is null, never a zero-test pass', () => {
  assert.equal(parseTestSummary(''), null)
  assert.equal(parseTestSummary('TAP version 13\nok 1 - one\n'), null)
  // `skipped` is required: it is the floor the skip cap is enforced on.
  assert.equal(parseTestSummary('# tests 3\n# pass 3\n# fail 0\n'), null)
})

// ── runtime floors ────────────────────────────────────────────────────────

/** A summary at exactly `tests`/`skipped` with the rest consistent. */
function summaryAt(tests, skipped) {
  return { tests, pass: tests - skipped, fail: 0, cancelled: 0, skipped, todo: 0 }
}

test('the test floor accepts the boundary and rejects a shrunken suite', () => {
  assert.deepEqual(checkTestSummary(summaryAt(TEST_FLOORS.tests, 0)), [])
  const problems = checkTestSummary(summaryAt(TEST_FLOORS.tests - 1, 0))
  assert.equal(problems.length, 1)
  assert.match(problems[0], new RegExp(`below the ${TEST_FLOORS.tests} test floor`, 'u'))
  assert.match(problems[0], /deleted or filtered out/u)
})

test('the skip cap accepts the boundary and rejects over-skipping', () => {
  assert.deepEqual(checkTestSummary(summaryAt(TEST_FLOORS.tests, TEST_FLOORS.skipped)), [])
  const problems = checkTestSummary(summaryAt(TEST_FLOORS.tests, TEST_FLOORS.skipped + 1))
  assert.equal(problems.length, 1)
  assert.match(problems[0], new RegExp(`over the ${TEST_FLOORS.skipped} skip cap`, 'u'))
})

test('an inconsistent or failed summary is not trusted', () => {
  const inconsistent = checkTestSummary({ tests: 100, pass: 90, fail: 0, cancelled: 0, skipped: 0, todo: 0 })
  assert.match(inconsistent[0], /inconsistent/u)
  const failed = checkTestSummary({ ...summaryAt(TEST_FLOORS.tests, 0), pass: TEST_FLOORS.tests - 2, fail: 2 })
  assert.ok(failed.some((problem) => /failed although node --test exited 0/u.test(problem)))
  assert.match(checkTestSummary(null)[0], /could not parse the TAP summary/u)
})

// ── static corpus floors ──────────────────────────────────────────────────

test('measureTestCorpus counts files, assertions and every static skip shape', () => {
  const root = fixtureTestDir({
    'a.test.mjs': [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "// assert.equal(0, 1) -- a commented-out assertion proves nothing",
      "test('a', () => { assert.equal(1, 1) })",
      "test('b', { skip: true }, () => {})",
      "test.skip('c', () => {})",
      "describe.skip('d', () => {})",
      "const helper = () => t.skip('e')",
      '/*',
      "assert.equal(1, 2) -- a block-commented assertion proves nothing",
      '*/',
      ''
    ].join('\n'),
    'nested/b.test.mjs': 'assert.ok(true)\nassert.deepEqual([], [])\n',
    'c.test.cjs': "'use strict'\n",
    'd.test.mjs': "test('empty', () => {})\n",
    'notes.txt': 'not a test module'
  })
  const corpus = measureTestCorpus({ root })
  assert.equal(corpus.files, 4)
  // Only code counts: the line- and block-commented assertions are stripped
  // (w5a-testmut E4; the old count matched the comment text too).
  assert.equal(corpus.assertions, 3)
  // one `{ skip: true }` + test.skip + describe.skip + t.skip
  assert.equal(corpus.staticSkipSites, 4)
  assert.deepEqual(corpus.names, ['test/a.test.mjs', 'test/c.test.cjs', 'test/d.test.mjs', 'test/nested/b.test.mjs'])
  // Per-file stats feed the required-file floors: test declarations at line
  // start, assertions with comments stripped.
  assert.deepEqual(corpus.perFile['test/a.test.mjs'], { tests: 2, assertions: 1 })
  assert.deepEqual(corpus.perFile['test/nested/b.test.mjs'], { tests: 0, assertions: 2 })
  // A file with zero assertions can never prove anything; it is reported
  // instead of silently counting toward the file floor (the gutted-file shape).
  assert.deepEqual(corpus.emptyFiles, ['test/c.test.cjs', 'test/d.test.mjs'])
})

test('measureTestCorpus strips comments before counting assertions and skip sites', () => {
  const root = fixtureTestDir({
    'commented.test.mjs': [
      "// assert.equal(1, 1)",
      '// test.skip(\'fake\', () => {})',
      '/*',
      "assert.equal(1, 1)",
      '*/',
      "test('live', () => { assert.equal(2, 2) }) // assert.equal(3, 3)",
      ''
    ].join('\n')
  })
  const corpus = measureTestCorpus({ root })
  // One live assertion; the trailing comment, the whole-line comment and the
  // block comment do not count.
  assert.equal(corpus.assertions, 1)
  assert.equal(corpus.staticSkipSites, 0)
  assert.deepEqual(corpus.perFile['test/commented.test.mjs'], { tests: 1, assertions: 1 })
  assert.deepEqual(corpus.emptyFiles, [])
})

test('checkTestCorpus rejects an assertion-free test file (the gutted-file shape)', () => {
  const problems = checkTestCorpus({
    files: TEST_FLOORS.files + 1,
    assertions: TEST_FLOORS.assertions + 1,
    staticSkipSites: 0,
    emptyFiles: ['test/gutted.test.mjs', 'test/also-empty.test.mjs']
  })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /2 test file\(s\) contain no assertion at all/u)
  assert.match(problems[0], /test\/gutted\.test\.mjs/u)
  // Duplicate files do not mask the problem: the live corpus has none today.
  assert.deepEqual(
    checkTestCorpus({
      files: TEST_FLOORS.files,
      assertions: TEST_FLOORS.assertions,
      staticSkipSites: 0,
      emptyFiles: []
    }),
    []
  )
})

test('checkTestCorpus reports each floor separately', () => {
  const belowFiles = checkTestCorpus({ files: TEST_FLOORS.files - 1, assertions: 0, staticSkipSites: 0 })
  assert.match(belowFiles[0], new RegExp(`${TEST_FLOORS.files} file floor`, 'u'))
  const belowAssertions = checkTestCorpus({ files: TEST_FLOORS.files, assertions: TEST_FLOORS.assertions - 1, staticSkipSites: 0 })
  assert.match(belowAssertions[0], new RegExp(`${TEST_FLOORS.assertions} assertion floor`, 'u'))
  const tooManySkips = checkTestCorpus({
    files: TEST_FLOORS.files,
    assertions: TEST_FLOORS.assertions,
    staticSkipSites: TEST_FLOORS.staticSkipSites + 1
  })
  assert.match(tooManySkips[0], new RegExp(`${TEST_FLOORS.staticSkipSites} cap`, 'u'))
  assert.deepEqual(
    checkTestCorpus({
      files: TEST_FLOORS.files,
      assertions: TEST_FLOORS.assertions,
      staticSkipSites: TEST_FLOORS.staticSkipSites
    }),
    []
  )
})

test('the live corpus meets the floors (deleting or skipping tests goes red)', () => {
  const corpus = measureTestCorpus()
  assert.deepEqual(checkTestCorpus(corpus, TEST_FLOORS), [])
  assert.equal(corpus.names.length, corpus.files)
  assert.ok(corpus.files >= 190, `only ${corpus.files} test files under test/`)
  for (const name of corpus.names) {
    assert.match(name, /^test\/.+\.(?:cjs|mjs|js)$/u)
  }
})

test('the floor numbers are pinned: lowering one is a reviewable gate change', () => {
  assert.deepEqual(TEST_FLOORS, {
    tests: 2600,
    skipped: 15,
    files: 185,
    assertions: 12_000,
    staticSkipSites: 15
  })
  assert.ok(Object.isFrozen(TEST_FLOORS), 'TEST_FLOORS must stay frozen')
})

// ── per-file floors: one deleted/gutted regression suite is not "overall fine" ──

// Literal duplicate of `REQUIRED_TEST_FILES` in scripts/verify.mjs. The two
// copies are deliberate: a single-point edit that drops a file (or lowers its
// floor) from just one of them goes red here or in verify's corpus step, so
// removing a requirement is a visible, reviewable gate change; updating both is
// the only way through (w5a-testmut E1/E2/E3/E7/E8).
const PINNED_REQUIRED_TEST_FILES = {
  'test/0.6.0-security-static-gate.test.mjs': { tests: 5, assertions: 25 },
  'test/0.6.0-w4-origin-fence.test.mjs': { tests: 13, assertions: 63 },
  'test/0.6.0-w4-splitsec.test.mjs': { tests: 12, assertions: 81 },
  'test/0.6.0-w4-quick-signature.test.mjs': { tests: 5, assertions: 29 },
  'test/0.6.0-w4-prune-timer.test.mjs': { tests: 4, assertions: 31 },
  'test/0.6.0-w4-journal-race.test.mjs': { tests: 2, assertions: 8 },
  'test/0.6.0-w4-errors-pattern.test.mjs': { tests: 3, assertions: 17 },
  'test/0.6.0-w4-batchmv-adversarial.test.mjs': { tests: 7, assertions: 46 },
  'test/gate-classes-reverse.test.mjs': { tests: 11, assertions: 44 },
  'test/gate-client-chunk.test.mjs': { tests: 12, assertions: 66 },
  'test/gate-package-freshness.test.mjs': { tests: 1, assertions: 6 },
  'test/gate-package-size.test.mjs': { tests: 11, assertions: 45 },
  'test/gate-static-coverage.test.mjs': { tests: 11, assertions: 46 },
  'test/gate-test-floors.test.mjs': { tests: 20, assertions: 89 },
  'test/gate-tarball-budget.test.mjs': { tests: 8, assertions: 22 },
  'test/0.6.0-w5b-survivors.test.mjs': { tests: 3, assertions: 15 },
  'test/0.6.0-w5b-verify-gates.test.mjs': { tests: 5, assertions: 25 },
  // Wave 7 regression suites: literal copies of the entries in scripts/verify.mjs
  // (measured static counts, comments stripped, 2026-12-08).
  'test/0.6.0-w7a-build-atomic.test.mjs': { tests: 5, assertions: 21 },
  'test/0.6.0-w7a-carrier-dispose.test.mjs': { tests: 7, assertions: 61 },
  'test/0.6.0-w7a-errors-missing.test.mjs': { tests: 5, assertions: 17 },
  'test/0.6.0-w7a-exempt-sinks.test.mjs': { tests: 8, assertions: 31 },
  'test/0.6.0-w7a-fallback-modal-focus.test.mjs': { tests: 7, assertions: 37 },
  'test/0.6.0-w7a-files-parity.test.mjs': { tests: 8, assertions: 21 },
  'test/0.6.0-w7a-get-sideeffects.test.mjs': { tests: 6, assertions: 32 },
  'test/0.6.0-w7a-host-state.test.mjs': { tests: 12, assertions: 91 },
  'test/0.6.0-w7a-i18n-tab-retry.test.mjs': { tests: 7, assertions: 67 },
  'test/0.6.0-w7a-log-prefix.test.mjs': { tests: 6, assertions: 22 },
  'test/0.6.0-w7a-primitives-shape.test.mjs': { tests: 5, assertions: 27 },
  'test/0.6.0-w7a-split-log-redaction.test.mjs': { tests: 5, assertions: 27 },
  'test/0.6.0-w7a-terminal-visibility.test.mjs': { tests: 8, assertions: 74 },
  'test/0.6.0-w7a-ui-keyboard.test.mjs': { tests: 10, assertions: 39 },
  'test/0.6.0-w7a-ui-validation.test.mjs': { tests: 12, assertions: 98 },
  'test/0.6.0-w7c-files-reply-leak.test.mjs': { tests: 5, assertions: 37 },
  'test/0.6.0-w7c-language-follow.test.mjs': { tests: 18, assertions: 95 },
  'test/0.6.0-w7c-split-client-parity.test.mjs': { tests: 11, assertions: 81 },
  'test/0.6.0-w7c-store-batch.test.mjs': { tests: 10, assertions: 117 },
  'test/0.6.0-w7c-store-concurrency.test.mjs': { tests: 10, assertions: 73 },
  'test/0.6.0-w7c-store-gaps.test.mjs': { tests: 3, assertions: 44 },
  'test/0.6.0-w7c-terminal-redact.test.mjs': { tests: 7, assertions: 26 },
  'test/0.6.0-w7c-ui-datasync.test.mjs': { tests: 11, assertions: 61 },
  'test/0.6.0-w7c-ui-misc.test.mjs': { tests: 8, assertions: 85 },
  'test/0.6.0-w7c-ui-nav-focus.test.mjs': { tests: 10, assertions: 42 }
}

test('the required regression files are pinned: deleting or gutting one is a reviewable gate change', () => {
  assert.deepEqual(REQUIRED_TEST_FILES, PINNED_REQUIRED_TEST_FILES)
  assert.ok(Object.isFrozen(REQUIRED_TEST_FILES), 'REQUIRED_TEST_FILES must stay frozen')
  // The Wave 4 suites and every gate test must be in the table, not just some.
  for (const name of REQUIRED_GATE_TESTS) {
    assert.ok(`test/${name}` in REQUIRED_TEST_FILES, `gate test test/${name} must be a required file`)
  }
  for (const name of ['origin-fence', 'splitsec', 'quick-signature', 'prune-timer', 'journal-race', 'errors-pattern', 'batchmv-adversarial']) {
    assert.ok(`test/0.6.0-w4-${name}.test.mjs` in REQUIRED_TEST_FILES, `Wave 4 suite ${name} must be a required file`)
  }
  // Deleting any one of them from the table is exactly the edit this pin stops.
  for (const name of Object.keys(PINNED_REQUIRED_TEST_FILES)) {
    const without = { ...REQUIRED_TEST_FILES }
    delete without[name]
    assert.notDeepEqual(without, PINNED_REQUIRED_TEST_FILES, `dropping ${name} from the required list must be visible`)
  }
})

test('checkRequiredTestFiles turns a missing, gutted or commented-out file red', () => {
  const required = { 'test/required.test.mjs': { tests: 3, assertions: 8 } }
  const healthy = { perFile: { 'test/required.test.mjs': { tests: 3, assertions: 8 } } }
  assert.deepEqual(checkRequiredTestFiles(healthy, required), [])

  const missing = checkRequiredTestFiles({ perFile: {} }, required)
  assert.equal(missing.length, 1)
  assert.match(missing[0], /test\/required\.test\.mjs is missing/u)
  assert.match(missing[0], /required regression file/u)

  // A gutted file (one smoke test left) is two independent problems.
  const gutted = checkRequiredTestFiles({ perFile: { 'test/required.test.mjs': { tests: 1, assertions: 2 } } }, required)
  assert.equal(gutted.length, 2)
  assert.match(gutted[0], /has 1 test\(s\), below its pinned floor of 3/u)
  assert.match(gutted[1], /has 2 assertion\(s\), below its pinned floor of 8/u)

  // Commenting the assertions out counts as removing them (measureTestCorpus
  // strips comments first, so the numbers really drop).
  const commentedRoot = fixtureTestDir({
    'required.test.mjs': [
      "test('a', () => {})",
      "test('b', () => {})",
      "test('c', () => {})",
      "// assert.equal(1, 1)",
      '// assert.equal(2, 2)',
      ''
    ].join('\n')
  })
  const commented = measureTestCorpus({ root: commentedRoot })
  const problems = checkRequiredTestFiles(commented, required)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /has 3 test\(s\).*below its pinned floor of 8|has 0 assertion\(s\), below its pinned floor of 8/u)
  assert.match(problems[0], /below its pinned floor of 8/u)
})

test('the live corpus meets every required-file floor', () => {
  const corpus = measureTestCorpus()
  assert.deepEqual(checkRequiredTestFiles(corpus, REQUIRED_TEST_FILES), [])
  // The files really exist in the measured corpus, not just in the table.
  for (const name of Object.keys(REQUIRED_TEST_FILES)) {
    assert.ok(corpus.perFile[name], `${name} must exist and be measured`)
    assert.ok(corpus.perFile[name].assertions > 0, `${name} must keep at least one assertion`)
  }
})

// ── wiring: verify.mjs runs the corpus step, then the TAP-checked suite ────

test('verify.mjs enforces the corpus floors before the suite and the TAP floors after it', () => {
  const at = (needle) => {
    const index = VERIFY_SOURCE.indexOf(needle)
    assert.ok(index > 0, `scripts/verify.mjs is missing ${needle}`)
    return index
  }
  assert.ok(
    VERIFY_SOURCE.includes("['--test-reporter=tap', '--test', 'test/**/*.{cjs,mjs,js}']"),
    'the suite must pin the TAP reporter (Node 24 defaults to spec) with the glob right after --test'
  )
  assert.ok(VERIFY_SOURCE.includes('await runTestSuite()'), 'main() must run the TAP-checked suite step')
  assert.doesNotMatch(VERIFY_SOURCE, /run\('test: unit and regression suite'/u, 'the old exit-code-only suite step must stay gone')
  assert.ok(VERIFY_SOURCE.includes('measureTestCorpus()'), 'main() must measure the static corpus')
  assert.ok(VERIFY_SOURCE.includes('checkTestCorpus(corpus, TEST_FLOORS)'), 'main() must enforce the static floors')
  assert.ok(
    VERIFY_SOURCE.includes('checkRequiredTestFiles(corpus, REQUIRED_TEST_FILES)'),
    'main() must enforce the per-file floors too (one gutted suite stays under the aggregate floors)'
  )
  assert.ok(
    at('checkRequiredTestFiles(corpus, REQUIRED_TEST_FILES)') < at('await runTestSuite()'),
    'the per-file floors are static and must fail before the slow suite'
  )
  assert.ok(VERIFY_SOURCE.includes('parseTestSummary(tap)'), 'the suite step must parse its own TAP trailer')
  assert.ok(VERIFY_SOURCE.includes('checkTestSummary(summary, TEST_FLOORS)'), 'the suite step must enforce the TAP floors')
  assert.ok(at('measureTestCorpus()') < at('await runTestSuite()'), 'the cheap corpus floor must fail before the slow suite')
  assert.ok(at('await runTestSuite()') < at('npm pack --dry-run --json'), 'the suite stays the slow step before the tarball gates')
})

test('verify.mjs is importable without running the gates (the gate tests import its helpers)', () => {
  assert.ok(
    VERIFY_SOURCE.includes('if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)'),
    'the CLI entry point must stay behind a main guard'
  )
  assert.ok(VERIFY_SOURCE.includes('process.exitCode = error.code'), 'a failing gate must not truncate piped suite output')
})

// ── self-protection: the gate tests are covered and cannot disappear ──────

const REQUIRED_GATE_TESTS = [
  'gate-classes-reverse.test.mjs',
  'gate-client-chunk.test.mjs',
  'gate-package-freshness.test.mjs',
  'gate-package-size.test.mjs',
  'gate-static-coverage.test.mjs',
  'gate-test-floors.test.mjs',
  'gate-tarball-budget.test.mjs'
]

/** Repo-relative POSIX labels for absolute paths. */
function labels(files) {
  return files.map((file) => relative(repoRoot, file).split(sep).join('/'))
}

test('every gate test is parse-checked by scripts/check.mjs', () => {
  const gateFiles = labels(gateTestFiles())
  assert.ok(gateFiles.length >= REQUIRED_GATE_TESTS.length, `only ${gateFiles.length} gate test(s) discovered`)
  for (const name of REQUIRED_GATE_TESTS) {
    assert.ok(gateFiles.includes(`test/${name}`), `required gate test test/${name} is missing`)
  }
  const checked = labels(collectFiles())
  for (const name of gateFiles) {
    assert.ok(checked.includes(name), `${name} is not parsed by scripts/check.mjs (a broken gate test would only fail the slow suite)`)
  }
  // The scan stays scoped: only gate tests are added from test/, not all ~190 files.
  const extraTestFiles = checked.filter((file) => file.startsWith('test/') && !gateFiles.includes(file))
  assert.deepEqual(extraTestFiles, [], 'check.mjs should parse gate tests only, not the whole test/ corpus')
})

test('the gate scripts themselves stay in the syntax-check scan', () => {
  const checked = labels(collectFiles())
  for (const script of [
    'scripts/build-client.mjs',
    'scripts/check.mjs',
    'scripts/classes.mjs',
    'scripts/errors-doc.mjs',
    'scripts/verify.mjs',
    'scripts/verify-package-budgets.mjs'
  ]) {
    assert.ok(checked.includes(script), `${script} must be parsed by scripts/check.mjs`)
  }
  assert.ok(
    labels(gateTestFiles()).every((file) => /^test\/gate-[^/]+\.test\.mjs$/u.test(file)),
    'gateTestFiles() must only return test/gate-*.test.mjs'
  )
})
