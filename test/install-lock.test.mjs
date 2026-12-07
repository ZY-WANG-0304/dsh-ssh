import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { RemoteManager } from '../lib/remote.js'

// A pool whose exec answers from a queue and remembers every command; the
// race suite separately models guard and holder state across contenders.
function poolWith(responses) {
  const calls = []
  return {
    calls,
    async exec(host, command) {
      calls.push(command)
      if (responses.length === 0) throw new Error(`unexpected exec: ${command}`)
      return { stdout: responses.shift(), stderr: '', code: 0 }
    }
  }
}

function manager(pool, log = () => {}) {
  return new RemoteManager({ dshHome: '/tmp/dsh-e2e', pool, store: {}, log })
}

// Real-shell tests are registered here and started together by one concurrent
// wrapper at the bottom of this file. Each one owns a private mkdtemp directory
// and a private pool, so overlapping them cannot share remote state; what it
// overlaps is process startup. A serial run paid ~2.5 s of Git Bash/coreutils
// spawning per shell call (~28 calls -> 87.7 s on a 12-core Windows box, and
// the file was the longest single test file in the suite); startup is mostly
// waiting, so eight tests in flight cost little more wall time than one.
const shellTests = []
function shellTest(name, fn) {
  shellTests.push({ name, fn })
}

const HOST = { id: 'host-1', name: 'dev-1', host: '10.0.0.1' }
const ROOT = '/home/u/.dsh-remote/runtime'

// POSIX shell discovery.
//
// On Linux and macOS the lock protocol is exercised by the system `sh`. Windows
// has no `sh` on PATH, but a developer box with Git for Windows does: the MSYS2
// sh under `<Git>\usr\bin` runs the same protocol, and its `usr\bin` also
// supplies the mkdir/rmdir/rm/sed/head/sleep/date the script calls. We probe for
// it instead of assuming, so a Windows box without Git still skips honestly.
//
// What this does not prove: MSYS2 sh is not a Linux /bin/sh. It has no process
// signals semantics via Node (`child.kill('SIGTERM')` on Windows is a hard
// TerminateProcess, not a delivered signal), so the TERM-trap test cannot run
// here; and path translation and permission semantics differ from a real remote
// host. The tests below therefore only claim "the shell protocol logic works on
// this shell", never "it works on a real remote".

// Two sources, because a useful Git install can be found either way: the default
// Program Files locations (a fresh Git for Windows install, not on PATH), and the
// directories already on PATH (a portable/git-on-PATH install, or a shell session
// where the user exported it). Both forms of the executable are tried: sh.exe
// lives in <Git>\usr\bin, bash.exe lives in <Git>\bin, and each needs usr\bin on
// PATH for the mkdir/sed/head/sleep/date the lock protocol calls.
const GIT_BASH_CANDIDATES = () => {
  const candidates = []
  const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env.ProgramFiles ? dirname(process.env.ProgramFiles) : '']
  for (const root of roots) {
    if (!root) continue
    for (const edition of ['Git', 'Git\\mingw64']) {
      candidates.push({ exe: join(root, edition, 'usr', 'bin', 'sh.exe'), usrBin: join(root, edition, 'usr', 'bin'), source: 'git-install' })
      candidates.push({ exe: join(root, edition, 'bin', 'bash.exe'), usrBin: join(root, edition, 'usr', 'bin'), source: 'git-install' })
    }
  }
  const pathDirs = String(process.env.PATH ?? '').split(delimiter).filter(Boolean)
  for (const dir of pathDirs) {
    const normalized = dir.replace(/[\\/]+$/u, '').replace(/\\/gu, '/').toLowerCase()
    // Only PATH entries that look like a Git install take part. A PATH can hold
    // an unrelated bash.exe -- the WSL shim in System32, a Cygwin leftover -- and
    // taking the first existing executable would let it shadow the real Git Bash
    // that the fixed-location search above already found. Resolving that by
    // probing the toolchain per candidate would mean spawning a shell for every
    // PATH entry; filtering by install shape is the cheaper, quieter rule.
    if (!normalized.split('/').some((segment) => segment.includes('git'))) continue
    // A PATH entry is either <Git>/usr/bin itself (sh's own home) or <Git>/bin,
    // whose sibling usr/bin is where the rest of the tools live.
    const usrBin = normalized.endsWith('/usr/bin') ? dir : join(dirname(dir), 'usr', 'bin')
    candidates.push({ exe: join(dir, 'sh.exe'), usrBin, source: 'path' })
    candidates.push({ exe: join(dir, 'bash.exe'), usrBin, source: 'path' })
  }
  return candidates
}

let shellCache

// Returns { command, args, env, kind } or null when no POSIX shell is usable.
function resolvePosixShell() {
  if (shellCache !== undefined) return shellCache
  shellCache = null
  if (process.platform === 'win32') {
    const seen = new Set()
    for (const candidate of GIT_BASH_CANDIDATES()) {
      if (seen.has(candidate.exe)) continue
      seen.add(candidate.exe)
      if (!existsSync(candidate.exe)) continue
      // A bare `bash.exe` needs -c like sh, so both take ['-c', command].
      // MSYS2 puts mkdir/rmdir/rm/sed/head/sleep/date in that same usr\bin, so
      // prepending it is what makes the protocol script runnable; without it the
      // script dies on `head: command not found`.
      const env = { ...process.env }
      if (existsSync(candidate.usrBin)) {
        env.PATH = `${candidate.usrBin}${delimiter}${env.PATH ?? ''}`
      }
      shellCache = { command: candidate.exe, args: ['-c'], env, kind: 'git-bash', usrBin: candidate.usrBin, source: candidate.source }
      return shellCache
    }
    return shellCache
  }
  shellCache = { command: 'sh', args: ['-c'], env: process.env, kind: 'posix-sh' }
  return shellCache
}

// The real remote is POSIX, so the protocol script should see POSIX paths even
// when the tests run on Windows. Git for Windows accepts `C:\...` too, but
// translating keeps the script under test on the same footing as production and
// exercises the one thing that differs most between the platforms. `cygpath -u`
// does the translation; when it is unavailable the Windows form is used as is,
// which Git Bash also understands. Both spellings name the same directory, so a
// test that writes through one and reads through the other proves the mapping.
const shellPathCache = new Map()

function toShellPath(winPath) {
  if (shellPathCache.has(winPath)) return shellPathCache.get(winPath)
  const shell = resolvePosixShell()
  let result = winPath
  if (shell && shell.kind === 'git-bash') {
    const cygpath = join(dirname(shell.command), 'cygpath.exe')
    if (existsSync(cygpath)) {
      const converted = spawnSync(cygpath, ['-u', winPath], { encoding: 'utf8' })
      const posix = converted.status === 0 ? converted.stdout.trim() : ''
      if (posix.startsWith('/')) result = posix
    }
  }
  shellPathCache.set(winPath, result)
  return result
}

// Rewrites the Windows root embedded in a protocol command to the shell spelling.
// Every lock path the manager builds is that root plus a suffix, so replacing the
// prefix covers all of them without parsing the script.
function shellCommand(command, winRoot) {
  const posixRoot = toShellPath(winRoot)
  if (posixRoot === winRoot) return command
  return command.split(winRoot).join(posixRoot)
}

let posixShProbe

// The lock protocol is not "does sh start": it calls mkdir, rmdir, rm, sed, head,
// sleep, date and printf. A shell that starts but cannot find those would fail
// every test below for an environment reason, dressed up as a product failure.
// So the probe is the toolchain, not the interpreter. This also keeps a non-Git
// bash.exe or a WSL shim on PATH from being mistaken for a usable shell: it will
// lack the tools here and the tests will skip with that named as the cause.
const REQUIRED_SHELL_TOOLS = ['mkdir', 'rmdir', 'rm', 'sed', 'head', 'sleep', 'date', 'printf']
const SHELL_PROBE_COMMAND = `for tool in ${REQUIRED_SHELL_TOOLS.join(' ')}; do command -v "$tool" >/dev/null 2>&1 || printf 'missing:%s\\n' "$tool"; done`

// Probed once per process: each check spawns a real shell, and six of the tests
// below ask the same question.
function probeShell() {
  if (posixShProbe === undefined) {
    posixShProbe = (async () => {
      const shell = resolvePosixShell()
      if (!shell) return { ok: false, missing: [], shell: null, reason: 'no shell found' }
      try {
        const result = await runShell(SHELL_PROBE_COMMAND)
        const missing = result.stdout.split(/\r?\n/u)
          .filter((line) => line.startsWith('missing:'))
          .map((line) => line.slice('missing:'.length).trim())
        return {
          ok: result.code === 0 && missing.length === 0,
          missing,
          shell,
          reason: result.code === 0 ? 'tools missing' : `probe exited ${result.code}`
        }
      } catch (error) {
        return { ok: false, missing: [], shell, reason: String(error?.message ?? error) }
      }
    })()
  }
  return posixShProbe
}

async function hasPosixSh() {
  return (await probeShell()).ok
}

// A skip here must say what was actually missing, not just "no POSIX sh": on
// Windows the failure mode is "Git for Windows is not installed / not in the
// usual places", which is a different fix from "this Linux box has no sh".
//
// It must not echo the machine's PATH or every probed absolute path either: a
// developer's PATH holds home directories, user names and internal shares, and
// test output ends up in logs and pasted bug reports. So the report names the
// platform, the shell kind, and the tools that were missing -- enough to fix the
// environment, nothing to leak it.
async function shellProbeReport() {
  const probe = await probeShell()
  const where = process.platform === 'win32' ? 'Git for Windows install or PATH' : 'PATH'
  if (!probe.shell) {
    return `no POSIX shell found on this ${process.platform} host (searched ${where})`
  }
  const shellName = probe.shell.kind === 'git-bash' ? 'Git Bash (MSYS2 sh)' : 'system sh'
  const location = probe.shell.source === 'git-install' ? ` at the standard Git for Windows location` : ''
  if (probe.missing.length > 0) {
    return `found ${shellName}${location} on this ${process.platform} host, but its PATH cannot resolve ${probe.missing.join(', ')}`
  }
  return `found ${shellName}${location} on this ${process.platform} host, but the tool probe failed: ${probe.reason}`
}

// Returns true when a usable shell exists; otherwise records the diagnosis and
// skips the calling test in one place so six tests cannot drift apart.
async function ensureShellOrSkip(t) {
  const probe = await probeShell()
  if (probe.ok) return true
  t.diagnostic(await shellProbeReport())
  const missing = probe.missing.length > 0 ? ` (missing ${probe.missing.join(', ')})` : ''
  t.skip(`no usable POSIX shell available${missing}: ${process.platform === 'win32'
    ? 'install Git for Windows, whose usr/bin ships mkdir/sed/head/sleep/date, and let the tests find it in Program Files or on PATH'
    : 'no usable sh with the basic tools on PATH'}`)
  return false
}

function shCommand() {
  const shell = resolvePosixShell()
  return shell ? shell.command : 'sh'
}

function shEnv() {
  const shell = resolvePosixShell()
  return shell ? shell.env : process.env
}

function shArgs() {
  const shell = resolvePosixShell()
  return shell ? shell.args : ['-c']
}

// The TERM-trap test needs a real delivered signal. Node's child.kill('SIGTERM')
// on Windows is TerminateProcess: the shell never observes a signal, so the trap
// cannot run and asserting one would be a fabricated pass.
function canDeliverSignals() {
  return process.platform !== 'win32'
}

function runShell(command) {
  const shell = resolvePosixShell() ?? { command: 'sh', args: ['-c'], env: process.env }
  return new Promise((resolve, reject) => {
    const child = spawn(shell.command, [...shell.args, command], { stdio: ['ignore', 'pipe', 'pipe'], env: shell.env })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.once('error', reject)
    child.once('close', (code) => resolve({ stdout, stderr, code }))
  })
}

// A JS timer is not a contention barrier. On a loaded machine the timer can fire
// after the protocol already reacquired the guard, so it deletes a guard the shell
// now owns, or it deletes the guard between a failed `mkdir` and the `[ ! -d ]`
// check. The script correctly reports either as a guard failure
// (`@@GUARD-RELEASE-ERROR@@` / `@@GUARD-PATH-ERROR@@`), which the manager raises as
// `source-server-lock-release-failed`: a false failure caused by the fixture, not a
// product defect. The contention is therefore released from inside the protocol's
// own bounded retry wait: a shell function shadows `sleep` for the retry, removes
// the pre-held guard exactly once, records that it did, and then runs the real
// sleep. `mkdir`, `rmdir`, `rm`, `sed`, `head`, the guard directory itself and the
// retry loop all stay real, so the tested path is unchanged, only the timing is
// observable instead of racy.
function posixQuote(value) {
  return `'${String(value).replaceAll('\'', '\'\\\'\'')}'`
}

function guardContentionShim(dir, guardWin, label) {
  const flagWin = join(dir, `guard-contention-${label}.flag`)
  const prefix = [
    `GUARD_SHIM_GUARD=${posixQuote(toShellPath(guardWin))}`,
    `GUARD_SHIM_FLAG=${posixQuote(toShellPath(flagWin))}`,
    'sleep() {',
    '  if [ ! -f "$GUARD_SHIM_FLAG" ]; then',
    '    : > "$GUARD_SHIM_FLAG"',
    '    rm -rf "$GUARD_SHIM_GUARD"',
    '  fi',
    '  command sleep "$@"',
    '}'
  ].join('\n')
  return { flag: flagWin, prefix }
}

test('acquireInstallLock marks the host as updating until release', async () => {
  const pool = poolWith(['@@ACQUIRED@@\n', '@@RELEASED@@\n'])
  const remote = manager(pool)
  const lock = await remote.acquireInstallLock(HOST, ROOT, '0.2.1')
  assert.match(pool.calls[0], /mkdir "\$guard" 2>\/dev\/null/u)
  assert.match(pool.calls[0], /owner=%s/u)
  assert.match(pool.calls[0], /rmdir "\$guard"/u)
  assert.match(pool.calls[0], /trap .* 1/u, 'acquisition installs signal and exit cleanup while holding the guard')
  assert.deepEqual(
    { version: remote.installing.get('host-1').version, started: Boolean(remote.installing.get('host-1').startedAt) },
    { version: '0.2.1', started: true }
  )
  await lock.release()
  assert.match(pool.calls[1], /if \[ "\$owner" = /u)
  assert.equal(remote.installing.has('host-1'), false)
})

test('a live holder reports source-server-update-in-progress instead of racing it', async () => {
  const pool = poolWith(['started=1700000000\nversion=0.1.0\nowner=22222222-2222-4222-8222-222222222222\nage=42\n@@LOCK-HELD@@\n'])
  const remote = manager(pool)
  await assert.rejects(
    remote.acquireInstallLock(HOST, ROOT, '0.2.1'),
    (error) => {
      assert.equal(error.code, 'source-server-update-in-progress')
      assert.equal(error.message, '远程设备正在更新远端服务')
      assert.equal(error.reason, '这次连接没有发起。等更新完成后点击重试。')
      assert.equal(error.hostVersion, '0.1.0')
      assert.equal(error.ageSec, 42)
      return true
    }
  )
  // A refused acquisition must not leave the device flagged as updating.
  assert.equal(remote.installing.size, 0)
  assert.equal(pool.calls.length, 1)
})

test('release waits for an in-flight owner-fenced heartbeat and disposes its timer', async () => {
  const originalSetInterval = globalThis.setInterval
  const originalClearInterval = globalThis.clearInterval
  let tick
  let cleared = false
  let finishHeartbeat
  const heartbeat = new Promise((resolve) => { finishHeartbeat = resolve })
  const calls = []
  const pool = {
    calls,
    async exec(_host, command) {
      calls.push(command)
      if (calls.length === 1) return { stdout: '@@ACQUIRED@@\n', stderr: '', code: 0 }
      if (command.includes('heartbeat')) return heartbeat
      return { stdout: '@@RELEASED@@\n', stderr: '', code: 0 }
    }
  }
  globalThis.setInterval = (callback) => { tick = callback; return { unref() {} } }
  globalThis.clearInterval = () => { cleared = true }
  try {
    const remote = manager(pool)
    const lock = await remote.acquireInstallLock(HOST, ROOT, '0.2.1')
    tick()
    assert.match(calls[1], /if \[ "\$owner" != .*heartbeat/u)
    const releasing = lock.release()
    assert.equal(cleared, true)
    assert.equal(calls.length, 2, 'release must wait instead of overlapping the heartbeat command')
    finishHeartbeat({ stdout: '', stderr: '', code: 0 })
    await releasing
    assert.equal(calls.length, 3)
    assert.equal(remote.installing.has(HOST.id), false)
  } finally {
    globalThis.setInterval = originalSetInterval
    globalThis.clearInterval = originalClearInterval
  }
})

test('heartbeat owner mismatch is reported and heartbeat retries the guard with a bounded trap', async () => {
  const oldSet = globalThis.setInterval
  const oldClear = globalThis.clearInterval
  const logs = []
  const calls = []
  let tick
  let call = 0
  const pool = {
    calls,
    async exec(_host, command) {
      calls.push(command)
      call += 1
      if (call === 1) return { stdout: '@@ACQUIRED@@\n', stderr: '', code: 0 }
      if (command.includes('HEARTBEAT')) return { stdout: '@@HEARTBEAT-OWNER-MISMATCH@@\n', stderr: '', code: 0 }
      return { stdout: '@@RELEASED@@\n', stderr: '', code: 0 }
    }
  }
  globalThis.setInterval = (fn) => { tick = fn; return { unref() {} } }
  globalThis.clearInterval = () => {}
  try {
    const remote = manager(pool, (level, message) => logs.push({ level, message }))
    const lock = await remote.acquireInstallLock(HOST, ROOT, '0.2.1')
    tick()
    await new Promise((resolve) => setImmediate(resolve))
    tick()
    await new Promise((resolve) => setImmediate(resolve))
    const heartbeatScript = pool.calls?.[1]
    assert.match(heartbeatScript, /attempt=0/u)
    assert.match(heartbeatScript, /trap .*guard/u)
    assert.equal(pool.calls.length, 2, 'owner mismatch halts future heartbeat ticks')
    assert.ok(logs.some(({ level, message }) => level === 'warn' && /heartbeat.*owner/iu.test(message)), 'heartbeat owner mismatch must be visible')
    await lock.release()
  } finally {
    globalThis.setInterval = oldSet
    globalThis.clearInterval = oldClear
  }
})

test('acquire transport failure triggers guarded owner-token cleanup and preserves original error', async () => {
  const commands = []
  let holderOwner = ''
  const original = new Error('response lost after remote execution')
  const pool = {
    async exec(_host, command) {
      commands.push(command)
      if (commands.length === 1) {
        holderOwner = (command.match(/cleanup_owner" = '([^']+)'/u) || [])[1]
        assert.ok(holderOwner)
        throw original
      }
      const token = (command.match(/cleanup_owner" = '([^']+)'/u) || [])[1]
      assert.match(command, /install\.lock\.guard/u)
      assert.ok(command.indexOf('mkdir "$guard"') < command.indexOf('rm -rf "$lock"'))
      if (holderOwner === token) holderOwner = ''
      return { stdout: '@@CLEANED@@\n', stderr: '', code: 0 }
    }
  }
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => error === original)
  assert.equal(commands.length, 2)
  assert.equal(holderOwner, '')
  assert.equal(remote.installing.size, 0)
})

test('cleanup transport failure is logged without replacing acquire transport error', async () => {
  const logs = []
  const original = new Error('acquire response lost')
  const pool = {
    async exec(_host, _command) {
      if (!pool.called) {
        pool.called = true
        throw original
      }
      throw new Error('cleanup response lost')
    }
  }
  const remote = manager(pool, (level, message) => logs.push({ level, message }))
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => error === original)
  assert.ok(logs.some(({ level, message }) => level === 'warn' && /cleanup failed.*cleanup response lost/u.test(message)))
})

test('unexpected trailing acquire output cleans only this attempt owner', async () => {
  let owner = ''
  let calls = 0
  const pool = {
    async exec(_host, command) {
      calls += 1
      if (calls === 1) {
        owner = (command.match(/cleanup_owner" = '([^']+)'/u) || [])[1]
        return { stdout: '@@ACQUIRED@@\nnoise\n', stderr: '', code: 0 }
      }
      const cleanupToken = (command.match(/cleanup_owner" = '([^']+)'/u) || [])[1]
      if (owner === cleanupToken) owner = ''
      return { stdout: '@@CLEANED@@\n', stderr: '', code: 0 }
    }
  }
  await assert.rejects(manager(pool).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-operation-failed' })
  assert.equal(calls, 2)
  assert.equal(owner, '')
})

test('unrecognized acquire status never cleans another owner', async () => {
  const commands = []
  let owner = 'remote-other-owner'
  const pool = {
    async exec(_host, command) {
      commands.push(command)
      if (commands.length === 1) return { stdout: 'untrusted status\n', stderr: '', code: 0 }
      const cleanupToken = (command.match(/cleanup_owner" = '([^']+)'/u) || [])[1]
      if (owner === cleanupToken) owner = ''
      return { stdout: '@@NOT-OWNED@@\n', stderr: '', code: 0 }
    }
  }
  await assert.rejects(manager(pool).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-operation-failed' })
  assert.equal(commands.length, 2)
  assert.equal(owner, 'remote-other-owner')
})

test('guard contention uses bounded retry and only reports persistent occupancy as stuck', async () => {
  const pool = poolWith(['@@GUARD-BUSY@@\n'])
  await assert.rejects(manager(pool).acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.match(error.reason, /等待.*超时/u)
    return true
  })
  assert.match(pool.calls[0], /attempt=0/u)
  assert.match(pool.calls[0], /-ge 5/u)
})

test('runtime promise remains joined until remote lock release settles', async () => {
  let lockReleaseStarted
  const releaseStarted = new Promise((resolve) => { lockReleaseStarted = resolve })
  let finishRelease
  const releaseGate = new Promise((resolve) => { finishRelease = resolve })
  const remote = new RemoteManager({ dshHome: '/tmp/dsh-e2e', pool: {}, store: { settings: {} } })
  let innerCalls = 0
  remote.ensureRuntimeInner = async (_host, { lock }) => {
    innerCalls += 1
    lock.release = async () => { lockReleaseStarted(); await releaseGate }
    return { dshVersion: 'test' }
  }
  const first = remote.ensureRuntime(HOST, { version: '0.2.1' })
  await releaseStarted
  const second = remote.ensureRuntime(HOST, { version: '0.2.1' })
  assert.equal(remote.runtimePromises.size, 1, 'the in-flight operation remains registered until release completes')
  assert.equal(innerCalls, 1, 'same-key callers must not start another runtime operation')
  finishRelease()
  await Promise.all([first, second])
  assert.equal(remote.runtimePromises.size, 0)
})

test('malformed, legacy, and stuck guard states map to lock recovery required', async () => {
  for (const [stdout, reason] of [
    ['started=1\nversion=old\nage=0\n@@LOCK-MALFORMED@@\n', 'malformed'],
    ['started=1\nversion=old\nage=4000\n@@LOCK-LEGACY@@\n', 'legacy'],
    ['@@GUARD-BUSY@@\n', 'stuck guard'],
    ['started=1\nversion=old\nowner=not-a-token\nage=0\n@@LOCK-HELD@@\n', 'untrusted live claim'],
    ['started=1\nversion=old\nowner=55555555-5555-4555-8555-555555555555\nage=1800\n@@LOCK-HELD@@\n', 'stale owner heartbeat']
  ]) {
    await assert.rejects(manager(poolWith([stdout])).acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
      assert.equal(error.code, 'source-server-lock-recovery-required', reason)
      return true
    })
  }
})

test('lock creation, stale removal, invalid protocol, and unsafe guard paths have operation codes', async () => {
  const create = poolWith(['@@LOCK-CREATE-ERROR@@\n'])
  await assert.rejects(manager(create).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-operation-failed' })
  const remove = poolWith(['@@LOCK-REMOVE-ERROR@@\n'])
  await assert.rejects(manager(remove).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-operation-failed' })
  const guardPath = poolWith(['@@GUARD-PATH-ERROR@@\n'])
  await assert.rejects(manager(guardPath).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-operation-failed' })
  const invalid = poolWith(['@@LOCK-CREATE-ERROR@@\n'])
  await assert.rejects(manager(invalid).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-operation-failed' })
})

test('guard release failure maps to lock recovery required', async () => {
  const pool = poolWith(['@@GUARD-RELEASE-ERROR@@\n'])
  await assert.rejects(manager(pool).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-recovery-required' })
})

test('null, non-object, and nonzero acquire responses are operation errors with fenced cleanup', async () => {
  for (const invalidResponse of [null, 'not-an-object', { stdout: '@@ACQUIRED@@\n', code: 1 }]) {
    let owner = ''
    let calls = 0
    const pool = {
      async exec(_host, command) {
        calls += 1
        if (calls === 1) {
          owner = (command.match(/cleanup_owner" = '([^']+)'/u) || [])[1]
          return invalidResponse
        }
        const token = (command.match(/cleanup_owner" = '([^']+)'/u) || [])[1]
        if (owner === token) owner = ''
        return { stdout: '@@CLEANED@@\n', code: 0 }
      }
    }
    await assert.rejects(manager(pool).acquireInstallLock(HOST, ROOT, '0.2.1'), { code: 'source-server-lock-operation-failed' })
    assert.equal(calls, 2)
    assert.equal(owner, '')
  }
})

shellTest('holder initialization failure safely removes its own empty directory so retry succeeds', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-holder-write-failure-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const lockDir = join(runtimeRoot, 'install.lock')
  let failStage = 'holder'
  const pool = {
    async exec(_host, command) {
      const runnable = shellCommand(command, runtimeRoot)
      if (failStage) {
        const stage = failStage
        failStage = ''
        const failed = stage === 'holder'
          ? runnable.replace('> "$lock/holder" && printf', '> "$lock/missing/holder" && printf')
          : runnable.replace('> "$lock/heartbeat"; then', '> "$lock/missing/heartbeat"; then')
        assert.notEqual(failed, runnable, `inject failure at ${stage} initialization`)
        return runShell(failed)
      }
      return runShell(runnable)
    }
  }
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, runtimeRoot, 'first'), { code: 'source-server-lock-operation-failed' })
  await assert.rejects(readFile(lockDir), { code: 'ENOENT' }, 'failed holder write leaves no malformed lock directory')
  const retry = await remote.acquireInstallLock(HOST, runtimeRoot, 'retry')
  await retry.release()

  failStage = 'heartbeat'
  await assert.rejects(remote.acquireInstallLock(HOST, runtimeRoot, 'heartbeat-failure'), { code: 'source-server-lock-operation-failed' })
  await assert.rejects(readFile(lockDir), { code: 'ENOENT' }, 'owner-matched partial initialization removes only its files and directory')
  const finalRetry = await remote.acquireInstallLock(HOST, runtimeRoot, 'final-retry')
  await finalRetry.release()

  await mkdir(lockDir, { recursive: true })
  await writeFile(join(lockDir, 'sentinel'), 'existing malformed content')
  await assert.rejects(remote.acquireInstallLock(HOST, runtimeRoot, 'must-not-replace'), { code: 'source-server-lock-recovery-required' })
  assert.equal(await readFile(join(lockDir, 'sentinel'), 'utf8'), 'existing malformed content', 'existing malformed lock contents remain untouched')
})

test('ensureRuntime surfaces typed release failure after successful install', async () => {
  const remote = new RemoteManager({ dshHome: '/tmp/dsh-e2e', pool: {}, store: { settings: {} } })
  remote.ensureRuntimeInner = async (_host, { lock }) => {
    lock.release = async () => { throw Object.assign(new Error('release unavailable'), { code: 'source-server-lock-release-failed' }) }
    return { dshVersion: 'installed' }
  }
  await assert.rejects(remote.ensureRuntime(HOST, { version: '0.2.1' }), (error) => {
    assert.equal(error.code, 'source-server-lock-release-failed')
    assert.equal(error.message, 'release unavailable')
    return true
  })
  assert.equal(remote.runtimePromises.size, 0)
})

test('ensureRuntime preserves install failure and records secondary lock release failure', async () => {
  const logs = []
  const remote = new RemoteManager({ dshHome: '/tmp/dsh-e2e', pool: {}, store: { settings: {} }, log: (...args) => logs.push(args) })
  const primary = new Error('install failed')
  remote.ensureRuntimeInner = async (_host, { lock }) => {
    lock.release = async () => { throw Object.assign(new Error('release failed'), { code: 'source-server-lock-release-failed' }) }
    throw primary
  }
  await assert.rejects(remote.ensureRuntime(HOST, { version: '0.2.1' }), (error) => {
    assert.equal(error, primary)
    assert.deepEqual(error.lockReleaseFailure, { code: 'source-server-lock-release-failed', message: 'release failed' })
    return true
  })
  assert.ok(logs.some(([level, message]) => level === 'warn' && /install lock release failed/u.test(message)))
})

test('stale holder removal failure reports typed lock operation error', async () => {
  const pool = poolWith(['@@LOCK-REMOVE-ERROR@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-lock-operation-failed')
    assert.match(error.reason, /移除/u)
    return true
  })
  assert.match(pool.calls[0], /if rm -rf "\$lock"; then status=@@CREATE@@; else status=@@LOCK-REMOVE-ERROR@@/u)
})


test('a stale tokened holder is taken over under one guard', async () => {
  const pool = poolWith(['@@ACQUIRED@@\n', '@@RELEASED@@\n'])
  const remote = manager(pool)
  const lock = await remote.acquireInstallLock(HOST, ROOT, '0.2.1')
  assert.match(pool.calls[0], /if \[ "\$age" -ge 1800 \]/u)
  assert.match(pool.calls[0], /heartbeat=\$\(cat "\$lock\/heartbeat"/u)
  assert.match(pool.calls[0], /check_owner=/u)
  assert.match(pool.calls[0], /check_heartbeat=/u)
  assert.match(pool.calls[0], /mkdir "\$lock" 2>\/dev\/null/u)
  assert.equal(pool.calls.length, 1, 'read, recheck, removal, and recreate share one guarded exec')
  assert.equal(remote.installing.get('host-1').version, '0.2.1')
  await lock.release()
  assert.equal(remote.installing.has('host-1'), false)
})

test('a stale tokenless legacy holder is never taken over automatically', async () => {
  const pool = poolWith(['started=1\nversion=0.1.0\nage=4000\n@@LOCK-LEGACY@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-lock-recovery-required')
    assert.equal(error.hostVersion, '0.1.0')
    assert.equal(error.ageSec, 4000)
    assert.match(error.reason, /没有安装进程.*手动检查/u)
    return true
  })
  assert.equal(remote.installing.size, 0)
  assert.equal(pool.calls.length, 1)
})

test('a holder without a start time is malformed, not an epoch-aged holder', async () => {
  const pool = poolWith(['age=0\n@@LOCK-MALFORMED@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-lock-recovery-required')
    assert.equal(error.ageSec, 0)
    return true
  })
  assert.equal(pool.calls.length, 1)
})

test('a failed mkdir with no lock directory is a real operation error, not an update', async () => {
  const pool = poolWith(['@@LOCK-CREATE-ERROR@@\n'])
  const remote = manager(pool)
  await assert.rejects(
    remote.acquireInstallLock(HOST, ROOT, '0.2.1'),
    (error) => {
      assert.equal(error.code, 'source-server-lock-operation-failed')
      assert.match(error.message, /安装锁/u)
      return true
    }
  )
  assert.equal(remote.installing.size, 0)
})

test('missing lock status output is reported as such', async () => {
  const pool = poolWith([''])
  const remote = manager(pool)
  await assert.rejects(
    remote.acquireInstallLock(HOST, ROOT, '0.2.1'),
    (error) => {
      assert.equal(error.code, 'source-server-lock-operation-failed')
      assert.match(error.reason, /有效的安装锁状态/u)
      return true
    }
  )
})

test('old started time with fresh heartbeat remains live', async () => {
  const pool = poolWith(['started=1\nversion=0.1.0\nowner=33333333-3333-4333-8333-333333333333\nage=1\n@@LOCK-HELD@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-update-in-progress')
    assert.equal(error.ageSec, 1)
    return true
  })
  assert.match(pool.calls[0], /heartbeat=\$\(cat "\$lock\/heartbeat"/u)
  assert.equal(pool.calls[0].includes('started" -ge 1800'), false, 'stale eligibility must not use holder.started')
})

test('old tokened holder without heartbeat fails closed', async () => {
  const pool = poolWith(['started=1\nversion=0.1.0\nowner=33333333-3333-4333-8333-333333333333\nage=0\n@@LOCK-MALFORMED@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-lock-recovery-required')
    assert.equal(error.ageSec, 0)
    assert.match(error.reason, /信息缺失或损坏/u)
    return true
  })
})

test('hostile holder marker cannot spoof terminal acquired status', async () => {
  const pool = poolWith(['started=1\nversion=not-@@ACQUIRED@@-yet\nowner=22222222-2222-4222-8222-222222222222\nage=3\n@@LOCK-HELD@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-update-in-progress')
    assert.equal(error.hostVersion, 'not-@@ACQUIRED@@-yet')
    return true
  })
  assert.equal(remote.installing.size, 0)
})

test('guard release failure owner-fences cleanup and reports recovery required', async () => {
  const pool = poolWith(['@@GUARD-RELEASE-ERROR@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-lock-recovery-required')
    assert.match(error.reason, /按 owner 清理/u)
    return true
  })
  assert.match(pool.calls[0], /cleanup_owner=.*if \[ "\$cleanup_owner" = '[^']+' \]; then rm -rf "\$lock"; fi/su)
  assert.equal(remote.installing.size, 0)
})

test('stranded guard fails closed with an actionable typed error', async () => {
  const pool = poolWith(['@@GUARD-BUSY@@\n'])
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, ROOT, '0.2.1'), (error) => {
    assert.equal(error.code, 'source-server-lock-recovery-required')
    assert.match(error.reason, /等待.*超时/u)
    return true
  })
  assert.equal(remote.installing.size, 0)
  assert.equal(pool.calls.length, 1)
})

test('release guard timeout clears local installing state but never removes remotely', async () => {
  const pool = poolWith(['@@ACQUIRED@@\n', '@@GUARD-BUSY@@\n'])
  const remote = manager(pool)
  const lock = await remote.acquireInstallLock(HOST, ROOT, '0.2.1')
  await assert.rejects(lock.release(), { code: 'source-server-lock-release-failed' })
  assert.equal(remote.installing.size, 0)
  assert.match(pool.calls[1], /attempt.*-ge 5/u)
})


test('detectInstalledRuntime reads the newest deployed version', async () => {
  const pool = poolWith(['0.2.1\n'])
  const remote = manager(pool)
  assert.equal(await remote.detectInstalledRuntime(HOST, ROOT), '0.2.1')
  assert.match(pool.calls[0], /ls -1d .*\/dsh-\* .*sort -V \| tail -1/u)
})

test('detectInstalledRuntime answers empty when nothing is deployed', async () => {
  const pool = poolWith([''])
  const remote = manager(pool)
  assert.equal(await remote.detectInstalledRuntime(HOST, ROOT), '')
})

// Model only the commands ensureRuntime reaches before an install could start.
// The existing version is a fake remote directory, never a local filesystem path.
function forceRuntimePool({ nodeProbeFails = false, lockRefused = true } = {}) {
  const version = '0.2.1'
  const dshRoot = `${ROOT}/dsh-${version}`
  const bin = `${dshRoot}/node_modules/@deepseek-ai/dsh/lib/bin.js`
  const pkg = `${dshRoot}/node_modules/@deepseek-ai/dsh/package.json`
  const versions = new Set([version])
  const operations = []
  const result = (stdout = '') => ({ stdout, stderr: '', code: 0 })
  const pool = {
    operations,
    versions,
    async run(host, command) {
      operations.push({ kind: 'run', command })
      if (command === 'printf %s "$HOME"') return result('/home/u')
      if (command === `mkdir -p '${ROOT}' && chmod 755 '${ROOT}'`) return result()
      throw new Error(`unexpected fake run: ${command}`)
    },
    async exec(host, command) {
      operations.push({ kind: 'exec', command })
      if (command === `rm -rf '${dshRoot}'`) {
        versions.delete(version)
        return result()
      }
      if (command.includes('attempt=0') && command.includes('if [ "$owner" = ')) return result('@@RELEASED@@\n')
      if (command.startsWith('command -v node 2>/dev/null; node -v')) {
        if (nodeProbeFails) throw new Error('fake remote Node preflight failed')
        return result('/usr/bin/node\nv999.0.0\nlinux\n')
      }
      if (command === `if [ -f '${pkg}' ]; then grep -m1 '"version"' '${pkg}'; fi`) {
        return result(versions.has(version) ? `  "version": "${version}"\n` : '')
      }
      if (command === `test -f '${bin}' && printf yes`) {
        return result(versions.has(version) ? 'yes' : '')
      }
      if (command.includes('status=@@LOCK-MALFORMED@@')) {
        return result(lockRefused
          ? 'started=1700000000\nversion=0.1.0\nowner=22222222-2222-4222-8222-222222222222\nage=42\n@@LOCK-HELD@@\n'
          : '@@ACQUIRED@@\n')
      }
      throw new Error(`unexpected fake exec: ${command}`)
    }
  }
  return { pool, dshRoot, version, versions, operations }
}

test('force ensureRuntime refuses a live install lock without deleting the existing version', async () => {
  const { pool, dshRoot, version, versions, operations } = forceRuntimePool()
  const remote = new RemoteManager({ dshHome: '/tmp/dsh-e2e', pool, store: { settings: { dshVersion: version } } })
  await assert.rejects(
    remote.ensureRuntime(HOST, { force: true }),
    (error) => {
      assert.equal(error.code, 'source-server-update-in-progress')
      assert.equal(error.message, '远程设备正在更新远端服务')
      assert.equal(error.reason, '这次连接没有发起。等更新完成后点击重试。')
      assert.equal(error.hostVersion, '0.1.0')
      assert.equal(error.ageSec, 42)
      return true
    }
  )
  assert.equal(remote.installing.size, 0)
  assert.equal(versions.has(version), true, `refused lock must leave ${dshRoot} intact`)
  assert.deepEqual(
    operations.filter(({ command }) => command.includes(`rm -rf '${dshRoot}'`)),
    [],
    'refused lock must never run a destructive dshRoot removal'
  )
})

test('force ensureRuntime leaves the existing version intact when Node preflight fails', async () => {
  const { pool, dshRoot, version, versions, operations } = forceRuntimePool({ nodeProbeFails: true, lockRefused: false })
  const remote = new RemoteManager({ dshHome: '/tmp/dsh-e2e', pool, store: { settings: { dshVersion: version } } })
  await assert.rejects(remote.ensureRuntime(HOST, { force: true }), (error) => {
    assert.equal(error.message, 'fake remote Node preflight failed')
    return true
  })
  assert.equal(operations.some(({ command }) => command.startsWith('command -v node 2>/dev/null; node -v')), true)
  assert.equal(versions.has(version), true, `failed preflight must leave ${dshRoot} intact`)
  assert.deepEqual(
    operations.filter(({ command }) => command.includes(`rm -rf '${dshRoot}'`)),
    [],
    'failed preflight must not run a destructive dshRoot removal'
  )
  assert.equal(remote.installing.size, 0)
})

shellTest('POSIX shell protocol exercises owner fencing, legacy stale refusal, and quoted values', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-shell-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const lockDir = join(runtimeRoot, 'install.lock')
  const canary = join(dir, 'injected')
  const pool = {
    async exec(_host, command) {
      const result = await runShell(shellCommand(command, runtimeRoot))
      return result
    }
  }
  const remote = manager(pool)
  const hostileVersion = `bad-@@ACQUIRED@@-'; touch '${canary}; #`
  const lock = await remote.acquireInstallLock(HOST, runtimeRoot, hostileVersion)
  assert.match(await readFile(join(lockDir, 'holder'), 'utf8'), /owner=[0-9a-f-]+/u)
  await assert.rejects(readFile(canary), { code: 'ENOENT' }, 'q() must keep hostile version text inert')
  await lock.release()
  await assert.rejects(readFile(join(lockDir, 'holder')), { code: 'ENOENT' })

  const formerOwner = await remote.acquireInstallLock(HOST, runtimeRoot, 'former')
  await writeFile(join(lockDir, 'holder'), 'started=1\nversion=replacement\nowner=replacement-owner\n')
  await writeFile(join(lockDir, 'heartbeat'), `${Math.floor(Date.now() / 1000)}\n`)
  // The release protocol answers @@OWNER-MISMATCH@@ when the holder no longer
  // carries this attempt's token: it refuses to delete another owner's lock and
  // reports release-failed rather than claiming success (runtime.js:417). This
  // used to expect a silent success -- an expectation that was never executed on
  // Windows, and that the shell contradicts now that it does run. The script is
  // the contract; the assertion follows it.
  await assert.rejects(formerOwner.release(), (error) => {
    assert.equal(error.code, 'source-server-lock-release-failed')
    return true
  }, 'release must refuse to remove a lock another owner now holds')
  assert.match(await readFile(join(lockDir, 'holder'), 'utf8'), /owner=replacement-owner/u, 'release must preserve a replacement owner')
  await rm(lockDir, { recursive: true, force: true })

  await mkdir(lockDir, { recursive: true })
  await writeFile(join(lockDir, 'holder'), 'started=1\nversion=legacy\n')
  await assert.rejects(remote.acquireInstallLock(HOST, runtimeRoot, 'next'), (error) => {
    assert.equal(error.code, 'source-server-lock-recovery-required')
    assert.match(error.reason, /不能自动接管/u)
    assert.equal(error.ageSec, 365 * 24 * 60 * 60)
    return true
  })
  assert.equal(await readFile(join(lockDir, 'holder'), 'utf8'), 'started=1\nversion=legacy\n')
  await rm(lockDir, { recursive: true, force: true })

  await mkdir(lockDir, { recursive: true })
  await writeFile(join(lockDir, 'holder'), 'started=1\nversion=long-running\nowner=44444444-4444-4444-8444-444444444444\n')
  await writeFile(join(lockDir, 'heartbeat'), `${Math.floor(Date.now() / 1000)}\n`)
  await assert.rejects(remote.acquireInstallLock(HOST, runtimeRoot, 'next'), (error) => {
    assert.equal(error.code, 'source-server-update-in-progress')
    assert.equal(error.hostVersion, 'long-running')
    assert.ok(error.ageSec < 1800)
    return true
  }, 'a fresh heartbeat prevents takeover even when started is far beyond the stale threshold')
  await rm(lockDir, { recursive: true, force: true })

  await mkdir(lockDir, { recursive: true })
  await writeFile(join(lockDir, 'holder'), 'started=1\nversion=old\nowner=33333333-3333-4333-8333-333333333333\n')
  await writeFile(join(lockDir, 'heartbeat'), '1\n')
  const takeover = await remote.acquireInstallLock(HOST, runtimeRoot, 'next')
  assert.match(await readFile(join(lockDir, 'holder'), 'utf8'), /version=next/u)
  await takeover.release()
})

shellTest('POSIX shell acquire and release retry after temporary guard contention', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-delayed-guard-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const guardDir = join(runtimeRoot, 'install.lock.guard')
  const acquireShim = guardContentionShim(dir, guardDir, 'acquire')
  const releaseShim = guardContentionShim(dir, guardDir, 'release')
  let shim = acquireShim
  const pool = { async exec(_host, command) { return runShell(`${shim.prefix}\n${shellCommand(command, runtimeRoot)}`) } }
  const remote = manager(pool)
  await mkdir(guardDir, { recursive: true })
  const lock = await remote.acquireInstallLock(HOST, runtimeRoot, 'delayed')
  assert.ok(existsSync(acquireShim.flag), 'the first attempt found the guard held and the retry released it')
  assert.match(await readFile(join(runtimeRoot, 'install.lock', 'holder'), 'utf8'), /version=delayed/u)

  await mkdir(guardDir, { recursive: true })
  shim = releaseShim
  await lock.release()
  assert.ok(existsSync(releaseShim.flag), 'release found the guard held and the retry released it')
  await assert.rejects(readFile(join(runtimeRoot, 'install.lock', 'holder')), { code: 'ENOENT' })
  await assert.rejects(readFile(guardDir), { code: 'ENOENT' })
})

shellTest('POSIX shell concurrent async contenders serialize stale takeover in a temporary directory', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-concurrent-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const lockDir = join(runtimeRoot, 'install.lock')
  await mkdir(lockDir, { recursive: true })
  await writeFile(join(lockDir, 'holder'), 'started=1\nversion=stale\nowner=stale-owner\n')
  await writeFile(join(lockDir, 'heartbeat'), '1\n')
  const pool = { async exec(_host, command) { return runShell(shellCommand(command, runtimeRoot)) } }
  const firstManager = manager(pool)
  const secondManager = manager(pool)
  const outcomes = await Promise.allSettled([
    firstManager.acquireInstallLock(HOST, runtimeRoot, 'first'),
    secondManager.acquireInstallLock(HOST, runtimeRoot, 'second')
  ])
  const acquired = outcomes.filter((outcome) => outcome.status === 'fulfilled')
  const refused = outcomes.filter((outcome) => outcome.status === 'rejected')
  assert.equal(acquired.length, 1, 'exactly one contender takes over the stale holder')
  assert.equal(refused.length, 1, 'the second contender is refused, never a second takeover')
  // What the loser reports depends on how long the winner's guarded shell
  // transaction takes. Normally it acquires the guard after the winner and sees
  // the new live holder (`source-server-update-in-progress`); on a loaded box
  // the transaction can outlast the protocol's bounded guard wait (5 attempts,
  // 1 s apart) and the loser fails closed with `recovery-required` instead.
  // Both mean "this attempt did not run" -- only a second takeover is a defect,
  // so assert the refusal family and the timeout-specific reason.
  const refusal = refused[0].reason
  assert.ok(
    refusal.code === 'source-server-update-in-progress' || refusal.code === 'source-server-lock-recovery-required',
    `the losing contender must fail closed with a lock refusal, got ${refusal.code}: ${refusal.message}`
  )
  if (refusal.code === 'source-server-lock-recovery-required') {
    assert.match(refusal.reason, /等待.*超时/u, 'a raced loser may only time out waiting for the guard')
  }
  const holder = await readFile(join(lockDir, 'holder'), 'utf8')
  assert.match(holder, /owner=[0-9a-f-]{36}/u)
  await acquired[0].value.release()
  await assert.rejects(readFile(join(lockDir, 'holder')), { code: 'ENOENT' })
  await assert.rejects(readFile(`${lockDir}.guard`), { code: 'ENOENT' })
})

shellTest('POSIX shell transport loss after execution removes only the generated lock owner', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-lost-response-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const lockDir = join(runtimeRoot, 'install.lock')
  let calls = 0
  const pool = {
    async exec(_host, command) {
      const runnable = shellCommand(command, runtimeRoot)
      calls += 1
      if (calls === 1) {
        const executed = await runShell(runnable)
        assert.equal(executed.code, 0)
        assert.match(await readFile(join(lockDir, 'holder'), 'utf8'), /owner=[0-9a-f-]{36}/u)
        throw new Error('injected response loss after remote shell completed')
      }
      return runShell(runnable)
    }
  }
  await assert.rejects(manager(pool).acquireInstallLock(HOST, runtimeRoot, 'lost-response'), /injected response loss/u)
  assert.equal(calls, 2, 'transport error invokes guarded cleanup')
  await assert.rejects(readFile(join(lockDir, 'holder')), { code: 'ENOENT' })
  await assert.rejects(readFile(`${lockDir}.guard`), { code: 'ENOENT' })
})

shellTest('POSIX shell TERM trap cleans this owner before returning from a paused acquire', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  if (!canDeliverSignals()) {
    return t.skip(
      'Windows cannot deliver TERM to a child: child.kill("SIGTERM") is TerminateProcess, ' +
      'so the shell never runs its trap and an exit code or cleanup assertion here would be fabricated. ' +
      'The trap line itself is still asserted statically on every platform; only the delivery is POSIX-only.'
    )
  }
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-term-trap-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const lockDir = join(runtimeRoot, 'install.lock')
  let firstCall = true
  const pool = {
    async exec(_host, command) {
      const runnable = shellCommand(command, runtimeRoot)
      if (!firstCall) return runShell(runnable)
      firstCall = false
      const paused = runnable.replace('if ! rmdir "$guard" 2>/dev/null; then', 'printf "@@WAITING@@\n"; sleep 2\nif ! rmdir "$guard" 2>/dev/null; then')
      const result = await new Promise((resolve, reject) => {
        const child = spawn(shCommand(), [...shArgs(), paused], { stdio: ['ignore', 'pipe', 'pipe'], env: shEnv() })
        const timeout = setTimeout(() => child.kill('SIGKILL'), 15000)
        let stdout = ''
        let stderr = ''
        let signalled = false
        child.stdout.setEncoding('utf8').on('data', (chunk) => {
          stdout += chunk
          if (!signalled && stdout.includes('@@WAITING@@')) {
            signalled = true
            child.kill('SIGTERM')
          }
        })
        child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
        child.once('error', reject)
        child.once('close', (code) => { clearTimeout(timeout); resolve({ stdout, stderr, code }) })
      })
      assert.equal(result.code, 143, 'the injected process terminates by the handled TERM path')
      await assert.rejects(readFile(join(lockDir, 'holder')), { code: 'ENOENT' }, 'shell trap owner-cleans before JS response cleanup can run')
      await assert.rejects(readFile(`${lockDir}.guard`), { code: 'ENOENT' })
      return result
    }
  }
  await assert.rejects(manager(pool).acquireInstallLock(HOST, runtimeRoot, 'term'), { code: 'source-server-lock-operation-failed' })
})

shellTest('POSIX shell retries a guard released between the failed mkdir and the path check', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-guard-transfer-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const lockDir = join(runtimeRoot, 'install.lock')
  const guardDir = join(runtimeRoot, 'install.lock.guard')
  await mkdir(lockDir, { recursive: true })
  await writeFile(join(lockDir, 'holder'), 'started=1\nversion=stale\nowner=stale-owner\n')
  await writeFile(join(lockDir, 'heartbeat'), '1\n')
  // The pre-held guard models a winner's live critical section. The shim makes
  // this contender's `mkdir "$guard"` fail because that guard exists, then
  // releases it (as the winner's own rmdir would) before the immediately
  // following `[ ! -d "$guard" ]` check. A guard that disappears between those
  // two commands was transferred, not an unusable path: the contender has to
  // retry the loop and take over the now-unlocked stale holder.
  await mkdir(guardDir, { recursive: true })
  const flagWin = join(dir, 'guard-transferred.flag')
  const prefix = [
    `GUARD_SHIM_GUARD=${posixQuote(toShellPath(guardDir))}`,
    `GUARD_SHIM_FLAG=${posixQuote(toShellPath(flagWin))}`,
    'mkdir() {',
    '  if [ "$1" = "$GUARD_SHIM_GUARD" ] && [ ! -f "$GUARD_SHIM_FLAG" ]; then',
    '    : > "$GUARD_SHIM_FLAG"',
    '    rmdir "$GUARD_SHIM_GUARD" 2>/dev/null',
    '    return 1',
    '  fi',
    '  command mkdir "$@"',
    '}'
  ].join('\n')
  const pool = { async exec(_host, command) { return runShell(`${prefix}\n${shellCommand(command, runtimeRoot)}`) } }
  const lock = await manager(pool).acquireInstallLock(HOST, runtimeRoot, 'transferred')
  assert.ok(existsSync(flagWin), 'the contender really saw the held guard and the shim released it')
  const holder = await readFile(join(lockDir, 'holder'), 'utf8')
  assert.match(holder, /version=transferred/u)
  assert.match(holder, /owner=[0-9a-f-]{36}/u)
  await lock.release()
  await assert.rejects(readFile(join(lockDir, 'holder')), { code: 'ENOENT' })
  await assert.rejects(readFile(guardDir), { code: 'ENOENT' })

  // A stable non-directory guard path is not contention: retries remain bounded
  // and the operation fails closed without touching the stale lock path.
  const nonDirectoryRoot = join(dir, 'non-directory-runtime')
  await mkdir(nonDirectoryRoot, { recursive: true })
  const nonDirectoryGuard = join(nonDirectoryRoot, 'install.lock.guard')
  await writeFile(nonDirectoryGuard, 'not a directory\n')
  const nonDirectoryPool = { async exec(_host, command) { return runShell(shellCommand(command, nonDirectoryRoot)) } }
  await assert.rejects(manager(nonDirectoryPool).acquireInstallLock(HOST, nonDirectoryRoot, 'no-entry'), (error) => {
    assert.equal(error.code, 'source-server-lock-operation-failed')
    return true
  })
  assert.equal(await readFile(nonDirectoryGuard, 'utf8'), 'not a directory\n', 'the invalid guard path must be preserved')
  assert.equal(existsSync(join(nonDirectoryRoot, 'install.lock')), false, 'a failed guard acquisition must not create a lock')
})

shellTest('POSIX shell guard rmdir failure cleans only the just-created lock and strands guard', async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lock-guard-failure-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const runtimeRoot = join(dir, 'runtime')
  const lockDir = join(runtimeRoot, 'install.lock')
  const pool = {
    async exec(_host, command) {
      const injected = shellCommand(command, runtimeRoot).replace('if ! rmdir "$guard" 2>/dev/null; then', 'mkdir "$guard/blocker"\nif ! rmdir "$guard" 2>/dev/null; then')
      const result = await runShell(injected)
      return result
    }
  }
  const remote = manager(pool)
  await assert.rejects(remote.acquireInstallLock(HOST, runtimeRoot, '1.2.3'), (error) => {
    assert.equal(error.code, 'source-server-lock-recovery-required')
    assert.match(error.reason, /按 owner 清理/u)
    return true
  })
  await assert.rejects(readFile(join(lockDir, 'holder')), { code: 'ENOENT' })
  await assert.rejects(remote.acquireInstallLock(HOST, runtimeRoot, 'next'), (error) => error.code === 'source-server-lock-recovery-required')
})

// One entry point for the registered real-shell tests, all started at once.
// `concurrency: 8` matches the registered count; the explicit timeout turns a
// hung shell into a named failure instead of a stuck run.
test('POSIX shell protocol suite (real shell, concurrent)', { concurrency: 8, timeout: 120000 }, async (t) => {
  if (!(await ensureShellOrSkip(t))) return
  await Promise.all(shellTests.map(({ name, fn }) => t.test(name, fn)))
})
