// `node --test test/gate-package-size.test.mjs`
//
// 0.6.0 split-package bundle gates (audit F-11 + F-01, package-artifact-freshness
// remainder):
//   1. the three committed `packages/<name>/client.js` bundles are under hard
//      per-package caps, the three caps are literal budgets pinned in this file,
//      and the aggregate cap the `client` package uses is a separate reviewed
//      budget from the (tightened) root `lib/client.js` cap in
//      `scripts/verify.mjs` -- the C7/F-02 chunk split made them intentionally
//      different, because the aggregate copy still inlines the terminal vendor;
//   2. a fixture bundle over its cap fails the gate (a cap that cannot go red is
//      not a gate), raising any pinned cap by one byte turns the pin red, and a
//      missing artifact is a failure, not a zero-byte pass;
//   3. every committed package bundle equals a fresh build of its parts, a
//      fixture build that writes other bytes is reported stale with the rebuild
//      command, and editing a real files source part without rebuilding changes
//      the fresh bytes (the "modified source, forgot build" regression);
//   4. the files bundle embeds the F-01 trimmed stylesheet while its two copied
//      source shards stay verbatim, and the trim keeps the classes the UI builds
//      (the runtime coverage assertion lives in test/files-client.test.mjs).
//
// Everything writes to temp dirs; the tracked artifacts are never touched.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as buildFiles, buildStylesheet } from '../packages/files/scripts/build-client.mjs'
import {
  checkPackageBundles,
  checkPackageFreshness,
  formatPackageBundles,
  PACKAGE_ARTIFACT_BUILDS,
  PACKAGE_BUNDLE_BUDGETS
} from '../scripts/verify-package-budgets.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FILES_CLIENT_DIR = join(ROOT, 'packages', 'files', 'client')
const FILES_ARTIFACT = join(ROOT, 'packages', 'files', 'client.js')
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')
const tempRoots = []
const tempDir = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}
after(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true })
})

// ── 0. reviewed budget literals ────────────────────────────────────────────

// The reviewed per-bundle budgets, in bytes. Only the aggregate `client` cap
// used to be pinned (indirectly, through verify.mjs BUNDLE_LIMIT); raising the
// files/terminal caps to let a grown bundle pass stayed green (w4a-tests FG-4).
// Raising any of these is a budget change in review: update this table and
// scripts/verify-package-budgets.mjs in the same commit, and justify it there.
const PINNED_PACKAGE_BUDGETS = Object.freeze({
  files: 196_608, // 192 KiB
  terminal: 376_832, // 368 KiB
  client: 1_258_291 // 1.2 MiB, the aggregate cap
})

/** Returns one problem per cap that drifted from PINNED_PACKAGE_BUDGETS. */
function budgetPinProblems(budgets, pinned = PINNED_PACKAGE_BUDGETS) {
  const problems = []
  for (const [name, expected] of Object.entries(pinned)) {
    const actual = typeof budgets?.[name] === 'number' ? budgets[name] : String(budgets?.[name])
    if (actual !== expected) {
      problems.push(`${name} bundle cap is ${actual}, pinned ${expected}; a cap change is a budget change`)
    }
  }
  return problems
}

// ── 1. caps: pinned literals, real baseline and the drift guard ────────────

test('all three package caps are pinned literal budgets', () => {
  assert.deepEqual(budgetPinProblems(PACKAGE_BUNDLE_BUDGETS), [])
  // No fourth package may appear without its own pinned cap (and no pinned
  // package may disappear from the gate table).
  assert.deepEqual(Object.keys(PACKAGE_BUNDLE_BUDGETS).sort(), Object.keys(PINNED_PACKAGE_BUDGETS).sort())
  // Compare the numbers themselves, not just two references to the same object.
  assert.deepEqual({ ...PACKAGE_BUNDLE_BUDGETS }, { ...PINNED_PACKAGE_BUDGETS })
})

test('raising any pinned package cap by one byte turns the pin red (parameterised reverse fixture)', () => {
  for (const name of Object.keys(PINNED_PACKAGE_BUDGETS)) {
    const raised = { ...PINNED_PACKAGE_BUDGETS, [name]: PINNED_PACKAGE_BUDGETS[name] + 1 }
    assert.deepEqual(
      budgetPinProblems(raised),
      [`${name} bundle cap is ${PINNED_PACKAGE_BUDGETS[name] + 1}, pinned ${PINNED_PACKAGE_BUDGETS[name]}; a cap change is a budget change`],
      `raising ${name} by one byte must be detected`
    )
  }
})

test('real package bundles are committed and under their hard caps', () => {
  const result = checkPackageBundles({ root: ROOT })
  assert.deepEqual(result.problems, [])
  assert.deepEqual(
    result.results.map((entry) => entry.package),
    ['files', 'terminal', 'client']
  )
  for (const entry of result.results) {
    assert.ok(entry.bytes > 10_000, `${entry.artifact}: suspiciously small (${entry.bytes} B)`)
    assert.ok(entry.bytes <= entry.limit, `${entry.artifact}: ${entry.bytes} B over ${entry.limit} B`)
    assert.ok(entry.headroom > 0, `${entry.artifact}: cap ${entry.limit} leaves no headroom`)
  }
  // The F-01 stylesheet trim is what keeps files under its cap: the verbatim
  // copy measured 229,699 B before the trim and must never come back.
  const files = result.results.find((entry) => entry.package === 'files')
  assert.ok(files.bytes < 229_699, `packages/files/client.js is ${files.bytes} B -- has the F-01 trim been reverted?`)
  assert.match(formatPackageBundles(result.results), /^files \d{1,3},\d{3} B \(cap \d{1,3},\d{3} B, headroom \d{1,3},\d{3} B\)/u)
})

test('a fixture bundle over its cap fails the gate with bytes and cap', () => {
  const root = tempDir('dsh-budget-over-')
  const bundles = [
    { package: 'files', artifact: 'packages/files/client.js' },
    { package: 'terminal', artifact: 'packages/terminal/client.js' },
    { package: 'client', artifact: 'packages/client/client.js' }
  ]
  for (const bundle of bundles) {
    const file = join(root, bundle.artifact)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'x'.repeat(11))
  }
  const result = checkPackageBundles({ root, budgets: { files: 10, terminal: 10, client: 10 } })
  assert.equal(result.ok, false)
  assert.deepEqual(result.problems, [
    'packages/files/client.js is 11 B, over its 10 B cap by 1 B',
    'packages/terminal/client.js is 11 B, over its 10 B cap by 1 B',
    'packages/client/client.js is 11 B, over its 10 B cap by 1 B'
  ])
})

test('a missing package bundle fails instead of passing as zero bytes', () => {
  const root = tempDir('dsh-budget-missing-')
  const result = checkPackageBundles({ root, budgets: PACKAGE_BUNDLE_BUDGETS })
  assert.equal(result.ok, false)
  assert.equal(result.problems.length, 3)
  assert.match(result.problems[0], /packages\/files\/client\.js is missing/u)
})

test('the package caps are inclusive: exactly at the cap passes, one byte over fails', () => {
  // The root bundle gate has had this boundary test; the split-package caps did
  // not, so `>` vs `>=` in the budget predicate was unpinned (w5a-testmut M120).
  const root = tempDir('dsh-budget-boundary-')
  const artifacts = [
    'packages/files/client.js',
    'packages/terminal/client.js',
    'packages/client/client.js'
  ]
  const budgets = { files: 10, terminal: 10, client: 10 }
  for (const artifact of artifacts) {
    const file = join(root, artifact)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'x'.repeat(10))
  }
  const atCap = checkPackageBundles({ root, budgets })
  assert.equal(atCap.ok, true, `exactly at the cap must pass: ${JSON.stringify(atCap.problems)}`)
  assert.deepEqual(atCap.problems, [])
  for (const entry of atCap.results) {
    assert.equal(entry.headroom, 0, `${entry.artifact}: exactly-at-cap headroom is 0, not negative`)
  }

  // One byte over one artifact is exactly one problem, for that artifact.
  writeFileSync(join(root, 'packages/terminal/client.js'), 'x'.repeat(11))
  const over = checkPackageBundles({ root, budgets })
  assert.equal(over.ok, false)
  assert.deepEqual(over.problems, ['packages/terminal/client.js is 11 B, over its 10 B cap by 1 B'])
})

test('the aggregate package cap is its own reviewed budget, no longer the root bundle cap', () => {
  const verifySource = readFileSync(join(ROOT, 'scripts', 'verify.mjs'), 'utf8')
  const match = /const BUNDLE_LIMIT = ([\d_]+)/u.exec(verifySource)
  assert.ok(match, 'scripts/verify.mjs must keep a single BUNDLE_LIMIT constant')
  const rootBundleLimit = Number(match[1].replace(/_/gu, ''))
  // Before the C7/F-02 chunk split both caps were the same number: the aggregate
  // copy mirrored the root bundle cap. The split moved the terminal vendor out of
  // the first-screen bundle, so the root cap was tightened to 1,000,000 B
  // (root-approved W4 budget change, pinned in test/gate-client-chunk.test.mjs)
  // while the aggregate copy still inlines those bytes eagerly and keeps
  // 1,258,291 B. Pin the intentional divergence so a later "cleanup" cannot
  // silently re-couple (and thus re-inflate) the root cap.
  assert.equal(rootBundleLimit, 1_000_000)
  assert.equal(PACKAGE_BUNDLE_BUDGETS.client, 1_258_291)
  assert.ok(rootBundleLimit < PACKAGE_BUNDLE_BUDGETS.client, 'the aggregate copy carries the eager vendor bytes')
  assert.match(verifySource, /checkPackageFreshness\(\{ root \}\)/u)
  assert.match(verifySource, /checkPackageBundles\(\{ root \}\)/u)
})

// ── 2. freshness: real artifacts, red paths, "edited source, forgot build" ──

test('every committed package bundle equals a fresh build of its parts', () => {
  const result = checkPackageFreshness({ root: ROOT })
  assert.deepEqual(result.problems, [])
  assert.deepEqual(
    result.results.map((entry) => entry.artifact),
    PACKAGE_ARTIFACT_BUILDS.map((target) => target.artifact)
  )
})

test('a fixture build that writes other bytes is reported stale with the rebuild command', () => {
  const root = tempDir('dsh-fresh-red-')
  writeFileSync(join(root, 'client.js'), 'committed bundle')
  const targets = [
    {
      package: 'fixture',
      artifact: 'client.js',
      rebuild: 'node fixture/build.mjs',
      build: ({ output }) => {
        writeFileSync(output, 'different bytes')
        return { output }
      }
    }
  ]
  const result = checkPackageFreshness({ root, targets })
  assert.equal(result.ok, false)
  assert.equal(result.problems.length, 1)
  assert.match(result.problems[0], /client\.js is stale/u)
  assert.match(result.problems[0], /Rebuild with `node fixture\/build\.mjs`/u)
  // The check builds elsewhere; the tracked artifact keeps its committed bytes.
  assert.equal(readFileSync(join(root, 'client.js'), 'utf8'), 'committed bundle')
})

test('editing a files source part changes the fresh bundle (forgot to rebuild goes red)', () => {
  const parts = tempDir('dsh-files-parts-')
  for (const name of readdirSync(FILES_CLIENT_DIR)) {
    if (!name.endsWith('.js')) continue
    copyFileSync(join(FILES_CLIENT_DIR, name), join(parts, name))
  }
  // A code edit, not a comment: the build strips whole-line comments, so a real
  // statement is what proves the freshness comparison is byte-sensitive.
  const probe = join(parts, '84-remote-files.js')
  writeFileSync(probe, `${readFileSync(probe, 'utf8')}\n    const __freshnessProbe = 1\n`)
  const out = tempDir('dsh-files-out-')
  const built = buildFiles({ dir: parts, output: join(out, 'client.js'), log: false })
  const committed = readFileSync(FILES_ARTIFACT)
  assert.equal(built.bytes, readFileSync(built.output).length)
  assert.notEqual(sha(readFileSync(built.output)), sha(committed), 'a source edit must change the fresh bundle')
  // None of this wrote the tracked artifact or source directory.
  assert.equal(sha(readFileSync(FILES_ARTIFACT)), sha(committed))
})

// ── 3. F-01 trim: bundle carries the filtered sheet, sources stay verbatim ──

test('the files bundle embeds the filtered stylesheet and keeps every class it uses', () => {
  const out = tempDir('dsh-files-fresh-')
  const fresh = buildFiles({ output: join(out, 'client.js'), log: false })
  assert.equal(fresh.bytes, readFileSync(FILES_ARTIFACT).length, 'committed files bundle size drifted')
  assert.equal(sha(readFileSync(fresh.output)), sha(readFileSync(FILES_ARTIFACT)), 'committed files bundle is stale')

  // The two copied shards keep the aggregate sheet verbatim...
  const copied = ['31-styles-atoms.js', '32-styles-system.js']
    .map((name) => readFileSync(join(FILES_CLIENT_DIR, name), 'utf8'))
    .join('\n')
  assert.ok(Buffer.byteLength(copied) > 80_000, 'the copied style shards no longer hold the aggregate sheet')
  // ...while the trim still removes the sharded rules: build log accounting.
  const dropped = fresh.stylesTrim.reduce((sum, entry) => sum + (entry.before - entry.after), 0)
  assert.ok(dropped > 40_000, `F-01 trim dropped only ${dropped} B (expected ~46.8 KiB)`)
  assert.ok(fresh.bytes <= PACKAGE_BUNDLE_BUDGETS.files, `files bundle ${fresh.bytes} B is over its cap`)

  const css = buildStylesheet({ dir: FILES_CLIENT_DIR })
  assert.ok(css.length > 45_000 && css.length < 60_000, `filtered stylesheet size drifted: ${css.length} B`)
  // Rules the files UI can never apply are gone; rules its components build stay.
  for (const selector of ['.rem-badge-neutral{', '.sshR-hostPick{', '.rem-wizard-nav{']) {
    assert.ok(!css.includes(selector), `dead rule survived the trim: ${selector}`)
  }
  for (const selector of ['.sshR-field{', '.rem-browser{', '.dsh-ssh-files{']) {
    assert.ok(css.includes(selector), `live rule was trimmed away: ${selector}`)
  }
})
