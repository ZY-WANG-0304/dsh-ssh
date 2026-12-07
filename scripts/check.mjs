// `npm run check`: syntax-check every shipped module without a test run.
//
// The sources live in nested folders (`lib/bridge/*.js`), so the walk is
// recursive; a top-level-only list silently skips every file an edit can break.
// The same walk covers the split packages under `packages/` (0.6.0, AGENTS.md
// §12): their host code is shipped code too and a syntax error there only shows
// up when that package is installed. Two trees are not parsed:
//   * `packages/*/vendor/` -- generated copies of root `lib/` files (banner +
//     byte-identical body, see `scripts/vendor-packages.mjs`); the originals are
//     parsed in place, so parsing the copies would only duplicate findings;
//   * `packages/*/client.js` -- build output of `packages/*/scripts/build*.mjs`,
//     like the root bundle it is not hand-edited. Its parts are header-checked
//     below (`lib/client/` keeps its previous behavior: the root bundle is
//     parsed, the parts are only header-checked).
//
// `lib/client/*.js` holds the hand-written parts of the browser script: they are
// plain slices of the single `lib/client.js` the host loads, so one part on its
// own is an unterminated expression by design. The generated bundle
// (`lib/client.js`) is parsed here instead — a broken part cannot survive
// `npm run build:client` + this check. The split packages use the same part
// layout (`packages/terminal/client/*.js`, `packages/files/client/*.js`), so
// their `client/` directories are header-checked the same way and the generated
// `packages/*/client.js` is checked by their package test/build gates.
//
// `test/gate-*.test.mjs` is not shipped code, but those files *are* the gate
// machinery: a syntax error there turns `npm run verify` red only once the slow
// suite starts. They are parsed here as a small extra list (`gateTestFiles()`)
// so the cheap syntax gate notices first, and the rest of `test/` stays out of
// this walk (the suite itself is the parse check for it, and adding ~200 files
// to the per-file `node --check` pool would noticeably slow the gate).
//
// Parts are not only unparsable alone, their first line is also stripped at
// build time (`// part: <name> -- <concern>`, AGENTS.md §2). A missing or
// misspelled header therefore leaves the bundle byte-identical and no other
// gate notices, so the header format is checked here, before the parse walk.
//
// The parse itself used to spawn one `node --check` per file and wait for each in
// turn: on Windows that serial queue took ~81 s for 107 files, dominated by Node
// startup + antivirus scanning. They are independent, so they run through a small
// bounded pool now; each file is still checked by its own single-file
// `node --check` (Node's `--check` only accepts one file). Failures are collected
// and printed sorted by path so the output is stable.
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Directories whose files are parsed, relative to the package root. */
export const SCAN_ROOTS = ['lib', 'bin', 'scripts', 'packages']
const PART_HEADER = /^\/\/ part: \S+ -- .+/u
const GENERATED_PACKAGE_BUNDLE = /^packages\/[^/]+\/client\.js$/u
const VENDOR_DIR = 'vendor'
const GATE_TEST_FILE = /^gate-[^/]+\.test\.mjs$/u
// Node startup + AV scanning dominates a single-file `--check`; a small bounded
// pool is the sweet spot (more only adds scheduler noise on a low-core CI runner).
const MAX_CONCURRENCY = 8

/** POSIX path of `abs` under `root`, for messages and stable sorting. */
function relPath(root, abs) {
  return relative(root, abs).split(sep).join('/')
}

function readDir(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
}

/**
 * The hand-written part directories the build concatenates: root `lib/client`
 * plus every `packages/<name>/client` that exists.
 */
export function partDirs(root = repoRoot) {
  const dirs = [join(root, 'lib', 'client')]
  const packages = readDir(join(root, 'packages'))
  if (packages) {
    for (const entry of packages) {
      if (!entry.isDirectory()) continue
      const client = join(root, 'packages', entry.name, 'client')
      if (readDir(client)) dirs.push(client)
    }
  }
  return dirs
}

/**
 * The gate tests (`test/gate-*.test.mjs`) that are part of the gate machinery.
 * Parsed by this check so a broken gate test fails the cheap syntax gate; the
 * rest of `test/` is covered by the suite's own module load.
 */
export function gateTestFiles(root = repoRoot) {
  const entries = readDir(join(root, 'test'))
  if (!entries) return []
  return entries
    .filter((entry) => entry.isFile() && GATE_TEST_FILE.test(entry.name))
    .map((entry) => join(root, 'test', entry.name))
    .sort((a, b) => relPath(root, a).localeCompare(relPath(root, b), 'en'))
}

function checkPartHeaders(dir, root) {
  const label = relPath(root, dir)
  const entries = readDir(dir)
  if (!entries) {
    console.error(`check: cannot read ${label} — run this from the package root`)
    process.exit(1)
  }
  const parts = entries
    .filter((entry) => entry.isFile() && /\.js$/u.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  if (parts.length === 0) {
    console.error(`check: no parts found in ${label} — run this from the package root`)
    process.exit(1)
  }
  const bad = []
  for (const name of parts) {
    const text = readFileSync(join(dir, name), 'utf8')
    const eol = text.search(/\r?\n/u)
    const first = eol === -1 ? text : text.slice(0, eol)
    if (!PART_HEADER.test(first)) bad.push({ name, first })
  }
  if (bad.length > 0) {
    for (const { name, first } of bad) {
      console.error(`check: ${label}/${name}: first line must be "// part: <name> -- <concern>"; got: ${JSON.stringify(first)}`)
    }
    console.error(`check: ${bad.length} part(s) with a missing or malformed \`// part:\` header`)
    process.exit(1)
  }
}

/** Recursively collect parseable files under `dirs`, skipping known non-source trees. */
export function collectFiles(root = repoRoot, dirs = SCAN_ROOTS) {
  const partDirsAbs = new Set(partDirs(root))
  const files = []
  const walk = (abs) => {
    const entries = readDir(abs)
    // A missing root is a mistake in the caller, not a pass: see the guard below.
    if (!entries) return
    for (const entry of entries) {
      const child = join(abs, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === VENDOR_DIR) continue
        if (partDirsAbs.has(child)) continue
        walk(child)
        continue
      }
      if (!entry.isFile() || !/\.(?:m?js)$/u.test(entry.name)) continue
      if (GENERATED_PACKAGE_BUNDLE.test(relPath(root, child))) continue
      files.push(child)
    }
  }
  for (const dir of dirs) walk(join(root, dir))
  // Gate tests are appended outside the scanned roots: they are not shipped, but
  // they are gate machinery and must parse at this cheap stage too.
  for (const gateTest of gateTestFiles(root)) {
    if (!files.includes(gateTest)) files.push(gateTest)
  }
  return files.sort((a, b) => relPath(root, a).localeCompare(relPath(root, b), 'en'))
}

/** Bounded-concurrency `node --check` over `files`; returns `{ file, detail }` failures. */
export async function checkFiles(files, { concurrency = Math.min(MAX_CONCURRENCY, Math.max(2, availableParallelism())), root = repoRoot } = {}) {
  const failures = []
  let next = 0
  const worker = async () => {
    while (next < files.length) {
      const file = files[next]
      next += 1
      await new Promise((resolve) => {
        execFile(process.execPath, ['--check', file], { encoding: 'utf8' }, (error, _stdout, stderr) => {
          if (error) failures.push({ file: relPath(root, file), detail: (stderr || error.message || '').trim() })
          resolve()
        })
      })
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length || 1) }, worker))
  failures.sort((a, b) => a.file.localeCompare(b.file, 'en'))
  return failures
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const dir of partDirs()) checkPartHeaders(dir, repoRoot)
  const files = collectFiles()
  if (files.length === 0) {
    console.error('check: no files found — run this from the package root')
    process.exit(1)
  }
  const failures = await checkFiles(files)
  for (const { file, detail } of failures) {
    console.error(`check: ${file} does not parse:\n${detail}`)
  }
  if (failures.length) {
    console.error(`check: ${failures.length} file(s) failed to parse`)
    process.exit(1)
  }
  console.log(`check: ${files.length} file(s) parsed`)
}
