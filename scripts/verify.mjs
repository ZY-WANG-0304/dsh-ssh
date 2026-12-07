// `npm run verify`: the checks CI runs, in one command.
//
// Nine gates, cheapest and most common regressions first (fail fast: the
// 80-second test suite no longer runs after a stale bundle or a syntax error):
//   1. every shipped module parses (`scripts/check.mjs`): root `lib/`, `bin/`,
//      `scripts/` and the split packages' host files, with the package client
//      parts header-checked there and their generated bundles byte-compared by
//      `test/gate-package-freshness.test.mjs`;
//   2. `lib/client.js` is exactly what `scripts/build-client.mjs` produces --
//      a stale bundle is restored and the run fails, so a part edit can never
//      ship without its generated entry; the bundle size cap (spec appendix
//      A#16) is checked here too, because it is a property of that artifact;
//   3. the error table in `docs/errors.md` matches the catalog;
//   4. every style class the client builds has a rule in the injected sheet, in
//      both directions (root client and split packages; see `scripts/classes.mjs`);
//   5. every `void` fire-and-forget call carries a rejection handler
//      (`scripts/check-fire-and-forget.mjs`): Node 15+ turns an unhandled
//      rejection into a fatal error, so a detached call site that can reject
//      must own a `.catch` instead of exiting the whole DSH process;
//   6. every timer/observer/listener has a disposer (`scripts/audit-timers.mjs`),
//      the mechanical form of the 0.5.x rule in AGENTS.md §11: "客户端新增
//      timer/observer/listener/retry 必须有 disposer；禁止裸 setInterval 无清理";
//   7. the unit/regression suite passes (`node --test "test/**/*.{cjs,mjs,js}"`,
//      scoped so the gitignored local-only `analysis/` scratch dir can never
//      fail the gate);
//   8. the npm tarball contains no local state, analysis notes or client parts;
//   9. the tarball stays under the file-count / packed / unpacked size caps: the
//      package ships to every user, so a stray directory (vendor copies,
//      analysis notes, a screenshot set) must fail the gate instead of quietly
//      growing the download (pack-size-trend, audit F-07). The caps are generous
//      (see the constants); the point is to catch an order-of-magnitude jump, not
//      to freeze today's bytes.
//
// Split-package bundle artifacts are covered inside gate 7 by
// `test/gate-package-freshness.test.mjs`: it rebuilds each package into a temp
// directory and byte-compares, so the tracked `client.js` files are never written.
//
// Kept dependency-free and cross-platform: Windows cannot `execFile` npm.cmd
// without a shell, so npm is invoked through a shell only there.
import { execSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parsePackManifest } from './verify-pack-manifest.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Tarball budget. Measured on 0.6.0-next.6: 101 files / 1,115,671 B packed /
// 3,063,440 B unpacked. The caps leave room for a release's worth of docs and
// locale files while still failing on an accidental `vendor/` copy, screenshot
// dump or dependency tree. Raising a cap needs a deliberate budget change in
// review, never a "make verify green" edit.
const PACK_FILE_LIMIT = 130
const PACK_PACKED_LIMIT = 1_310_720 // 1.25 MiB
const PACK_UNPACKED_LIMIT = 3_407_872 // 3.25 MiB

function run(label, command, args, options = {}) {
  process.stdout.write(`\n${label}\n`)
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    console.error(`verify: ${label} failed (exit ${result.status})`)
    process.exit(result.status || 1)
  }
}

function fail(message) {
  console.error(`verify: ${message}`)
  process.exit(1)
}

run('check: parsing every shipped module', process.execPath, ['scripts/check.mjs'])

// Bundle freshness first: it is the cheapest gate that catches the most common
// client mistake (edited a part, forgot `npm run build:client`), and the test
// suite that used to run first takes over a minute and would mask it.
const bundle = path.join(root, 'lib', 'client.js')
const before = readFileSync(bundle, 'utf8')
run('build: regenerating the client bundle', process.execPath, ['scripts/build-client.mjs'])
const after = readFileSync(bundle, 'utf8')
if (before !== after) {
  writeFileSync(bundle, before, 'utf8')
  fail('lib/client.js was stale (the build changed it). Run `npm run build:client` and commit the bundle.')
}
console.log('client bundle: up to date')

// Hard size gate (spec appendix A#16). The bundle ships in the tarball and is
// loaded by every DSH window, so growth needs a deliberate budget change; the
// cap must not be raised just to make this gate pass.
const BUNDLE_LIMIT = 1_258_291 // 1.2 MiB
const bundleBytes = Buffer.byteLength(after, 'utf8')
if (bundleBytes > BUNDLE_LIMIT) {
  fail(`lib/client.js is ${bundleBytes} B, over the ${BUNDLE_LIMIT} B cap by ${bundleBytes - BUNDLE_LIMIT} B`)
}
console.log(`client bundle: ${bundleBytes} B (cap ${BUNDLE_LIMIT} B, headroom ${BUNDLE_LIMIT - bundleBytes} B)`)

run('docs: the error table matches lib/errors.js', process.execPath, ['scripts/errors-doc.mjs', '--check'])
run('styles: every class the client builds has a rule', process.execPath, ['scripts/classes.mjs'])
// Static audit, like the timer gate below: an unhandled rejection is a fatal
// error on Node 15+, so a bare `void f()` that can reject would take the whole
// DSH host process down. Run before the expensive test suite.
run('fire-and-forget: every detached call handles its rejection', process.execPath, ['scripts/check-fire-and-forget.mjs'])
// Static audit rather than a test run: it must hold even when the suite is
// filtered, and its output names every offending file:line so a failure is
// actionable. Skips generated bundles and scans the parts.
run('timers: every timer/observer/listener has a disposer', process.execPath, ['scripts/audit-timers.mjs'])

// Anchored on a glob under `test/`, not a bare directory: Node 24 does not
// accept a directory argument to `--test` (it resolves it as a module path and
// dies with "Cannot find module .../test"). The glob also keeps `analysis/` out
// — that is gitignored local scratch, and a single stray `*-test.mjs` probe
// there would turn this gate red for everyone on the machine. Keep in sync with
// package.json's `test` script.
run('test: unit and regression suite', process.execPath, ['--test', 'test/**/*.{cjs,mjs,js}'])

// A tarball must never carry machine state or the reverse-engineering notes
// that `.gitignore` keeps out of the repository.
const packed = execSync('npm pack --dry-run --json', {
  cwd: root,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit']
})
const packageName = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).name
const manifest = parsePackManifest(packed, packageName)
const forbidden = [
  /(^|\/)analysis\//u,
  /(^|\/)lib\/client\//u,
  /(^|\/)state\.json/u,
  /(^|\/)known_hosts\.json/u,
  /(^|\/)bridge\.json/u,
  /\.credentials/u,
  /(^|\/)\.git\//u
]
const leaked = (manifest.files || []).map((file) => file.path).filter((file) => forbidden.some((rule) => rule.test(file)))
if (leaked.length) fail(`the npm tarball would include local-only files:\n  ${leaked.join('\n  ')}`)

// Size trend (pack-size-trend, audit F-07): always print the actual numbers so
// a review sees the delta, and fail only on a budget-breaking jump.
for (const field of ['size', 'unpackedSize']) {
  if (typeof manifest[field] !== 'number') fail(`npm pack did not report ${field}; cannot enforce the tarball budget`)
}
const fileCount = manifest.files.length
const packedBytes = manifest.size
const unpackedBytes = manifest.unpackedSize
console.log(
  `package: ${fileCount} file(s) (cap ${PACK_FILE_LIMIT}), packed ${packedBytes} B (cap ${PACK_PACKED_LIMIT} B), ` +
    `unpacked ${unpackedBytes} B (cap ${PACK_UNPACKED_LIMIT} B)`
)
const sizeProblems = []
if (fileCount > PACK_FILE_LIMIT) sizeProblems.push(`${fileCount} files over the ${PACK_FILE_LIMIT} cap`)
if (packedBytes > PACK_PACKED_LIMIT) sizeProblems.push(`packed ${packedBytes} B over the ${PACK_PACKED_LIMIT} B cap`)
if (unpackedBytes > PACK_UNPACKED_LIMIT) {
  sizeProblems.push(`unpacked ${unpackedBytes} B over the ${PACK_UNPACKED_LIMIT} B cap`)
}
if (sizeProblems.length) fail(`the npm tarball grew past its budget: ${sizeProblems.join('; ')}`)

console.log('\nverify: all gates passed')
