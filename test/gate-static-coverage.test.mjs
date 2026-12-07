// 0.6.0 gate coverage: the static gates must actually see the split packages.
//
// The 0.6.0 split moved real shipped code from `lib/` to `packages/<name>/`, and
// added two new shapes under `packages/`: build output (`client.js`, never hand
// edited) and generated `vendor/` copies of root `lib/` files (banner +
// byte-identical body). A gate that keeps scanning only `lib/` would silently go
// blind for everything moved, and a gate that scans the copies would duplicate
// findings at shifted line numbers -- so both halves are pinned here, with
// fixtures (the real tree is covered by the running gate tests, not this file):
//   * `scripts/check.mjs` parses `packages/**` minus `vendor/` and the generated
//     bundles, and rejects a part whose `// part:` header is missing (the header
//     is stripped at build time, so nothing else can notice a typo);
//   * `scripts/audit-timers.mjs` audits both client part trees and both host
//     trees, but not `vendor/` or whole-file artifact bundles;
//   * `scripts/check-fire-and-forget.mjs` does the same for detached promises,
//     and a `void` call is handled when its last `.then()` carries a second
//     (rejection) argument -- W9-4's rule, which had to learn the `.then(ok, onRejected)`
//     shape instead of asking for a `.catch` that the code does not need.
// A final section pins the fail-fast order in `scripts/verify.mjs`: the cheap
// freshness gates must run before the ~1.5-minute suite, or a stale bundle is
// reported only after the slowest step, and the tarball must stay inside a size
// budget instead of only listing its files.
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import {
  checkFiles,
  collectFiles,
  partDirs,
  repoRoot as checkRoot,
  SCAN_ROOTS
} from '../scripts/check.mjs'
import {
  auditTimers,
  packageClientDirs,
  scanSource as scanTimerSource,
  WHOLE_FILE_WHITELIST
} from '../scripts/audit-timers.mjs'
import {
  auditFireAndForget,
  DIR_SKIP,
  scanSource as scanFireAndForget,
  WHOLE_FILE_SKIP
} from '../scripts/check-fire-and-forget.mjs'

const CHECK_GATE = join(checkRoot, 'scripts', 'check.mjs')
const tempRoots = []
after(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true })
})

/** A throw-away directory tree from `{ 'relative/path.js': content }`. */
function fixtureRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-gate-coverage-'))
  tempRoots.push(root)
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, name)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, 'utf8')
  }
  return root
}

/** Repo-relative POSIX labels of absolute paths under `root`. */
function labels(root, files) {
  return files.map((file) => relative(root, file).split(sep).join('/')).sort()
}

const PART = '// part: 00-a -- fixture part\nconst part = 1\n'
const VALID = 'export const value = 1\n'

// ── scripts/check.mjs ─────────────────────────────────────────────────────

test('check.mjs parses the split packages but skips vendor copies and generated bundles', () => {
  assert.ok(SCAN_ROOTS.includes('packages'), 'SCAN_ROOTS must cover the split packages')
  const root = fixtureRepo({
    'lib/a.js': VALID,
    'lib/client/00-a.js': PART,
    'lib/client.js': '// bundle\nconst bundle = 1\n',
    'bin/cli.js': VALID,
    'scripts/tool.mjs': VALID,
    'packages/terminal/index.js': VALID,
    'packages/terminal/client/00-a.js': PART,
    'packages/terminal/client.js': '// generated copy of the parts\nconst generated = 1\n',
    'packages/terminal/vendor/lib/a.js': '// banner\n' + VALID,
    'packages/terminal/node_modules/dep/index.js': VALID,
    'packages/terminal/.cache/out.js': VALID,
    'packages/terminal/README.md': 'not javascript'
  })
  assert.deepEqual(labels(root, collectFiles(root)), [
    'bin/cli.js',
    'lib/a.js',
    // The root bundle is parsed (it is what ships); its parts are not, because a
    // single part is an unterminated expression by design.
    'lib/client.js',
    'packages/terminal/index.js',
    'scripts/tool.mjs'
  ])
  assert.deepEqual(labels(root, partDirs(root)), ['lib/client', 'packages/terminal/client'])
})

test('check.mjs CLI fails loudly on a part without a // part: header', () => {
  const root = fixtureRepo({
    'lib/client/00-a.js': PART,
    'lib/client.js': '// bundle\nconst bundle = 1\n',
    'lib/main.js': VALID,
    'packages/terminal/index.js': VALID,
    'scripts/check.mjs': readFileSync(CHECK_GATE, 'utf8')
  })
  const gate = join(root, 'scripts', 'check.mjs')
  const green = spawnSync(process.execPath, [gate], { cwd: root, encoding: 'utf8' })
  assert.equal(green.status, 0, `stdout: ${green.stdout}\nstderr: ${green.stderr}`)
  assert.match(green.stdout, /check: \d+ file\(s\) parsed/u)

  // The header is the only thing the build strips; a typo leaves the bundle
  // byte-identical and every other gate green, so this red path is the point.
  writeFileSync(join(root, 'lib', 'client', '00-a.js'), 'const part = 1\n', 'utf8')
  const red = spawnSync(process.execPath, [gate], { cwd: root, encoding: 'utf8' })
  assert.equal(red.status, 1, `stdout: ${red.stdout}\nstderr: ${red.stderr}`)
  assert.match(red.stderr, /lib\/client\/00-a\.js: first line must be/u)
  assert.match(red.stderr, /part: <name> -- <concern>/u)
  assert.match(red.stderr, /1 part\(s\) with a missing or malformed/u)
})

test('checkFiles reports every unparsable file and keeps the pool going', async () => {
  const root = fixtureRepo({
    'lib/good-a.js': VALID,
    'lib/good-b.js': VALID,
    'lib/broken.js': 'export const = 1\n',
    'lib/good-c.js': VALID
  })
  const failures = await checkFiles(collectFiles(root), { root, concurrency: 2 })
  assert.deepEqual(failures.map((failure) => failure.file), ['lib/broken.js'])
  assert.match(failures[0].detail, /SyntaxError|Unexpected token/u)
})

// ── scripts/audit-timers.mjs ──────────────────────────────────────────────

test('the timer audit covers both client halves and both host trees, never the copies', () => {
  const root = fixtureRepo({
    'lib/client/00-a.js': 'export function start() {\n  setInterval(tick, 10)\n}\n',
    'lib/host.js': 'const handle = setTimeout(tick, 10)\n',
    'packages/terminal/client/10-a.js': 'export function start() {\n  setInterval(tick, 10)\n}\n',
    'packages/terminal/host.js': 'const handle = setTimeout(tick, 10)\n',
    'packages/terminal/vendor/lib/copy.js': 'setInterval(tick, 10)\n',
    'packages/terminal/client.js': 'setInterval(tick, 10)\n'
  })
  const { files, violations } = auditTimers({ root })
  assert.deepEqual(
    violations.map((item) => `${item.file}:${item.line}`).sort(),
    ['lib/client/00-a.js:2', 'lib/host.js:1', 'packages/terminal/client/10-a.js:2', 'packages/terminal/host.js:1']
  )
  assert.ok(!files.some((file) => file.includes('/vendor/')), `generated vendor copy scanned: ${JSON.stringify(files)}`)
  // The generated bundle is in the walk ledger (so a reader can see it was
  // considered) but its content is never scanned: the four violations above
  // would have doubled if it were.
  assert.ok(files.includes('packages/terminal/client.js'), 'the artifact should appear in the file ledger')
  assert.ok(!violations.some((item) => item.file === 'packages/terminal/client.js'))
})

test('the timer audit keeps an awaited sleep as a structural exemption, not a violation', () => {
  const { violations, exempt } = scanTimerSource(
    'lib/fixture.js',
    'export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))\n'
  )
  assert.deepEqual(violations, [])
  assert.equal(exempt.filter((item) => item.shape === 'sleep').length, 1)
})

test('the timer audit discovers the split packages client part directories', () => {
  const dirs = labels(checkRoot, packageClientDirs())
  assert.ok(dirs.includes('packages/terminal/client'), dirs.join(', '))
  assert.ok(dirs.includes('packages/files/client'), dirs.join(', '))
  // Whole-file exemptions exist for exactly the generated package bundles.
  const artifacts = WHOLE_FILE_WHITELIST.map((entry) => entry.file)
  for (const artifact of ['packages/terminal/client.js', 'packages/files/client.js', 'packages/client/client.js']) {
    assert.ok(artifacts.includes(artifact), `missing whole-file artifact exemption for ${artifact}`)
  }
})

// ── scripts/check-fire-and-forget.mjs ─────────────────────────────────────

test('the fire-and-forget audit covers package host code but skips shards and copies', () => {
  const root = fixtureRepo({
    'lib/bare.js': 'export function tick(state) {\n  void this.poll(state)\n}\n',
    'packages/terminal/host.js': 'export const refresh = (manager) => {\n  void manager.reload()\n}\n',
    'packages/terminal/client/10-a.js': 'void this.poll(state)\n',
    'packages/terminal/client.js': 'void this.poll(state)\n',
    'packages/terminal/vendor/lib/copy.js': 'void this.poll(state)\n'
  })
  assert.deepEqual(DIR_SKIP, ['lib/client'])
  const { files, findings } = auditFireAndForget({ root })
  assert.deepEqual(
    findings.map((item) => `${item.file}:${item.line}`).sort(),
    ['lib/bare.js:2', 'packages/terminal/host.js:2']
  )
  assert.ok(files.includes('packages/terminal/host.js'), `package host file missing: ${JSON.stringify(files)}`)
  assert.ok(!files.some((file) => file.includes('/vendor/')), 'generated vendor copies must be skipped')
  assert.ok(!files.some((file) => file.startsWith('packages/terminal/client/')), 'browser shards must be skipped')
  assert.ok(WHOLE_FILE_SKIP.some((entry) => entry.file === 'packages/terminal/client.js'))
})

test('a `void` call is handled when its last .then() carries a rejection argument', () => {
  const covered = [
    'void load().then(use, onRejected)',
    'void load().then(use).then(use2, onRejected)',
    'void load().then(use2).then(use3, onRejected)',
    'void load()\n  .then(use, onRejected)'
  ]
  for (const line of covered) {
    const { findings, covered: handled } = scanFireAndForget('lib/fixture.js', line)
    assert.deepEqual(findings, [], `${line} must be handled by its second argument`)
    assert.equal(handled.length, 1, line)
  }
  const findings = [
    'void load().then(use)',
    'void load().then(use).then(use2)',
    // A rejection argument on an earlier step does not cover a later `.then`.
    'void load().then(use, onRejected).then(use2)',
    // `.finally` passes the rejection on; it is not a rejection handler.
    'void load().finally(cleanup)'
  ]
  for (const line of findings) {
    const result = scanFireAndForget('lib/fixture.js', line)
    assert.equal(result.findings.length, 1, `${line} must stay a finding`)
  }
})

// ── real tree reach (structure only; violations are the gates' own tests) ──

test('the real gates reach packages/: checking, timers, and void statements', () => {
  const checked = labels(checkRoot, collectFiles())
  assert.ok(checked.includes('packages/terminal/index.js'), 'check.mjs misses packages/terminal')
  assert.ok(checked.includes('packages/host-core/index.js'), 'check.mjs misses packages/host-core')
  assert.ok(!checked.some((file) => file.includes('/vendor/')), 'check.mjs must skip vendor copies')
  assert.ok(!checked.some((file) => /^packages\/[^/]+\/client\.js$/u.test(file)), 'check.mjs must skip generated package bundles')

  const timers = auditTimers()
  assert.ok(timers.files.includes('packages/terminal/client/30-styles.js'), 'timer audit misses a package style part')
  assert.ok(timers.files.includes('packages/files/index.js'), 'timer audit misses package host code')
  assert.ok(!timers.files.some((file) => file.includes('/vendor/')), 'timer audit must skip vendor copies')

  const fire = auditFireAndForget()
  assert.ok(fire.files.includes('packages/terminal/manager.js'), 'fire-and-forget misses package host code')
  assert.ok(!fire.files.some((file) => file.startsWith('packages/terminal/client/')), 'browser shards cannot crash the host')
})

// ── scripts/verify.mjs: fail-fast order and tarball budget ────────────────

test('verify.mjs runs the cheap freshness gates before the test suite', () => {
  const source = readFileSync(join(checkRoot, 'scripts', 'verify.mjs'), 'utf8')
  const at = (needle) => {
    const index = source.indexOf(needle)
    assert.ok(index > 0, `verify.mjs is missing ${needle}`)
    return index
  }
  const checkAt = at("run('check: parsing every shipped module'")
  // The client artifacts gate rebuilds in-process (`build()` import) so it can
  // tell "the build stopped emitting the chunk" from "the stale committed chunk
  // is still on disk" (w5a-chunk F4); it is still the first artifact step.
  const buildAt = at('built = rebuildClientArtifacts({')
  const stylesAt = at("run('styles: every class the client builds has a rule'")
  const fireAt = at("run('fire-and-forget: every detached call handles its rejection'")
  const timersAt = at("run('timers: every timer/observer/listener has a disposer'")
  // The suite step is an awaited export (it parses the TAP trailer for the
  // test-count floors, see test/gate-test-floors.test.mjs), not a `run()` call.
  const testsAt = at('await runTestSuite()')
  assert.ok(checkAt < buildAt, 'syntax check first')
  assert.ok(
    source.includes('restoreClientArtifacts('),
    'a stale artifact or a failed build must restore the committed pair (never leave a half-updated tree)'
  )
  for (const [name, index] of [['build', buildAt], ['styles', stylesAt], ['fire-and-forget', fireAt], ['timers', timersAt]]) {
    assert.ok(index < testsAt, `${name} must fail before the ~1.5-minute suite runs`)
  }
})

test('verify.mjs enforces a tarball budget and prints the measured sizes', () => {
  const source = readFileSync(join(checkRoot, 'scripts', 'verify.mjs'), 'utf8')
  for (const constant of ['PACK_FILE_LIMIT', 'PACK_PACKED_LIMIT', 'PACK_UNPACKED_LIMIT']) {
    assert.match(source, new RegExp(`const ${constant} = [\\d_]+`, 'u'), `${constant} missing: the size trend gate cannot fail`)
  }
  assert.match(source, /manifest\.size/u, 'the packed byte count must be measured')
  assert.match(source, /manifest\.unpackedSize/u, 'the unpacked byte count must be measured')
  assert.match(source, /grew past its budget/u, 'an over-budget tarball must fail the gate')
})
