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
  checkTestCorpus,
  checkTestSummary,
  measureTestCorpus,
  parseTestSummary,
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
      "test('a', () => { assert.equal(1, 1) })",
      "test('b', { skip: true }, () => {})",
      "test.skip('c', () => {})",
      "describe.skip('d', () => {})",
      "const helper = () => t.skip('e')",
      ''
    ].join('\n'),
    'nested/b.test.mjs': 'assert.ok(true)\nassert.deepEqual([], [])\n',
    'c.test.cjs': "'use strict'\n",
    'notes.txt': 'not a test module'
  })
  const corpus = measureTestCorpus({ root })
  assert.equal(corpus.files, 3)
  assert.equal(corpus.assertions, 3)
  // one `{ skip: true }` + test.skip + describe.skip + t.skip
  assert.equal(corpus.staticSkipSites, 4)
  assert.deepEqual(corpus.names, ['test/a.test.mjs', 'test/c.test.cjs', 'test/nested/b.test.mjs'])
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
