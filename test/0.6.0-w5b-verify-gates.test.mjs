// 0.6.0 Wave 5B: the verify client-artifact gate's safety paths.
//
// `scripts/verify.mjs` gate 2 rebuilds `lib/client.js` + `lib/client.xterm.js`
// in place and compares them with the committed bytes. Two Wave 5A findings are
// covered here:
//
//   F2 / buildstrip B2 (verify half): the client build can fail *after* it has
//     already overwritten `lib/client.js` (it writes the bundle before it
//     renders/validates the chunk), and the old restore logic only ran on a
//     freshness mismatch -- a build that throws left the working tree dirty.
//     `rebuildClientArtifacts()` restores both committed artifacts on any build
//     failure; the tests below drive it with a fixture directory instead of a
//     real (slow) build.
//
//   F4: the "build stopped emitting the chunk" red path existed only in the
//     freshness predicate unit tests: the CLI read `lib/client.xterm.js` straight
//     off disk, so a build that stopped emitting it compared the old committed
//     chunk with itself. verify.mjs now takes the build's return value and
//     `rebuiltClientChunk()` maps "not emitted" to `null`, which the predicate
//     already reports. The tests drive that exact CLI decision.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkClientArtifactFreshness,
  rebuildClientArtifacts,
  rebuiltClientChunk,
  restoreClientArtifacts
} from '../scripts/verify.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const VERIFY_SOURCE = readFileSync(join(ROOT, 'scripts', 'verify.mjs'), 'utf8')
const tempRoots = []
const tempDir = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}
after(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true })
})

/** A fixture artifact pair with committed bytes plus a build callback. */
function artifactFixture({ build }) {
  const dir = tempDir('dsh-w5b-verify-')
  const bundlePath = join(dir, 'client.js')
  const chunkPath = join(dir, 'client.xterm.js')
  const committed = { bundle: Buffer.from('committed bundle'), chunk: Buffer.from('committed chunk') }
  writeFileSync(bundlePath, committed.bundle)
  writeFileSync(chunkPath, committed.chunk)
  return { dir, bundlePath, chunkPath, committed, build }
}

const readIfPresent = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

test('a failed build restores both committed artifacts (the gate never dirties the tree)', () => {
  const { bundlePath, chunkPath, committed } = artifactFixture({})
  // The real failure shape: the bundle was already written when chunk
  // generation/validation aborts, so only a restore keeps the pair committed.
  assert.throws(
    () => rebuildClientArtifacts({
      bundlePath,
      chunkPath,
      committed,
      build: () => {
        writeFileSync(bundlePath, 'half-written new bundle')
        writeFileSync(chunkPath, 'half-written new chunk')
        throw new Error('the chunk does not parse after generation')
      }
    }),
    /the chunk does not parse after generation/u
  )
  assert.equal(readIfPresent(bundlePath), 'committed bundle', 'the bundle must be restored after a failed build')
  assert.equal(readIfPresent(chunkPath), 'committed chunk', 'the chunk must be restored after a failed build')
})

test('a failed build that only managed to write the bundle still leaves both artifacts committed', () => {
  const { bundlePath, chunkPath, committed } = artifactFixture({})
  assert.throws(
    () => rebuildClientArtifacts({
      bundlePath,
      chunkPath,
      committed,
      build: () => {
        writeFileSync(bundlePath, 'new bundle written before the chunk failed')
        throw new Error('chunk stage failed')
      }
    }),
    /chunk stage failed/u,
    'the original build error must surface (with the rebuild hint printed by main())'
  )
  assert.equal(readIfPresent(bundlePath), 'committed bundle')
  assert.equal(readIfPresent(chunkPath), 'committed chunk')
})

test('a successful build keeps the rebuilt artifacts', () => {
  const { bundlePath, chunkPath, committed } = artifactFixture({})
  const built = rebuildClientArtifacts({
    bundlePath,
    chunkPath,
    committed,
    build: () => {
      writeFileSync(bundlePath, 'fresh bundle')
      writeFileSync(chunkPath, 'fresh chunk')
      return { chunks: [{ output: chunkPath }] }
    }
  })
  assert.deepEqual(built.chunks, [{ output: chunkPath }])
  assert.equal(readIfPresent(bundlePath), 'fresh bundle')
  assert.equal(readIfPresent(chunkPath), 'fresh chunk')
  // restore is idempotent: a committed tree is not rewritten spuriously.
  restoreClientArtifacts({ bundlePath, chunkPath, committed })
  assert.equal(readIfPresent(bundlePath), 'committed bundle')
  assert.equal(readIfPresent(chunkPath), 'committed chunk')
})

test('"the build stopped emitting the chunk" is a CLI-reachable red path (F4)', () => {
  const { chunkPath, committed } = artifactFixture({})
  // The old committed chunk is still on disk, but the build return value says
  // it did not emit one. The CLI decision must be `rebuilt.chunk = null`, which
  // checkClientArtifactFreshness() already turns into the dedicated message.
  const rebuiltChunk = rebuiltClientChunk({ chunks: [] }, chunkPath)
  assert.equal(rebuiltChunk, null, 'a build with no chunks must report the chunk as not regenerated')
  const freshness = checkClientArtifactFreshness({
    committed,
    rebuilt: { bundle: committed.bundle, chunk: rebuiltChunk }
  })
  assert.equal(freshness.ok, false)
  assert.deepEqual(freshness.problems, [
    'the build did not regenerate lib/client.xterm.js: `scripts/build-client.mjs` must emit the chunk ' +
      'from the `// @vendor-chunk:` marker in lib/client/05-vendor-xterm.js.'
  ])

  // Emitted chunk: the bytes come from the file the build just wrote.
  writeFileSync(chunkPath, 'rebuilt chunk bytes')
  const built = { chunks: [{ output: chunkPath }] }
  assert.equal(rebuiltClientChunk(built, chunkPath).toString(), 'rebuilt chunk bytes')
  // A different artifact path is not the chunk this gate is about.
  assert.equal(rebuiltClientChunk({ chunks: [{ output: join(dirname(chunkPath), 'client.other.js') }] }, chunkPath), null)
})

test('verify.mjs wires the rollback and the build-return emission check', () => {
  const at = (needle) => {
    const index = VERIFY_SOURCE.indexOf(needle)
    assert.ok(index > 0, `scripts/verify.mjs is missing ${needle}`)
    return index
  }
  // The build is driven through the rollback helper, not a raw run()/read pair.
  assert.match(VERIFY_SOURCE, /built = rebuildClientArtifacts\(\{/u, 'the build must go through the rollback helper')
  assert.ok(!/run\('build: regenerating the client bundle'/u.test(VERIFY_SOURCE), 'the old raw subprocess build call must stay gone')
  // Emission comes from the build result, never from "the file happens to exist".
  assert.match(VERIFY_SOURCE, /const rebuiltChunk = rebuiltClientChunk\(built, chunkPath\)/u)
  assert.ok(
    !/const rebuiltChunk = readFileSync\(chunkPath\)/u.test(VERIFY_SOURCE),
    'reading the chunk off disk cannot distinguish a stale committed file from a build that emitted it'
  )
  // Both failure paths restore before they fail.
  const freshnessBlock = VERIFY_SOURCE.slice(
    at('const freshness = checkClientArtifactFreshness({'),
    at("console.log('client artifacts: up to date")
  )
  assert.match(freshnessBlock, /restoreClientArtifacts\(/u, 'a freshness failure must restore the committed artifacts')
  assert.ok(
    at('restoreClientArtifacts({ bundlePath, chunkPath, committed: { bundle: committedBundle, chunk: committedChunk } })') > at('built = rebuildClientArtifacts({'),
    'the freshness rollback must run after the rebuild attempt'
  )
  // The failure message must carry the action a developer needs.
  assert.match(VERIFY_SOURCE, /fix the build error and run `npm run build:client` to rebuild them/u)
  assert.match(VERIFY_SOURCE, /The committed client artifacts were restored/u)
})
