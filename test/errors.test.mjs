import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ERROR_CATALOG,
  PATTERNS,
  classifyMessage,
  describeError,
  enrichFailure,
  stageForCode
} from '../lib/errors.js'

const HERE = dirname(fileURLToPath(import.meta.url))

test('every catalog entry carries a next step in both languages', () => {
  for (const [code, entry] of Object.entries(ERROR_CATALOG)) {
    assert.ok(entry.hint, `${code} has no hint`)
    assert.ok(entry.hintEn, `${code} has no English hint`)
    assert.equal(typeof entry.retryable, 'boolean', `${code} has no retryable flag`)
  }
})

test('a thrown code keeps its message and gains the hint', () => {
  const error = Object.assign(new Error('认证失败'), { code: 'remote-authentication-failed' })
  const described = describeError(error)
  assert.equal(described.message, '认证失败')
  assert.equal(described.retryable, false)
  assert.match(described.hint, /私钥|密码/u)
})

test('an uncoded failure is classified by its message', () => {
  assert.equal(classifyMessage('npm ERR! network timeout'), 'runtime-install-failed')
  assert.equal(classifyMessage('EACCES: permission denied'), 'runtime-permission')
  assert.equal(classifyMessage('connect ETIMEDOUT 10.0.0.1:22'), 'remote-connection-timeout')
  assert.equal(classifyMessage('something odd happened'), '')
})

test('an invalid runtime version is request validation, not an npm install failure', () => {
  assert.equal(classifyMessage('dsh 版本格式无效'), 'runtime-version-invalid')
  const entry = ERROR_CATALOG['runtime-version-invalid']
  assert.equal(entry.retryable, false, 'resending the same malformed version cannot help')
  assert.match(entry.hint, /版本号/u)
  assert.match(entry.hintEn, /version/u)
  assert.equal(stageForCode('runtime-version-invalid'), '', 'request validation names no connection stage')
  // The npm path keeps its own code and registry/disk hint; the narrow rule
  // above must not steal npm failures.
  assert.equal(classifyMessage('npm ERR! network timeout'), 'runtime-install-failed')
  assert.equal(ERROR_CATALOG['runtime-install-failed'].retryable, true)
  assert.match(ERROR_CATALOG['runtime-install-failed'].hint, /npm/u)
})

test('enrichFailure adds code and hint to a plain failed payload', () => {
  const payload = enrichFailure({ ok: false, error: 'ENOSPC: no space left on device' })
  assert.equal(payload.code, 'runtime-disk-low')
  assert.match(payload.hint, /300 MB/u)
  assert.equal(payload.retryable, true)
  // Success payloads are untouched.
  const ok = { ok: true, hosts: [] }
  assert.equal(enrichFailure(ok), ok)
  assert.equal(ok.code, undefined)
})

test('an explicit code is never overwritten and unknown failures stay bare', () => {
  const explicit = enrichFailure({ ok: false, error: 'x', code: 'runtime-port-in-use' })
  assert.equal(explicit.code, 'runtime-port-in-use')
  assert.match(explicit.hint, /端口/u)
  const unknown = enrichFailure({ ok: false, error: 'weird' })
  assert.equal(unknown.code, undefined)
  assert.equal(unknown.hint, undefined)
})

test('a vanished known-hosts record carries its own actionable code', () => {
  const entry = ERROR_CATALOG['known-host-not-found']
  assert.ok(entry, 'known-host-not-found is in the catalog')
  assert.equal(entry.retryable, false)
  assert.match(entry.hint, /刷新/u)
  assert.match(entry.hintEn, /Refresh/u)
  // The route answers 404 with this explicit code; the hint must follow it.
  const payload = enrichFailure({
    ok: false,
    error: '没有找到这条已知主机记录（git.example.com:22）',
    code: 'known-host-not-found'
  })
  assert.equal(payload.code, 'known-host-not-found')
  assert.equal(payload.hint, entry.hint)
  assert.equal(payload.retryable, false)
})

test('known-hosts "no record" text is classified without stealing host-key mismatches', () => {
  assert.equal(classifyMessage('没有找到这条已知主机记录（git.example.com:22）'), 'known-host-not-found')
  assert.equal(classifyMessage('no known host entry for git.example.com:22'), 'known-host-not-found')
  assert.equal(classifyMessage('known_hosts: key not found'), 'known-host-not-found')
  assert.equal(classifyMessage('unknown host key for git.example.com:22'), 'known-host-not-found')
  // A changed/mismatched key keeps its own code from normalizeSshError; the
  // new fallback must not claim those messages.
  assert.equal(classifyMessage('host key changed for git.example.com:22: expected sha256:a, got sha256:b'), '')
  assert.equal(classifyMessage('SSH 主机密钥校验失败（git.example.com:22）：Host key verification failed'), '')
})

test('install-lock failures carry typed codes with actionable, non-retry hints', () => {
  const cases = [
    ['source-server-lock-recovery-required', /确认.*安装进程/u, /[Cc]onfirm.*install process/u],
    ['source-server-lock-operation-failed', /创建|删除|权限/u, /creat|remov|permission/iu],
    ['source-server-lock-release-failed', /释放/u, /releas/iu]
  ]
  for (const [code, zh, en] of cases) {
    const entry = ERROR_CATALOG[code]
    assert.ok(entry, `${code} is in the catalog`)
    assert.equal(entry.retryable, false, `${code} must not offer a blind retry`)
    assert.match(entry.hint, zh)
    assert.match(entry.hintEn, en)
    assert.equal(stageForCode(code), 'remote/deploy', `${code} belongs to the remote deploy stage`)
  }
  // Recovery is a manual check, not a retry loop: say so before anything else.
  assert.match(ERROR_CATALOG['source-server-lock-recovery-required'].hint, /先确认远端没有安装进程/u)
  // Release failure must not read like the install itself failed.
  assert.doesNotMatch(ERROR_CATALOG['source-server-lock-release-failed'].hint, /安装失败|安装未完成/u)
})

test('install-lock messages classify into their own codes', () => {
  const samples = [
    ['远端安装锁信息缺失或损坏，不能自动接管。请先确认远端没有安装进程，再人工检查。', 'source-server-lock-recovery-required'],
    ['旧的远端安装锁没有所有者标识，不能自动接管，需要人工检查。', 'source-server-lock-recovery-required'],
    ['安装锁保护目录持续繁忙，等待超时。', 'source-server-lock-recovery-required'],
    ['install lock is malformed and needs manual recovery', 'source-server-lock-recovery-required'],
    ['无法在 /home/u/.dsh-remote/runtime 创建安装锁，请检查远程目录权限', 'source-server-lock-operation-failed'],
    ['无法获取远程安装锁：主机没有返回有效锁状态', 'source-server-lock-operation-failed'],
    ['install lock directory could not be removed', 'source-server-lock-operation-failed'],
    ['dsh 已安装，但安装锁释放未确认，请确认没有安装进程后手动检查。', 'source-server-lock-release-failed'],
    ['install completed but the install lock release failed', 'source-server-lock-release-failed']
  ]
  for (const [message, code] of samples) assert.equal(classifyMessage(message), code, message)
  // A credible live owner keeps the existing in-progress code and its retry.
  assert.equal(ERROR_CATALOG['source-server-update-in-progress'].retryable, true)
})

test('typed install-lock failures gain their catalog hint, stage and retryable', () => {
  const payload = enrichFailure({ ok: false, error: '安装锁状态无法确认', code: 'source-server-lock-recovery-required' })
  assert.equal(payload.code, 'source-server-lock-recovery-required')
  assert.equal(payload.hint, ERROR_CATALOG['source-server-lock-recovery-required'].hint)
  assert.equal(payload.hintEn, ERROR_CATALOG['source-server-lock-recovery-required'].hintEn)
  assert.equal(payload.retryable, false)
  assert.equal(payload.stage, 'remote/deploy')
})

// The release step is the one that sighs instead of failing: it says the state
// could not be confirmed or verified. Those messages must still read as release,
// not as a lock that could not be created or read.
test('install-lock release phrasing that hedges still reads as release', () => {
  const samples = [
    ['install lock release could not be confirmed', 'source-server-lock-release-failed'],
    ['install lock release could not be verified', 'source-server-lock-release-failed'],
    ['install lock could not be released', 'source-server-lock-release-failed'],
    ['无法确认远端安装锁释放状态', 'source-server-lock-release-failed'],
    ['无法释放安装锁', 'source-server-lock-release-failed'],
    ['install lock release did not complete', 'source-server-lock-release-failed'],
    ['cannot confirm the install lock was released', 'source-server-lock-release-failed']
  ]
  for (const [message, code] of samples) assert.equal(classifyMessage(message), code, message)
})

// An install lock is a specific thing. "lock" on its own is not a word we own:
// unlock, flock, lockfile, package-lock, clock and deadlock all contain it and
// none of them is our lock.
test('ordinary locks are never read as install locks', () => {
  const samples = [
    'unlock failed',
    'flock failed',
    'lockfile parse failed',
    'failed to read package-lock.json',
    'clock skew detected, sync failed',
    'deadlock detected, operation failed'
  ]
  for (const message of samples) assert.equal(classifyMessage(message), '', message)

  // These name another lock or another problem entirely. They may keep whatever
  // generic verdict fits (npm, dpkg, disk, permission), but they must not claim an
  // install-lock code, because the fix is not our lock.
  for (const message of [
    'unable to acquire lock on /var/lib/dpkg/lock',
    'npm ERR! code ELOCKVERIFY package-lock.json',
    'Could not write lock state: No space left on device',
    'permission denied while reading the lock file'
  ]) {
    assert.doesNotMatch(classifyMessage(message), /^source-server-lock-/u, message)
  }
})

// A hint is the most likely thing a user pastes back into a report, so each one
// has to classify as its own code rather than a neighbour or a generic code.
test('each install-lock catalog hint classifies to its own code', () => {
  for (const code of [
    'source-server-lock-recovery-required',
    'source-server-lock-operation-failed',
    'source-server-lock-release-failed'
  ]) {
    const entry = ERROR_CATALOG[code]
    assert.equal(classifyMessage(entry.hint), code, `${code} zh hint`)
    assert.equal(classifyMessage(entry.hintEn), code, `${code} en hint`)
  }
})

// A package manager keeps its own lock directories ("/run/lock", "/var/lib/rpm",
// "/var/lib/apt/lists/lock"). Those messages mention a "lock directory" but not
// our install lock, so they must keep their generic verdict instead of pointing
// the user at the remote install lock.
test('a package manager lock directory is not our install lock', () => {
  for (const message of [
    'dpkg frontend lock directory is missing',
    'Failed to create lock directory /run/lock',
    'rpm: cannot create lock directory /var/lib/rpm',
    'apt: unable to remove lock directory /var/lib/apt/lists/lock'
  ]) {
    assert.doesNotMatch(classifyMessage(message), /^source-server-lock-/u, message)
  }
})

// The runtime recovers by asking the user to check the lock by hand. Its own
// wording confirms the state *before* it names the lock, so the fallback must
// read that order as recovery rather than as a failed create/remove.
test('the runtime recovery wording reads as recovery, not an operation failure', () => {
  for (const message of [
    '无法确认 buildhost 的安装锁状态，请检查远端安装锁与保护目录',
    'install lock state cannot be confirmed, inspect the lock directory on the host by hand'
  ]) {
    assert.equal(classifyMessage(message), 'source-server-lock-recovery-required', message)
  }
  // A release that was not confirmed still belongs to release, not recovery:
  // the install is done and the only open question is the lock cleanup.
  for (const message of [
    '远端服务已安装，但 buildhost 的安装锁释放未确认',
    'install completed, but the release of the install lock was not confirmed'
  ]) {
    assert.equal(classifyMessage(message), 'source-server-lock-release-failed', message)
  }
})

// The verb may precede the lock ("release of the install lock failed") or read
// as "failed to release the install lock"; both are release failures and must
// not fall through to the generic create/remove rule.
test('release wording keeps both word orders as release failures', () => {
  for (const message of [
    'release of the install lock failed',
    'failed to release the install lock',
    'release of the 安装锁 failed'
  ]) {
    assert.equal(classifyMessage(message), 'source-server-lock-release-failed', message)
  }
})

// ── every catalog code is reachable from a real message ───────────────────
//
// A catalog entry nobody can produce is copy no user will ever see; a PATTERNS
// rule no message reaches is a regex that may already be dead. This block pins
// one representative message per code and makes the lists exhaustive, so a new
// code — or a rule that stops matching — turns the suite red until it is wired
// to a real sample.
//
// Order of preference, so nothing here is invented: (1) the exact sentence the
// producer throws (quoted from `lib/`), (2) the catalog hint when the rule was
// written for that wording, (3) the transfer panel's own sentence shape for the
// narrow `transfer-*` rules (the transfer layer always sets `code`; the rules
// catch a message that names the transfer but lost its code meanwhile).

/** Raw messages that must classify through `PATTERNS`; the rest use their hint. */
const PATTERN_SAMPLES = new Map([
  // lib/ssh.js wraps a hop failure as「跳板「名」…」 (0.6.0-proxyjump-transport.test.mjs).
  ['proxy-hop-failed', '跳板「堡垒」（bob@jump.example.com:22）连不上：SSH 连接超时'],
  // lib/terminal.js throws `terminalError('terminal-offline', …)`; an uncoded
  // channel failure carries the same sentence.
  ['terminal-offline', '终端连接失败：通道打开超时'],
  // lib/ssh-config-routes.js: `线路配置写入失败：${errorText(error)}`.
  ['config-write-failed', '线路配置写入失败：EACCES: permission denied'],
  // lib/transfer.js TRANSFER_MESSAGES, with the transfer sentence prefix.
  ['transfer-connection-lost', '传输失败：传输过程中连接中断'],
  ['transfer-remote-disk-full', '传输失败：远端磁盘空间不足'],
  ['transfer-local-disk-full', '传输失败：本机磁盘空间不足'],
  ['transfer-source-missing', '传输失败：本机源文件不存在或不可读'],
  ['transfer-target-changed', '传输失败：源文件或目标文件已变化'],
  ['transfer-permission-denied', '传输失败：没有读写权限'],
  // Raw Node / ssh2 error text the fallback exists for.
  ['runtime-permission', 'EACCES: permission denied'],
  ['runtime-disk-low', 'ENOSPC: no space left on device'],
  ['runtime-version-invalid', 'dsh 版本格式无效'],
  ['runtime-install-failed', 'npm ERR! network timeout'],
  ['runtime-sudo-required', 'Installing the system service requires root or sudo'],
  ['remote-connection-timeout', 'connect ETIMEDOUT 10.0.0.1:22']
])

/** Codes whose producer sets `code` explicitly, so no PATTERNS rule can reach them. */
const EXPLICIT_CODE_SAMPLES = new Map([
  // lib/ssh/helpers.js `normalizeSshError()`.
  ['remote-authentication-failed', 'SSH 认证失败（alice@example.com:22）：请检查用户名、密码或私钥配置'],
  ['remote-authentication-unsupported', 'SSH 认证失败：服务器在密码之后还要求额外验证（例如动态口令），当前不支持，请改用私钥或 SSH agent 登录'],
  ['remote-host-key-changed', 'SSH 主机密钥校验失败（git.example.com:22）：Host key verification failed'],
  ['remote-host-not-found', '无法解析主机名 git.example.com'],
  ['remote-host-unreachable', '无法连接 alice@10.0.0.1:22：connect ECONNREFUSED'],
  // lib/ssh.js terminal channel closed before/while the command ran.
  ['remote-connection-closed', 'SSH 连接在命令结束前断开（ls）'],
  // lib/remote/runtime.js install-lock owner is live.
  ['source-server-update-in-progress', '远程设备正在更新远端服务'],
  // lib/remote/deploy.js builds this from the failed preflight rows.
  ['preflight-failed', '远程环境检查未通过：远端 Node 版本过低、主目录磁盘空间不足'],
  // lib/routes/transfer.js `TASK_GONE` message.
  ['transfer-not-found', '传输任务不存在或已过期']
])

/**
 * Catalog codes kept for payloads this tree cannot produce, with the reason.
 * Pinning the set (instead of ignoring them) means a *new* unreachable code
 * fails the gate, and wiring a producer for one of these also fails it — the
 * code then belongs in one of the sample maps instead of here.
 */
const LEGACY_UNPRODUCED = new Map([
  ['remote-authentication-key-missing', 'only listed in lib/ssh.js ROUTE_FATAL_CODES; credential read failures surface as other codes'],
  ['runtime-unsupported-platform', 'replaced by the structured deploy preflight (preflight-failed + per-check rows)'],
  ['runtime-node-engine', 'replaced by the structured deploy preflight (preflight-failed + per-check rows)'],
  ['runtime-registry-unreachable', 'replaced by the structured deploy preflight (preflight-failed + per-check rows)'],
  ['runtime-no-service-manager', 'replaced by the structured deploy preflight (preflight-failed + per-check rows)']
])

test('每条 PATTERNS 规则都有一条真实消息能归到它的错误码', () => {
  const targets = new Set(PATTERNS.map(([, code]) => code))
  for (const code of PATTERN_SAMPLES.keys()) {
    assert.ok(targets.has(code), `${code} has a sample but no PATTERNS rule`)
  }
  for (const code of targets) {
    let sample = PATTERN_SAMPLES.get(code)
    // A rule whose own hint already classifies needs no second message: the
    // hint is real product copy, and it is what a user pastes into a report.
    if (!sample) {
      const entry = ERROR_CATALOG[code]
      const hint = classifyMessage(entry?.hint || '') === code ? entry.hint : entry?.hintEn
      sample = classifyMessage(hint || '') === code ? hint : ''
    }
    assert.ok(sample, `${code} has no sample message at all`)
    assert.equal(classifyMessage(sample), code, `${code} sample does not classify: ${sample}`)
  }
})

test('显式码的样例来自真实生产者，目录提示与重试标记照常挂上', () => {
  assert.ok(EXPLICIT_CODE_SAMPLES.size > 0)
  for (const [code, message] of EXPLICIT_CODE_SAMPLES) {
    const entry = ERROR_CATALOG[code]
    assert.ok(entry, `${code} is in the catalog`)
    const payload = enrichFailure({ ok: false, error: message, code })
    assert.equal(payload.code, code, `${code} keeps its explicit code`)
    assert.equal(payload.hint, entry.hint, `${code} gains its zh hint`)
    assert.equal(payload.hintEn, entry.hintEn, `${code} gains its en hint`)
    assert.equal(payload.retryable, entry.retryable)
    const described = describeError(Object.assign(new Error(message), { code }))
    assert.equal(described.message, message, `${code} keeps the producer sentence`)
    assert.equal(described.hint, entry.hint)
  }
})

test('目录里每个错误码都有样例或写明的历史遗留原因，且两边都恰好一一对应', () => {
  const covered = new Set([...PATTERN_SAMPLES.keys(), ...EXPLICIT_CODE_SAMPLES.keys(), ...LEGACY_UNPRODUCED.keys()])
  // The hint-derived pattern samples count as coverage without a map entry.
  for (const [, code] of PATTERNS) covered.add(code)
  const codes = Object.keys(ERROR_CATALOG)
  const missing = codes.filter((code) => !covered.has(code))
  assert.deepEqual(missing, [], 'catalog codes with no sample and no stated legacy reason')
  const unknown = [...covered].filter((code) => !ERROR_CATALOG[code])
  assert.deepEqual(unknown, [], 'samples/legacy entries naming a code that is not in the catalog')
  for (const code of LEGACY_UNPRODUCED.keys()) {
    assert.ok(!PATTERN_SAMPLES.has(code) && !EXPLICIT_CODE_SAMPLES.has(code), `${code} is now reachable — move it out of LEGACY_UNPRODUCED`)
  }
  // The 0.6.0 i18n additions are exercised above, not just listed.
  for (const code of ['file-missing', 'file-is-directory', 'edit-not-found']) {
    assert.ok(covered.has(code) && !LEGACY_UNPRODUCED.has(code), `${code} must be a live sample`)
  }
})

test('三个文件码：能按消息归类、保留显式码、挂上各自提示与阶段', () => {
  const cases = [
    ['file-missing', '文件不存在或不可读', 'file/missing', false],
    ['file-is-directory', '该路径是目录，不能当作文件打开', 'file/is-directory', false],
    ['edit-not-found', '编辑会话不存在或已结束', 'file/edit-not-found', false]
  ]
  for (const [code, message, stage, retryable] of cases) {
    assert.equal(classifyMessage(message), code, `${code} classifies from its producer message`)
    assert.equal(stageForCode(code), stage, `${code} stage`)
    const entry = ERROR_CATALOG[code]
    assert.equal(entry.retryable, retryable, `${code} retryable`)
    assert.match(entry.hint, /[。！？]$/u, `${code} zh hint is a sentence`)
    assert.match(entry.hintEn, /[.!]$/u, `${code} en hint is a sentence`)
    // An explicit code always wins over the message fallback.
    const payload = enrichFailure({ ok: false, error: message, code })
    assert.equal(payload.code, code)
    assert.equal(payload.hint, entry.hint)
  }
})

test('安装方式的提示叫「本机下载后上传」，与设置里的选项同名', () => {
  // 0.6.0 term decision: the UI body calls this machine「本机」, so the settings
  // label (10-i18n-zh.js) and the two error hints must share that wording —
  // 「本地」is kept only for internal/path description. A user searching the
  // option must find the same words in the error hint.
  const zh = readFileSync(join(HERE, '..', 'lib', 'client', '10-i18n-zh.js'), 'utf8')
  const label = /'z\.assetInstallMode\.local-download-upload': '([^']+)'/u.exec(zh)
  assert.ok(label, 'the settings label exists')
  assert.equal(label[1], '本机下载后上传', 'the settings label is the reference wording')
  for (const code of ['preflight-failed', 'runtime-registry-unreachable']) {
    const entry = ERROR_CATALOG[code]
    assert.match(entry.hint, new RegExp(label[1], 'u'), `${code} zh hint uses the same wording`)
    assert.doesNotMatch(entry.hint, /本地下载后上传/u, `${code} zh hint must not use the old wording`)
    assert.match(entry.hintEn, /download[^.]*local|local[^.]*download/iu, `${code} en hint names the local-download flow`)
  }
})
