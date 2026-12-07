// 0.6.0 Wave 3 SEC-08：控制台日志出口统一脱敏。
//
// 之前只有少数几处日志自己调了 redactText，`log()` 本身和 native/secrets 的
// 直接拼接行会把本机绝对路径、anchor 路径、state.json 路径原样打进控制台。
// 现在插件唯一的出口是 `lib/index.js` 的 createPluginLog：每条消息先过
// redactText（store 就绪前用 DSH home，之后用 store，覆盖 root/anchor/native
// 路径），诊断要用的 errno/错误码保留；被抹掉的本机文件名以
// `(file: state.json)` 形式留在行尾，目录名不保留（可能等于用户名）。
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { createPluginLog, redactLogLine } from '../lib/index.js'
import { RemoteStore } from '../lib/store.js'
import { REDACTED_PATH } from '../lib/util.js'

const ROOT_URL = new URL('../', import.meta.url)

function readSource(relative) {
  return readFileSync(fileURLToPath(new URL(relative, ROOT_URL)), 'utf8')
}

const WINDOWS_STORE = 'C:\\Users\\alice\\.dsh\\ssh-remote'
const POSIX_STORE = '/home/alice/.dsh/ssh-remote'

function storeFor(root, extra = {}) {
  return {
    root,
    hosts: [{ id: 'h1', name: 'dev-1', host: '192.0.2.10' }],
    workspaces: [],
    ...extra
  }
}

function assertMasked(text, root, label = 'line') {
  assert.equal(text.includes(root), false, `${label} leaks the store root: ${text}`)
  assert.equal(text.includes(WINDOWS_STORE), false, `${label} leaks the windows store: ${text}`)
  assert.equal(text.includes(POSIX_STORE), false, `${label} leaks the posix store: ${text}`)
  assert.equal(text.includes(REDACTED_PATH), true, `${label} was not masked: ${text}`)
}

// ---------------------------------------------------------------------------
// redactLogLine：路径被抹、诊断留下
// ---------------------------------------------------------------------------

test('SEC-08 redactLogLine: a state-file failure keeps errno and file name, drops the directory', () => {
  const line = redactLogLine(
    `store save failed: EPERM: operation not permitted, open '${WINDOWS_STORE}\\state.json'`,
    storeFor(WINDOWS_STORE)
  )
  assertMasked(line, WINDOWS_STORE)
  assert.match(line, /EPERM/u, 'the errno is the diagnosis')
  assert.match(line, /\(file: state\.json\)/u, 'the masked file name is kept for diagnosis')
})

test('SEC-08 redactLogLine: POSIX anchor paths are masked, remote paths are kept', () => {
  const store = storeFor(POSIX_STORE, {
    workspaces: [{ id: 'ws-1', hostId: 'h1', name: 'proj', remotePath: '/srv/app/proj', nativePath: `${POSIX_STORE}/anchors/ws-1` }]
  })
  const line = redactLogLine(
    `re-attached anchor session sess-9 to ${POSIX_STORE}/anchors/ws-1 (remote /srv/app/proj)`,
    store
  )
  assertMasked(line, POSIX_STORE)
  // A remote path is a diagnosis, not this machine's layout: keep it.
  assert.match(line, /\/srv\/app\/proj/u, 'remote paths must survive redaction')
  assert.match(line, /sess-9/u, 'ids survive')
})

test('SEC-08 redactLogLine: a directory-only path keeps no file name and a clean line is untouched', () => {
  const directory = redactLogLine(`scan failed under '${WINDOWS_STORE}'`, storeFor(WINDOWS_STORE))
  assertMasked(directory, WINDOWS_STORE)
  // The final segment of the store root is a directory (and could be a user
  // name), so it must not be appended as a "file".
  assert.equal(/\(file:/u.test(directory), false, directory)

  const clean = 'poll finished in 12ms, 2 devices'
  assert.equal(redactLogLine(clean, storeFor(WINDOWS_STORE)), clean)
  // URLs are not local paths and must not be rewritten.
  const url = 'bridge at http://127.0.0.1:50502/ssh-remote/health'
  assert.equal(redactLogLine(url, storeFor(WINDOWS_STORE)), url)
})

test('SEC-08 redactLogLine: several masked files are named (bounded) and duplicates collapse', () => {
  const line = redactLogLine(
    `ENOSPC: no space, write '${WINDOWS_STORE}\\state.json' and '${WINDOWS_STORE}\\known_hosts.json' and '${WINDOWS_STORE}\\state.json'`,
    storeFor(WINDOWS_STORE)
  )
  assertMasked(line, WINDOWS_STORE)
  assert.match(line, /ENOSPC/u)
  assert.equal((line.match(/\(file:/gu) || []).length, 1, 'one suffix, not one per path')
  assert.match(line, /state\.json/u)
  assert.match(line, /known_hosts\.json/u)
})

test('SEC-08 redactLogLine: a broken redaction context degrades to the raw line, never throws', () => {
  const exploding = {
    get root() {
      throw new Error('boom')
    },
    hosts: [],
    workspaces: []
  }
  const message = `EPERM: open '${WINDOWS_STORE}\\state.json'`
  assert.equal(redactLogLine(message, exploding), message)
  assert.equal(redactLogLine('', null), '')
})

// ---------------------------------------------------------------------------
// createPluginLog：前缀 + 分级 + context 切换
// ---------------------------------------------------------------------------

function sinkCapture() {
  const rows = []
  return {
    rows,
    out: {
      log: (line) => rows.push(['log', line]),
      warn: (line) => rows.push(['warn', line]),
      error: (line) => rows.push(['error', line])
    }
  }
}

test('SEC-08 createPluginLog: prefix, level routing, and the pre-store context all hold', () => {
  const capture = sinkCapture()
  let context = { paths: [POSIX_STORE] }
  const log = createPluginLog({ context: () => context, out: capture.out })

  log('info', `starting (dsh home: ${POSIX_STORE})`)
  log('warn', `store load failed: ENOENT: no such file or directory, open '${POSIX_STORE}/state.json'`)
  log('error', `route persist failed: EACCES '${POSIX_STORE}/state.json'`)
  log('debug', 'unknown level goes to log')

  assert.equal(capture.rows.length, 4)
  for (const [level, line] of capture.rows) {
    assert.match(line, /^\[ssh-remote\] /u, `${level}: the diagnostic prefix must survive`)
    assert.equal(line.includes(POSIX_STORE), false, `${level}: the dsh home must be masked: ${line}`)
  }
  assert.equal(capture.rows[0][0], 'log')
  assert.equal(capture.rows[1][0], 'warn')
  assert.equal(capture.rows[2][0], 'error')
  assert.equal(capture.rows[3][0], 'log')
  assert.match(capture.rows[1][1], /ENOENT/u)
  assert.match(capture.rows[1][1], /\(file: state\.json\)/u)
})

test('SEC-08 createPluginLog: once the store lands, anchor/native paths join the mask', () => {
  const capture = sinkCapture()
  let context = { paths: [POSIX_STORE] }
  const log = createPluginLog({ context: () => context, out: capture.out })
  context = storeFor(POSIX_STORE, {
    workspaces: [{ id: 'ws-1', hostId: 'h1', name: 'proj', remotePath: '/srv/proj', nativePath: `${POSIX_STORE}/anchors/ws-1` }]
  })
  log('info', `native workspace native-2 <- proj (${POSIX_STORE}/anchors/ws-1)`)
  const line = capture.rows.at(-1)[1]
  assertMasked(line, POSIX_STORE)
  assert.match(line, /native-2/u, 'ids survive')
  assert.match(line, /proj/u, 'names survive')
})

test('SEC-08 behavior: the store becomes the redaction context before any store-logged failure (M173)', async (t) => {
  const { home, root } = await makeStoreHome(t)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'state.json'), '{ not-json', 'utf8')

  const sink = sinkCapture()
  // Mirror lib/index.js apply(): the log starts with the DSH home as its only
  // known path, the store is constructed, then `logContext = store` hands every
  // later line the store root / anchor paths. The static pin above guards that
  // assignment line; this test guards its runtime effect on a real failure.
  let context = { paths: [home] }
  const log = createPluginLog({ context: () => context, out: sink.out })
  const store = new RemoteStore({ dshHome: home, secrets: false, log })
  context = store
  try {
    await store.load()
  } finally {
    await store.dispose()
  }

  const warn = sink.rows.find(([level]) => level === 'warn')
  assert.ok(warn, `the store-load failure must reach the injected sink: ${JSON.stringify(sink.rows)}`)
  const line = warn[1]
  assertNoLocalPath(line, home, 'the store-context failure line')
  assert.equal(line.includes(REDACTED_PATH), true, `the store context must mask the state path: ${line}`)
  // Diagnosis survives: the file name is in the sentence, the parse reason too.
  assert.match(line, /state\.json/u)
  assert.match(line, /无法解析（.+/u)
})

test('SEC-08 createPluginLog: the startup line is the single raw exemption the sandbox proof needs', () => {
  const capture = sinkCapture()
  const log = createPluginLog({ context: () => ({ paths: [POSIX_STORE] }), out: capture.out })
  // `scripts/sandbox.mjs` boot (:826-833) requires the literal sandbox DSH home
  // in this one line: it is the evidence that import read the sandbox env.
  log('info', `starting (dsh home: ${POSIX_STORE})`, { raw: true })
  assert.equal(capture.rows.length, 1)
  assert.equal(capture.rows[0][1], `[ssh-remote] starting (dsh home: ${POSIX_STORE})`)
  // Default calls (no options) stay masked: the exemption cannot leak sideways.
  log('info', `starting (dsh home: ${POSIX_STORE})`)
  assert.equal(capture.rows[1][1].includes(POSIX_STORE), false, capture.rows[1][1])
  assert.match(capture.rows[1][1], /\[local path\]/u)
})

// ---------------------------------------------------------------------------
// 静态接线：出口唯一，宿主注入的 log 也走同一层
// ---------------------------------------------------------------------------

/**
 * Non-comment source lines of a file (line/block comments dropped).
 *
 * A static pin that greps raw source can be satisfied by a comment: the
 * `logContext = store` wiring line has an explanatory comment above it naming
 * the same text, so replacing the real assignment with `void store` left the
 * old `/logContext = store/u` assertion green (w5a-testmut M173).
 */
function liveSourceLines(source) {
  const lines = []
  let inBlock = false
  for (const [index, raw] of source.split('\n').entries()) {
    const trimmed = raw.trim()
    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false
      continue
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/', 2)) inBlock = true
      continue
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue
    lines.push({ index, line: raw })
  }
  return lines
}

/**
 * True only when `logContext = store` is a live code line positioned after the
 * store is constructed and before `store.load()`: that is the moment the
 * redaction context switches from `{ paths: [dshHome] }` to the loaded store
 * (lib/index.js SEC-08 wiring). A comment naming the assignment must not pass.
 */
function hasLiveLogContextWiring(source) {
  const lines = liveSourceLines(source)
  const assignment = lines.findIndex(({ line }) => line.trim() === 'logContext = store')
  const constructed = lines.findIndex(({ line }) => /\bnew RemoteStore\(/u.test(line))
  const load = lines.findIndex(({ line }) => /\bstore\.load\(\)/u.test(line))
  return assignment > constructed && constructed >= 0 && load > assignment
}

test('SEC-08 static: lib/index.js has one console sink and wires the store context', () => {
  const source = readSource('lib/index.js')
  assert.match(source, /export function redactLogLine\(/u)
  assert.match(source, /export function createPluginLog\(/u)
  // No direct console method may survive outside the injectable sink default.
  assert.equal((source.match(/console\.(?:log|warn|error|info|debug)\s*\(/gu) || []).length, 0, 'all console output must go through createPluginLog')
  assert.equal((source.match(/\bout = console\b/gu) || []).length, 1)
  assert.match(source, /let logContext = \{ paths: \[dshHome\] \}/u)
  assert.match(source, /const log = createPluginLog\(\{ context: \(\) => logContext \}\)/u)
  // The store must become the redaction context once constructed. The pin is
  // anchored to live code and position, not to the matching comment (M173).
  assert.equal(
    hasLiveLogContextWiring(source),
    true,
    'the live `logContext = store` assignment must follow `new RemoteStore(` and precede `store.load()`'
  )
  const gutted = source.replace(/^(\s*)logContext = store$/mu, '$1void store')
  assert.notEqual(gutted, source, 'fixture: the live assignment must be replaceable to prove the pin is not vacuous')
  assert.match(gutted, /logContext = store/u, 'fixture: the explanatory comment above still names the assignment')
  assert.equal(hasLiveLogContextWiring(gutted), false, 'a comment must never satisfy the logContext pin')
  // The sink is created before the first log line, so startup errors are masked too.
  assert.ok(source.indexOf('createPluginLog({ context') < source.indexOf('starting (dsh home:'), 'the sink must exist before the first line')

  // The only escape hatch is the startup line: sandbox.mjs needs its literal
  // path, so that line opts out explicitly and the comment says why. Any other
  // `{ raw: true }` would bypass SEC-08 silently and is rejected here.
  const rawCalls = source.split('\n').filter((line) => !/^\s*(?:\/\/|\*)/u.test(line) && /\{\s*raw:\s*true\s*\}/u.test(line))
  assert.equal(rawCalls.length, 1, `exactly one raw exemption belongs in the sink: ${JSON.stringify(rawCalls)}`)
  const startup = rawCalls[0]
  assert.match(startup, /starting \(dsh home: /u, 'only the sandbox startup proof may be raw')
  assert.match(startup, /^\s*log\('info',/u)
  const startupIndex = source.split('\n').indexOf(startup)
  const nearby = source.split('\n').slice(Math.max(0, startupIndex - 4), startupIndex + 1).join('\n')
  assert.match(nearby, /sandbox\.mjs/u, 'the raw startup line must document the sandbox contract it serves')

  // The state-load failure is exactly the line SEC-08 called out: it flows
  // through the same sink (errorText keeps the errno, the sink masks the path).
  const storeFailure = source.split('\n').find((line) => line.includes('store load failed'))
  assert.ok(storeFailure, 'the store-load failure line must stay diagnosable')
  assert.match(storeFailure, /errorText\(error\)/u)
  assert.equal(/\{\s*raw:\s*true\s*\}/u.test(storeFailure), false)
})

test('SEC-08 static: native.js info lines and secrets.js warn lines pass through redactText', () => {
  const native = readSource('lib/native.js')
  for (const marker of ['re-attached anchor session', 'removed stale native workspace', 'native workspace ${entity.id} <-']) {
    const line = native.split('\n').find((row) => row.includes(marker))
    assert.ok(line, `missing native log line: ${marker}`)
    assert.match(line, /redactText\(/u, `native log line must be redacted: ${line.trim()}`)
  }
  const secrets = readSource('lib/secrets.js')
  const warns = secrets.split('\n').filter((row) => row.includes("this.log('warn'"))
  assert.ok(warns.length >= 3, `expected the three backend warn lines, found ${warns.length}`)
  for (const line of warns) {
    assert.match(line, /redactText\(/u, `secrets warn line must be redacted: ${line.trim()}`)
  }
})

// ---------------------------------------------------------------------------
// 0.6.0 Wave 4B F1: lib/store.js 的直写 console 收进脱敏出口
//
// SEC-08 的静态断言原来只扫 lib/index.js，store 里三处直写 console.* 逃过了门禁：
// state.json 损坏时，备份文件的绝对路径（含用户名）直接进 Host 日志，注入的
// 插件 log 收不到。现在三处走 `this.log`，默认 fallback（没注入 log 的宿主）
// 也先过 redactText；这里同时锁住静态扫描与两端运行行为。
// ---------------------------------------------------------------------------

/** 浏览器半：lib/client.js（产物）、lib/client.xterm.js 与 lib/client/ 分片。 */
const BROWSER_HALF = /^lib\/client/u
const CONSOLE_CALL = /console\.(?:log|warn|error|info|debug)\s*\(/u

/**
 * Three console calls live inside remote shell command strings (`node -e '…'`):
 * they execute on the other machine and are not this host's SEC-08 sink. Each
 * entry pins the exact call plus the remote-command marker that proves it, and
 * the test fails when an entry goes stale (ratchet, same idea as the static
 * route gate).
 */
const REMOTE_COMMAND_CONSOLE = [
  { file: 'lib/preflight.js', needle: "r.on('error',()=>console.log('000'))", marker: 'node -e' },
  { file: 'lib/remote/shared.js', needle: 'console.log(r.status)', marker: 'fetch(' },
  { file: 'lib/remote/deploy.js', needle: "console.log('busy')", marker: 'net.connect' }
]

/** Every `.js` file under `lib/`, repo-relative (`lib/store.js`, …). */
function listNodeSourceFiles(relativeDir = 'lib') {
  const files = []
  const absolute = fileURLToPath(new URL(`${relativeDir}/`, ROOT_URL))
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    const relative = `${relativeDir}/${entry.name}`
    if (entry.isDirectory()) files.push(...listNodeSourceFiles(relative))
    else if (entry.name.endsWith('.js')) files.push(relative)
  }
  return files
}

/** The one console fallback block in lib/store.js, as 0-based line indexes. */
function storeFallbackLines() {
  const lines = readSource('lib/store.js').split('\n')
  const start = lines.findIndex((line) => line.includes('// SEC-08 fallback:'))
  const end = lines.findIndex((line) => line.includes('// /SEC-08 fallback'))
  assert.ok(start >= 0 && end > start, 'lib/store.js must delimit its SEC-08 console fallback')
  return { lines, start, end }
}

test('SEC-08 static: no host-side file under lib/ writes console outside the redacted store fallback', () => {
  const { lines, start, end } = storeFallbackLines()
  const fallback = lines.slice(start + 1, end).join('\n')
  assert.match(fallback, /redactText\(/u, 'the fallback must mask the line before printing it')
  assert.equal((fallback.match(/console\.(?:log|warn|error|info|debug)\s*\(/gu) || []).length, 3,
    'the fallback has exactly one console method per level')

  // F-10 (W4B): the old SEC-08 assertion read only `lib/index.js`, so store.js'
  // three direct console writes were invisible. The scan now covers the whole
  // Host half under lib/. Guard the breadth itself: a silent shrink (bad glob,
  // renamed directory) must not turn the gate green.
  const allFiles = listNodeSourceFiles()
  const hostFiles = allFiles.filter((relative) => !BROWSER_HALF.test(relative))
  assert.ok(hostFiles.length >= 70, `lib/ Host half scan is suspiciously small: ${hostFiles.length} files`)
  for (const file of ['lib/index.js', 'lib/store.js', 'lib/routes.js', 'lib/transfer.js', 'lib/ssh.js']) {
    assert.ok(hostFiles.includes(file), `${file} must stay inside the SEC-08 console scan`)
  }
  // The browser half is filtered, not missing: the walk must still see it.
  for (const file of ['lib/client.js', 'lib/client.xterm.js', 'lib/client/90-apply.js']) {
    assert.ok(allFiles.includes(file), `${file} must be found by the lib/ walk (filtered later, not skipped)`)
  }
  for (const entry of REMOTE_COMMAND_CONSOLE) {
    assert.ok(hostFiles.includes(entry.file), `${entry.file} must stay inside the scan (its console call is allowlisted)`)
  }

  const offenders = []
  for (const relative of hostFiles) {
    if (BROWSER_HALF.test(relative)) continue
    for (const [index, line] of readSource(relative).split('\n').entries()) {
      if (!CONSOLE_CALL.test(line)) continue
      if (relative === 'lib/store.js' && index > start && index < end) continue
      if (REMOTE_COMMAND_CONSOLE.some((entry) => entry.file === relative && line.includes(entry.needle))) continue
      offenders.push(`${relative}:${index + 1}: ${line.trim()}`)
    }
  }
  assert.deepEqual(offenders, [], 'all host-side console output must go through the injected redacted log')

  // The allowlisted lines are remote command strings, not local logging.
  for (const entry of REMOTE_COMMAND_CONSOLE) {
    const line = readSource(entry.file).split('\n').find((row) => row.includes(entry.needle))
    assert.ok(line, `${entry.file} no longer contains the remote-command console call`)
    assert.ok(line.includes(entry.marker), `${entry.file} console call is no longer inside ${entry.marker}`)
  }
})

function consoleCapture() {
  const rows = []
  const saved = { log: console.log, warn: console.warn, error: console.error }
  console.log = (...args) => rows.push(args.join(' '))
  console.warn = (...args) => rows.push(args.join(' '))
  console.error = (...args) => rows.push(args.join(' '))
  return {
    rows,
    restore: () => {
      console.log = saved.log
      console.warn = saved.warn
      console.error = saved.error
    }
  }
}

async function makeStoreHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-sec08-store-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return { home, root: join(home, 'ssh-remote') }
}

function assertNoLocalPath(text, home, label) {
  assert.equal(text.includes(home), false, `${label} leaks the store home: ${text}`)
  assert.equal(/[A-Za-z]:[\\/]/u.test(text), false, `${label} leaks a drive path: ${text}`)
}

test('SEC-08 store: the corrupt-state warning reaches the injected redacted sink and never the console', async (t) => {
  const { home, root } = await makeStoreHome(t)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'state.json'), '{ not-json', 'utf8')

  const consoleRows = consoleCapture()
  const sink = sinkCapture()
  let context = null
  const log = createPluginLog({ context: () => context, out: sink.out })
  const store = new RemoteStore({ dshHome: home, secrets: false, log })
  context = store
  try {
    await store.load()
  } finally {
    consoleRows.restore()
    await store.dispose()
  }

  assert.deepEqual(consoleRows.rows, [], 'the store must not write the console directly when a log is injected')
  const warn = sink.rows.find(([level]) => level === 'warn')
  assert.ok(warn, 'the injected log saw the corrupt-state line')
  const line = warn[1]
  assertNoLocalPath(line, home, 'the injected sink line')
  assert.equal(line.includes(REDACTED_PATH), true, `the backup path must be masked: ${line}`)
  // Diagnosis survives: the file name is in the sentence, the parse reason too.
  assert.match(line, /state\.json/u)
  assert.match(line, /无法解析（.+/u)
  assert.match(line, /已备份到/u)
})

test('SEC-08 store: the no-log console fallback masks the backup path before printing', async (t) => {
  const { home, root } = await makeStoreHome(t)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'state.json'), '{ not-json', 'utf8')

  const consoleRows = consoleCapture()
  let store = null
  try {
    store = new RemoteStore({ dshHome: home, secrets: false })
    await store.load()
  } finally {
    consoleRows.restore()
    await store?.dispose()
  }

  const line = consoleRows.rows.find((row) => /state\.json 无法解析/u.test(row))
  assert.ok(line, `the fallback must keep the warning: ${JSON.stringify(consoleRows.rows)}`)
  assertNoLocalPath(line, home, 'the fallback line')
  assert.equal(line.includes(REDACTED_PATH), true, `the fallback must mask the backup path: ${line}`)
  assert.match(line, /已备份到/u, 'the fallback keeps the useful half of the sentence')
})

test('SEC-08 store: fallback 的脱敏自身抛错时退化为固定安全行，不回退原始 message', async (t) => {
  const { home } = await makeStoreHome(t)
  const consoleRows = consoleCapture()
  t.after(() => consoleRows.restore())

  const store = new RemoteStore({ dshHome: home, secrets: false })
  // 破坏脱敏上下文：redactText 通过 store 的 getter 读 state，state 缺失时它会
  // 抛 TypeError；fallback 是 SEC-08 的兜底出口，必须在此时仍打一行（不带原文）。
  store.state = undefined
  assert.doesNotThrow(
    () => store.log('warn', `state.json 无法解析，已备份到 ${join(home, 'ssh-remote', 'state.json.backup')}`),
    'the SEC-08 fallback must never throw'
  )

  const line = consoleRows.rows.find((row) => row.includes('[ssh-remote] warn: log redaction failed'))
  assert.ok(line, `the fallback must print the fixed safe line: ${JSON.stringify(consoleRows.rows)}`)
  assert.equal(line.includes(home), false, `the degraded line must not leak the backup path: ${line}`)
  assert.equal(line.includes('state.json'), false, `the degraded line must not echo the message: ${line}`)
  assertNoLocalPath(line, home, 'the degraded fallback line')
})

test('SEC-08 store: migration/display-fill lines use the injected log too', async (t) => {
  const { home, root } = await makeStoreHome(t)
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'state.json'), JSON.stringify({
    version: 1,
    hosts: [],
    workspaces: [{ id: 'ws-1', name: 'demo', remotePath: '/srv/demo' }]
  }), 'utf8')

  const consoleRows = consoleCapture()
  const sink = sinkCapture()
  let context = null
  const log = createPluginLog({ context: () => context, out: sink.out })
  const store = new RemoteStore({ dshHome: home, secrets: false, log })
  context = store
  try {
    await store.load()
  } finally {
    consoleRows.restore()
    await store.dispose()
  }

  assert.deepEqual(consoleRows.rows, [], 'migration logs must not bypass the sink')
  // createPluginLog routes 'info' to out.log (the sinkCapture level name is the console method).
  const info = sink.rows.filter(([level]) => level === 'log').map(([, text]) => text)
  assert.ok(info.some((text) => /state\.json 已从 v1 迁移到 v3/u.test(text)), JSON.stringify(info))
  assert.ok(info.some((text) => /已补齐 1 个工作区的显示字段/u.test(text)), JSON.stringify(info))
})
