// `node --test test/gate-client-chunk.test.mjs`
//
// 0.6.0 Wave 4 C7/F-02 gate: the terminal vendor ships as an on-demand chunk.
//
// Before this wave `scripts/verify.mjs` compared only `lib/client.js` against a
// fresh build. `lib/client.xterm.js` is a second committed build artifact (the
// ~292 KB xterm chunk the first-screen bundle no longer carries), so it needs
// the same two properties the bundle already had -- plus pinned budgets:
//   1. freshness: the chunk must equal a fresh `scripts/build-client.mjs` build
//      byte for byte. A hand-edited, forgotten or stale chunk is a red gate whose
//      message carries the rebuild command; `checkClientArtifactFreshness()` is
//      the exact predicate verify.mjs runs, so the red paths below exercise the
//      shipped check instead of a copy of it;
//   2. size: the root bundle cap is 1,000,000 B and the chunk cap is 320,000 B.
//      Both are pinned literals: the bundle cap was tightened from 1,258,291 B
//      in the root-approved W4 budget change (the vendor bytes left it), and the
//      chunk got its own cap. Raising either is a budget change in review, never
//      a one-line "make verify green" edit;
//   3. wiring: verify.mjs must run both checks before the split-package gates
//      and the slow suite, so a stale or oversized chunk fails fast.
//
// The real chunk is rebuilt into a temp dir; the tracked artifacts are never
// written by this file.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../scripts/build-client.mjs'
import {
  BUNDLE_LIMIT,
  CHUNK_LIMIT,
  checkClientArtifactFreshness,
  checkClientArtifactSizes,
  rebuildClientArtifacts,
  rebuiltClientChunk,
  restoreClientArtifacts
} from '../scripts/verify.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BUNDLE = join(ROOT, 'lib', 'client.js')
const CHUNK = join(ROOT, 'lib', 'client.xterm.js')
const VERIFY_SOURCE = readFileSync(join(ROOT, 'scripts', 'verify.mjs'), 'utf8')
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')
const tempRoots = []
after(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

// ── 0. reviewed budget literals ────────────────────────────────────────────

// The root-approved W4 budget: the first-screen bundle cap tightened from
// 1,258,291 B because the ~290 KB terminal vendor moved out of it, and a first
// cap for the on-demand chunk. Measured at the change: bundle 843,375 B
// (156,625 B / 15.7% headroom), chunk 292,054 B (27,946 B / 8.7% headroom).
const PINNED_CAPS = Object.freeze({
  bundle: 1_000_000, // ~976.6 KiB
  chunk: 320_000 // 312.5 KiB
})

/** One problem per cap that drifted from PINNED_CAPS. */
function capPinProblems(caps, pinned = PINNED_CAPS) {
  const problems = []
  for (const [field, expected] of Object.entries(pinned)) {
    const actual = typeof caps?.[field] === 'number' ? caps[field] : String(caps?.[field])
    if (actual !== expected) problems.push(`${field} cap is ${actual}, pinned ${expected}; a cap change is a budget change`)
  }
  return problems
}

/** Reads the `const <name> = <n>` literal out of scripts/verify.mjs. */
function readVerifyCap(name) {
  const match = new RegExp(`const ${name} = ([\\d_]+)`, 'u').exec(VERIFY_SOURCE)
  assert.ok(match, `scripts/verify.mjs must keep a single ${name} constant`)
  return Number(match[1].replace(/_/gu, ''))
}

// ── 1. caps: pinned literals and the drift guard ───────────────────────────

test('the client artifact caps are pinned reviewed literals', () => {
  assert.deepEqual(capPinProblems({ bundle: BUNDLE_LIMIT, chunk: CHUNK_LIMIT }), [])
  // Read the literals out of the script too: the exported constants are what the
  // gate runs with, the source literals are what a reviewer sees in the diff.
  assert.equal(readVerifyCap('BUNDLE_LIMIT'), PINNED_CAPS.bundle)
  assert.equal(readVerifyCap('CHUNK_LIMIT'), PINNED_CAPS.chunk)
  // Two artifacts, two budgets: the chunk can never be a place to hide bundle
  // bytes past the bundle cap.
  assert.ok(PINNED_CAPS.chunk < PINNED_CAPS.bundle)
})

test('raising either pinned cap by one byte turns the pin red (parameterised reverse fixture)', () => {
  for (const field of Object.keys(PINNED_CAPS)) {
    const raised = { ...PINNED_CAPS, [field]: PINNED_CAPS[field] + 1 }
    assert.deepEqual(
      capPinProblems(raised),
      [`${field} cap is ${PINNED_CAPS[field] + 1}, pinned ${PINNED_CAPS[field]}; a cap change is a budget change`],
      `raising the ${field} cap by one byte must be detected`
    )
  }
})

// ── 2. the real artifacts: fresh, byte-identical and under cap ─────────────

test('the committed chunk exists and equals a fresh build of the client parts', () => {
  assert.ok(existsSync(CHUNK), 'lib/client.xterm.js is missing: run `npm run build:client` and commit the chunk')
  const dir = tempDir('dsh-gate-client-chunk-')
  const fresh = build({ output: join(dir, 'client.js'), log: false })
  assert.ok(fresh.chunk, 'the client build must emit the on-demand terminal chunk')
  assert.equal(fresh.chunk.output, join(dir, 'client.xterm.js'), 'the chunk is written next to the bundle')
  assert.equal(fresh.chunk.bytes, readFileSync(fresh.chunk.output).length, 'the build byte count drifted from the file')

  const committedChunk = readFileSync(CHUNK)
  const rebuiltChunk = readFileSync(fresh.chunk.output)
  assert.ok(committedChunk.length > 250_000, `committed chunk is suspiciously small: ${committedChunk.length} B`)
  assert.equal(sha(rebuiltChunk), sha(committedChunk), 'lib/client.xterm.js is stale: run `npm run build:client`')

  // The exact predicate verify.mjs runs: both committed artifacts vs the rebuild.
  const freshness = checkClientArtifactFreshness({
    committed: { bundle: readFileSync(BUNDLE), chunk: committedChunk },
    rebuilt: { bundle: readFileSync(fresh.output), chunk: rebuiltChunk }
  })
  assert.deepEqual(freshness.problems, [], 'verify.mjs would report the committed client artifacts as stale')
})

test('the real client artifacts are committed and under their caps', () => {
  assert.ok(existsSync(BUNDLE), 'lib/client.js is missing: the first-screen bundle is a committed artifact')
  const sizes = checkClientArtifactSizes({
    bundleBytes: readFileSync(BUNDLE).length,
    chunkBytes: readFileSync(CHUNK).length
  })
  assert.deepEqual(sizes.problems, [])
  assert.deepEqual(sizes.results.map((entry) => entry.artifact), ['lib/client.js', 'lib/client.xterm.js'])
  for (const entry of sizes.results) {
    assert.ok(entry.bytes > 10_000, `${entry.artifact}: suspiciously small (${entry.bytes} B)`)
    assert.ok(entry.bytes <= entry.limit, `${entry.artifact}: ${entry.bytes} B over ${entry.limit} B`)
    assert.ok(entry.headroom > 0, `${entry.artifact}: cap ${entry.limit} leaves no headroom`)
  }
  // The chunk is the artifact this gate exists for: it must actually carry the
  // vendor bytes (an empty/truncated chunk would pass a 320,000 B ceiling).
  const chunk = sizes.results.find((entry) => entry.artifact === 'lib/client.xterm.js')
  assert.ok(chunk.bytes > 250_000, `chunk is ${chunk.bytes} B -- did the vendor bodies stop being emitted?`)
})

// ── 3. red paths: stale chunk, oversized artifact ──────────────────────────

test('the gate compares the post-build artifacts (rebuiltChunk) with the committed bytes', () => {
  // Pin the DATA FLOW, not just the call text: the predicate must be fed the bytes
  // the just-run build wrote back from disk. Swapping `rebuiltChunk` for
  // `committedChunk` (w5a-chunk F3 mutation C4) kept the old text-match test green,
  // so the chunk freshness half of the gate could be silently disabled.
  //
  // 1. The data-flow helpers verify.mjs exports are exercised directly:
  //    `rebuiltClientChunk()` reads the chunk file the build reported as emitted,
  //    and returns null when the build stopped emitting it (w5a F4: the CLI must
  //    not read a stale committed file and compare it with itself).
  assert.equal(rebuiltClientChunk(null, CHUNK), null)
  assert.equal(rebuiltClientChunk({ chunks: [] }, CHUNK), null)
  const flowDir = tempDir('dsh-gate-dataflow-')
  const flowChunk = join(flowDir, 'client.xterm.js')
  const flowBundle = join(flowDir, 'client.js')
  writeFileSync(flowChunk, 'fresh chunk bytes')
  writeFileSync(flowBundle, 'fresh bundle bytes')
  assert.equal(String(rebuiltClientChunk({ chunks: [{ output: flowChunk }] }, flowChunk)), 'fresh chunk bytes')
  assert.equal(rebuiltClientChunk({ chunks: [{ output: join(flowDir, 'other.js') }] }, flowChunk), null)

  // 2. Rebuild + rollback: a failing build restores the committed pair instead of
  //    leaving a half-updated tree (w5a F2/B2), then rethrows.
  const committedFiles = { bundle: Buffer.from('committed bundle'), chunk: Buffer.from('committed chunk') }
  assert.throws(
    () => rebuildClientArtifacts({
      bundlePath: flowBundle,
      chunkPath: flowChunk,
      committed: committedFiles,
      build: () => { throw new Error('bad chunk fixture') }
    }),
    /bad chunk fixture/u
  )
  assert.equal(String(readFileSync(flowBundle)), 'committed bundle')
  assert.equal(String(readFileSync(flowChunk)), 'committed chunk')
  restoreClientArtifacts({ bundlePath: flowBundle, chunkPath: flowChunk, committed: committedFiles })
  assert.equal(String(readFileSync(flowBundle)), 'committed bundle')
  assert.equal(String(readFileSync(flowChunk)), 'committed chunk')

  // 3. The CLI wiring: rebuilt bundle/chunk are read after the build ran and the
  //    freshness predicate gets those `rebuilt` values; a failed build is rolled
  //    back. (Formatted with \s* so the gate can keep being refactored.)
  assert.match(VERIFY_SOURCE, /rebuildClientArtifacts\(/u)
  assert.match(VERIFY_SOURCE, /const rebuiltBundle = readFileSync\(bundlePath\)/u)
  assert.match(VERIFY_SOURCE, /rebuiltChunk\s*=\s*rebuiltClientChunk\(\s*built\s*,\s*chunkPath\s*\)/u)
  assert.match(VERIFY_SOURCE, /rebuilt:\s*\{\s*bundle:\s*rebuiltBundle,\s*chunk:\s*rebuiltChunk\s*\}/u)
  assert.match(VERIFY_SOURCE, /restoreClientArtifacts\(\{\s*bundlePath,\s*chunkPath,\s*committed:/u)

  // 4. Behavioural half through the same predicate: committed artifacts vs a fresh
  //    build are green, and a one-byte-different committed chunk is red.
  const fresh = build({ output: join(tempDir('dsh-gate-fresh-'), 'client.js'), log: false })
  const rebuilt = {
    bundle: readFileSync(fresh.output),
    chunk: rebuiltClientChunk(fresh, fresh.chunk.output)
  }
  assert.notEqual(rebuilt.chunk, null, 'the fresh build must report its emitted chunk')
  const green = checkClientArtifactFreshness({
    committed: { bundle: readFileSync(BUNDLE), chunk: readFileSync(CHUNK) },
    rebuilt
  })
  assert.deepEqual(green.problems, [])
  const staleCommitted = Buffer.from(readFileSync(CHUNK))
  staleCommitted[0] ^= 0x01
  const red = checkClientArtifactFreshness({
    committed: { bundle: readFileSync(BUNDLE), chunk: staleCommitted },
    rebuilt
  })
  assert.equal(red.ok, false)
  assert.deepEqual(red.problems, [
    'lib/client.xterm.js was stale (the build changed it). Run `npm run build:client` and commit the chunk.'
  ])
  // A build that stopped emitting the chunk is a distinct failure through the
  // same data flow (rebuilt.chunk === null).
  const notEmitted = checkClientArtifactFreshness({
    committed: { bundle: readFileSync(BUNDLE), chunk: readFileSync(CHUNK) },
    rebuilt: { bundle: rebuilt.bundle, chunk: rebuiltClientChunk({ chunks: [] }, CHUNK) }
  })
  assert.equal(notEmitted.ok, false)
  assert.match(notEmitted.problems[0], /did not regenerate lib\/client\.xterm\.js/u)
})

test('a stale chunk is a red gate naming the rebuild command (and so is a stale bundle)', () => {
  const green = checkClientArtifactFreshness({
    committed: { bundle: 'bundle-bytes', chunk: 'chunk-bytes' },
    rebuilt: { bundle: 'bundle-bytes', chunk: 'chunk-bytes' }
  })
  assert.equal(green.ok, true)
  assert.deepEqual(green.problems, [])

  const staleChunk = checkClientArtifactFreshness({
    committed: { bundle: 'bundle-bytes', chunk: 'old chunk bytes' },
    rebuilt: { bundle: 'bundle-bytes', chunk: 'new chunk bytes' }
  })
  assert.equal(staleChunk.ok, false)
  assert.deepEqual(staleChunk.problems, [
    'lib/client.xterm.js was stale (the build changed it). Run `npm run build:client` and commit the chunk.'
  ])

  const staleBundle = checkClientArtifactFreshness({
    committed: { bundle: 'old bundle bytes', chunk: 'chunk-bytes' },
    rebuilt: { bundle: 'new bundle bytes', chunk: 'chunk-bytes' }
  })
  assert.equal(staleBundle.ok, false)
  assert.deepEqual(staleBundle.problems, [
    'lib/client.js was stale (the build changed it). Run `npm run build:client` and commit the bundle.'
  ])
})

test('a missing committed chunk and a build that stopped emitting it are distinct failures', () => {
  const missing = checkClientArtifactFreshness({
    committed: { bundle: 'bundle-bytes', chunk: null },
    rebuilt: { bundle: 'bundle-bytes', chunk: null }
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.problems.length, 1)
  assert.match(missing.problems[0], /lib\/client\.xterm\.js is missing/u)
  assert.match(missing.problems[0], /npm run build:client/u)

  // The committed chunk exists but the build no longer writes one: the marker in
  // 05-vendor-xterm.js was probably removed while the artifact was left behind.
  const notEmitted = checkClientArtifactFreshness({
    committed: { bundle: 'bundle-bytes', chunk: 'chunk-bytes' },
    rebuilt: { bundle: 'bundle-bytes', chunk: null }
  })
  assert.equal(notEmitted.ok, false)
  assert.equal(notEmitted.problems.length, 1)
  assert.match(notEmitted.problems[0], /build did not regenerate lib\/client\.xterm\.js/u)
  assert.match(notEmitted.problems[0], /@vendor-chunk:/u)
})

test('one byte over either cap fails; exactly at the cap passes', () => {
  const atCap = checkClientArtifactSizes({
    bundleBytes: PINNED_CAPS.bundle,
    chunkBytes: PINNED_CAPS.chunk
  })
  assert.equal(atCap.ok, true)
  assert.deepEqual(atCap.problems, [])

  const over = checkClientArtifactSizes({
    bundleBytes: PINNED_CAPS.bundle + 1,
    chunkBytes: PINNED_CAPS.chunk + 1
  })
  assert.equal(over.ok, false)
  assert.deepEqual(over.problems, [
    `lib/client.js is ${PINNED_CAPS.bundle + 1} B, over the ${PINNED_CAPS.bundle} B cap by 1 B`,
    `lib/client.xterm.js is ${PINNED_CAPS.chunk + 1} B, over the ${PINNED_CAPS.chunk} B cap by 1 B`
  ])
  // The chunk cap alone going red does not need the bundle to fail too.
  const chunkOnly = checkClientArtifactSizes({ bundleBytes: 1, chunkBytes: PINNED_CAPS.chunk + 1 })
  assert.deepEqual(chunkOnly.problems, [
    `lib/client.xterm.js is ${PINNED_CAPS.chunk + 1} B, over the ${PINNED_CAPS.chunk} B cap by 1 B`
  ])
})

// ── 3b. @vendor-chunk fail-closed: a bad marker never touches the artifacts ──
//
// w5a-chunk F3-C5: none of these error branches had a direct test, so deleting
// the validation kept the suite green. Every case builds fixture parts into a
// temp directory (the real `lib/client` tree is never read for these) and asserts
// the fail-closed property AND the write ordering: no output file may exist after
// a failed build (w5a-chunk F2 / w5a-buildstrip B2).

/** A parts fixture directory; returns { parts, output }. */
function chunkFixtureDir(files) {
  const root = tempDir('dsh-chunk-fixture-')
  const parts = join(root, 'parts')
  const out = join(root, 'out')
  mkdirSync(parts)
  mkdirSync(out)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(parts, name), text)
  return { parts, output: join(out, 'client.js') }
}

/** The bundle + chunk files a fixture build would have written into `output`'s dir. */
function emittedPaths(output) {
  return [output, join(dirname(output), 'client.xterm.js')]
}

test('a @vendor-chunk marker with an illegal file name fails before anything is written', () => {
  const { parts, output } = chunkFixtureDir({
    '10-bad.js': '// part: 10-bad -- fixture\n// @vendor-chunk: ../evil.js\n'
  })
  assert.throws(
    () => build({ output, log: false, dir: parts }),
    /is not a client\.<name>\.js chunk file name/u
  )
  for (const file of emittedPaths(output)) assert.equal(existsSync(file), false, `${file} must not exist after a failed build`)
})

test('two parts claiming the same chunk fail before anything is written', () => {
  const { parts, output } = chunkFixtureDir({
    '10-first.js': '// part: 10-first -- fixture\n// @vendor-chunk: client.xterm.js\n// @vendor: @xterm/xterm lib/xterm.js as __vendorFirst\n',
    '20-second.js': '// part: 20-second -- fixture\n// @vendor-chunk: client.xterm.js\n// @vendor: @xterm/xterm lib/xterm.js as __vendorSecond\n'
  })
  assert.throws(
    () => build({ output, log: false, dir: parts }),
    /chunk client\.xterm\.js is already built from lib\/client\/10-first\.js/u
  )
  for (const file of emittedPaths(output)) assert.equal(existsSync(file), false)
})

test('a chunk marker with no following @vendor marker fails before anything is written', () => {
  const { parts, output } = chunkFixtureDir({
    '10-orphan.js': '// part: 10-orphan -- fixture\n// @vendor-chunk: client.xterm.js\nconst orphan = 1\n'
  })
  assert.throws(
    () => build({ output, log: false, dir: parts }),
    /has no following "\/\/ @vendor:" marker/u
  )
  for (const file of emittedPaths(output)) assert.equal(existsSync(file), false)
})

test('a marker placed after the @vendor lines fails before the bundle is written (F2 write order)', () => {
  // The bundle renders and parses fine in this shape; the OLD builder had already
  // written lib/client.js by the time it discovered the empty chunk group (w5a
  // F2). Two-phase render/validate/write must leave both artifacts untouched.
  const { parts, output } = chunkFixtureDir({
    '10-vendor-then-marker.js':
      '// part: 10-vendor-then-marker -- fixture\n' +
      '// @vendor: @xterm/xterm lib/xterm.js as __vendorXterm\n' +
      '// @vendor-chunk: client.xterm.js\n'
  })
  assert.throws(
    () => build({ output, log: false, dir: parts }),
    /has no following "\/\/ @vendor:" marker/u
  )
  for (const file of emittedPaths(output)) assert.equal(existsSync(file), false)
})

// ── 4. wiring: verify.mjs runs both checks before the package gates ─────────

test('verify.mjs enforces chunk freshness and both caps before the package gates and the suite', () => {
  const at = (needle) => {
    const index = VERIFY_SOURCE.indexOf(needle)
    assert.ok(index > 0, `scripts/verify.mjs is missing ${needle}`)
    return index
  }
  // Match the call sites, not the exported function declarations.
  const freshnessAt = at('const freshness = checkClientArtifactFreshness({')
  const sizesAt = at('const sizes = checkClientArtifactSizes({')
  const packagesAt = at('const packageFreshness = checkPackageFreshness({ root })')
  const suiteAt = at('await runTestSuite()')
  assert.ok(freshnessAt < sizesAt, 'freshness must be checked before the size caps')
  assert.ok(sizesAt < packagesAt, 'the client artifacts must fail before the split-package builds run')
  assert.ok(packagesAt < suiteAt, 'the cheap artifact gates must fail before the ~1.5-minute suite')
  assert.match(VERIFY_SOURCE, /lib\/client\.xterm\.js/u, 'verify.mjs must name the chunk path')
  // The caps are a reviewed budget, not a knob for making the gate green.
  assert.match(VERIFY_SOURCE, /Root-approved/u, 'the cap comment must record the root-approved budget change')
  assert.match(VERIFY_SOURCE, /never a "make verify green" edit/u, 'the cap comment must say caps cannot be raised to pass')
})

// ── 5. chunk identity: every spelling must agree (w7a F-08) ────────────────
//
// The same identity is spelled in four places that are only connected at build
// and load time:
//   1. `package.json` `name` -- the module id of the whole client package;
//   2. `lib/client/00-header.js`: the loader module `id` plus the `name` constant
//      the loader uses as the chunk owner id (require.async specifier context and
//      the boot-graph URL derivation both key off it);
//   3. `scripts/build-client.mjs` `renderVendorChunk`: it registers the generated
//      chunk under `manifest.name` with `chunk: group.fileName` (the marker);
//   4. `lib/client/05-vendor-xterm.js`: `./client.xterm.js`,
//      `client.xterm.js`, the `@vendor-chunk` marker itself, and the page global
//      the generated chunk parks its exports on for the plain-script fallback.
// Renaming any one of them still builds and leaves most of the suite green, and
// only fails at runtime when the first terminal opens (the chunk "loads but never
// registers", or the fallback URL 404s). This gate binds them; the reverse
// fixture at the bottom proves a one-value drift is red.
const HEADER = readFileSync(join(ROOT, 'lib', 'client', '00-header.js'), 'utf8')
const LOADER = readFileSync(join(ROOT, 'lib', 'client', '05-vendor-xterm.js'), 'utf8')
const BUILD_SOURCE = readFileSync(join(ROOT, 'scripts', 'build-client.mjs'), 'utf8')
const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const GENERATED_CHUNK = readFileSync(CHUNK, 'utf8')

function capture(source, pattern, what) {
  const match = pattern.exec(source)
  assert.ok(match, `could not read ${what}`)
  return match[1]
}

/** The chunk identity values as spelled in each of the four places (live tree). */
function liveChunkIdentity() {
  const registration =
    /window\.__ModuleLoader__\.load\(\{\s*id:\s*("(?:[^"\\]|\\.)*"),\s*chunk:\s*("(?:[^"\\]|\\.)*")/u.exec(GENERATED_CHUNK)
  assert.ok(registration, 'lib/client.xterm.js must carry the __ModuleLoader__.load({ id, chunk }) registration')
  const parked = /globalThis\[("(?:[^"\\]|\\.)*")\] = exported/u.exec(GENERATED_CHUNK)
  assert.ok(parked, 'lib/client.xterm.js must park its exports on a global for the plain-script fallback')
  return {
    manifestName: MANIFEST.name,
    headerId: capture(HEADER, /__ModuleLoader__\.load\(\{\s*\n\s*id: '([^']+)'/u, 'the 00-header module id'),
    headerName: capture(HEADER, /const name = '([^']+)'/u, 'the 00-header `name` constant'),
    chunkSpecifier: capture(LOADER, /const TERMINAL_VENDOR_CHUNK = '([^']+)'/u, '05 TERMINAL_VENDOR_CHUNK'),
    chunkFileName: capture(LOADER, /const TERMINAL_VENDOR_CHUNK_FILE = '([^']+)'/u, '05 TERMINAL_VENDOR_CHUNK_FILE'),
    markerFileName: capture(LOADER, /^\s*\/\/ @vendor-chunk: (\S+)\s*$/mu, 'the 05 @vendor-chunk marker'),
    vendorGlobal: capture(LOADER, /const TERMINAL_VENDOR_GLOBAL = '([^']+)'/u, '05 TERMINAL_VENDOR_GLOBAL'),
    buildGlobal: capture(BUILD_SOURCE, /const TERMINAL_VENDOR_GLOBAL = '([^']+)'/u, 'the build script vendor global'),
    builtChunkId: JSON.parse(registration[1]),
    builtChunkChunk: JSON.parse(registration[2]),
    builtChunkGlobal: JSON.parse(parked[1])
  }
}

/**
 * One readable problem per drifted identity pairing. Takes the values as input so
 * the reverse fixture can mutate one at a time in memory -- the live tree is never
 * touched by the red proof.
 */
function chunkIdentityProblems(identity) {
  const problems = []
  const expect = (actual, expected, message) => {
    if (actual !== expected) {
      problems.push(`${message}: found ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`)
    }
  }
  expect(identity.headerId, identity.manifestName, '00-header module id must equal package.json name')
  expect(identity.headerName, identity.headerId, '00-header `name` constant must equal the module id (chunk owner id)')
  expect(identity.chunkSpecifier, `./${identity.chunkFileName}`, '05 TERMINAL_VENDOR_CHUNK must be "./" plus TERMINAL_VENDOR_CHUNK_FILE')
  expect(identity.markerFileName, identity.chunkFileName, 'the @vendor-chunk marker must name TERMINAL_VENDOR_CHUNK_FILE')
  expect(identity.builtChunkChunk, identity.chunkFileName, 'the generated chunk must register the file name 05 loads')
  expect(identity.builtChunkId, identity.manifestName, 'the generated chunk must register under the module id')
  expect(identity.builtChunkGlobal, identity.vendorGlobal, 'the generated chunk must park its exports on the global 05 reads')
  expect(identity.buildGlobal, identity.vendorGlobal, 'scripts/build-client.mjs must emit the global 05 reads')
  return problems
}

test('the chunk identity is bound across manifest, header, loader and generated chunk (w7a F-08)', () => {
  assert.deepEqual(chunkIdentityProblems(liveChunkIdentity()), [])
  // Pin the build wiring that connects place 1 to place 3: the registered id is
  // derived from the manifest and the chunk name from the marker, not literals
  // that merely happen to match today.
  assert.match(BUILD_SOURCE, /renderVendorChunk\(group, manifest\.name\)/u)
  assert.match(BUILD_SOURCE, /id: \$\{JSON\.stringify\(ownerId\)\}/u)
  assert.match(BUILD_SOURCE, /chunk: \$\{JSON\.stringify\(group\.fileName\)\}/u)
})

test('renaming any one chunk identity value turns the gate red (in-memory reverse fixture)', () => {
  const identity = liveChunkIdentity()
  const mutations = [
    ['package.json name', { manifestName: '@looooong/dsh-ssh-renamed' }],
    ['00-header module id', { headerId: '@looooong/dsh-ssh-renamed' }],
    ['00-header name constant', { headerName: '@looooong/dsh-ssh-renamed' }],
    ['05 require.async specifier', { chunkSpecifier: './client.vendor.js' }],
    ['05 chunk file constant', { chunkFileName: 'client.vendor.js' }],
    ['05 @vendor-chunk marker', { markerFileName: 'client.vendor.js' }],
    ['05 fallback global', { vendorGlobal: '__dshSshTerminalVendorOld' }],
    ['build script fallback global', { buildGlobal: '__dshSshTerminalVendorOld' }],
    ['generated chunk module id', { builtChunkId: '@looooong/dsh-ssh-renamed' }],
    ['generated chunk file name', { builtChunkChunk: 'client.vendor.js' }],
    ['generated chunk fallback global', { builtChunkGlobal: '__dshSshTerminalVendorOld' }]
  ]
  for (const [what, patch] of mutations) {
    const problems = chunkIdentityProblems({ ...identity, ...patch })
    assert.ok(problems.length > 0, `renaming the ${what} must turn the identity gate red`)
  }
  // The unmutated fixture is green: the reverse proof is not vacuous.
  assert.deepEqual(chunkIdentityProblems(identity), [])
})
