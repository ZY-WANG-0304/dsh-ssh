// `node --test test/0.6.0-w7a-build-atomic.test.mjs`
//
// Regression tests for w7a-client-audit F-06 (w7b-build-atomic): a failed
// artifact commit must never leave the working tree half-updated.
//
// `scripts/build-client.mjs` renders and parses the bundle and every chunk
// first, then `commitArtifacts` writes each artifact to a same-directory temp
// file and renames the temp files over the targets one by one. Before the fix,
// a failure on the *second* rename (the xterm chunk) left the first target
// (lib/client.js) already replaced: the tree ended up with the new bundle and
// the old chunk while the thrown error looked like a clean "nothing written".
// Windows makes that realistic (an indexer/AV/editor holds the target open and
// rename fails with EBUSY/EPERM), and `npm run verify` was the only caller that
// restored the two artifacts afterwards.
//
// These tests must never touch the repository artifacts: every case lays out
// old/new targets in its own temp directory. A rename failure is induced
// realistically by making the target an existing directory -- rename(file,
// directory) fails on every platform (EPERM on Windows, EISDIR on POSIX) -- and
// it happens after the temp files were warmed, i.e. in the commit phase, exactly
// like the failure F-06 describes.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { build, commitArtifacts } from '../scripts/build-client.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')

function makeTree() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-build-atomic-'))
  return {
    root,
    bundle: path.join(root, 'client.js'),
    chunk: path.join(root, 'client.xterm.js'),
    /** Sorted names in the fixture root: exactly the targets when no debris is left. */
    entries: () => readdirSync(root).sort(),
    dispose: () => rmSync(root, { recursive: true, force: true })
  }
}

/** The two artifacts in commit order: the bundle first, then the chunk (F-06 order). */
function artifacts(tree) {
  return [
    { output: tree.bundle, text: 'NEW BUNDLE' },
    { output: tree.chunk, text: 'NEW CHUNK' }
  ]
}

test('a failed chunk rename rolls the already-renamed bundle back to its old bytes (F-06)', () => {
  const tree = makeTree()
  try {
    writeFileSync(tree.bundle, 'OLD BUNDLE')
    mkdirSync(tree.chunk) // second rename fails: the chunk target is a directory
    assert.throws(() => commitArtifacts(artifacts(tree)))
    assert.equal(
      readFileSync(tree.bundle, 'utf8'),
      'OLD BUNDLE',
      'the bundle was renamed before the chunk failed and must be rolled back'
    )
    assert.ok(statSync(tree.chunk).isDirectory(), 'the failing chunk target must be untouched')
    assert.deepEqual(tree.entries(), ['client.js', 'client.xterm.js'], 'no temp files or debris may survive')
  } finally {
    tree.dispose()
  }
})

test('a successful commit replaces both targets and leaves no temp files', () => {
  const tree = makeTree()
  try {
    writeFileSync(tree.bundle, 'OLD BUNDLE')
    writeFileSync(tree.chunk, 'OLD CHUNK')
    commitArtifacts(artifacts(tree))
    assert.equal(readFileSync(tree.bundle, 'utf8'), 'NEW BUNDLE')
    assert.equal(readFileSync(tree.chunk, 'utf8'), 'NEW CHUNK')
    assert.deepEqual(tree.entries(), ['client.js', 'client.xterm.js'], 'a successful commit must not leave temp files')
  } finally {
    tree.dispose()
  }
})

test('a failed first rename leaves every target untouched and cleans the warmed temp files', () => {
  const tree = makeTree()
  try {
    mkdirSync(tree.bundle) // first rename fails before any target is replaced
    writeFileSync(tree.chunk, 'OLD CHUNK')
    assert.throws(() => commitArtifacts(artifacts(tree)))
    assert.ok(statSync(tree.bundle).isDirectory(), 'the failing bundle target must be untouched')
    assert.equal(readFileSync(tree.chunk, 'utf8'), 'OLD CHUNK', 'the later target must never be touched')
    assert.deepEqual(tree.entries(), ['client.js', 'client.xterm.js'], 'both warmed temp files must be cleaned up')
  } finally {
    tree.dispose()
  }
})

test('a failed chunk rename restores a bundle that the build created from nothing', () => {
  // First build on a clean checkout (or after an artifact was deleted): the
  // bundle did not exist before, so rolling back means removing it again --
  // "all old" is "neither artifact exists", never a brand-new bundle alone.
  const tree = makeTree()
  try {
    assert.equal(existsSync(tree.bundle), false)
    mkdirSync(tree.chunk) // second rename fails
    assert.throws(() => commitArtifacts(artifacts(tree)))
    assert.equal(existsSync(tree.bundle), false, 'the bundle did not exist before and must not survive the failed commit')
    assert.ok(statSync(tree.chunk).isDirectory(), 'the failing chunk target must be untouched')
    assert.deepEqual(tree.entries(), ['client.xterm.js'], 'no temp files or debris may survive')
  } finally {
    tree.dispose()
  }
})

test('the real build() keeps the previous artifact pair when the chunk rename fails (F-06 end to end)', () => {
  // Same promise at the caller: `npm run build:client` must leave the tree
  // byte-identical when the chunk rename fails, not trust `npm run verify` to
  // restore it later. The fixture is a temp copy of the real client parts, so
  // the repository artifacts are never written.
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-build-atomic-e2e-'))
  const partsDir = path.join(root, 'parts')
  const out = path.join(root, 'out')
  cpSync(path.join(repoRoot, 'lib', 'client'), partsDir, { recursive: true })
  mkdirSync(out)
  const output = path.join(out, 'client.js')
  const chunk = path.join(out, 'client.xterm.js')
  try {
    const baseline = build({ output, log: false, dir: partsDir })
    assert.equal(baseline.chunk.output, chunk, 'fixture assumption: the chunk is written next to the bundle')
    const oldBundle = readFileSync(output)

    // Make the next build render a DIFFERENT bundle, so "rolled back" and "left
    // the new bundle" are distinguishable by bytes, then make the chunk target a
    // directory so the second rename fails after the bundle was already replaced.
    writeFileSync(path.join(partsDir, '98-probe.js'), '// part: 98-probe -- w7a F-06 fixture\nvar __w7bProbe = 1\n')
    rmSync(chunk)
    mkdirSync(chunk)

    assert.throws(() => build({ output, log: false, dir: partsDir }))
    assert.deepEqual(readFileSync(output), oldBundle, 'build() must roll the already-replaced bundle back')
    assert.ok(statSync(chunk).isDirectory(), 'the failing chunk target must be untouched')
    assert.deepEqual(readdirSync(out).sort(), ['client.js', 'client.xterm.js'], 'no temp files or debris may survive')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
