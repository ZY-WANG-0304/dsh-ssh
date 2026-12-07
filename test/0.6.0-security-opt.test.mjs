// 0.6.0 W7 / 安全与脱敏加固（SEC-01 / SEC-02 / SEC-05 / SEC-07 / SEC-11）。
//
// 一个文件钉住五条优化项，全部是「输入能到危险的拼装点」这一条边界：
//   SEC-01 routes/misc.js + remote/shared.js：settings.npmRegistry 只接受合法
//          http(s) 镜像 URL；本机命令不再用 `execFile(..., { shell: true })` 拼
//          argv，而由 `localInvocation` 逐参数按 cmd 规则加引号（Windows 仍需
//          一层 cmd.exe，因为 npm/tar 是 .cmd shim）。要求证明：带 `&` 的
//          registry payload 只是 echo 的一个参数，不会多执行一条命令。
//   SEC-02 remote/units.js + targets.js：workspace 名/远端路径/SSH 用户名会进
//          systemd unit 与 shell 脚本；控制字符必须不能变成第二行/第二条指令。
//          输入边界（validateTarget）拒绝，生成边界（unitContent/startScript/
//          stopScript）再单行化一次。
//   SEC-05 util.js：脱敏计划与 RegExp 按来源缓存，输出与每次重建逐字节相同；
//          缓存必须按内容失效（workspace 改名/换路径后不能复用旧 keep 列表）。
//   SEC-07 routes/plugins.js + remote/plugins.js：diff 行只回目录名，不再回本机
//          绝对目录；失败行也过 redactText。
//   SEC-11 routes/known-hosts.js：hostKey 请求侧校验单行/限长，展示与日志侧再
//          截断；404 错误体不能回显 1 MB 或换行串。
//
// 反向断言同样重要：合法私有 registry、带空格的远端路径、正常 IPv6 host key、
// 普通中英文文本都必须原样工作（修复不能把功能一起删掉）。

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { normalizeNpmRegistry, registerMiscRoutes } from '../lib/routes/misc.js'
import { localInvocation, quoteCmdArg, runLocal } from '../lib/remote/shared.js'
import { assertSingleLine, hasControlChars, REDACTED_PATH, redactText, singleLine } from '../lib/util.js'
import { startScript, stopScript, unitContent } from '../lib/remote/units.js'
import { assertSshUsername, validateTarget } from '../lib/targets.js'
import {
  MAX_HOST_KEY_LENGTH,
  buildPendingHostKeyReport,
  displayHostKey,
  handleKnownHostsForget,
  handleKnownHostsRead,
  parseKnownHostKey,
  publicKnownHostEntry,
  readHostKeyInput
} from '../lib/routes/known-hosts.js'
import { registerPluginRoutes } from '../lib/routes/plugins.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')
const SHARED_SOURCE = readFileSync(join(REPO, 'lib', 'remote', 'shared.js'), 'utf8')
const UNITS_SOURCE = readFileSync(join(REPO, 'lib', 'remote', 'units.js'), 'utf8')

// ── 通用 HTTP 夹具（与 test/0.6.0-redaction-gaps.test.mjs 同形） ─────────────

function fakeResponse() {
  const out = { statusCode: 0, headers: {}, body: '' }
  out.setHeader = (key, value) => { out.headers[String(key).toLowerCase()] = value }
  out.end = (text) => { out.body = String(text ?? '') }
  return out
}

function fakeRequest({ method = 'GET', url = '/', body = null } = {}) {
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (body !== null) yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
}

async function run(handler, request) {
  const res = fakeResponse()
  await handler(request, res)
  return { status: res.statusCode, body: res.body, json: JSON.parse(res.body) }
}

function singleLineJson(answer) {
  return /[\r\n]/u.test(JSON.stringify(answer.json))
}

// ---------------------------------------------------------------------------
// SEC-01a：settings 里的 npmRegistry 只接受合法 http(s) URL
// ---------------------------------------------------------------------------

function miscStore(overrides = {}) {
  const settings = { npmRegistry: 'https://registry.npmmirror.com', pollIntervalMs: 3000, ...overrides.settings }
  const store = {
    root: '/home/alice',
    hosts: [],
    workspaces: [],
    settings,
    state: { settings },
    saves: 0,
    async save() {
      store.saves += 1
    }
  }
  return store
}

function miscRoutes(store) {
  const routes = new Map()
  registerMiscRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null },
    store,
    pool: {},
    manager: {},
    jobs: {},
    bridge: null,
    log: () => {}
  })
  return routes
}

test('SEC-01: a registry URL carrying shell metacharacters is rejected without writing', async () => {
  const store = miscStore()
  const routes = miscRoutes(store)
  const answer = await run(routes.get('/ssh-remote/settings'), fakeRequest({
    method: 'POST',
    body: { settings: { npmRegistry: 'https://registry.corp.example & echo INJECTED' } }
  }))
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.equal(store.saves, 0, 'a rejected value must not be persisted')
  assert.equal(store.state.settings.npmRegistry, 'https://registry.npmmirror.com')
  // 错误体只说规则，不回显请求原值，也不带第二行。
  assert.equal(JSON.stringify(answer.json).includes('INJECTED'), false)
  assert.equal(singleLineJson(answer), false)
  assert.match(answer.json.error, /npmRegistry/u)
})

test('SEC-01: legal private registries (port + sub-path + query) still save', async () => {
  for (const registry of [
    'https://npm.corp.example/repository/npm/',
    'http://npm.internal:8080/artifactory/api/npm/repo',
    'https://registry.npmjs.org/?write=true'
  ]) {
    const store = miscStore()
    const routes = miscRoutes(store)
    const answer = await run(routes.get('/ssh-remote/settings'), fakeRequest({ method: 'POST', body: { settings: { npmRegistry: registry } } }))
    assert.equal(answer.status, 200, `${registry} should be accepted: ${answer.body}`)
    assert.equal(store.state.settings.npmRegistry, registry)
    assert.equal(store.saves, 1)
  }
})

test('SEC-01: a non-registry field still saves, and a stored bad value is normalised', async () => {
  const store = miscStore({ settings: { npmRegistry: 'https://evil.example & calc' } })
  const routes = miscRoutes(store)
  const answer = await run(routes.get('/ssh-remote/settings'), fakeRequest({ method: 'POST', body: { settings: { pollIntervalMs: 7000 } } }))
  assert.equal(answer.status, 200)
  assert.equal(store.saves, 1)
  assert.equal(store.state.settings.pollIntervalMs, 7000)
  // 旧 state 里的坏值不能原样回到运行时；保存时归一到默认镜像。
  assert.equal(store.state.settings.npmRegistry, 'https://registry.npmmirror.com')
})

test('SEC-01: GET never echoes a stored bad registry value', async () => {
  const store = miscStore({ settings: { npmRegistry: 'https://evil.example\nExecStartPre=/bin/false' } })
  const routes = miscRoutes(store)
  const answer = await run(routes.get('/ssh-remote/settings'), fakeRequest())
  assert.equal(answer.status, 200)
  assert.equal(answer.json.settings.npmRegistry, 'https://registry.npmmirror.com')
  assert.equal(answer.json.settings.pollIntervalMs, 3000)
  // 只影响输出，不偷偷写盘。
  assert.equal(store.saves, 0)
})

test('SEC-01: normalizeNpmRegistry accepts URLs and rejects payload shapes', () => {
  const valid = [
    'https://registry.npmmirror.com',
    'https://npm.corp.example/repository/npm/',
    'http://10.0.0.5:4873',
    ' https://registry.npmjs.org/ '
  ]
  for (const value of valid) assert.equal(normalizeNpmRegistry(value), value.trim(), value)
  const invalid = [
    'https://registry.corp.example & echo INJECTED',
    'https://x;calc.exe',
    'https://x|y',
    'https://x  y',
    'https://x"y',
    "https://x'y",
    'https://x`y`',
    'https://x%PATH%',
    'https://x\\y',
    'https://user:pw@registry.example/',
    'javascript:alert(1)',
    'ftp://registry.example/',
    'not a url',
    '',
    '   ',
    `https://${'a'.repeat(500)}.example/`
  ]
  for (const value of invalid) assert.equal(normalizeNpmRegistry(value), null, value)
})

test('SEC-01: no call site can re-enable a concatenating shell', () => {
  // 旧实现是 `execFile(command, args, { shell: process.platform === 'win32' })`。
  assert.equal(SHARED_SOURCE.includes("shell: process.platform === 'win32'"), false)
  assert.equal(SHARED_SOURCE.includes('windowsVerbatimArguments: true'), true)
  // 其它远端模块不得再出现 shell 拼接。
  for (const file of ['lib/remote/runtime.js', 'lib/remote/plugins.js', 'lib/remote/deploy.js']) {
    const source = readFileSync(join(REPO, ...file.split('/')), 'utf8')
    assert.equal(/shell:\s*true/u.test(source), false, `${file} must not use shell:true`)
  }
})

test('SEC-01: quoteCmdArg is an escaping function, not string concatenation', () => {
  // 普通 token 原样；带元字符的 token 被一对引号包住。
  assert.equal(quoteCmdArg('--registry'), '--registry')
  assert.equal(quoteCmdArg('https://registry.npmjs.org'), 'https://registry.npmjs.org')
  assert.equal(quoteCmdArg('a&b'), '"a&b"')
  assert.equal(quoteCmdArg('a|b'), '"a|b"')
  assert.equal(quoteCmdArg(''), '""')
  // 尾随反斜杠必须成对，否则会吞掉右引号（MS CRT 规则）。
  assert.equal(quoteCmdArg('C:\\dir\\'), 'C:\\dir\\')
  assert.equal(quoteCmdArg('a b\\'), '"a b\\\\"')
  assert.equal(quoteCmdArg('a"b'), '"a\\"b"')
  // 换行是 cmd 的命令分隔符，引号救不回来：直接拒绝。
  assert.throws(() => quoteCmdArg('a\nb'), /控制字符|换行/u)
  assert.throws(() => quoteCmdArg('a\rb'), /控制字符|换行/u)
})

test('SEC-01: localInvocation never asks for a shell; POSIX keeps plain argv', () => {
  const win = localInvocation('npm', ['install', '--registry', 'https://registry.corp.example'], 'win32')
  assert.equal(win.options.windowsVerbatimArguments, true)
  assert.equal(Object.hasOwn(win.options, 'shell'), false)
  assert.equal(win.file, process.env.ComSpec || 'cmd.exe')
  assert.deepEqual(win.args.slice(0, 3), ['/d', '/s', '/c'])
  // 整行只在最外层加一对引号，参数各自被 quoteCmdArg 包住。
  assert.equal(win.args[3], '"npm install --registry https://registry.corp.example"')
  const evil = localInvocation('npm', ['install', '--registry', 'https://x & echo INJECTED'], 'win32')
  assert.ok(evil.args[3].includes('"https://x & echo INJECTED"'), evil.args[3])
  const posix = localInvocation('npm', ['install', '--registry', 'https://x & echo INJECTED'], 'linux')
  assert.deepEqual(posix, { file: 'npm', args: ['install', '--registry', 'https://x & echo INJECTED'], options: {} })
})

const WINDOWS_ONLY = process.platform === 'win32' ? false : 'cmd.exe 的参数转义只在 Windows 上存在'

test('SEC-01: a registry payload runs as ONE echo argument, not a second command', { skip: WINDOWS_ONLY }, async () => {
  const payload = 'https://registry.corp.example & echo INJECTED'
  const result = await runLocal('echo', ['--registry', payload])
  const lines = result.stdout.trim().split(/\r?\n/u).filter(Boolean)
  assert.equal(lines.length, 1, `quoted argv must stay one command, got: ${JSON.stringify(result.stdout)}`)
  assert.ok(lines[0].includes(payload), 'the payload is still passed through verbatim')
  assert.equal(/^INJECTED$/mu.test(result.stdout), false, 'the second command must not run')
})

test('SEC-01: a newline in an argument is refused before any process starts', { skip: WINDOWS_ONLY }, async () => {
  await assert.rejects(runLocal('echo', ['a\nb']), /控制字符|换行/u)
})

test('SEC-01: the normal npm invocation still works after dropping shell:true', async () => {
  const result = await runLocal('npm', ['--version'])
  assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+/u)
})

// ---------------------------------------------------------------------------
// SEC-02a：systemd unit / 脚本生成边界单行化
// ---------------------------------------------------------------------------

function workspace(overrides = {}) {
  return {
    id: 'ws-1a2b',
    name: '我的项目',
    username: 'deploy',
    remotePath: '/srv/my app',
    home: '/home/deploy',
    dshHome: '/home/deploy/.dsh',
    nodeDir: '/home/deploy/.dsh/node/bin',
    nodeBin: '/home/deploy/.dsh/node/bin/node',
    dshBin: '/home/deploy/.dsh/node/lib/node_modules/@deepseek-ai/dsh/bin/dsh.mjs',
    port: 8722,
    unit: 'dsh-ssh-remote-ws-1a2b',
    pidFile: '/home/deploy/.dsh/ws-1a2b.pid',
    ...overrides
  }
}

function unitLines(content) {
  return content.split('\n')
}

function assertUnitFileShaped(content, label) {
  assert.equal(content.includes('\r'), false, `${label} must not contain CR`)
  assert.equal(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(content), false, `${label} must not contain control chars`)
  for (const line of unitLines(content)) {
    if (!line) continue
    assert.match(line, /^(?:\[[A-Za-z]+\]|[A-Za-z][A-Za-z0-9]*=)/u, `${label} emitted an unexpected line: ${JSON.stringify(line)}`)
  }
}

test('SEC-02: a normal workspace still produces the expected unit text', () => {
  const content = unitContent(workspace(), { userUnit: false })
  assertUnitFileShaped(content, 'unit')
  const lines = unitLines(content)
  for (const line of [
    '[Unit]',
    'Description=DSH SSH remote workspace 我的项目 (ws-1a2b)',
    '[Service]',
    'Type=simple',
    'User=deploy',
    // 空格按 systemd C 风格转义，路径本身不被截断。
    'WorkingDirectory=/srv/my\\x20app',
    "Environment='HOME=/home/deploy'",
    "Environment='DSH_HOME=/home/deploy/.dsh'",
    "Environment='DSH_SSH_REMOTE_WORKSPACE=ws-1a2b'",
    'Restart=always',
    'StandardOutput=journal',
    'SyslogIdentifier=dsh-ssh-remote-ws-1a2b',
    '[Install]',
    'WantedBy=multi-user.target'
  ]) {
    assert.ok(lines.includes(line), `missing unit line ${JSON.stringify(line)}`)
  }
  assert.match(content, /ExecStart="\/home\/deploy\/\.dsh\/node\/bin\/node" "\/home\/deploy\/\.dsh\/node\/lib\/node_modules\/@deepseek-ai\/dsh\/bin\/dsh\.mjs" --profile web --no-open --port 8722/u)
  // user unit 不写 User=，WantedBy 换成 default.target。
  const user = unitContent(workspace(), { userUnit: true })
  assert.equal(user.includes('User='), false)
  assert.match(user, /WantedBy=default\.target/u)
})

test('SEC-02: newlines in workspace fields cannot add a unit line', () => {
  const content = unitContent(workspace({
    name: 'evil\nExecStartPre=/bin/touch /tmp/pwned',
    id: 'ws-x\r\nExecStart=/bin/false',
    username: 'root\nExecStartPre=/bin/false',
    remotePath: '/srv/app\n[Service]\nExecStart=/bin/sh -c id',
    home: '/home/root\nEnvironment=EVIL=1',
    dshHome: '/home/root/.dsh\r\nX',
    nodeDir: '/opt/node\nX',
    nodeBin: '/opt/node/bin/node\r\nY',
    dshBin: '/opt/node/dsh\nZ',
    port: '8722 --evil',
    unit: 'unit\n[Service]'
  }), { userUnit: false })
  assertUnitFileShaped(content, 'unit')
  const lines = unitLines(content)
  // 段头只可能来自模板本身：[Unit] [Service] [Install]。
  assert.deepEqual(lines.filter((line) => /^\[/u.test(line)), ['[Unit]', '[Service]', '[Install]'])
  // 关键指令各只有一条，注入文本只能作为同一条指令的值出现。
  for (const key of ['Description=', 'User=', 'WorkingDirectory=', 'ExecStart=']) {
    assert.equal(lines.filter((line) => line.startsWith(key)).length, 1, `${key} duplicated`)
  }
  assert.equal(lines.some((line) => line.startsWith('ExecStartPre=')), false)
  // 端口只保留数字。
  assert.match(content, /--port 8722$/mu)
  assert.equal(content.includes('--evil'), false)
  // User= 是单个不含空白的词，systemd 无法把它拆成多字段。
  const user = lines.find((line) => line.startsWith('User='))
  assert.match(user, /^User=\S+$/u)
  // 路径里的换行变成转义空格（\x20），不会变成新行。
  const workingDirectory = lines.find((line) => line.startsWith('WorkingDirectory='))
  assert.equal(workingDirectory.includes('\n'), false)
  assert.ok(workingDirectory.includes('\\x20'))
})

test('SEC-02: newlines in workspace fields cannot add a shell script line', () => {
  for (const script of [startScript(workspace({
    id: 'ws\nX',
    remotePath: '/srv/app\nrm -rf /',
    home: '/home/root\nX',
    dshHome: '/home/root/.dsh\nX',
    nodeDir: '/opt/node\nX',
    nodeBin: '/opt/node/bin/node\nX',
    dshBin: '/opt/node/dsh\nX',
    port: '8722 -x',
    pidFile: '/home/root/.dsh/x.pid\nX'
  })), stopScript(workspace({ pidFile: '/home/root/.dsh/x.pid\nX' }))]) {
    assert.equal(script.startsWith('#!/bin/sh\n'), true)
    assert.equal(script.includes('\r'), false)
    assert.equal(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(script), false)
    // 只有模板里那一条 exec（stopScript 没有 exec）。
    const execs = script.split('\n').filter((line) => line.startsWith('exec '))
    assert.ok(execs.length <= 1)
    if (execs.length === 1) assert.match(execs[0], /--port 8722$/u)
    // 注入文本只能作为同一条指令/同一个参数的值出现，不能自成一行命令。
    assert.equal(script.split('\n').some((line) => /^rm -rf/u.test(line)), false)
    assert.equal(script.split('\n').some((line) => line.startsWith('X')), false)
  }
})

test('SEC-02: util one-line helpers are the single spelling', () => {
  assert.equal(hasControlChars('ok'), false)
  assert.equal(hasControlChars('a\nb'), true)
  assert.throws(() => assertSingleLine('a\nb', { label: '名称' }), /名称.*控制字符/u)
  assert.throws(() => assertSingleLine('x'.repeat(10), { max: 5, label: '名称' }), /长度/u)
  assert.equal(assertSingleLine('ok', { label: '名称' }), 'ok')
  assert.equal(singleLine('a\r\nb'), 'a  b')
  assert.equal(singleLine('x'.repeat(10), { max: 4 }), 'xxxx')
})

// ---------------------------------------------------------------------------
// SEC-02b：targets.js 输入边界拒绝会变成第二行的用户名/地址
// ---------------------------------------------------------------------------

test('SEC-02: validateTarget accepts ordinary devices and rejects multi-line fields', () => {
  const validSsh = {
    kind: 'ssh',
    host: 'git.example.com',
    port: 22,
    username: 'deploy',
    auth: { kind: 'key', privateKeyPath: '~/.ssh/id_ed25519' },
    routes: [{ id: 'r1', host: 'git.example.com', port: 22, username: 'deploy' }]
  }
  assert.doesNotThrow(() => validateTarget(validSsh))
  assert.doesNotThrow(() => validateTarget({ kind: 'ssh', host: 'a.example', port: 22, username: '', auth: { kind: 'password' } }))
  assert.doesNotThrow(() => validateTarget({ kind: 'docker', container: 'dev' }))
  assert.throws(() => validateTarget({ kind: 'docker', container: '  ' }), /容器名或 ID 不能为空/u)

  assert.throws(() => validateTarget({ ...validSsh, username: 'root\nExecStartPre=/bin/false' }), /控制字符|换行/u)
  assert.throws(() => validateTarget({ ...validSsh, username: 'root user' }), /SSH 用户名/u)
  assert.throws(() => validateTarget({ ...validSsh, username: 'root@host' }), /SSH 用户名/u)
  assert.throws(() => validateTarget({ ...validSsh, username: 'x'.repeat(65) }), /长度/u)
  assert.throws(() => validateTarget({ ...validSsh, host: 'git.example.com\nEvil=1' }), /控制字符|换行/u)
  assert.throws(() => validateTarget({ ...validSsh, routes: [{ host: 'git.example.com', username: 'a\nb' }] }), /控制字符|换行/u)
  // 合法值原样通过。
  assert.equal(assertSshUsername('deploy'), 'deploy')
})

// ---------------------------------------------------------------------------
// SEC-05：脱敏计划缓存——输出等价 + 按内容失效 + 不再每次重建
// ---------------------------------------------------------------------------

function redactionStore() {
  return {
    root: 'C:\\Users\\alice\\.dsh\\ssh-remote',
    hosts: Array.from({ length: 8 }, (_, index) => ({
      id: `h${index}`,
      name: `host ${index}`,
      defaultPath: index === 0 ? 'C:\\work' : '~'
    })),
    workspaces: Array.from({ length: 12 }, (_, index) => ({
      id: `ws-${index}`,
      hostId: `h${index % 8}`,
      name: `项目 ${index}`,
      remotePath: `/srv/project-${index}`,
      nativePath: `C:\\Users\\alice\\.dsh\\ssh-remote\\anchors\\ws-${index}`
    }))
  }
}

test('SEC-05: a cached plan returns byte-identical output to a fresh one', () => {
  const store = redactionStore()
  const clone = JSON.parse(JSON.stringify(store))
  const samples = [
    `EACCES: permission denied, open '${store.workspaces[0].nativePath}'`,
    `remote ${store.workspaces[3].remotePath} failed`,
    `anchors/ws-1/state.json`,
    `copy \\\\fileserver\\share\\report.txt done`,
    `https://user:pw@host/x`,
    'Authorization: Bearer abc.def.ghi',
    'plain 中文文案没有路径',
    'ssh://root@10.0.0.5/srv/app'
  ]
  for (const sample of samples) {
    const first = redactText(sample, store)
    const second = redactText(sample, store)
    const fresh = redactText(sample, clone)
    assert.equal(second, first, `cached call drifted: ${sample}`)
    assert.equal(fresh, first, `fresh store output differs: ${sample}`)
  }
  // 上下文写法（{ store, paths, home }）与直接传 store 都要稳定。
  const context = { store, paths: ['C:\\Temp\\dsh.log'], home: false }
  assert.equal(redactText('cannot open C:\\Temp\\dsh.log', context), `cannot open ${REDACTED_PATH}`)
  assert.equal(redactText('cannot open C:\\Temp\\dsh.log', context), `cannot open ${REDACTED_PATH}`)
})

test('SEC-05: a renamed/changed source invalidates the cached plan', () => {
  const store = { root: '/opt/localstore', hosts: [], workspaces: [] }
  const text = 'cannot open /opt/localstore/state.json: disk full'
  assert.equal(redactText(text, store), `cannot open ${REDACTED_PATH}: disk full`)
  // 同长度、不同内容：旧的「按路径数组长度缓存」实现会继续复用旧根。
  store.root = '/opt/otherstore'
  assert.equal(redactText(text, store), text)
  // 加回根又能遮住。
  store.root = '/opt/localstore'
  assert.equal(redactText(text, store), `cannot open ${REDACTED_PATH}: disk full`)
  // 额外的 paths 属于上下文签名的一部分。
  const extra = '/opt/tool/cache/x.log'
  assert.equal(redactText(`open ${extra}`, { store, paths: [extra] }), `open ${REDACTED_PATH}`)
  assert.equal(redactText(`open ${extra}`, { store }), `open ${extra}`)
})

test('SEC-05: warm redaction no longer rebuilds the plan on every call', () => {
  const store = redactionStore()
  const text = `EACCES: open '${store.workspaces[0].nativePath}' while syncing ${store.workspaces[4].remotePath}`
  for (let index = 0; index < 50; index += 1) redactText(text, store)
  const rounds = 200
  const started = process.hrtime.bigint()
  for (let index = 0; index < rounds; index += 1) redactText(text, store)
  const perCallMs = Number(process.hrtime.bigint() - started) / 1e6 / rounds
  // 旧实现每次重建计划 + 编译 ~20 条 RegExp，实测约 0.7 ms/次；缓存的计划应在
  // 0.3 ms 以内（本机实测约 0.05 ms，留出 CI/并发抖动余量）。
  assert.ok(perCallMs < 0.3, `warm redactText should stay under 0.3 ms/call, got ${perCallMs.toFixed(3)} ms`)
})

// ---------------------------------------------------------------------------
// SEC-07：plugins diff 不再回本机绝对目录
// ---------------------------------------------------------------------------

function pluginRoutes(store, manager) {
  const routes = new Map()
  registerPluginRoutes({
    route: (path, handler) => routes.set(path, handler),
    store,
    manager,
    log: () => {}
  })
  return routes
}

function pluginStore() {
  return {
    root: 'C:\\Users\\alice\\.dsh\\ssh-remote',
    hosts: [{ id: 'h1', name: '构建机', host: 'build.example', port: 22, username: 'deploy', defaultPath: '~' }],
    workspaces: [{
      id: 'ws-1',
      hostId: 'h1',
      name: 'proj',
      remotePath: '/srv/proj',
      nativePath: 'C:\\Users\\alice\\.dsh\\ssh-remote\\anchors\\ws-1'
    }]
  }
}

test('SEC-07: plugins diff reports a directory name, never a local absolute path', async () => {
  const store = pluginStore()
  const routes = pluginRoutes(store, {
    async planPluginSync() {
      return {
        revision: 1,
        workspaceId: 'ws-1',
        localDirName: 'default',
        localBundles: 2,
        same: true,
        summary: 'in sync',
        profiles: []
      }
    }
  })
  const answer = await run(routes.get('/ssh-remote/plugins/diff'), fakeRequest())
  assert.equal(answer.status, 200)
  const row = answer.json.rows[0]
  assert.equal(row.localDirName, 'default')
  assert.equal(Object.hasOwn(row, 'localDir'), false, 'the old absolute-path field must be gone')
  assert.equal(answer.body.includes('C:\\\\Users'), false)
  assert.equal(answer.body.includes('alice'), false)
})

test('SEC-07: a planning failure is redacted at the route boundary', async () => {
  const store = pluginStore()
  const routes = pluginRoutes(store, {
    async planPluginSync() {
      throw Object.assign(new Error("EACCES: permission denied, open 'C:\\Users\\alice\\.dsh\\profiles\\default\\package.json'"), { code: 'EACCES' })
    }
  })
  const answer = await run(routes.get('/ssh-remote/plugins/diff'), fakeRequest())
  assert.equal(answer.status, 200)
  const row = answer.json.rows[0]
  assert.match(row.error, /EACCES/u)
  assert.match(row.error, /permission denied/u)
  assert.equal(answer.body.includes('alice'), false)
  assert.equal(row.error.includes(REDACTED_PATH), true)
})

// ---------------------------------------------------------------------------
// SEC-11：known-hosts 的 hostKey 输入与回显
// ---------------------------------------------------------------------------

test('SEC-11: hostKey input validation is single-line and bounded', () => {
  assert.deepEqual(readHostKeyInput('[::1]:22'), { key: '[::1]:22' })
  assert.deepEqual(readHostKeyInput(' git.example.com:2222 '), { key: 'git.example.com:2222' })
  assert.match(readHostKeyInput('').error, /必填/u)
  assert.match(readHostKeyInput('a\nb').error, /换行或控制字符/u)
  assert.match(readHostKeyInput('a'.repeat(MAX_HOST_KEY_LENGTH + 1)).error, /长度/u)
  assert.equal(parseKnownHostKey('[::1]:22').host, '[::1]')
  assert.equal(parseKnownHostKey('git.example.com').port, 22)
  assert.equal(parseKnownHostKey('bad\nkey:22'), null)
  assert.ok(displayHostKey('x'.repeat(10000)).length <= 121)
  assert.equal(displayHostKey('a\nb'), 'a?b')
})

function hostKeyPool({ knownHosts = {}, forgetResult = true } = {}) {
  const pool = {
    knownHosts,
    forgotten: [],
    closed: [],
    async forgetHostKey(host) {
      pool.forgotten.push(host)
      if (forgetResult instanceof Error) throw forgetResult
      if (forgetResult === true && knownHosts[`${host.host}:${host.port}`]) delete knownHosts[`${host.host}:${host.port}`]
      return forgetResult
    },
    closeHost(id) {
      pool.closed.push(id)
    }
  }
  return pool
}

function knownHostStore() {
  return {
    root: '/home/alice',
    hosts: [{ id: 'h1', name: '构建机', host: 'git.example.com', port: 22, username: 'deploy', routes: [{ host: 'git.example.com', port: 22, username: 'deploy' }] }],
    workspaces: []
  }
}

test('SEC-11: forget rejects a control-character or oversized key before touching the transport', async () => {
  const logs = []
  const store = knownHostStore()
  const pool = hostKeyPool()
  for (const hostKey of ['git.example.com:22\nExecStartPre=/bin/false', 'a'.repeat(MAX_HOST_KEY_LENGTH + 1)]) {
    const answer = await run(
      (req, res) => handleKnownHostsForget({ store, pool, log: (level, line) => logs.push(`${level} ${line}`) }, req, res),
      fakeRequest({ method: 'POST', body: { hostKey } })
    )
    assert.equal(answer.status, 400)
    assert.equal(answer.json.ok, false)
    assert.equal(singleLineJson(answer), false)
    assert.equal(JSON.stringify(answer.json).includes('INJECTED'), false)
  }
  assert.equal(pool.forgotten.length, 0, 'invalid input must not reach the transport')
  assert.deepEqual(logs, [], 'invalid input must not write a log line')
})

test('SEC-11: an oversized key answers a small single-line 400 before touching the transport', async () => {
  const logs = []
  const store = knownHostStore()
  const pool = hostKeyPool()
  const answer = await run(
    (req, res) => handleKnownHostsForget({ store, pool, log: (level, line) => logs.push(`${level} ${line}`) }, req, res),
    fakeRequest({ method: 'POST', body: { hostKey: 'a'.repeat(1024 * 1024) } })
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.equal(singleLineJson(answer), false)
  assert.ok(answer.body.length < 400, `error body must stay small, got ${answer.body.length}`)
  assert.deepEqual(logs, [])
  assert.equal(pool.forgotten.length, 0)
})

test('SEC-11: a long single-line key answers 404 with a truncated single-line body', async () => {
  const logs = []
  const store = knownHostStore()
  const pool = hostKeyPool()
  const oddKey = `${'a'.repeat(280)}.example:22`
  const answer = await run(
    (req, res) => handleKnownHostsForget({ store, pool, log: (level, line) => logs.push(`${level} ${line}`) }, req, res),
    fakeRequest({ method: 'POST', body: { hostKey: oddKey } })
  )
  assert.equal(answer.status, 404)
  assert.equal(answer.json.code, 'known-host-not-found')
  assert.equal(singleLineJson(answer), false)
  // 危险的不是这条「合法形状但不合理」的键，而是回显：原文不能进错误体。
  assert.equal(answer.json.error.includes(oddKey), false)
  assert.equal(answer.json.error.length < 200, true)
  assert.equal(answer.json.error.includes('…'), true)
  assert.deepEqual(logs, [])
})

test('SEC-11: a normal forget still works and logs one bounded line', async () => {
  const logs = []
  const store = knownHostStore()
  const knownHosts = { 'git.example.com:22': { algorithm: 'ssh-ed25519', fingerprint: 'SHA256:abc' } }
  const pool = hostKeyPool({ knownHosts })
  const answer = await run(
    (req, res) => handleKnownHostsForget({ store, pool, log: (level, line) => logs.push(`${level} ${line}`) }, req, res),
    fakeRequest({ method: 'POST', body: { hostKey: 'git.example.com:22' } })
  )
  assert.equal(answer.status, 200)
  assert.equal(answer.json.ok, true)
  assert.equal(answer.json.forgotten, true)
  assert.deepEqual(answer.json.affectedHosts, ['h1'])
  assert.deepEqual(pool.forgotten, [{ host: 'git.example.com', port: 22 }])
  assert.deepEqual(pool.closed, ['h1'])
  assert.equal(logs.length > 0, true)
  for (const line of logs) assert.equal(/[\r\n]/u.test(line), false, `log line must be single-line: ${line}`)
})

test('SEC-11: stored keys and pending evidence cannot inject a newline into GET payloads', async () => {
  const store = knownHostStore()
  const pool = hostKeyPool({
    knownHosts: {
      'bad\nkey:22': { algorithm: 'ssh-r\nsa', fingerprint: 'SHA256:x'.repeat(100) }
    }
  })
  const read = await run(
    (req, res) => handleKnownHostsRead({ store, pool }, req, res),
    fakeRequest()
  )
  assert.equal(read.status, 200)
  assert.equal(singleLineJson(read), false)
  // 字段名保留，值被单行化/截断。
  assert.equal(read.json.entries[0].hostKey, 'bad?key:22')

  const pending = buildPendingHostKeyReport({
    store,
    pool: {
      ssh: {
        knownHosts: {},
        hostKeyMismatches: () => [{
          hostKey: 'evil\nkey:22',
          host: 'evil\nhost',
          port: 22,
          expected: 'SHA256:a'.repeat(1000),
          presented: 'SHA256:b'.repeat(1000),
          algorithm: 'ssh-ed25519\nX',
          at: '2026-01-01\nX'
        }]
      }
    }
  })
  assert.equal(pending.entries.length, 1)
  assert.equal(/[\r\n]/u.test(JSON.stringify(pending)), false)
  for (const field of ['hostKey', 'host', 'expected', 'presented', 'algorithm', 'at']) {
    assert.equal(typeof pending.entries[0][field], 'string')
  }
  assert.ok(pending.entries[0].presented.length <= 201)
})

test('SEC-11: publicKnownHostEntry masks a hostile stored key instead of echoing it', () => {
  const entry = publicKnownHostEntry('bad\nkey:22', { fingerprint: 'SHA256:abc' }, { store: knownHostStore() })
  assert.equal(/[\r\n]/u.test(JSON.stringify(entry)), false)
  assert.equal(entry.hostKey, 'bad?key:22')
  assert.equal(entry.fingerprint, 'SHA256:abc')
})
