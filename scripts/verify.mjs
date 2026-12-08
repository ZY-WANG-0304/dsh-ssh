// `npm run verify`: the checks CI runs, in one command.
//
// Ten gates, cheapest and most common regressions first (fail fast: the
// 55-second test suite no longer runs after a stale bundle or a syntax error):
//   1. every shipped module parses (`scripts/check.mjs`): root `lib/`, `bin/`,
//      `scripts/` and the split packages' host files, with the package client
//      parts header-checked there and their generated bundles byte-compared by
//      `test/gate-package-freshness.test.mjs`; the gate tests themselves
//      (`test/gate-*.test.mjs`) are parsed there too, so a broken gate test
//      fails the cheap syntax gate instead of the slow suite;
//   2. the two committed client artifacts (`lib/client.js` and its on-demand
//      terminal-vendor chunk `lib/client.xterm.js`, C7/F-02) are exactly what
//      `scripts/build-client.mjs` produces -- a stale artifact, a build that
//      stopped emitting the chunk, or a *failed* build (which can leave the
//      bundle rewritten while the chunk is stale, w5a-chunk F2 / buildstrip B2)
//      restores the committed pair and fails the run, so a part edit can never
//      ship without its generated entry and a broken build cannot dirty the
//      working tree; their size caps (spec appendix A#16 plus the W4 chunk
//      budget) are checked here too, because they are properties of those
//      artifacts;
//   3. the three split-package bundles (`packages/{files,terminal,client}/
//      client.js`) are rebuilt into a temp dir and byte-compared against the
//      committed artifacts, then checked against their own hard caps (audit
//      F-11): they ship separately and used to have no budget at all;
//   4. the error table in `docs/errors.md` matches the catalog;
//   5. every style class the client builds has a rule in the injected sheet, in
//      both directions (root client and split packages; see `scripts/classes.mjs`);
//   6. every `void` fire-and-forget call carries a rejection handler
//      (`scripts/check-fire-and-forget.mjs`): Node 15+ turns an unhandled
//      rejection into a fatal error, so a detached call site that can reject
//      must own a `.catch` instead of exiting the whole DSH process;
//   7. every timer/observer/listener has a disposer (`scripts/audit-timers.mjs`),
//      the mechanical form of the 0.5.x rule in AGENTS.md §11: "客户端新增
//      timer/observer/listener/retry 必须有 disposer；禁止裸 setInterval 无清理";
//   8. the test corpus keeps its floors (read from `test/`: file count, assertion
//      count counted with comments stripped, a cap on static skip sites and no
//      assertion-free test file), every required regression file (Wave 4's seven
//      dedicated suites plus each gate test, the two Wave 5B survivors and the 25
//      Wave 7 suites registered below) still exists with at least its
//      per-file test/assertion floor, the suite passes (`node --test
//      "test/**/*.{cjs,mjs,js}"`, scoped so the gitignored local-only `analysis/`
//      scratch dir can never fail the gate), and the suite's TAP summary is
//      checked against a test-count floor and a skip cap (audit fake-green):
//      turning a red test into a skip, deleting one required file, or gutting it
//      now fails the gate instead of quietly shrinking it;
//   9. the npm tarball contains no local state, analysis notes or client parts;
//  10. the tarball stays under the file-count / packed / unpacked size caps: the
//      package ships to every user, so a stray directory (vendor copies,
//      analysis notes, a screenshot set) must fail the gate instead of quietly
//      growing the download (pack-size-trend, audit F-07). The caps are generous
//      (see the constants); the point is to catch an order-of-magnitude jump, not
//      to freeze today's bytes. The caps are pinned by
//      `test/gate-tarball-budget.test.mjs`, so raising one is a visible budget
//      change rather than a one-line make-it-green edit.
//
// Split-package freshness and budgets live in `scripts/verify-package-budgets.mjs`
// so gate 3 runs before the slow suite (a stale split bundle used to surface only
// inside the test suite, minutes in: audit verify-failfast-order). The regression
// coverage for that gate is `test/gate-package-freshness.test.mjs` (byte compare)
// and `test/gate-package-size.test.mjs` (caps + red paths). The suite floor
// plumbing in this file is pinned by `test/gate-test-floors.test.mjs`.
//
// Kept dependency-free and cross-platform: Windows cannot `execFile` npm.cmd
// without a shell, so npm is invoked through a shell only there.
import { execSync, spawn, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as buildClientBundle } from './build-client.mjs'
import { parsePackManifest } from './verify-pack-manifest.mjs'
import { checkPackageBundles, checkPackageFreshness, checkTarballBudget, formatPackageBundles } from './verify-package-budgets.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Tarball budget. Measured at the Wave 5 closeout (0.6.0-next.6, 2026-12-08):
// 102 files / 1,153,583 B packed / 3,170,379 B unpacked. The caps leave room
// for a release's worth of docs and locale files while still failing on an
// accidental `vendor/` copy, screenshot dump or dependency tree. Raising a cap
// needs a deliberate budget change in review, never a "make verify green" edit:
// the literals below are pinned by `test/gate-tarball-budget.test.mjs`.
const PACK_FILE_LIMIT = 130
const PACK_PACKED_LIMIT = 1_310_720 // 1.25 MiB
const PACK_UNPACKED_LIMIT = 3_407_872 // 3.25 MiB

// Test-suite floors (audit fake-green). A green suite says "nothing failed"; it
// cannot say whether the suite still exists. Without these floors, turning a
// red test into `{ skip: true }`, gutting its assertions or deleting its file
// keeps `npm run verify` green. The floors were set on the wave-4 baseline
// (2026-12-08, HEAD 83de3d1: 2,635 tests, 192 test files, 13,106 `assert.`
// calls, 10 static skip sites) and are deliberately left unchanged at the Wave
// 5 closeout, which measures 2,798 tests (2,797 pass / 1 platform skip), 209
// test files, 13,985 `assert.` calls and the same 10 static skip sites
// (7 `t.skip(`, 3 `{ skip:`). The margins were deliberately small when the
// floors were set: the gate catches a suite that shrank, it does not freeze the
// exact numbers; Wave 5 growth has only widened them, and raising a floor to
// today's count would make routine test refactors red for no gain. Lowering a
// floor or raising a cap is a gate change that must be justified in review and
// reflected in `test/gate-test-floors.test.mjs` -- never a way to make a red
// suite green.
export const TEST_FLOORS = Object.freeze({
  tests: 2600, // set on the 2,635-test wave-4 baseline; Wave 5 measures 2,798
  skipped: 15, // baseline 1 platform skip: room for a few more platform-only skips
  files: 185, // set on the 192-file wave-4 baseline; Wave 5 measures 209
  assertions: 12_000, // set on the 13,106-assertion wave-4 baseline; Wave 5 measures 13,985
  // Baseline 10 outside the gate tests, which describe these shapes on purpose
  // and are covered by the runtime skip cap instead.
  staticSkipSites: 15
})

// Required regression files (audit w5a-testmut E1/E2/E3/E7/E8). The aggregate
// floors above only catch a suite that *shrank overall*: with 20 spare files and
// 1,600 spare assertions, deleting a whole Wave 4 regression file -- or gutting
// it into one empty test -- stayed green. Each entry below is the file's
// measured minimum: the file must exist and keep at least this many `test(`
// declarations and `assert.` calls (comments do not count). Wave 5B files I own
// are pinned at the exact measured count; four files another Wave 5B task was
// still extending when this table was written carry a one-test / ~10% assertion
// margin (documented here so a later edit does not mistake it for drift). New
// tests may raise a minimum; deleting/gutting a test file fails the cheap corpus
// step before the slow suite, and the same table is duplicated as a literal pin
// in `test/gate-test-floors.test.mjs`, so editing one copy alone goes red too.
//
// Wave 7 (2026-12-08, HEAD 406ae11) adds the 25 regression suites new in the
// wave-7 commit (`0.6.0-w7a-*` x15, `0.6.0-w7c-*` x10), each pinned at its
// measured static count: `test(` declarations at line start and `assert.` calls
// after comment stripping. They are registered here (and in the gate-test pin)
// because nothing else notices a W7 regression file being deleted or gutted.
export const REQUIRED_TEST_FILES = Object.freeze({
  'test/0.6.0-security-static-gate.test.mjs': Object.freeze({ tests: 5, assertions: 25 }),
  'test/0.6.0-w4-origin-fence.test.mjs': Object.freeze({ tests: 13, assertions: 63 }),
  'test/0.6.0-w4-splitsec.test.mjs': Object.freeze({ tests: 12, assertions: 81 }),
  'test/0.6.0-w4-quick-signature.test.mjs': Object.freeze({ tests: 5, assertions: 29 }),
  'test/0.6.0-w4-prune-timer.test.mjs': Object.freeze({ tests: 4, assertions: 31 }),
  'test/0.6.0-w4-journal-race.test.mjs': Object.freeze({ tests: 2, assertions: 8 }),
  'test/0.6.0-w4-errors-pattern.test.mjs': Object.freeze({ tests: 3, assertions: 17 }),
  'test/0.6.0-w4-batchmv-adversarial.test.mjs': Object.freeze({ tests: 7, assertions: 46 }),
  'test/gate-classes-reverse.test.mjs': Object.freeze({ tests: 11, assertions: 44 }),
  'test/gate-client-chunk.test.mjs': Object.freeze({ tests: 12, assertions: 66 }),
  'test/gate-package-freshness.test.mjs': Object.freeze({ tests: 1, assertions: 6 }),
  'test/gate-package-size.test.mjs': Object.freeze({ tests: 11, assertions: 45 }),
  'test/gate-static-coverage.test.mjs': Object.freeze({ tests: 11, assertions: 46 }),
  'test/gate-test-floors.test.mjs': Object.freeze({ tests: 20, assertions: 89 }),
  'test/gate-tarball-budget.test.mjs': Object.freeze({ tests: 8, assertions: 22 }),
  'test/0.6.0-w5b-survivors.test.mjs': Object.freeze({ tests: 3, assertions: 15 }),
  'test/0.6.0-w5b-verify-gates.test.mjs': Object.freeze({ tests: 5, assertions: 25 }),
  // Wave 7 regression suites (measured static counts, comments stripped; pinned
  // exactly, so the gate-test literal copy in test/gate-test-floors.test.mjs must
  // be updated in lockstep).
  'test/0.6.0-w7a-build-atomic.test.mjs': Object.freeze({ tests: 5, assertions: 21 }),
  'test/0.6.0-w7a-carrier-dispose.test.mjs': Object.freeze({ tests: 7, assertions: 61 }),
  'test/0.6.0-w7a-errors-missing.test.mjs': Object.freeze({ tests: 5, assertions: 17 }),
  'test/0.6.0-w7a-exempt-sinks.test.mjs': Object.freeze({ tests: 8, assertions: 31 }),
  'test/0.6.0-w7a-fallback-modal-focus.test.mjs': Object.freeze({ tests: 7, assertions: 37 }),
  'test/0.6.0-w7a-files-parity.test.mjs': Object.freeze({ tests: 8, assertions: 21 }),
  'test/0.6.0-w7a-get-sideeffects.test.mjs': Object.freeze({ tests: 6, assertions: 32 }),
  'test/0.6.0-w7a-host-state.test.mjs': Object.freeze({ tests: 12, assertions: 91 }),
  'test/0.6.0-w7a-i18n-tab-retry.test.mjs': Object.freeze({ tests: 7, assertions: 67 }),
  'test/0.6.0-w7a-log-prefix.test.mjs': Object.freeze({ tests: 6, assertions: 22 }),
  'test/0.6.0-w7a-primitives-shape.test.mjs': Object.freeze({ tests: 5, assertions: 27 }),
  'test/0.6.0-w7a-split-log-redaction.test.mjs': Object.freeze({ tests: 5, assertions: 27 }),
  'test/0.6.0-w7a-terminal-visibility.test.mjs': Object.freeze({ tests: 8, assertions: 74 }),
  'test/0.6.0-w7a-ui-keyboard.test.mjs': Object.freeze({ tests: 10, assertions: 39 }),
  'test/0.6.0-w7a-ui-validation.test.mjs': Object.freeze({ tests: 12, assertions: 98 }),
  'test/0.6.0-w7c-files-reply-leak.test.mjs': Object.freeze({ tests: 5, assertions: 37 }),
  'test/0.6.0-w7c-language-follow.test.mjs': Object.freeze({ tests: 18, assertions: 95 }),
  'test/0.6.0-w7c-split-client-parity.test.mjs': Object.freeze({ tests: 11, assertions: 81 }),
  'test/0.6.0-w7c-store-batch.test.mjs': Object.freeze({ tests: 10, assertions: 117 }),
  'test/0.6.0-w7c-store-concurrency.test.mjs': Object.freeze({ tests: 10, assertions: 73 }),
  'test/0.6.0-w7c-store-gaps.test.mjs': Object.freeze({ tests: 3, assertions: 44 }),
  'test/0.6.0-w7c-terminal-redact.test.mjs': Object.freeze({ tests: 7, assertions: 26 }),
  'test/0.6.0-w7c-ui-datasync.test.mjs': Object.freeze({ tests: 11, assertions: 61 }),
  'test/0.6.0-w7c-ui-misc.test.mjs': Object.freeze({ tests: 8, assertions: 85 }),
  'test/0.6.0-w7c-ui-nav-focus.test.mjs': Object.freeze({ tests: 10, assertions: 42 })
})

// Client-artifact caps in bytes (spec appendix A#16 and the C7/F-02 chunk split).
//
// Root-approved 0.6.0-W4 budget change (2026-12-08): once the ~290 KB terminal
// vendor moved out of the first-screen bundle into an on-demand chunk, the
// bundle cap was tightened from 1,258,291 B to 1,000,000 B and the chunk got
// its own 320,000 B cap. The tightening is the point of the change: the old cap
// would hide a bundle that silently regrew the vendor bytes. Measured at the
// Wave 5 closeout (2026-12-08): bundle 843,773 B (156,227 B / 15.6% headroom),
// chunk 292,328 B (27,672 B / 8.6% headroom); when the W4 caps were set the
// same pair measured 843,375 B / 156,625 B (15.7%) and 292,054 B / 27,946 B
// (8.7%). These are reviewed budgets -- raising either number is a budget
// change in review, never a "make verify green" edit -- and both literals are
// pinned by `test/gate-client-chunk.test.mjs`. The aggregate `packages/client`
// copy still inlines the vendor eagerly and keeps its own separate cap (see
// `scripts/verify-package-budgets.mjs`).
export const BUNDLE_LIMIT = 1_000_000 // ~976.6 KiB; measured 843,773 B -> 156,227 B headroom (15.6%)
export const CHUNK_LIMIT = 320_000 // 312.5 KiB; measured 292,328 B -> 27,672 B headroom (8.6%)

/** Thrown by a failing gate; the CLI wrapper turns it into `process.exitCode` so pipes flush. */
class VerifyAbort extends Error {
  constructor(code) {
    super(`verify aborted (exit ${code})`)
    this.name = 'VerifyAbort'
    this.code = code
  }
}

/**
 * Parses the TAP trailer `node --test` writes (`# tests 2798`, `# pass 2797`,
 * `# skipped 1`, ...). Returns null when the trailer is missing, so the caller
 * fails loudly instead of reading "no tests" as a pass.
 * @param {string} tap
 * @returns {{ tests: number, pass: number, fail: number, skipped: number, cancelled: number, todo: number } | null}
 */
export function parseTestSummary(tap) {
  if (typeof tap !== 'string' || tap.length === 0) return null
  const read = (field) => {
    const matches = [...tap.matchAll(new RegExp(`^# ${field} (\\d+)\\r?$`, 'gmu'))]
    return matches.length > 0 ? Number(matches[matches.length - 1][1]) : null
  }
  const summary = {}
  for (const field of ['tests', 'pass', 'fail', 'skipped']) {
    summary[field] = read(field)
    if (summary[field] === null) return null
  }
  // TAP reports these two as well, but a missing zero is harmless: a missing
  // non-zero count is caught by the consistency check in checkTestSummary.
  summary.cancelled = read('cancelled') ?? 0
  summary.todo = read('todo') ?? 0
  return summary
}

/**
 * Checks a parsed TAP summary against the floors: the suite must have run at
 * least TEST_FLOORS.tests tests and skipped at most TEST_FLOORS.skipped.
 * @param {ReturnType<typeof parseTestSummary>} summary
 * @param {typeof TEST_FLOORS} floors
 * @returns {string[]} human-readable problems, empty when trustworthy
 */
export function checkTestSummary(summary, floors = TEST_FLOORS) {
  if (!summary) {
    return [
      'could not parse the TAP summary from `node --test` (the suite did not report its counts). ' +
        'Keep the TAP reporter pinned in runTestSuite() and update parseTestSummary() if Node changes its output.'
    ]
  }
  const problems = []
  const accounted = summary.pass + summary.fail + summary.cancelled + summary.skipped + summary.todo
  if (accounted !== summary.tests) {
    problems.push(
      `the TAP summary is inconsistent: ${summary.tests} test(s) but ${accounted} pass/fail/cancel/skip/todo result(s); refusing to trust the counts`
    )
  }
  if (summary.fail > 0) {
    problems.push(`${summary.fail} test(s) failed although node --test exited 0`)
  }
  if (summary.tests < floors.tests) {
    problems.push(
      `the suite ran ${summary.tests} test(s), below the ${floors.tests} test floor: tests were deleted or filtered out. ` +
        'Restore them and fix the failures instead of shrinking the gate.'
    )
  }
  if (summary.skipped > floors.skipped) {
    problems.push(
      `${summary.skipped} test(s) were skipped, over the ${floors.skipped} skip cap: fix the skipped tests, ` +
        'or make the budget change explicit in review.'
    )
  }
  return problems
}

function countMatches(text, pattern) {
  return (text.match(pattern) || []).length
}

/**
 * Removes comments from a test module so the corpus counts evidence in code,
 * not prose. Commenting out every `assert.` line used to leave the assertion
 * count unchanged (`\bassert\.` matched the comment text too), so gutting a
 * test through its own comments kept the floor green (w5a-testmut E4).
 *
 * Conservative by design: whole-line `//` and `/* ... *\/` comments are dropped,
 * a trailing `//` is cut only when it starts outside a string, and a line whose
 * quote/template is still open at end of line is kept verbatim. Miscounting a
 * comment as code would only weaken the floor by one assertion; removing code
 * would be worse, so the fallback is always "keep the line".
 */
function stripTestComments(text) {
  const kept = []
  let inBlock = false
  for (const raw of text.split('\n')) {
    const trimmed = raw.trim()
    if (inBlock) {
      const close = trimmed.indexOf('*/')
      if (close >= 0) {
        inBlock = false
        const rest = trimmed.slice(close + 2).trim()
        if (rest) kept.push(rest)
      }
      continue
    }
    if (trimmed.startsWith('/*')) {
      const close = trimmed.indexOf('*/', 2)
      if (close < 0) {
        inBlock = true
        continue
      }
      const rest = trimmed.slice(close + 2).trim()
      if (rest) kept.push(rest)
      continue
    }
    if (trimmed.startsWith('//')) continue
    let cut = -1
    let quote = ''
    for (let index = 0; index < raw.length; index += 1) {
      const char = raw[index]
      if (quote) {
        if (char === '\\') index += 1
        else if (char === quote) quote = ''
        continue
      }
      if (char === "'" || char === '"' || char === '`') quote = char
      else if (char === '/' && raw[index + 1] === '/') {
        cut = index
        break
      }
    }
    if (quote) {
      kept.push(raw)
      continue
    }
    kept.push(cut >= 0 ? raw.slice(0, cut) : raw)
  }
  return kept.join('\n')
}

/**
 * Static floor data for the test corpus: every `.cjs`/`.mjs`/`.js` under
 * `test/` (the same set the suite glob runs), per-file `test(`/`assert.` counts
 * (comments stripped) for the required-file floor, and the number of static
 * skip sites (`t.skip(`, `test.skip(`, `describe.skip(`, `it.skip(`, `{ skip:`),
 * outside the gate tests that fixture these shapes. A cheap read of `test/`, no
 * test re-run.
 * @param {{ root?: string }} [options]
 */
export function measureTestCorpus({ root: scanRoot = root } = {}) {
  const testDir = path.join(scanRoot, 'test')
  const names = []
  const walk = (dir, prefix) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel)
      else if (entry.isFile() && /\.(?:cjs|mjs|js)$/u.test(entry.name)) names.push(rel)
    }
  }
  walk(testDir, '')
  let assertions = 0
  let staticSkipSites = 0
  const perFile = {}
  for (const name of names) {
    const source = readFileSync(path.join(testDir, name), 'utf8')
    const code = stripTestComments(source)
    const fileAssertions = countMatches(code, /\bassert\./gu)
    assertions += fileAssertions
    const relative = `test/${name}`
    perFile[relative] = {
      tests: countMatches(code, /^\s*test\s*\(/gmu),
      assertions: fileAssertions
    }
    // `test/gate-*.test.mjs` describes and fixtures these exact shapes on
    // purpose (that is how the counting is tested at all), so counting their
    // own text would double-count. A gate test that really skips still trips
    // the runtime skip cap in checkTestSummary().
    if (!/^gate-[^/]+\.test\.mjs$/u.test(path.basename(name))) {
      staticSkipSites += countMatches(code, /\bt\.skip\(|\b(?:test|describe|it)\.skip\(|\{\s*skip:/gu)
    }
  }
  // A test file with zero assertions proves nothing; it is the "gutted into a
  // green file" shape (w5a-testmut E3) the file/assertion floors cannot see
  // because the file still counts.
  const emptyFiles = Object.entries(perFile)
    .filter(([, stats]) => stats.assertions === 0)
    .map(([name]) => name)
  return {
    files: names.length,
    assertions,
    staticSkipSites,
    emptyFiles,
    perFile,
    names: names.map((name) => `test/${name}`)
  }
}

/**
 * @param {ReturnType<typeof measureTestCorpus>} corpus
 * @param {typeof TEST_FLOORS} floors
 * @returns {string[]} human-readable problems, empty when the corpus is intact
 */
export function checkTestCorpus(corpus, floors = TEST_FLOORS) {
  const problems = []
  if (corpus.files < floors.files) {
    problems.push(
      `test/ has ${corpus.files} test file(s), below the ${floors.files} file floor: test files were deleted. ` +
        'Restore them and fix the failures instead of shrinking the corpus.'
    )
  }
  if (corpus.assertions < floors.assertions) {
    problems.push(
      `the test corpus has ${corpus.assertions} assertion(s), below the ${floors.assertions} assertion floor: ` +
        'assertions were removed. A red test must be fixed, not gutted into a green one.'
    )
  }
  const emptyFiles = corpus.emptyFiles || []
  if (emptyFiles.length > 0) {
    const listed = emptyFiles.slice(0, 8).join(', ') + (emptyFiles.length > 8 ? ', …' : '')
    problems.push(
      `${emptyFiles.length} test file(s) contain no assertion at all (${listed}): a file with zero ` +
        '`assert.` calls proves nothing. Give it assertions or delete it in the same change as the code it covered.'
    )
  }
  if (corpus.staticSkipSites > floors.staticSkipSites) {
    problems.push(
      `${corpus.staticSkipSites} static skip site(s) (t.skip / test.skip / { skip: ... }), over the ${floors.staticSkipSites} cap: ` +
        'fix the tests instead of skipping them.'
    )
  }
  return problems
}

/**
 * Per-file floors for the required regression files: existence, a minimum test
 * count and a minimum assertion count (both measured, comments stripped). This
 * is the layer the aggregate floors miss: with 20 spare files, deleting one
 * suite whole stayed green (w5a-testmut E1/E2).
 * @param {ReturnType<typeof measureTestCorpus>} corpus
 * @param {typeof REQUIRED_TEST_FILES} required
 * @returns {string[]}
 */
export function checkRequiredTestFiles(corpus, required = REQUIRED_TEST_FILES) {
  const problems = []
  const perFile = corpus?.perFile || {}
  for (const [name, floor] of Object.entries(required)) {
    const stats = perFile[name]
    if (!stats) {
      problems.push(
        `${name} is missing: it is a required regression file. Restore it (and its cases) instead of ` +
          'deleting it; removing a requirement is a reviewed gate change in scripts/verify.mjs.'
      )
      continue
    }
    if (stats.tests < floor.tests) {
      problems.push(
        `${name} has ${stats.tests} test(s), below its pinned floor of ${floor.tests}: the file was gutted ` +
          'or its cases were commented out. Fix the failures instead of shrinking the regression file.'
      )
    }
    if (stats.assertions < floor.assertions) {
      problems.push(
        `${name} has ${stats.assertions} assertion(s), below its pinned floor of ${floor.assertions}: ` +
          'assertions were removed or commented out. A red test must be fixed, not gutted.'
      )
    }
  }
  return problems
}

/**
 * Runs the unit/regression suite through the TAP reporter, tees its output to
 * the console (so a failure is readable) and enforces the suite floors from the
 * TAP trailer. Never re-runs the suite: the same process output proves the run.
 */
export async function runTestSuite() {
  const label = 'test: unit and regression suite'
  process.stdout.write(`\n${label}\n`)
  // The reporter is pinned: Node 24 defaults to `spec` even when piped, and the
  // floor gate needs the machine-readable TAP trailer. The flag must come before
  // the `--test` glob (a flag after a positional is not parsed by Node), and the
  // quoted `'--test', 'test/...` pair is pinned by test/0.5.0-release-ci.test.mjs
  // to keep the glob scoped under test/ (never a bare `node --test`). The glob is
  // anchored under `test/` on purpose: Node 24 resolves a directory argument as
  // a module path and dies, and a bare `node --test` would drag the gitignored
  // local-only `analysis/` scratch dir into discovery.
  const args = ['--test-reporter=tap', '--test', 'test/**/*.{cjs,mjs,js}']
  const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  let tap = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    tap += chunk
    process.stdout.write(chunk)
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => process.stderr.write(chunk))
  const exit = await new Promise((resolve) => child.on('close', (status, signal) => resolve({ status, signal })))
  if (exit.signal) {
    console.error(`verify: ${label} was killed by ${exit.signal}`)
    throw new VerifyAbort(1)
  }
  if (exit.status !== 0) {
    console.error(`verify: ${label} failed (exit ${exit.status})`)
    throw new VerifyAbort(exit.status || 1)
  }
  const summary = parseTestSummary(tap)
  const floorProblems = checkTestSummary(summary, TEST_FLOORS)
  if (floorProblems.length > 0) {
    fail(`${label} passed, but its TAP summary is not trustworthy:\n  ${floorProblems.join('\n  ')}`)
  }
  console.log(
    `test suite: ${summary.tests} test(s) (floor ${TEST_FLOORS.tests}), ${summary.pass} passed, ` +
      `${summary.skipped} skipped (cap ${TEST_FLOORS.skipped}), ${summary.todo} todo`
  )
}

function run(label, command, args, options = {}) {
  process.stdout.write(`\n${label}\n`)
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    console.error(`verify: ${label} failed (exit ${result.status})`)
    throw new VerifyAbort(result.status || 1)
  }
}

function fail(message) {
  console.error(`verify: ${message}`)
  throw new VerifyAbort(1)
}

/** Byte equality for a client artifact (strings from readFileSync, Buffers in tests). */
function sameArtifactBytes(left, right) {
  const a = Buffer.isBuffer(left) ? left : Buffer.from(String(left), 'utf8')
  const b = Buffer.isBuffer(right) ? right : Buffer.from(String(right), 'utf8')
  return a.length === b.length && a.equals(b)
}

/** Reads a committed client artifact as bytes, failing with the rebuild command when it is missing. */
function readCommittedArtifact(file, label) {
  try {
    return readFileSync(file)
  } catch {
    fail(`${label} is missing: it is a committed build artifact. Run \`npm run build:client\` and commit the generated file.`)
  }
}

/** Reads a file, or null when it is missing (a failed build may leave it unwritten). */
function readArtifactBytes(file) {
  try {
    return readFileSync(file)
  } catch {
    return null
  }
}

/**
 * Restores the committed bytes of both client artifacts. The client build
 * writes `lib/client.js` BEFORE it renders/validates the on-demand chunk
 * (w5a-chunk F2 / w5a-buildstrip B2), so a build that fails on the chunk leaves
 * the working tree with a new bundle and a stale (or missing) chunk. The gate
 * promises not to dirty the tree, so every failure path restores first.
 *
 * @param {{ bundlePath: string, chunkPath: string, committed: { bundle: Buffer|string, chunk?: Buffer|string|null } }} artifacts
 */
export function restoreClientArtifacts({ bundlePath, chunkPath, committed }) {
  const currentBundle = readArtifactBytes(bundlePath)
  if (currentBundle === null || !sameArtifactBytes(currentBundle, committed.bundle)) {
    writeFileSync(bundlePath, committed.bundle)
  }
  if (committed.chunk === null || committed.chunk === undefined) return
  const currentChunk = readArtifactBytes(chunkPath)
  if (currentChunk === null || !sameArtifactBytes(currentChunk, committed.chunk)) {
    writeFileSync(chunkPath, committed.chunk)
  }
}

/**
 * Runs the client build in-process and restores the committed artifacts when it
 * throws. In-process so the return value exposes which artifacts the build
 * actually emitted (see `rebuiltClientChunk`). `build` is injectable so the
 * gate test can drive the failure path with a fixture instead of a real build.
 *
 * @param {{
 *   bundlePath: string,
 *   chunkPath: string,
 *   committed: { bundle: Buffer|string, chunk?: Buffer|string|null },
 *   build?: () => { chunks?: { output?: string }[] }
 * }} options
 */
export function rebuildClientArtifacts({ bundlePath, chunkPath, committed, build = buildClientBundle }) {
  try {
    return build()
  } catch (error) {
    restoreClientArtifacts({ bundlePath, chunkPath, committed })
    throw error
  }
}

/**
 * The rebuilt chunk bytes, or `null` when the build stopped emitting the chunk.
 * `checkClientArtifactFreshness()` treats `rebuilt.chunk === null` as "the build
 * did not regenerate it"; reading the file off disk unconditionally could only
 * compare the old committed chunk with itself, so that red path existed only in
 * unit tests and never in the CLI (w5a-chunk F4). The build's return value is
 * the source of truth for emission; the bytes still come from the written file.
 *
 * @param {{ chunks?: { output?: string }[] } | null | undefined} built
 * @param {string} chunkPath
 * @returns {Buffer | null}
 */
export function rebuiltClientChunk(built, chunkPath) {
  const target = path.resolve(chunkPath)
  const emitted = Array.isArray(built?.chunks)
    && built.chunks.some((artifact) => artifact && artifact.output && path.resolve(artifact.output) === target)
  return emitted ? readFileSync(chunkPath) : null
}

/**
 * Freshness predicate for the two committed client artifacts: the first-screen
 * bundle and the on-demand terminal-vendor chunk. Both are generated by
 * `scripts/build-client.mjs`, so both must equal the bytes a fresh build
 * produces. Before the C7/F-02 chunk split only the bundle was compared, so a
 * hand-edited or forgotten chunk passed verify silently and could ship
 * mismatched against a fresh bundle.
 *
 * `null`/`undefined` for a chunk means "not there": a missing committed chunk
 * and a build that stopped emitting one are different failures with different
 * fixes, so they get different messages.
 *
 * @param {{
 *   committed: { bundle: string | Buffer, chunk?: string | Buffer | null },
 *   rebuilt: { bundle: string | Buffer, chunk?: string | Buffer | null }
 * }} artifacts
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function checkClientArtifactFreshness({ committed, rebuilt }) {
  const problems = []
  if (!sameArtifactBytes(committed.bundle, rebuilt.bundle)) {
    problems.push('lib/client.js was stale (the build changed it). Run `npm run build:client` and commit the bundle.')
  }
  if (committed.chunk === null || committed.chunk === undefined) {
    problems.push(
      'lib/client.xterm.js is missing: the on-demand terminal chunk is a committed build artifact. ' +
        'Run `npm run build:client` and commit the chunk.'
    )
  } else if (rebuilt.chunk === null || rebuilt.chunk === undefined) {
    problems.push(
      'the build did not regenerate lib/client.xterm.js: `scripts/build-client.mjs` must emit the chunk ' +
        'from the `// @vendor-chunk:` marker in lib/client/05-vendor-xterm.js.'
    )
  } else if (!sameArtifactBytes(committed.chunk, rebuilt.chunk)) {
    problems.push('lib/client.xterm.js was stale (the build changed it). Run `npm run build:client` and commit the chunk.')
  }
  return { ok: problems.length === 0, problems }
}

/**
 * Size-cap predicate for the two client artifacts. Caps are inclusive ceilings;
 * one byte over fails with the measured bytes and the cap, so a review sees how
 * far over it is. `limits` is injectable so the gate test can prove the red path
 * without writing 320 KB fixtures.
 *
 * @param {{ bundleBytes: number, chunkBytes: number }} measured
 * @param {{ bundle?: number, chunk?: number }} [limits]
 * @returns {{
 *   ok: boolean,
 *   problems: string[],
 *   results: { artifact: string, bytes: number, limit: number, headroom: number }[]
 * }}
 */
export function checkClientArtifactSizes(measured, limits = { bundle: BUNDLE_LIMIT, chunk: CHUNK_LIMIT }) {
  const problems = []
  const results = []
  const entries = [
    { artifact: 'lib/client.js', bytes: measured.bundleBytes, limit: limits.bundle },
    { artifact: 'lib/client.xterm.js', bytes: measured.chunkBytes, limit: limits.chunk }
  ]
  for (const entry of entries) {
    if (typeof entry.limit !== 'number') throw new Error(`checkClientArtifactSizes: no size cap for ${entry.artifact}`)
    if (!Number.isInteger(entry.bytes) || entry.bytes < 0) {
      problems.push(`${entry.artifact}: measured size is not a byte count (${entry.bytes})`)
      continue
    }
    results.push({ ...entry, headroom: entry.limit - entry.bytes })
    if (entry.bytes > entry.limit) {
      problems.push(`${entry.artifact} is ${entry.bytes} B, over the ${entry.limit} B cap by ${entry.bytes - entry.limit} B`)
    }
  }
  return { ok: problems.length === 0, problems, results }
}

export async function main() {
  run('check: parsing every shipped module', process.execPath, ['scripts/check.mjs'])

  // Client artifacts freshness first: it is the cheapest gate that catches the
  // most common client mistake (edited a part, forgot `npm run build:client`),
  // and the test suite that used to run first takes about a minute in a warm
  // tree (~55 s measured; slower under concurrent load) and would mask it. The
  // build regenerates the bundle and the on-demand terminal chunk in place;
  // either one coming out different proves the committed artifact was stale,
  // so both are restored before the run fails. The build itself writes the
  // bundle before it validates the chunk, so a *failed* build is rolled back
  // too: the gate must never leave a half-updated pair in the working tree.
  const bundlePath = path.join(root, 'lib', 'client.js')
  const chunkPath = path.join(root, 'lib', 'client.xterm.js')
  const committedBundle = readCommittedArtifact(bundlePath, 'lib/client.js')
  const committedChunk = readCommittedArtifact(chunkPath, 'lib/client.xterm.js')
  process.stdout.write('\nbuild: regenerating the client bundle and its on-demand chunk\n')
  let built
  try {
    built = rebuildClientArtifacts({
      bundlePath,
      chunkPath,
      committed: { bundle: committedBundle, chunk: committedChunk }
    })
  } catch (error) {
    fail(
      `the client build failed (${error?.message || error}). The committed client artifacts were restored; ` +
        'fix the build error and run `npm run build:client` to rebuild them.'
    )
  }
  const rebuiltBundle = readFileSync(bundlePath)
  const rebuiltChunk = rebuiltClientChunk(built, chunkPath)
  const freshness = checkClientArtifactFreshness({
    committed: { bundle: committedBundle, chunk: committedChunk },
    rebuilt: { bundle: rebuiltBundle, chunk: rebuiltChunk }
  })
  if (!freshness.ok) {
    // Restore the committed bytes so the working tree is untouched by the gate.
    restoreClientArtifacts({ bundlePath, chunkPath, committed: { bundle: committedBundle, chunk: committedChunk } })
    fail(freshness.problems.join('\n  '))
  }
  console.log('client artifacts: up to date (lib/client.js, lib/client.xterm.js)')

  // Hard size gates (spec appendix A#16 plus the C7/F-02 chunk budget). Both
  // artifacts ship in the tarball: the bundle is loaded by every DSH window, the
  // chunk on the first terminal open. The caps belong to those artifacts, so
  // they are checked here, before the split-package artifact gates below.
  const sizes = checkClientArtifactSizes({
    bundleBytes: rebuiltBundle.length,
    chunkBytes: rebuiltChunk.length
  })
  if (!sizes.ok) fail(sizes.problems.join('\n  '))
  for (const entry of sizes.results) {
    console.log(`${entry.artifact}: ${entry.bytes} B (cap ${entry.limit} B, headroom ${entry.headroom} B)`)
  }

  // Split-package artifacts (audit F-11 + package-artifact-freshness). These ship
  // as their own DSH client modules, so each one needs the same two properties the
  // aggregate bundle gets above: generated from the committed sources, and under a
  // budget. Both run before the slow suite so a forgotten package rebuild fails
  // with the exact command to run instead of minutes into `npm test`.
  const packageFreshness = checkPackageFreshness({ root })
  if (!packageFreshness.ok) fail(packageFreshness.problems.join('\n'))
  console.log(
    `package bundles: up to date (${packageFreshness.results.map((entry) => `${entry.package} ${entry.bytes} B`).join(', ')})`
  )
  const packageBundles = checkPackageBundles({ root })
  if (!packageBundles.ok) fail(packageBundles.problems.join('\n'))
  console.log(`package bundles: ${formatPackageBundles(packageBundles.results)}`)

  run('docs: the error table matches lib/errors.js', process.execPath, ['scripts/errors-doc.mjs', '--check'])
  run('styles: every class the client builds has a rule', process.execPath, ['scripts/classes.mjs'])
  // Static audit, like the timer gate below: an unhandled rejection is a fatal
  // error on Node 15+, so a bare `void f()` that can reject would take the whole
  // DSH host process down. Run before the expensive test suite.
  run('fire-and-forget: every detached call handles its rejection', process.execPath, ['scripts/check-fire-and-forget.mjs'])
  // Static audit rather than a test run: it must hold even when the suite is
  // filtered, and its output names every offending file:line so a failure is
  // actionable. Skips generated bundles and scans the parts.
  run('timers: every timer/observer/listener has a disposer', process.execPath, ['scripts/audit-timers.mjs'])

  // Corpus floors (audit fake-green): a cheap static read of `test/` so a
  // shrunken corpus fails before the slow suite, and so file/assertion/skip
  // counts are checked without re-running anything. The required-file floors
  // are the per-file layer: one deleted/gutted regression suite stays under the
  // aggregate numbers, so the named files are pinned independently. The runtime
  // floors are checked in runTestSuite() from that same run's TAP trailer.
  const corpus = measureTestCorpus()
  const corpusProblems = [...checkTestCorpus(corpus, TEST_FLOORS), ...checkRequiredTestFiles(corpus, REQUIRED_TEST_FILES)]
  if (corpusProblems.length > 0) fail(corpusProblems.join('\n'))
  console.log(
    `test corpus: ${corpus.files} file(s) (floor ${TEST_FLOORS.files}), ${corpus.assertions} assertion(s) ` +
      `(floor ${TEST_FLOORS.assertions}), ${corpus.staticSkipSites} static skip site(s) (cap ${TEST_FLOORS.staticSkipSites}), ` +
      `${Object.keys(REQUIRED_TEST_FILES).length} required file(s) at their per-file floors`
  )

  await runTestSuite()

  // A tarball must never carry machine state or the reverse-engineering notes
  // that `.gitignore` keeps out of the repository.
  const packed = execSync('npm pack --dry-run --json', {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit']
  })
  const packageName = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).name
  const manifest = parsePackManifest(packed, packageName)
  const forbidden = [
    /(^|\/)analysis\//u,
    /(^|\/)lib\/client\//u,
    /(^|\/)state\.json/u,
    /(^|\/)known_hosts\.json/u,
    /(^|\/)bridge\.json/u,
    /\.credentials/u,
    /(^|\/)\.git\//u
  ]
  const leaked = (manifest.files || []).map((file) => file.path).filter((file) => forbidden.some((rule) => rule.test(file)))
  if (leaked.length) fail(`the npm tarball would include local-only files:\n  ${leaked.join('\n  ')}`)

  // Size trend (pack-size-trend, audit F-07): always print the actual numbers so
  // a review sees the delta, and fail only on a budget-breaking jump. The caps
  // stay as literal constants here so test/gate-tarball-budget.test.mjs can pin
  // them; checkTarballBudget() is the shared predicate its red paths drive.
  for (const field of ['size', 'unpackedSize']) {
    if (typeof manifest[field] !== 'number') fail(`npm pack did not report ${field}; cannot enforce the tarball budget`)
  }
  const fileCount = manifest.files.length
  const packedBytes = manifest.size
  const unpackedBytes = manifest.unpackedSize
  console.log(
    `package: ${fileCount} file(s) (cap ${PACK_FILE_LIMIT}), packed ${packedBytes} B (cap ${PACK_PACKED_LIMIT} B), ` +
      `unpacked ${unpackedBytes} B (cap ${PACK_UNPACKED_LIMIT} B)`
  )
  const sizeProblems = checkTarballBudget(
    { fileCount, packedBytes, unpackedBytes },
    { fileLimit: PACK_FILE_LIMIT, packedLimit: PACK_PACKED_LIMIT, unpackedLimit: PACK_UNPACKED_LIMIT }
  )
  if (sizeProblems.length > 0) fail(`the npm tarball grew past its budget: ${sizeProblems.join('; ')}`)

  console.log('\nverify: all gates passed')
}

// Only run the gates when executed as a script: the gate tests import the floor
// helpers above (and `analysis/` one-off runs import runTestSuite()) without
// triggering a full verify recursion.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    if (!(error instanceof VerifyAbort)) throw error
    // Set the code instead of calling process.exit(): the suite output is piped
    // through this process, and process.exit() can truncate buffered stdout.
    process.exitCode = error.code
  }
}
