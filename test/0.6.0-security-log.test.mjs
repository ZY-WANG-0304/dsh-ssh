// 0.6.0 Wave 3 SEC-08：控制台日志出口统一脱敏。
//
// 之前只有少数几处日志自己调了 redactText，`log()` 本身和 native/secrets 的
// 直接拼接行会把本机绝对路径、anchor 路径、state.json 路径原样打进控制台。
// 现在插件唯一的出口是 `lib/index.js` 的 createPluginLog：每条消息先过
// redactText（store 就绪前用 DSH home，之后用 store，覆盖 root/anchor/native
// 路径），诊断要用的 errno/错误码保留；被抹掉的本机文件名以
// `(file: state.json)` 形式留在行尾，目录名不保留（可能等于用户名）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { createPluginLog, redactLogLine } from '../lib/index.js'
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

test('SEC-08 static: lib/index.js has one console sink and wires the store context', () => {
  const source = readSource('lib/index.js')
  assert.match(source, /export function redactLogLine\(/u)
  assert.match(source, /export function createPluginLog\(/u)
  // No direct console method may survive outside the injectable sink default.
  assert.equal((source.match(/console\.(?:log|warn|error|info|debug)\s*\(/gu) || []).length, 0, 'all console output must go through createPluginLog')
  assert.equal((source.match(/\bout = console\b/gu) || []).length, 1)
  assert.match(source, /let logContext = \{ paths: \[dshHome\] \}/u)
  assert.match(source, /const log = createPluginLog\(\{ context: \(\) => logContext \}\)/u)
  assert.match(source, /logContext = store/u, 'the store must become the redaction context once constructed')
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
