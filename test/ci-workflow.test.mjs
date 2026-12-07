// 0.6.0 CI coverage: the workflows must run the hermetic harnesses and cannot
// hang forever.
//
// Two findings from the 0.6.0 audit (ci-hygiene, ci-missing-hermetic-harnesses)
// are pure YAML review until something mechanical pins them:
//   * every job had no `timeout-minutes`, so a hung install/test run occupies a
//     runner for GitHub's 6-hour default, and a stuck matrix hides the failure;
//   * both loopback-only harnesses -- the 15-scenario fake-SSH e2e (~2.5 s) and
//     the 10-phase sandbox soak (~13.5 s) -- were never executed by CI, so the
//     only coverage of the real ssh2 protocol stack and the plugin lifecycle
//     leaked out of the pipeline.
// This file pins the repair: timeouts on all three jobs, a workflow-level
// concurrency group that cancels superseded pushes, `npm run e2e:fake` after
// `npm run verify` on both Linux and Windows, and `npm run sandbox:soak` on the
// nightly. It deliberately does NOT repeat the matrix/count assertions that
// `test/0.5.0-release-ci.test.mjs` already owns; those keep 22+24 double-legged
// ubuntu/windows coverage frozen, and this edit must not disturb them.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const CI = readFileSync(join(repo, '.github', 'workflows', 'ci.yml'), 'utf8')

/** The YAML text of one job (from its `  name:` line to the next job/EOF). */
function job(name) {
  const start = CI.indexOf(`\n  ${name}:\n`)
  assert.ok(start > 0, `job ${name} is missing from ci.yml`)
  const next = /\n  [a-z][a-z0-9-]*:\n/gu
  next.lastIndex = start + 1
  const match = next.exec(CI)
  return CI.slice(start, match ? match.index : CI.length)
}

test('consecutive pushes cancel superseded runs instead of queueing the matrix', () => {
  const jobsAt = CI.indexOf('\njobs:')
  assert.ok(jobsAt > 0, 'ci.yml has no jobs: block')
  const workflow = CI.slice(0, jobsAt)
  assert.match(workflow, /^concurrency:\s*$/mu, 'workflow-level concurrency is missing')
  assert.match(workflow, /group:\s*['"]ci-\$\{\{\s*github\.workflow\s*\}\}-\$\{\{\s*github\.ref\s*\}\}['"]/u)
  assert.match(workflow, /cancel-in-progress:\s*true/u)
})

test('every job has a hard timeout instead of the 6-hour default', () => {
  assert.equal((CI.match(/^\s*timeout-minutes:\s*\d+/gmu) || []).length, 3, 'all three jobs need timeout-minutes')
  assert.match(job('verify'), /^\s*timeout-minutes:\s*20$/mu)
  assert.match(job('windows'), /^\s*timeout-minutes:\s*25$/mu, 'Windows installs get a little more headroom')
  assert.match(job('macos-nightly'), /^\s*timeout-minutes:\s*20$/mu)
})

test('ubuntu and windows run the loopback fake-SSH harness after verify', () => {
  for (const name of ['verify', 'windows']) {
    const text = job(name)
    const verifyAt = text.indexOf('npm run verify')
    const e2eAt = text.indexOf('npm run e2e:fake')
    assert.ok(verifyAt > 0, `${name} must keep running npm run verify`)
    assert.ok(e2eAt > verifyAt, `${name} must run npm run e2e:fake after verify`)
  }
  assert.equal((CI.match(/npm run e2e:fake/gu) || []).length, 2, 'one e2e:fake step per OS matrix, not more')
})

test('the nightly runs the sandbox lifecycle soak', () => {
  const mac = job('macos-nightly')
  assert.ok(mac.indexOf('npm run sandbox:soak') > mac.indexOf('npm run verify'), 'soak must run after verify')
  assert.equal((CI.match(/npm run sandbox:soak/gu) || []).length, 1)
})

test('CI never runs the real-host harnesses (they need a machine and credentials)', () => {
  for (const script of ['e2e:live', 'e2e:bridge', 'e2e:lock']) {
    assert.doesNotMatch(CI, new RegExp(`npm run ${script}\\b`, 'u'), `${script} is an integration-stage harness`)
  }
})

test('the nightly stays schedule-only and the two matrix jobs stay complete', () => {
  assert.match(job('macos-nightly'), /if:\s*github\.event_name == 'schedule'/u, 'macOS must not run per pull request')
  assert.equal((CI.match(/node:\s*\[22, 24\]/gu) || []).length, 2, 'both OS matrices keep Node 22+24')
  assert.equal((CI.match(/fail-fast:\s*false/gu) || []).length, 2, 'neither matrix may stop after one leg')
  assert.equal((CI.match(/npm ci/gu) || []).length, 3, 'every job installs from the lockfile')
  assert.equal((CI.match(/npm run verify/gu) || []).length, 3, 'every job runs the full local gate')
})
