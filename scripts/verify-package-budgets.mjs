// Per-package client bundle budgets (audit F-11) and the split-package artifact
// freshness check used by `scripts/verify.mjs`.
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
 * Hard caps for the split-package bundles, in bytes. Measured on the 0.6.0
 * iteration under `iter/0.6.0`:
 *   files    182,925 B after F-01 (the pre-trim verbatim copy was 229,699 B;
 *            wave-2 client edits then moved it to 186,295 B)
 *   terminal 357,458 B (vendored xterm is ~82% of it; no trim surface)
 *   client   1,143,865 B (monolith copy of the aggregate parts)
 * The caps leave 5-10% headroom for normal growth while still failing on an
 * untrimmed stylesheet copy, a vendored dependency leak or a renamed artifact.
 * The `client` cap mirrors `BUNDLE_LIMIT` in scripts/verify.mjs (asserted by
 * test/gate-package-size.test.mjs so the two numbers cannot drift apart).
 */
export const PACKAGE_BUNDLE_BUDGETS = {
  files: 196_608, // 192 KiB, +10,313 B over the wave-2 size / +13,683 B over the bare F-01 result
  terminal: 376_832, // 368 KiB, +19,374 B over the measured bundle
  client: 1_258_291 // 1.2 MiB, the aggregate cap; this package must never exceed it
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

/** One line per package for the verify log: `files 182,925 B (cap 192,512 B, headroom 9,587 B)`. */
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
