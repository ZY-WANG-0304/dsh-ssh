// Per-package client bundle budgets (audit F-11), the split-package artifact
// freshness check used by `scripts/verify.mjs`, and the npm-tarball budget
// predicate. The tarball caps themselves stay in `scripts/verify.mjs` (they are
// a property of the package, not of a per-package artifact); this module holds
// the check so `test/gate-tarball-budget.test.mjs` can drive its red paths with
// fixtures instead of only grepping the script's source.
//
// The aggregate `lib/client.js` has a hard cap in verify.mjs; the three split
// packages ship their own generated bundles and had no budget at all, so a
// migration-sized regression could grow any of them silently. The measured
// baseline lives in PACKAGE_BUNDLE_BUDGETS (files after the F-01 stylesheet trim,
// terminal, and the migration-era aggregate copy); raising a number requires a
// deliberate budget change in review, never a "make verify green" edit.
//
// checkPackageFreshness proves the committed `packages/<name>/client.js` is the
// bundle a fresh build of its source parts produces. Every package build accepts
// `{ output }` and writes only there, so the check builds into a temporary
// directory and byte-compares -- the tracked artifacts are never written.
//
// Kept dependency-free and synchronous: verify.mjs is a plain script.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as buildFiles } from '../packages/files/scripts/build-client.mjs'
import { build as buildTerminal } from '../packages/terminal/scripts/build-client.mjs'
import { build as buildClient } from '../packages/client/scripts/build.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

/** `1234567` -> `1,234,567` (no locale dependency in gate output). */
function commas(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/gu, ',')
}

/**
 * Hard caps for the split-package bundles, in bytes. Committed-artifact sizes
 * measured under `iter/0.6.0` at the Wave 5 closeout (2026-12-08, after the W4
 * B1 rule-level stylesheet-trim fix); the headroom column is `cap - size`,
 * which is what a normal client growth spurt can spend:
 *   files    190,592 B / 196,608 B -> 6,016 B (3.06%) -- the tightest package
 *            (the pre-trim verbatim copy was 229,699 B; F-01 brought it to
 *            182,925 B, wave-2 edits to 186,295 B, later wave-2/3 edits to
 *            190,429 B; W4 B1's rule-level trim fix then restored one line of
 *            the shared multi-line focus-ring rule: +163 B, 190,429 B ->
 *            190,592 B)
 *   terminal 357,458 B / 376,832 B -> 19,374 B (5.14%, vendored xterm is ~82%
 *            of it; no trim surface)
 *   client   1,170,307 B / 1,258,291 B -> 87,984 B (7.0%, monolith copy of the
 *            aggregate parts; 1,168,073 B at the Wave 4 closeout)
 * These numbers are a snapshot: the older comment promised "5-10% headroom",
 * which held for files at 182,925-186,295 B (7.0%-5.2%) but stopped holding once
 * the bundle reached 190,429 B (3.1%), so headroom is now stated per package
 * instead. `npm run verify` prints the live headroom, so treat its output as the
 * source of truth and update this comment when the measured bundle moves. The
 * caps stay tight so the gate still fails on an untrimmed stylesheet copy, a
 * vendored dependency leak or a renamed artifact; raising one is a deliberate
 * budget change in review, never a "make verify green" edit. The `client` cap
 * (1,258,291 B) is deliberately larger than the root `lib/client.js` cap in
 * scripts/verify.mjs (`BUNDLE_LIMIT`, 1,000,000 B after the W4 budget change):
 * the aggregate copy still inlines the terminal vendor, while the C7/F-02 chunk
 * split moved those bytes out of the root bundle into the on-demand
 * `lib/client.xterm.js`. The two caps are intentionally different, not drift --
 * test/gate-package-size.test.mjs pins both literals and asserts the root cap
 * stays below this one, so a later "cleanup" cannot silently re-couple (and
 * thus re-inflate) the root cap.
 */
export const PACKAGE_BUNDLE_BUDGETS = {
  files: 196_608, // 192 KiB; HEAD 190,592 B -> 6,016 B headroom (3.06%), the tightest cap
  terminal: 376_832, // 368 KiB; HEAD 357,458 B -> 19,374 B headroom (5.14%)
  client: 1_258_291 // 1.2 MiB, the aggregate cap; HEAD committed copy 1,170,307 B -> 87,984 B headroom
}

/** The three split-package generated bundles, in report order. */
export const PACKAGE_BUNDLES = [
  { package: 'files', artifact: 'packages/files/client.js' },
  { package: 'terminal', artifact: 'packages/terminal/client.js' },
  { package: 'client', artifact: 'packages/client/client.js' }
]

/** Committed bundle sizes; `bytes: null` when the artifact is missing. */
export function measurePackageBundles({ root = ROOT } = {}) {
  return PACKAGE_BUNDLES.map(({ package: name, artifact }) => {
    let bytes = null
    try {
      bytes = readFileSync(path.join(root, artifact)).length
    } catch {
      bytes = null
    }
    return { package: name, artifact, bytes }
  })
}

/**
 * Compares the committed package bundle sizes against their caps.
 * @returns {{ ok: boolean, problems: string[], results: { package: string, artifact: string, bytes: number, limit: number, headroom: number }[] }}
 */
export function checkPackageBundles({ root = ROOT, budgets = PACKAGE_BUNDLE_BUDGETS, bundles } = {}) {
  const measured = bundles ?? measurePackageBundles({ root })
  const problems = []
  const results = []
  for (const bundle of measured) {
    const limit = budgets[bundle.package]
    if (typeof limit !== 'number') throw new Error(`no bundle budget for package ${bundle.package}`)
    if (typeof bundle.bytes !== 'number') {
      problems.push(`${bundle.artifact} is missing (package bundles are committed artifacts)`)
      continue
    }
    results.push({ ...bundle, limit, headroom: limit - bundle.bytes })
    if (bundle.bytes > limit) {
      problems.push(`${bundle.artifact} is ${bundle.bytes} B, over its ${limit} B cap by ${bundle.bytes - limit} B`)
    }
  }
  return { ok: problems.length === 0, problems, results }
}

/** One line per package for the verify log: `files 190,592 B (cap 196,608 B, headroom 6,016 B)`. */
export function formatPackageBundles(results) {
  return results
    .map((entry) => `${entry.package} ${commas(entry.bytes)} B (cap ${commas(entry.limit)} B, headroom ${commas(entry.headroom)} B)`)
    .join(', ')
}

/** Every split-package build, with the command that refreshes its artifact. */
export const PACKAGE_ARTIFACT_BUILDS = [
  {
    package: 'files',
    artifact: 'packages/files/client.js',
    rebuild: 'node packages/files/scripts/build-client.mjs',
    build: buildFiles
  },
  {
    package: 'terminal',
    artifact: 'packages/terminal/client.js',
    rebuild: 'node packages/terminal/scripts/build-client.mjs',
    build: buildTerminal
  },
  {
    package: 'client',
    artifact: 'packages/client/client.js',
    rebuild: 'node packages/client/scripts/build.mjs',
    build: buildClient
  }
]

/**
 * Rebuilds every package into a temp dir and byte-compares with the committed
 * artifact. `targets` is injectable so the gate's red path can be tested with a
 * fixture build that writes different bytes.
 * @returns {{ ok: boolean, problems: string[], results: { package: string, artifact: string, bytes: number }[] }}
 */
export function checkPackageFreshness({ root = ROOT, targets = PACKAGE_ARTIFACT_BUILDS } = {}) {
  const problems = []
  const results = []
  for (const target of targets) {
    const artifactPath = path.join(root, target.artifact)
    const committed = readFileSync(artifactPath)
    const dir = mkdtempSync(path.join(os.tmpdir(), `dsh-${target.package}-freshness-`))
    try {
      const built = target.build({ output: path.join(dir, 'client.js'), log: false })
      const fresh = readFileSync(built.output)
      results.push({ package: target.package, artifact: target.artifact, bytes: committed.length })
      if (fresh.length !== committed.length || sha256(fresh) !== sha256(committed)) {
        problems.push(
          `${target.artifact} is stale: its source parts changed after the last build. ` +
            `Rebuild with \`${target.rebuild}\` and commit the artifact.`
        )
      }
      // Building must not write the tracked artifact it is checking.
      if (sha256(readFileSync(artifactPath)) !== sha256(committed)) {
        problems.push(`${target.rebuild} modified ${target.artifact}; the freshness check may only build to a temp output`)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  return { ok: problems.length === 0, problems, results }
}

/**
 * The npm-tarball budget predicate used by `scripts/verify.mjs`.
 *
 * The caps themselves stay as literal constants in `scripts/verify.mjs` (they
 * are a property of the package, not of one per-package artifact), and
 * `test/gate-tarball-budget.test.mjs` pins those literals: raising one to make
 * a grown tarball pass turns that gate test red, so the change is visible in
 * review as a budget change. This predicate returns human-readable problems,
 * empty when the measured tarball is inside every budget; the caller prefixes
 * the "grew past its budget" context.
 *
 * @param {{ fileCount: number, packedBytes: number, unpackedBytes: number }} measured
 * @param {{ fileLimit: number, packedLimit: number, unpackedLimit: number }} limits
 * @returns {string[]}
 */
export function checkTarballBudget(measured, limits) {
  const limitValues = limits ? [limits.fileLimit, limits.packedLimit, limits.unpackedLimit] : []
  if (!limits || limitValues.some((value) => typeof value !== 'number')) {
    throw new Error('checkTarballBudget: every tarball limit must be a number')
  }
  const problems = []
  if (measured.fileCount > limits.fileLimit) {
    problems.push(`${measured.fileCount} files over the ${limits.fileLimit} cap`)
  }
  if (measured.packedBytes > limits.packedLimit) {
    problems.push(`packed ${measured.packedBytes} B over the ${limits.packedLimit} B cap`)
  }
  if (measured.unpackedBytes > limits.unpackedLimit) {
    problems.push(`unpacked ${measured.unpackedBytes} B over the ${limits.unpackedLimit} B cap`)
  }
  return problems
}
