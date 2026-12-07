// `node --test test/gate-package-freshness.test.mjs`
//
// 0.6.0 split-package artifact freshness (package-artifact-freshness P2).
//
// `packages/<name>/client.js` is a generated, committed artifact: the deterministic
// concat of `packages/<name>/client/*.js` (terminal/files) or of the root
// `lib/client/*.js` with the loader id restamped (client). It is checked in so the
// DSH Web shell can load it as a classic script, but nothing used to prove the
// committed bytes match the sources -- an edited part without a rebuild shipped a
// stale UI. (The same class of bug hit `lib/client.js`; `scripts/verify.mjs` already
// rebuilds and byte-compares that bundle before the test suite runs.)
//
// Two properties are pinned here:
//   1. every package build is deterministic and the committed artifact equals a
//      fresh build of the live parts (the failure message names the rebuild
//      command);
//   2. the build scripts accept an explicit `output` path, so the check builds into
//      a temp directory and never writes the repository it is checking (that used
//      to be test-writes-repo P3: `test/core-terminal-client.test.mjs` overwrote the
//      tracked bundle and restored it only on failure).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as buildTerminal } from '../packages/terminal/scripts/build-client.mjs'
import { build as buildFiles } from '../packages/files/scripts/build-client.mjs'
import { build as buildClient } from '../packages/client/scripts/build.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')

const TARGETS = [
  {
    name: 'terminal',
    artifact: 'packages/terminal/client.js',
    rebuild: 'node packages/terminal/scripts/build-client.mjs',
    build: buildTerminal
  },
  {
    name: 'files',
    artifact: 'packages/files/client.js',
    rebuild: 'node packages/files/scripts/build-client.mjs',
    build: buildFiles
  },
  {
    name: 'client',
    artifact: 'packages/client/client.js',
    rebuild: 'node packages/client/scripts/build.mjs',
    build: buildClient
  }
]

for (const target of TARGETS) {
  test(`${target.name}: committed ${target.artifact} equals a fresh build of its parts`, async () => {
    const artifact = join(ROOT, target.artifact)
    const committed = await readFile(artifact)
    const before = await stat(artifact)
    const dir = await mkdtemp(join(tmpdir(), `dsh-${target.name}-freshness-`))
    try {
      const result = target.build({ output: join(dir, 'client.js'), log: false })
      const fresh = await readFile(result.output)
      assert.equal(result.bytes, committed.length, `${target.artifact}: build size drifted from the committed artifact`)
      assert.equal(
        sha(fresh),
        sha(committed),
        `${target.artifact} is stale: its source parts changed after the last build. Rebuild with \`${target.rebuild}\` and commit the artifact.`
      )
      const after = await stat(artifact)
      assert.equal(await readFile(artifact).then(sha), sha(committed), 'the freshness check must not modify the tracked artifact')
      assert.equal(after.mtimeMs, before.mtimeMs, 'building to a temp output must not touch the tracked artifact')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
}

// The aggregate package build and the root build must stay textually aligned:
// the audit found `packages/client/client.js` drifting because its build script
// kept the old `see root THIRD_PARTY_NOTICES.md` vendor banner after the root
// build renamed it to `see THIRD_PARTY_NOTICES.md`. That is invisible to the
// byte-compare above (both sides had been regenerated from the same old script),
// so pin the shared transform import and the banner text here.
test('aggregate build shares the root transforms and vendor banner text', async () => {
  const rootScript = await readFile(join(ROOT, 'scripts', 'build-client.mjs'), 'utf8')
  const aggregateScript = await readFile(join(ROOT, 'packages', 'client', 'scripts', 'build.mjs'), 'utf8')
  assert.match(
    aggregateScript,
    /from '\.\.\/\.\.\/\.\.\/scripts\/build-client\.mjs'/u,
    'the aggregate build must reuse the root build transforms instead of copying them'
  )
  for (const [name, source] of [
    ['scripts/build-client.mjs', rootScript],
    ['packages/client/scripts/build.mjs', aggregateScript]
  ]) {
    assert.match(source, /-- MIT, see THIRD_PARTY_NOTICES\.md/u, `${name}: vendor banner text changed`)
    assert.doesNotMatch(source, /see root THIRD_PARTY_NOTICES/u, `${name}: the old "see root ..." vendor banner is back`)
  }
})
