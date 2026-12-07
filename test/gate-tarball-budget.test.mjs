// `node --test test/gate-tarball-budget.test.mjs`
//
// 0.6.0 verify fake-green hardening (w3-tests audit §8 item 2): the tarball
// file-count / packed / unpacked caps used to be checked for *existence* only.
// Raising one to let a grown tarball pass took a single edit in
// `scripts/verify.mjs` and every test stayed green. The caps are now pinned
// literals here, and the predicate that turns measurements into failures lives
// in `scripts/verify-package-budgets.mjs` so its red paths can be driven with
// fixtures:
//   1. the three literals in scripts/verify.mjs must equal the pinned values;
//      changing one without updating this file fails the suite (and the fixture
//      test below proves the pin can go red, so it is not a one-way assertion);
//   2. the predicate passes exactly at the cap (caps are inclusive ceilings) and
//      fails one byte/file over, with the message verify.mjs prints;
//   3. verify.mjs must keep applying the predicate to all three measured fields
//      and fail with "grew past its budget".
// The pinned values are the reviewed budget, not today's measurement: raising
// one is a deliberate budget change in review (docs/release), never a
// "make verify green" edit.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkTarballBudget } from '../scripts/verify-package-budgets.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const VERIFY = join(ROOT, 'scripts', 'verify.mjs')
const VERIFY_SOURCE = readFileSync(VERIFY, 'utf8')

// The reviewed tarball budget. Measured on 0.6.0-next.6: 101 files /
// 1,115,671 B packed / 3,063,440 B unpacked; the caps leave release headroom
// while still failing on an accidental vendor copy, screenshot dump or
// dependency tree.
const PINNED_LIMITS = Object.freeze({
  fileLimit: 130,
  packedLimit: 1_310_720, // 1.25 MiB
  unpackedLimit: 3_407_872 // 3.25 MiB
})

/** Reads the `const PACK_*_LIMIT = <n>` literals out of scripts/verify.mjs. */
function readVerifyLimits(source) {
  const read = (name) => {
    const match = new RegExp(`const ${name} = ([\\d_]+)`, 'u').exec(source)
    if (!match) throw new Error(`scripts/verify.mjs is missing const ${name}; the tarball budget cannot be enforced`)
    return Number(match[1].replace(/_/gu, ''))
  }
  return {
    fileLimit: read('PACK_FILE_LIMIT'),
    packedLimit: read('PACK_PACKED_LIMIT'),
    unpackedLimit: read('PACK_UNPACKED_LIMIT')
  }
}

/** Throws (red) unless `source` still carries exactly the pinned budget. */
function assertPinnedLimits(source) {
  const actual = readVerifyLimits(source)
  for (const [field, expected] of Object.entries(PINNED_LIMITS)) {
    if (actual[field] !== expected) {
      throw new Error(
        `${field} changed to ${actual[field]} (pinned ${expected}). A tarball-cap change is a budget change: ` +
          'justify it in review and update PINNED_LIMITS here in the same commit.'
      )
    }
  }
}

// Where each measured field comes from. The caps above only matter if the
// measurement is real: changing `manifest.files.length` to `0` made the
// file-count cap silently unenforceable while the old pins stayed green
// (w5a-testmut M100). Pin the exact manifest expression for all three fields.
const MEASUREMENT_SOURCES = Object.freeze({
  fileCount: 'manifest.files.length',
  packedBytes: 'manifest.size',
  unpackedBytes: 'manifest.unpackedSize'
})

/** One problem per measured field that no longer reads the pack manifest. */
function measurementSourceProblems(source) {
  const problems = []
  for (const [field, expression] of Object.entries(MEASUREMENT_SOURCES)) {
    const escaped = expression.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    if (!new RegExp(`const ${field} = ${escaped}`, 'u').test(source)) {
      problems.push(`${field} must be measured from \`${expression}\` in scripts/verify.mjs`)
    }
  }
  return problems
}

// ── 1. the literals are pinned ────────────────────────────────────────────

test('the tarball caps are pinned literals in scripts/verify.mjs', () => {
  assert.doesNotThrow(() => assertPinnedLimits(VERIFY_SOURCE))
  for (const name of ['PACK_FILE_LIMIT', 'PACK_PACKED_LIMIT', 'PACK_UNPACKED_LIMIT']) {
    assert.match(VERIFY_SOURCE, new RegExp(`const ${name} = [\\d_]+`, 'u'), `${name} must stay a single literal constant`)
  }
})

test('raising a pinned cap turns the pin red (the reverse case)', () => {
  // One raised constant at a time: this is the "someone widened the budget to
  // get a green run" edit the pin exists to catch, proven with fixture sources
  // instead of touching the real file.
  for (const [name, literal] of [
    ['PACK_FILE_LIMIT', '130'],
    ['PACK_PACKED_LIMIT', '1_310_720'],
    ['PACK_UNPACKED_LIMIT', '3_407_872']
  ]) {
    const raised = VERIFY_SOURCE.replace(`const ${name} = ${literal}`, `const ${name} = 9_999_999`)
    assert.notEqual(raised, VERIFY_SOURCE, `fixture could not raise ${name}`)
    assert.throws(() => assertPinnedLimits(raised), /changed to 9999999|changed to 9_999_999|budget change/u)
  }
})

test('the measurements come from the pack manifest, not a literal', () => {
  assert.deepEqual(measurementSourceProblems(VERIFY_SOURCE), [])
  // Every "the measurement degenerated to a constant" edit must be caught, and
  // the pin must fail for the right field (not just any text change).
  for (const [field, expression] of Object.entries(MEASUREMENT_SOURCES)) {
    const degenerate = VERIFY_SOURCE.replace(`const ${field} = ${expression}`, `const ${field} = 0`)
    assert.notEqual(degenerate, VERIFY_SOURCE, `fixture could not replace the ${field} measurement`)
    const problems = measurementSourceProblems(degenerate)
    assert.equal(problems.length, 1, `a constant ${field} was not flagged exactly once: ${JSON.stringify(problems)}`)
    assert.match(problems[0], new RegExp(`^${field} `, 'u'))
  }
  // The measured values must feed the shared predicate after the manifest parse.
  const parsedAt = VERIFY_SOURCE.indexOf('const manifest = parsePackManifest(')
  const measuredAt = VERIFY_SOURCE.indexOf('const fileCount = manifest.files.length')
  const checkedAt = VERIFY_SOURCE.indexOf('checkTarballBudget(', measuredAt)
  assert.ok(parsedAt >= 0, 'verify.mjs must parse the pack manifest')
  assert.ok(measuredAt > parsedAt, 'the tarball measurements must come from the parsed manifest')
  assert.ok(checkedAt > measuredAt, 'the measured values must feed checkTarballBudget()')
})

// ── 2. the predicate's red paths ──────────────────────────────────────────

test('the budget is inclusive: exactly at every cap passes', () => {
  assert.deepEqual(
    checkTarballBudget(
      {
        fileCount: PINNED_LIMITS.fileLimit,
        packedBytes: PINNED_LIMITS.packedLimit,
        unpackedBytes: PINNED_LIMITS.unpackedLimit
      },
      PINNED_LIMITS
    ),
    []
  )
  assert.deepEqual(
    checkTarballBudget({ fileCount: 101, packedBytes: 1_115_671, unpackedBytes: 3_063_440 }, PINNED_LIMITS),
    []
  )
})

test('one file or byte over any cap fails with verify.mjs wording', () => {
  const over = {
    fileCount: PINNED_LIMITS.fileLimit + 1,
    packedBytes: PINNED_LIMITS.packedLimit + 1,
    unpackedBytes: PINNED_LIMITS.unpackedLimit + 1
  }
  assert.deepEqual(checkTarballBudget(over, PINNED_LIMITS), [
    `${over.fileCount} files over the ${PINNED_LIMITS.fileLimit} cap`,
    `packed ${over.packedBytes} B over the ${PINNED_LIMITS.packedLimit} B cap`,
    `unpacked ${over.unpackedBytes} B over the ${PINNED_LIMITS.unpackedLimit} B cap`
  ])
})

test('a missing limit is a programming error, not a silent pass', () => {
  const measured = { fileCount: 1, packedBytes: 1, unpackedBytes: 1 }
  assert.throws(() => checkTarballBudget(measured, undefined), /every tarball limit must be a number/u)
  assert.throws(() => checkTarballBudget(measured, { fileLimit: 1 }), /every tarball limit must be a number/u)
})

// ── 3. verify.mjs wiring ──────────────────────────────────────────────────

test('verify.mjs enforces the tarball budget on all three measured fields', () => {
  assert.ok(VERIFY_SOURCE.includes('checkTarballBudget'), 'verify.mjs must import and call the shared predicate')
  assert.ok(
    VERIFY_SOURCE.includes('{ fileCount, packedBytes, unpackedBytes }'),
    'verify.mjs must pass the measured file count and both byte counts'
  )
  assert.ok(
    VERIFY_SOURCE.includes('{ fileLimit: PACK_FILE_LIMIT, packedLimit: PACK_PACKED_LIMIT, unpackedLimit: PACK_UNPACKED_LIMIT }'),
    'verify.mjs must pass the three pinned literals'
  )
  assert.ok(VERIFY_SOURCE.includes('grew past its budget'), 'an over-budget tarball must fail the gate')
  assert.ok(VERIFY_SOURCE.includes('if (typeof manifest[field] !== \'number\')'), 'a missing measurement must fail, not read as zero')
})

test('the real next.6 baseline still fits the pinned budget', () => {
  // The caps must leave room for the release they were measured on; if this
  // fails, the pinned budget was lowered below a real shipped tarball (or the
  // measurement comment above is wrong).
  const measured = { files: 101, packed: 1_115_671, unpacked: 3_063_440 }
  assert.deepEqual(
    checkTarballBudget({ fileCount: measured.files, packedBytes: measured.packed, unpackedBytes: measured.unpacked }, PINNED_LIMITS),
    []
  )
})
