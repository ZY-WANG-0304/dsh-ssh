// AUTO-GENERATED from lib/ssh.js by scripts/vendor-packages.mjs - do not edit by hand.
// SSH transport: password, private key, passphrase and agent authentication;
// keyboard-interactive fallback for password logins; keepalives; TOFU host-key
// verification; exec with a timeout; SFTP uploads; and one `direct-tcpip`
// channel for port forwarding (see lib/forwards.js).
//
// 0.6.0 (B-24): an optional SecretStore is told which device holds an
// in-memory credential copy, so every leaving path (close, dropped connection,
// failed handshake, line switch, dispose) can drop it. The copy is never the
// source of truth — the device record is — so clearing it cannot break a
// reconnect or another tab.
//
// 0.6.0 (B-02 / W3a): a line may name a saved device as its jump host
// (`route.via`). The target's handshake runs on a `direct-tcpip` channel of the
// jump, so one device record can reach a machine only the jump can see. The
// jump is a device of its own — own credentials, own host key, own lines — so
// nothing here copies a secret across hops. Two consequences shape this file:
// the channel open has no timeout of its own (a hop must never hang unbounded)
// and a failure has to say which hop it came from, or "jump is down" reads as
// "the target address is wrong".

export { SSH_TRANSPORT_REVISION } from './ssh/helpers.js'
import { createReadStream } from 'node:fs'
import {
  mkdir,
  readFile,
  stat
} from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import { Client } from 'ssh2'
import { errorText, firstLine, hasControlChars, nowIso, shq } from './util.js'
// 0.6.0 W1 (PERF-02/PERF-01): 共享 SFTP 通道 + 流水线读写。连接池关闭一条
// 连接时必须连带回收它的共享通道，所以收尾钩子放在传输层这一侧。
import {
  SFTP_IDLE_TIMEOUT_MS,
  acquireSftp,
  closeAllSftpSessions,
  closeSftpSession,
  createSftpWriteStream
} from './sftp-io.js'
import {
  MAX_OUTPUT_BYTES,
  CONNECT_ATTEMPTS,
  CONNECT_RETRY_DELAYS,
  expandLocalPath,
  isRetriableConnectError,
  isTransientTransportError,
  keyboardInteractive,
  normalizeSshError as normalizeSshErrorBase,
  sleep
} from './ssh/helpers.js'

// Networks errors that mean "this line is unreachable, try the next one".
// Authentication and host-key failures are never retried on another line:
// another address would fail the same way and would hide a config mistake.
const ROUTE_FAILOVER_CODES = new Set([
  'remote-connection-timeout',
  'remote-connection-closed',
  'remote-connection-unknown',
  'remote-host-unreachable',
  'remote-host-not-found',
  // A jump that could not be reached says nothing about the next line: it may
  // use another jump, or none at all (design §3.6).
  'proxy-hop-failed',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE'
])
const ROUTE_FATAL_CODES = new Set([
  'remote-authentication-failed',
  'remote-authentication-unsupported',
  'remote-authentication-key-missing',
  'ssh-agent-unavailable',
  'remote-host-key-changed',
  'terminal-offline',
  // These are decisions, not network weather: a jump that refuses forwarding
  // or a chain that loops/misses a device fails the same way on every line, so
  // the specific code (and its next step) is shown instead of a route summary.
  'proxy-hop-denied',
  'proxy-hop-loop',
  'proxy-jump-missing'
])

// 0.6.0 (B-02 / W3a): the four-layer timeout of design §3.4, only ever
// narrowing: L1 request budget -> L2 one line -> L3 jump handshake ->
// L4 forwarding + target handshake (the remainder of L2, measured, never a
// fresh deadline).

/** Hard ceiling on chained jump devices (`ssh -J` rarely needs more than two). */
const MAX_JUMP_DEPTH = 3
/** L3: a jump handshake may use at most this much of one line's budget … */
const JUMP_HANDSHAKE_MAX_MS = 10000
/** … and at most this share of it: `min(10s, L2 * 0.5)`. */
const JUMP_HANDSHAKE_SHARE = 0.5
/** Less than this left on the line cannot even open a channel; fail now. */
const MIN_HOP_BUDGET_MS = 100

const PROXY_HOP_CODES = new Set([
  'proxy-hop-failed',
  'proxy-hop-denied',
  'proxy-hop-loop',
  'proxy-jump-missing'
])

/**
 * 0.6.0 (B-27): how many refused host keys are remembered per process.
 *
 * The evidence is what lets the known-hosts dialog show the fingerprint a host
 * presented after a `verify` refusal instead of only logging it. It is
 * memory-only and bounded: every unreachable or renamed host would otherwise
 * add a row that nothing ever reads.
 */
export const HOST_KEY_EVIDENCE_LIMIT = 20

/**
 * 0.6.0 W1 (PERF-08): sshd 的 MaxSessions（默认 10）打满时的通道打开失败。
 *
 * 一条 TCP 连接上的所有 channel 共享这个名额；轮询一多就会瞬时打出
 * `Channel open failure: open failed` / `administratively prohibited`。
 * 这种错误发生在「通道还没打开」的时候，远端命令根本没执行过，所以等一小会
 * 重试一次是安全的；状态轮询也据此判「连接繁忙」而不是「设备离线」。
 */
export const CHANNEL_BUSY_RETRY_MS = 250

export function isChannelBusyError(error) {
  if (String(error?.code || '') === 'remote-channel-busy') return true
  return /channel open failure|administratively prohibited|no free channels available|open failed/iu.test(errorText(error))
}

/**
 * Agent auth needs a live `SSH_AUTH_SOCK`. When it is missing this is a hard
 * stop: silently retrying as a password/empty login hides the real problem and
 * fails the same way, so the pool raises this coded error instead. The hint and
 * `retryable:false` come from `lib/errors.js` (`ssh-agent-unavailable`).
 */
function sshAgentUnavailableError() {
  return Object.assign(
    new Error('未检测到可用的 ssh-agent（SSH_AUTH_SOCK 未设置）：请先启动 ssh-agent 并加载私钥，或改用私钥登录'),
    { code: 'ssh-agent-unavailable', retryable: false }
  )
}

/** Whether this error already names the hop it came from (never re-wrap it). */
function isProxyHopError(error) {
  return PROXY_HOP_CODES.has(String(error?.code || ''))
}

/**
 * Structured identity of one hop. It carries an address, never a credential:
 * `publicRoute`/`publicHost` are the only projections that leave the process.
 */
function hopEvidence(host, fallbackId = '') {
  const address = host?.host ? `${host.username || ''}@${host.host}:${host.port || 22}` : ''
  return {
    id: String(host?.id || fallbackId || ''),
    name: String(host?.name || ''),
    address
  }
}

/** Readable hop label for a message: `「堡垒」（bob@jump:22）`. */
function hopLabel(hopDevice) {
  const name = String(hopDevice?.name || hopDevice?.id || '')
  const address = String(hopDevice?.address || '')
  if (!name) return address ? `（${address}）` : ''
  return address ? `「${name}」（${address}）` : `「${name}」`
}

/**
 * A jump-side failure. The target-side code that the hop actually reported is
 * kept on `cause` (design §3.3: wrap, never replace), and the error carries
 * `hop`/`hopDevice` so a "jump is down" line can never be read as "the target
 * address is wrong". `retryable`/`action` mirror `lib/errors.js`.
 */
function proxyHopFailure(code, message, { hopDevice = null, cause = null, retryable } = {}) {
  const error = Object.assign(new Error(message), { code, hop: 'jump' })
  if (cause) error.cause = cause
  if (hopDevice) error.hopDevice = hopDevice
  if (retryable !== undefined) error.retryable = retryable
  return error
}

/** Target-side failures keep their own code and wording; only the hop is added. */
function markTargetHop(error, hopDevice) {
  if (!error || typeof error !== 'object') return error
  if (!error.hop) error.hop = 'target'
  if (!error.hopDevice && hopDevice) error.hopDevice = hopDevice
  return error
}

/** `stream.destroy()` on a channel that may already be gone (never throws). */
function destroyQuietly(stream) {
  try {
    stream?.destroy?.()
  } catch {
    // the channel is already closed
  }
}

/**
 * T: one evidence record for a connection failure. The stage is the connection
 * stage the UI may show; `retryable` and `action` tell it what to offer next.
 * Network loss is `reconnecting` (the runner may still be alive), while auth
 * and host-key errors need the user and are `disconnected`.
 */
export function connectionFailureEvidence(error) {
  const code = String(error?.code || '')
  const message = errorText(error)
  // 0.6.0 (W3a B-02): a jump failure is observed on the target connection but
  // belongs to the jump device, so the next step edits the jump, not the
  // target's address. Listed before the generic patterns on purpose.
  if (code === 'proxy-hop-failed') return { stage: 'reconnecting', retryable: true, action: 'edit-jump' }
  if (code === 'proxy-hop-denied') return { stage: 'disconnected', retryable: false, action: 'edit-jump' }
  if (code === 'proxy-jump-missing') return { stage: 'disconnected', retryable: false, action: 'edit-jump' }
  if (code === 'proxy-hop-loop') return { stage: 'disconnected', retryable: false, action: '' }
  if (/authentication|auth-failed|key-missing|unsupported|agent-unavailable/iu.test(code)) {
    return { stage: 'disconnected', retryable: false, action: 'edit-credentials' }
  }
  if (/host-key|hostkey|known-host/iu.test(code) || /host key|fingerprint|主机密钥/iu.test(message)) {
    return { stage: 'disconnected', retryable: false, action: 'review-host-key' }
  }
  if (/timeout|timed out|connection-closed|connection-unknown|host-unreachable|host-not-found/iu.test(code)
    || /timed out|timeout|ECONN|ENET|EHOST|EPIPE|connection (?:closed|reset|lost)|网络|连接超时|无法连接/iu.test(message)) {
    return { stage: 'reconnecting', retryable: true, action: 'retry' }
  }
  return { stage: 'disconnected', retryable: true, action: 'check-connection' }
}

/** Normalize once and attach the stage evidence every transport caller uses. */
function normalizeSshError(error, host, options) {
  // Agent-unavailable is raised by this pool with an actionable code; wrapping
  // it would turn it into a generic "connection failed" and lose the hint.
  if (String(error?.code || '') === 'ssh-agent-unavailable') return error
  // A hop error is already user-facing and names the hop; base normalization
  // would re-code it as `remote-connection-unknown` and drop that attribution.
  if (isProxyHopError(error)) return error
  const normalized = normalizeSshErrorBase(error, host, options)
  const evidence = connectionFailureEvidence(normalized)
  if (!normalized.stage) normalized.stage = evidence.stage
  if (normalized.retryable === undefined) normalized.retryable = evidence.retryable
  if (!normalized.action) normalized.action = evidence.action
  return normalized
}

/** Should `client()` move on to the next line after this failure? */
function isRouteFailoverError(error) {
  if (!error) return false
  const level = String(error.level || error.cause?.level || '')
  if (level === 'client-authentication' || level === 'client-host-key' || level === 'client-verification') return false
  const code = String(error.code || '')
  if (ROUTE_FATAL_CODES.has(code)) return false
  if (ROUTE_FAILOVER_CODES.has(code)) return true
  // ssh2 sometimes leaves only the message (e.g. "Timed out while waiting for
  // handshake"); never fall over on auth/host-key text, but do on network text.
  const message = errorText(error)
  if (/authentication|host key|verification failed|fingerprint|password|私钥|凭据/iu.test(message)) return false
  return /timed out|timeout|getaddrinfo|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|无法连接|连接超时|无法解析主机名|网络/iu.test(message)
}

/**
 * Human list of every line's last error for the final route-all-failed throw.
 * 0.6.0 (W3a): a line that goes through a jump says so on its own row — a
 * summary that mixes hops without naming them is not attribution (design §10.1).
 */
function routeFailureMessage(host, failures) {
  const device = host?.name ? `「${host.name}」` : (host?.id ? `「${host.id}」` : '')
  const rows = failures.map(({ route, error }) => {
    const address = `${route.username || host?.username || ''}@${route.host || host?.host || ''}:${route.port || 22}`
    const label = route.name || route.id || address
    const jump = error?.hop === 'jump' && error?.hopDevice ? `跳板${hopLabel(error.hopDevice)}` : ''
    if (jump) return `线路「${label}」（经${jump}）—— ${firstLine(errorText(error)).slice(0, 220)}`
    const via = route.via?.deviceId ? '，经跳板' : ''
    return `线路「${label}」（${address}${via}）—— ${firstLine(errorText(error)).slice(0, 220)}`
  })
  return `设备${device}的所有线路均连接失败：${rows.join('；')}`
}

/** `cd` for the POSIX login shell, keeping `~` expandable (quotes cancel it). */
function posixCdCommand(cwd) {
  const value = String(cwd ?? '').trim()
  // Empty means home: `cd '~'` would create/enter a literal "~" directory.
  if (!value) return 'cd ~'
  const home = value.match(/^~([A-Za-z0-9._-]*)(?:\/(.*))?$/u)
  if (home) {
    const user = home[1] ? `~${home[1]}` : '~'
    return home[2] ? `cd ${user}/${shq(home[2])}` : `cd ${user}`
  }
  return `cd ${shq(value)}`
}

/**
 * Change directory inside an already-open Windows shell (cmd or PowerShell).
 *
 * SEC-02: the result is written to the PTY as one line, and a Windows shell
 * treats CR/LF as a command separator — quoting does not help across lines.
 * Control characters are therefore refused before any command is built; real
 * Windows paths cannot contain them, so legal paths are unaffected.
 *
 * Exported for the 0.6.0 regression test (it is otherwise an internal helper).
 */
export function windowsCdCommand(cwd, host) {
  const value = String(cwd ?? '').trim()
  if (!value) return ''
  if (hasControlChars(value)) throw new Error('终端工作目录不能包含换行或控制字符')
  const shell = String(host?.shell || host?.info?.shell || '').toLowerCase()
  if (/powershell|pwsh/u.test(shell)) return `Set-Location -LiteralPath '${value.replace(/'/gu, "''")}'`
  return `cd /d "${value.replace(/"/gu, '""')}"`
}

/**
 * `handshake` names the negotiated signature algorithm, so an RSA host arrives
 * as `rsa-sha2-256/512` although its key is `ssh-rsa`. The known-hosts dialog
 * shows key types, so normalise exactly those two and keep every other value
 * (`ssh-ed25519`, `ecdsa-sha2-*`, `sk-*`, …) verbatim.
 */
function hostKeyType(algorithm) {
  const value = String(algorithm || '').trim()
  if (!value) return ''
  if (/^rsa-sha2-(?:256|512)$/u.test(value)) return 'ssh-rsa'
  return value
}

// 0.6.0 Wave 2 (ST-08)：known_hosts.json 是整份文档（1000 条约 214 KB），而每次
// 成功握手都只为刷新 lastSeen 就整盘重写。lastSeen 只用于对话框展示/排序，所以
// “仅刷新 lastSeen”的写入被双重节流：距上次持久化不足 KNOWN_HOSTS_REFRESH_MIN_MS
// 不写；并且只有该条记录已落盘的 lastSeen 与当前相差超过
// KNOWN_HOSTS_REFRESH_AFTER_MS 才写。信任判定不等这些写入：首次学习、算法补全
// （finalizeKnownHost）和忘记主机密钥（forgetHostKey）仍然立即写盘。
const KNOWN_HOSTS_REFRESH_MIN_MS = 5 * 60 * 1000
const KNOWN_HOSTS_REFRESH_AFTER_MS = 60 * 60 * 1000

export class SSHPool {
  constructor({
    knownHostsPath,
    saveKnownHosts,
    log = () => {},
    onRouteChanged = undefined,
    secrets = null,
    resolveDevice = undefined,
    // 0.6.0 ST-01：按需补读凭据的回调（lib/index.js 注入 store.ensureSecrets）。
    // 不注入时行为不变：只读设备记录本身携带的凭据。
    hydrateSecret = undefined
  }) {
    this.knownHostsPath = knownHostsPath
    this.saveKnownHosts = saveKnownHosts
    this.log = log
    // Optional: called after a new connection proves which line works, so the
    // Host can persist host.activeRouteId and the per-line health counters.
    // Injected by lib/index.js; the transport itself has no store reference.
    this.onRouteChanged = typeof onRouteChanged === 'function' ? onRouteChanged : null
    // Optional read-only lookup `id -> device|null`, injected by lib/index.js.
    // This is the only door from the store into the transport, and it is both
    // explicit and one-way: a jump host is resolved from an id at connect time
    // (so a deleted device is `proxy-jump-missing`), and nothing here writes a
    // device record. Without it a line that names a jump cannot connect.
    this.resolveDevice = typeof resolveDevice === 'function' ? resolveDevice : null
    // 按需补读凭据（见 connectConfig()）；只读，不写设备记录。lazy 模式下设备
    // 记录里可能还没有密码，连接前在这里补一次；不存在时保持旧行为。
    this.hydrateSecret = typeof hydrateSecret === 'function' ? hydrateSecret : null
    // Optional SecretStore (0.6.0 B-24). The transport keeps one in-memory
    // copy of the credential each live connection needs and drops it on every
    // leaving path; without a store nothing is tracked and nothing breaks —
    // the credential still comes from the device record.
    this.secrets = secrets && typeof secrets === 'object' ? secrets : null
    this.entries = new Map()
    this.knownHosts = null
    // ST-08 write throttle state: the wall-clock of the last successful write
    // and, per address, the lastSeen value that is actually on disk.
    this.knownHostsSavedAt = 0
    this.knownHostsSavedSeen = new Map()
    // 0.6.0 (B-27): the last fingerprint each address presented while a check
    // refused it, keyed `host:port` (same key shape as knownHosts). Memory-only
    // evidence for the dialog; it never trusts, drops or persists a key.
    this.hostKeyEvidence = new Map()
    // ssh2 calls `hostVerifier` before it emits `handshake`, so a first-seen
    // key is parked here with an empty algorithm and written to disk only once
    // the negotiated server host key algorithm is known.
    this.pendingKnownHosts = new Map()
    // One incoming-forward dispatcher per SSH connection (WeakMap: when the
    // connection is dropped the registry goes with it).
    this.forwardRegistries = new WeakMap()
    // Remote OS is not part of the saved device record; probe it once per
    // process and reuse the answer for every terminal opened on that host.
    this.osByName = new Map()
    this.disposed = false
  }

  async loadKnownHosts() {
    if (this.knownHosts) return this.knownHosts
    let loaded = null
    try {
      loaded = JSON.parse(await readFile(this.knownHostsPath, 'utf8'))
    } catch {
      loaded = null
    }
    this.knownHosts = loaded && typeof loaded === 'object' ? loaded : {}
    // A loaded file is what is on disk right now (ST-08), so the first handshake
    // of this process must not rewrite it just to refresh lastSeen.
    if (loaded) this.noteKnownHostsPersisted()
    return this.knownHosts
  }

  async persistKnownHosts() {
    if (typeof this.saveKnownHosts === 'function') {
      await this.saveKnownHosts(this.knownHosts)
    } else {
      const { writeFile, mkdir } = await import('node:fs/promises')
      const { dirname } = await import('node:path')
      await mkdir(dirname(this.knownHostsPath), { recursive: true })
      await writeFile(this.knownHostsPath, `${JSON.stringify(this.knownHosts, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    }
    this.noteKnownHostsPersisted()
  }

  /** Remember exactly which lastSeen values the last successful write put on disk. */
  noteKnownHostsPersisted() {
    this.knownHostsSavedAt = Date.now()
    this.knownHostsSavedSeen = new Map()
    for (const [key, entry] of Object.entries(this.knownHosts || {})) {
      this.knownHostsSavedSeen.set(key, String(entry?.lastSeen || ''))
    }
  }

  /**
   * ST-08: whether a lastSeen-only refresh of `key` is worth a whole-file write.
   * False while the file was written recently, and false when the on-disk
   * lastSeen is still fresh enough for the dialog.
   */
  knownHostsRefreshDue(key) {
    const now = Date.now()
    if (now - (this.knownHostsSavedAt || 0) < KNOWN_HOSTS_REFRESH_MIN_MS) return false
    const saved = this.knownHostsSavedSeen.get(key)
    if (!saved) return true
    const savedAt = Date.parse(saved)
    const currentAt = Date.parse(String(this.knownHosts?.[key]?.lastSeen || ''))
    if (!Number.isFinite(savedAt) || !Number.isFinite(currentAt)) return true
    return currentAt - savedAt >= KNOWN_HOSTS_REFRESH_AFTER_MS
  }

  hostVerifier(host) {
    if (host.hostKeyMode === 'off') return undefined
    return (hashedKey) => {
      if (!this.knownHosts) this.knownHosts = {}
      const key = `${host.host}:${host.port || 22}`
      const entry = this.knownHosts[key]
      if (!entry) {
        if (host.hostKeyMode === 'verify') {
          // B-27: strict checking refuses this key, so the user can only trust
          // it by seeing it. Keep the fingerprint the host presented.
          this.recordHostKeyMismatch(host, '', hashedKey)
          throw new Error(`host key for ${key} is not known; connect once with accept-new first`)
        }
        const now = new Date().toISOString()
        const record = {
          // Filled in by finalizeKnownHost() when 'handshake' reports the
          // negotiated algorithm; writing 'ssh-ed25519' here was wrong for
          // every non-ed25519 host.
          algo: '',
          fingerprint: hashedKey,
          firstSeen: now,
          lastSeen: now
        }
        this.knownHosts[key] = record
        this.pendingKnownHosts.set(key, record)
        // First trust on first use: whatever was refused for this address in
        // this process is not pending any more.
        this.clearHostKeyMismatch(host)
        // Not persisted yet: the algorithm arrives with the handshake, and a
        // handshake that never completes should not be remembered at all.
        return true
      }
      if (entry.fingerprint !== hashedKey) {
        this.log('error', `host key changed for ${key}: expected ${entry.fingerprint}, got ${hashedKey}`)
        // B-27: the dialog needs both sides of the comparison, not just a log
        // line; the key itself stays untrusted and unpersisted.
        this.recordHostKeyMismatch(host, entry.fingerprint, hashedKey)
        return false
      }
      entry.lastSeen = new Date().toISOString()
      // A key that matches is a completed verification, so nothing is pending.
      this.clearHostKeyMismatch(host)
      // A parked record is written by finalizeKnownHost(); persisting it here
      // would write the still-empty algorithm.
      if (!this.pendingKnownHosts.has(key) && this.knownHostsRefreshDue(key)) {
        this.persistKnownHosts().catch(() => {})
      }
      return true
    }
  }

  /**
   * Remember the fingerprint `host` presented while `hostVerifier` refused it
   * (0.6.0 B-27). One record per address — the address is what a fingerprint
   * belongs to — tagged with the device that observed it so a device record can
   * ask for it too. Bounded: the oldest address is dropped at the limit.
   */
  recordHostKeyMismatch(host, expected, presented) {
    const address = String(host?.host ?? '').trim()
    if (!address) return
    const port = Number(host?.port) || 22
    const key = `${address}:${port}`
    const evidence = {
      host: address,
      port,
      expected: String(expected ?? ''),
      presented: String(presented ?? ''),
      // ssh2 only hands the verifier a hashed key, and the negotiated key type
      // arrives with the `handshake` event that a refusal never reaches. The
      // field is kept for the dialog shape; the fingerprint is the evidence.
      algorithm: '',
      at: new Date().toISOString(),
      deviceId: String(host?.id ?? '')
    }
    // Re-inserting keeps the map ordered by recency.
    this.hostKeyEvidence.delete(key)
    this.hostKeyEvidence.set(key, evidence)
    while (this.hostKeyEvidence.size > HOST_KEY_EVIDENCE_LIMIT) {
      const oldest = this.hostKeyEvidence.keys().next().value
      this.hostKeyEvidence.delete(oldest)
    }
  }

  /**
   * Drop the pending evidence for an address and for the device that observed
   * it. The only callers are the proof paths: a later handshake whose verifier
   * accepts the key again, `forgetHostKey()` (the confirmation path drops the
   * stale record, then this evidence) and `dispose()`. A connection that skips
   * the check (`hostKeyMode=off`) proves nothing about the key and deliberately
   * keeps the evidence, because a strict device on the same address still needs
   * to show what the host presented.
   */
  clearHostKeyMismatch(host) {
    if (this.hostKeyEvidence.size === 0) return
    this.hostKeyEvidence.delete(`${host?.host ?? ''}:${Number(host?.port) || 22}`)
    const id = String(host?.id ?? '').trim()
    if (!id) return
    for (const [key, evidence] of this.hostKeyEvidence) {
      if (evidence.deviceId === id) this.hostKeyEvidence.delete(key)
    }
  }

  /**
   * Record the algorithm ssh2 negotiated for `key` (from its `'handshake'`
   * event). Only a record parked by `hostVerifier` in this process is updated,
   * so entries learned by an older build keep their stored value verbatim.
   * Returns whether a pending record was finalized.
   */
  finalizeKnownHost(key, algorithm) {
    const algo = hostKeyType(algorithm)
    if (!algo) return false
    const entry = this.knownHosts?.[key]
    if (!entry || this.pendingKnownHosts.get(key) !== entry) return false
    entry.algo = algo
    this.pendingKnownHosts.delete(key)
    this.persistKnownHosts().catch((error) => this.log('warn', `known_hosts save failed: ${errorText(error)}`))
    return true
  }

  /** Drop a key that was accepted but whose handshake never completed. */
  discardPendingKnownHost(key) {
    const entry = this.pendingKnownHosts.get(key)
    if (!entry) return
    this.pendingKnownHosts.delete(key)
    if (this.knownHosts?.[key] === entry) delete this.knownHosts[key]
  }

  /**
   * Wire a client's `handshake` event to the parked known_hosts record. ssh2
   * emits `{ kex, serverHostKey, cs, sc }` once KEX completes, i.e. after the
   * verifier accepted the key but before the connection is ready.
   */
  watchHandshake(client, knownHostKey) {
    client.on('handshake', (negotiated) => {
      this.finalizeKnownHost(knownHostKey, negotiated?.serverHostKey)
    })
  }

  async connectConfig(host) {
    const authKind = host.auth?.kind
    let privateKey
    if (authKind === 'key' && host.auth.privateKeyPath) {
      const keyPath = expandLocalPath(host.auth.privateKeyPath)
      const info = await stat(keyPath).catch(() => null)
      if (!info?.isFile()) throw new Error(`私钥文件不存在: ${host.auth.privateKeyPath}`)
      privateKey = await readFile(keyPath)
    }
    // 0.6.0 ST-01（Wave 2 接线）：lazy 模式下设备记录里可能还没有密码/口令。
    // 连接前按需补读一次（store 内部有进程级缓存，不会每个连接都起一个凭据库
    // 进程）；读取失败保留下面原有的“请重新输入密码”报错，不把凭据库内部错误
    // 当成连接失败原因。
    if (!host.auth?.password && !host.auth?.passphrase && host.auth?.secretBackend &&
        authKind !== 'agent' && this.hydrateSecret) {
      try {
        await this.hydrateSecret(host)
      } catch (error) {
        this.log('warn', `[ssh] 按需读取凭据失败: ${errorText(error)}`)
      }
    }
    const password = authKind === 'password' ? String(host.auth.password || '') : ''
    if (!password && authKind === 'password' && host.auth?.secretBackend && !process.env.SSH_AUTH_SOCK) {
      // The record says the secret lives in the OS store, but this process
      // could not read it (locked vault, entry deleted, another machine). Say
      // that instead of surfacing a generic authentication failure.
      throw new Error('系统凭据库中没有该设备的密码（可能被锁定或已删除），请到设备设置里重新输入密码')
    }
    let agent
    if (authKind === 'agent') {
      // Explicit agent auth: use the running agent, and refuse to degrade to a
      // password or an empty login when there is no socket.
      agent = String(process.env.SSH_AUTH_SOCK || '').trim()
      if (!agent) throw sshAgentUnavailableError()
    } else {
      // Legacy/untyped hosts without a password or key keep the old implicit
      // agent fallback that 0.4.x relied on. Password/key hosts never set it.
      agent = password || authKind === 'key' ? undefined : process.env.SSH_AUTH_SOCK
    }
    // One tracked copy for the connection this config opens. The device record
    // stays the source of truth, so dropping the copy later never breaks a
    // reconnect or a second tab.
    this.rememberSecret(host.id || `${host.username}@${host.host}:${host.port || 22}`, {
      password,
      passphrase: String(host.auth?.passphrase || '')
    })
    return {
      host: host.host,
      port: Number(host.port) || 22,
      username: host.username,
      privateKey,
      passphrase: host.auth?.passphrase || undefined,
      password: password || undefined,
      agent,
      readyTimeout: 30000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 3,
      tryKeyboard: Boolean(password),
      hostHash: 'sha256',
      hostVerifier: this.hostVerifier(host)
    }
  }

  /** A pooled client is only reusable while its TCP socket is actually open. */
  alive(client) {
    const socket = client?._sock
    return Boolean(socket && socket.destroyed !== true && socket.readable !== false && socket.writable !== false)
  }

  /** The device behind a pool key: the key itself or `<hostId>#<routeId>`. */
  secretIdOf(key) {
    return String(key || '').split('#')[0]
  }

  /** Hold one in-memory credential copy while this device's connection lives. */
  rememberSecret(id, auth) {
    const store = this.secrets
    if (!store || typeof store.remember !== 'function') return
    const key = String(id || '')
    if (!key) return
    try {
      store.remember(key, auth)
    } catch (error) {
      this.log('warn', `[ssh] 无法记录凭据内存副本: ${errorText(error)}`)
    }
  }

  /**
   * Drop this device's in-memory credential copy. Called on every leaving
   * path — close, dropped connection, failed handshake, line switch — and
   * never while a connection is usable: the OS store keeps the credential, so
   * another tab or a reconnect simply reads it again.
   */
  forgetSecret(id) {
    const store = this.secrets
    if (!store || typeof store.forget !== 'function') return
    const key = String(id || '')
    if (!key) return
    try {
      store.forget(key)
    } catch (error) {
      this.log('warn', `[ssh] 无法清理凭据内存副本: ${errorText(error)}`)
    }
  }

  /** No connection is left, so no copy should be either (pool dispose). */
  forgetAllSecrets() {
    const store = this.secrets
    if (!store || typeof store.forgetAll !== 'function') return
    try {
      store.forgetAll()
    } catch (error) {
      this.log('warn', `[ssh] 无法清理凭据内存副本: ${errorText(error)}`)
    }
  }

  closeEntry(entry, key = '') {
    // 共享 SFTP 通道属于这条连接：先关通道，再关连接，避免句柄悬挂。
    if (entry?.client) closeSftpSession(entry.client)
    try {
      entry?.client?.end()
    } catch {
      // ignore
    }
    try {
      entry?.client?.destroy?.()
    } catch {
      // ignore
    }
    // 0.6.0 (W3a): the jump channel this entry was built on dies with it; the
    // jump client itself stays pooled (another line may well be using it).
    destroyQuietly(entry?.sock)
    if (key) this.forgetSecret(this.secretIdOf(key))
  }

  /**
   * Resolve a usable client for a device. Devices without routes keep the
   * original single-line behaviour (one pool key, CONNECT_ATTEMPTS retries);
   * devices with routes fail over across their lines instead.
   */
  async client(host, options = {}) {
    if (this.disposed) throw new Error('SSH pool disposed')
    await this.loadKnownHosts()
    const routes = this.routeCandidates(host)
    if (routes.length === 0) return await this.clientDirect(host, options)
    // Every migrated 0.4.x device has exactly one line. It keeps the old retry
    // loop and the old error codes rather than turning transient refusals into
    // a route summary the user never saw before.
    if (routes.length === 1) return await this.clientSingleRoute(host, routes[0], options)
    return await this.clientViaRoutes(host, routes, options)
  }

  /** Candidate order: selected line -> last known good -> priority ascending. */
  routeCandidates(host) {
    if (!Array.isArray(host?.routes) || host.routes.length === 0) return []
    const rows = []
    const seen = new Set()
    const push = (route) => {
      if (!route || typeof route !== 'object') return
      const id = String(route.id || '')
      if (!id || seen.has(id)) return
      seen.add(id)
      rows.push(route)
    }
    const activeId = String(host.activeRouteId || '')
    push(host.routes.find((route) => String(route?.id || '') === activeId))
    const rest = host.routes
      .map((route, index) => ({ route, index }))
      .filter(({ route }) => route && String(route.id || '') !== activeId)
      .sort((left, right) => {
        const ok = String(right.route.lastOkAt || '').localeCompare(String(left.route.lastOkAt || ''))
        if (ok !== 0) return ok
        const priority = (Number(left.route.priority) || 0) - (Number(right.route.priority) || 0)
        return priority !== 0 ? priority : left.index - right.index
      })
    for (const row of rest) push(row.route)
    return rows
  }

  /** The connection target one line points at; auth still comes from the device. */
  routeTarget(host, route) {
    return {
      ...host,
      host: String(route.host || host.host || ''),
      port: Number(route.port) || 22,
      username: String(route.username || host.username || ''),
      routeId: String(route.id || '')
    }
  }

  /** Pool key of one line; closeHost matches this `<hostId>#<routeId>` prefix. */
  routeKey(host, route) {
    const base = host.id || `${host.username}@${host.host}:${host.port || 22}`
    return `${base}#${route.id}`
  }

  /** Fire-and-forget persistence hook; a broken callback must not fail a connect. */
  notifyRouteChanged(host, route) {
    if (!this.onRouteChanged) return
    try {
      const result = this.onRouteChanged(host, route)
      if (result && typeof result.then === 'function') {
        result.catch((error) => this.log('warn', `[ssh] route change persist failed: ${errorText(error)}`))
      }
    } catch (error) {
      this.log('warn', `[ssh] route change callback failed: ${errorText(error)}`)
    }
  }

  /** Original single-line path: one stable pool key, CONNECT_ATTEMPTS retries. */
  async clientDirect(host, options = {}) {
    const key = host.id || `${host.username}@${host.host}:${host.port}`
    const where = `${host.username}@${host.host}:${host.port || 22}`
    const attempts = Math.max(1, Math.min(Number(options.attempts) || CONNECT_ATTEMPTS, 10))
    let lastError
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await this.connectOnce(host, key, where, options)
      } catch (error) {
        lastError = error
        if (attempt >= attempts || !isRetriableConnectError(error)) throw error
        const delay = CONNECT_RETRY_DELAYS[Math.min(attempt - 1, CONNECT_RETRY_DELAYS.length - 1)]
        this.log('warn', `[ssh] ${key} attempt ${attempt}/${attempts} failed: ${errorText(error)}; retrying in ${delay}ms`)
        await sleep(delay)
      }
    }
    throw lastError
  }

  /**
   * The single-line variant: same retry loop and same per-line error codes as
   * the original transport, but the line's health counters and selection are
   * still maintained so a future second line starts from real data.
   */
  async clientSingleRoute(host, route, options = {}) {
    // `clientForRoute` owns the direct/jump fork, so this loop only adds the
    // retry politeness around one line's attempt.
    const key = this.routeKey(host, route)
    const attempts = Math.max(1, Math.min(Number(options.attempts) || CONNECT_ATTEMPTS, 10))
    let lastError
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const client = await this.clientForRoute(host, route, {
          ...options,
          attempts: 1
        })
        route.lastOkAt = nowIso()
        route.failCount = 0
        host.activeRouteId = route.id
        this.notifyRouteChanged(host, route)
        return client
      } catch (error) {
        lastError = error
        route.lastErrorAt = nowIso()
        route.failCount = (Number(route.failCount) || 0) + 1
        if (attempt >= attempts || !isRetriableConnectError(error)) throw error
        const delay = CONNECT_RETRY_DELAYS[Math.min(attempt - 1, CONNECT_RETRY_DELAYS.length - 1)]
        this.log('warn', `[ssh] ${key} attempt ${attempt}/${attempts} failed: ${errorText(error)}; retrying in ${delay}ms`)
        await sleep(delay)
      }
    }
    throw lastError
  }

  /**
   * Multi-line path: each line is tried exactly once (network failures only),
   * all lines share one ~30 s budget, and the winning line becomes active.
   */
  async clientViaRoutes(host, routes, options = {}) {
    const budgetMs = Math.max(1000, Number(options.timeoutMs) || 30000)
    const startedAt = Date.now()
    const failures = []
    let lastError = null
    for (let index = 0; index < routes.length; index += 1) {
      const route = routes[index]
      const remaining = budgetMs - (Date.now() - startedAt)
      if (remaining < 300) {
        for (const skipped of routes.slice(index)) {
          failures.push({ route: skipped, error: Object.assign(new Error('整体连接时限已到，未尝试'), { code: 'remote-connection-timeout' }) })
        }
        break
      }
      const target = this.routeTarget(host, route)
      const key = this.routeKey(host, route)
      const where = `${target.username}@${target.host}:${target.port}`
      // Split what is left of the budget across the lines not tried yet: one
      // route keeps the full 30 s, three routes get ~10 s each.
      const share = Math.max(1000, Math.ceil(remaining / (routes.length - index)))
      const attemptTimeout = Math.min(remaining, share)
      try {
        // Each line keeps its own share of the budget, jump hops included:
        // `clientForRoute` narrows L3/L4 inside `attemptTimeout` rather than
        // giving every hop the whole remaining 30 s.
        const client = await this.clientForRoute(host, route, {
          ...options,
          attempts: 1,
          timeoutMs: attemptTimeout
        })
        route.lastOkAt = nowIso()
        route.failCount = 0
        const previous = String(host.activeRouteId || '')
        host.activeRouteId = route.id
        this.log('info', `[ssh] ${key} 使用线路「${route.name || route.id}」连接成功${previous && previous !== route.id ? `（原「${previous}」失败，已切换）` : ''}`)
        this.notifyRouteChanged(host, route)
        return client
      } catch (error) {
        lastError = error
        route.lastErrorAt = nowIso()
        route.failCount = (Number(route.failCount) || 0) + 1
        failures.push({ route, error })
        // This line failed and the next one is tried: the copy this attempt
        // took does not carry over to the new line.
        this.forgetSecret(this.secretIdOf(key))
        this.log('warn', `[ssh] ${key} 线路「${route.name || route.id}」失败（${where}）：${firstLine(errorText(error)).slice(0, 220)}`)
        if (!isRouteFailoverError(error)) throw error
      }
    }
    throw Object.assign(new Error(routeFailureMessage(host, failures)), {
      code: 'route-all-failed',
      cause: lastError || undefined
    })
  }

  /**
   * 0.6.0 (W3a B-02): one line, direct or through jumps.
   *
   * Without `route.via` this is the old `connectOnce` call verbatim — a direct
   * line must not pay for a feature it does not use (`forwardOut` runs zero
   * times, design §9). With `via` the line is built from the inside out: the
   * jump device is connected as a device in its own right (its own credentials,
   * own lines, recursive `via`), one `direct-tcpip` channel is opened to the
   * route's address, and the target's handshake runs on that channel.
   *
   * Failure attribution is the whole point: anything that goes wrong while
   * getting the channel is the jump's fault (`proxy-hop-*`, `hop:'jump'`), and
   * anything that goes wrong in the target's handshake keeps its own code and
   * only gains `hop:'target'`.
   */
  async clientForRoute(host, route, options = {}) {
    const target = this.routeTarget(host, route)
    const key = this.routeKey(host, route)
    const where = `${target.username}@${target.host}:${target.port}`
    const jumpId = String(route?.via?.deviceId || '')
    const direct = () => this.connectOnce(target, key, where, { ...options, route, target })
    if (!jumpId) return await direct()

    // Budget: L2 is this line's share. The floor is the smallest budget a hop
    // can still act on, not a padded default: a caller that asks for a 300 ms
    // connect gets 300 ms, so the line cannot sit longer than it was told to.
    const lineBudgetMs = Math.max(MIN_HOP_BUDGET_MS, Number(options.timeoutMs) || 30000)
    const lineStartedAt = Date.now()
    const remaining = () => lineBudgetMs - (Date.now() - lineStartedAt)

    // A live connection for this exact line already exists: reuse it instead of
    // building a second chain (and leaking the channel of the first one).
    const pooled = this.entries.get(key)
    if (pooled?.state === 'connecting') return await pooled.ready
    if (pooled?.state === 'ready' && pooled.connected && this.alive(pooled.client)) return pooled.client

    const chain = Array.isArray(options.viaChain) ? options.viaChain : []
    const jump = await this.resolveJumpDevice(jumpId, host, route, chain)
    const jumpHop = hopEvidence(jump, jumpId)
    const jumpBudgetMs = Math.max(MIN_HOP_BUDGET_MS, Math.min(JUMP_HANDSHAKE_MAX_MS, Math.floor(lineBudgetMs * JUMP_HANDSHAKE_SHARE)))

    let jumpClient
    try {
      // L3: the jump handshake gets its own bounded slice, and exactly one
      // attempt — burning five retries inside one line's budget is how a dead
      // jump turns into a 30 s hang.
      jumpClient = await this.client(jump, {
        timeoutMs: Math.min(jumpBudgetMs, Math.max(MIN_HOP_BUDGET_MS, remaining())),
        attempts: 1,
        viaChain: [...chain, host.id]
      })
    } catch (error) {
      if (isProxyHopError(error)) throw error
      throw proxyHopFailure('proxy-hop-failed', `跳板${hopLabel(jumpHop)}连不上：${firstLine(errorText(error)).slice(0, 200)}`, {
        hopDevice: jumpHop,
        cause: error,
        retryable: true
      })
    }

    // The key the jump actually ended up pooled under: `<id>` for a device
    // without lines, `<id>#<routeId>` for the line that won. Ancestry and the
    // cascade must use that key — the id we asked with may not be the key.
    const jumpKey = this.connectionKeyOf(jumpClient) || String(jump.id)
    const jumpEntry = this.entries.get(jumpKey)
    const channel = await this.forwardChain(jumpClient, target.host, target.port, {
      timeoutMs: Math.max(MIN_HOP_BUDGET_MS, Math.min(JUMP_HANDSHAKE_MAX_MS, remaining())),
      jumpDevice: jumpHop
    })

    // L4: whatever the jump handshake and the channel open really cost is gone
    // from the line's budget — the target never gets a fresh deadline.
    const targetBudgetMs = remaining()
    if (targetBudgetMs < MIN_HOP_BUDGET_MS) {
      destroyQuietly(channel)
      throw proxyHopFailure(
        'proxy-hop-failed',
        `跳板${hopLabel(jumpHop)}转发后这条线路的时限已用完（${lineBudgetMs} 毫秒）`,
        {
          hopDevice: jumpHop,
          cause: Object.assign(new Error('整体连接时限已到，未尝试'), { code: 'remote-connection-timeout' }),
          retryable: true
        }
      )
    }

    try {
      return await this.connectOnce(target, key, where, {
        ...options,
        sock: channel,
        route,
        target,
        timeoutMs: targetBudgetMs,
        hopDevice: hopEvidence(target, host.id),
        via: { deviceId: jumpId, routeId: String(route?.via?.routeId || ''), jumpKey },
        viaKeys: [jumpKey, ...(Array.isArray(jumpEntry?.viaKeys) ? jumpEntry.viaKeys : [])]
      })
    } catch (error) {
      destroyQuietly(channel)
      // A target-side failure keeps its own code; only the hop is added.
      throw markTargetHop(error, hopEvidence(target, host.id))
    }
  }

  /**
   * 0.6.0 (W3a B-02): resolve `route.via.deviceId` to a saved device.
   *
   * Guard order matters: a cycle or an over-long chain is a configuration
   * decision the user must make, while a missing device is a deleted record.
   * Both are refusals, so neither counts as a network failure (no failover:
   * the next line would hit the same wall).
   */
  async resolveJumpDevice(deviceId, owner, route, chain = []) {
    const id = String(deviceId || '')
    const ownerId = String(owner?.id || route?.id || '')
    // Depth counts the hops already taken; `ssh -J` rarely needs more than two.
    if (chain.length >= MAX_JUMP_DEPTH || (id && id === ownerId) || chain.includes(id)) {
      this.log('warn', `[ssh] 跳板链路被拒绝（设备「${ownerId}」经「${id}」，已用 ${chain.length} 跳）：环或超长`)
      throw proxyHopFailure('proxy-hop-loop', '跳板链路形成环或过长（上限 3 跳）：请把其中一条线路改为直连，或换一个跳板', {
        hopDevice: { id, name: '', address: '' },
        retryable: false
      })
    }
    if (!this.resolveDevice) {
      this.log('warn', `[ssh] 跳板「${id}」无法解析：传输层没有设备查询`)
      throw proxyHopFailure('proxy-jump-missing', `这条线路的跳板设备已不可用（线路「${route?.name || route?.id || ''}」）：请重新选择跳板，或把这条线路改为直连`, {
        hopDevice: { id, name: '', address: '' },
        retryable: false
      })
    }
    let device = null
    try {
      device = await this.resolveDevice(id)
    } catch (error) {
      this.log('warn', `[ssh] 跳板「${id}」查询失败：${firstLine(errorText(error)).slice(0, 160)}`)
    }
    const missing = !device || (device.kind && String(device.kind) !== 'ssh')
    if (missing) {
      this.log('warn', `[ssh] 跳板「${id}」不可用（${device ? `kind=${device.kind}` : '未找到'}）`)
      throw proxyHopFailure('proxy-jump-missing', `这条线路的跳板设备已不可用（线路「${route?.name || route?.id || ''}」）：请重新选择跳板，或把这条线路改为直连`, {
        hopDevice: { id, name: device?.name || '', address: '' },
        retryable: false
      })
    }
    return device
  }

  /**
   * 0.6.0 (W3a B-02): one `direct-tcpip` channel with a deadline.
   *
   * ssh2's `forwardOut` has no timeout of its own (design §3.4): a wedged jump
   * would leave the line waiting forever. Two failure modes matter and they are
   * different: a channel that never opens (bounded here, and a channel arriving
   * afterwards is destroyed rather than handed to a handshake that already
   * gave up) and one the jump refuses (AllowTcpForwarding off, admin rule) —
   * the latter is configuration, so it is not retried on another line.
   */
  async forwardChain(jumpClient, host, port, options = {}) {
    const jumpDevice = options.jumpDevice || null
    const label = hopLabel(jumpDevice)
    const timeoutMs = Math.max(MIN_HOP_BUDGET_MS, Number(options.timeoutMs) || JUMP_HANDSHAKE_MAX_MS)
    // Same originator shape as the existing forwardOut: a loopback source and a
    // random high port, which sshd treats as "this client asks for a channel".
    const srcPort = 40000 + Math.floor(Math.random() * 20000)
    return await new Promise((resolve, reject) => {
      let settled = false
      let timer = null
      const denied = (error) => proxyHopFailure(
        'proxy-hop-denied',
        `跳板${label}不允许转发到 ${host}:${port}：在跳板上放开 AllowTcpForwarding，或把这条线路改为直连`,
        { hopDevice: jumpDevice, cause: error, retryable: false }
      )
      const timedOut = () => {
        if (settled) return false
        settled = true
        if (timer) clearTimeout(timer)
        reject(proxyHopFailure(
          'proxy-hop-failed',
          `跳板${label}转发到 ${host}:${port} 超时（${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} 秒` : `${Math.round(timeoutMs)} 毫秒`}内没有打开通道）`,
          {
            hopDevice: jumpDevice,
            cause: Object.assign(new Error('整体连接时限已到，未尝试'), { code: 'remote-connection-timeout' }),
            retryable: true
          }
        ))
        return true
      }
      const finish = (error, channel) => {
        // The timer may already have rejected; late channels belong to nobody.
        if (settled) {
          destroyQuietly(channel)
          return
        }
        settled = true
        if (timer) clearTimeout(timer)
        if (error) reject(error)
        else resolve(channel)
      }
      const classify = (error) => {
        if (!error) return null
        const text = String(error.message || error)
        // reason 1 is ADMINISTRATIVELY_PROHIBITED: sshd said no, not "not yet".
        if (Number(error.reason) === 1 || /administratively prohibited|not permitted|prohibited|denied|allowtcpforwarding/iu.test(text)) {
          return denied(error)
        }
        return proxyHopFailure('proxy-hop-failed', `跳板${label}无法转发到 ${host}:${port}：${firstLine(text).slice(0, 200)}`, {
          hopDevice: jumpDevice,
          cause: error,
          retryable: true
        })
      }
      timer = setTimeout(() => {
        if (timedOut()) return
      }, timeoutMs)
      if (typeof timer?.unref === 'function') timer.unref()
      try {
        jumpClient.forwardOut('127.0.0.1', srcPort, host, port, (error, channel) => {
          if (error) finish(classify(error), null)
          else finish(null, channel)
        })
      } catch (error) {
        // ssh2 throws synchronously when the client is not connected.
        finish(classify(error), null)
      }
    })
  }

  /** Which pooled key belongs to this client (for cascade bookkeeping). */
  connectionKeyOf(client) {
    for (const [key, entry] of this.entries) {
      if (entry.client === client) return key
    }
    return ''
  }

  /**
   * One handshake attempt. Retries and logging live in `client()`.
   *
   * `host` may be the original device or an already-built route target; when a
   * route is passed via `options.target`/`options.route`, its address is used
   * for the handshake and the known_hosts entry, never the primary address.
   *
   * 0.6.0 (W3a): `options.sock` is the jump channel to run that handshake on,
   * `options.via`/`options.hopDevice` are recorded on the entry so a cascade
   * close and an error chip can both name the hop.
   */
  async connectOnce(host, key, where, options = {}) {
    const target = options.target || host
    // 0.6.0 (W3a): the jump channel this handshake runs on, if any. It is a
    // real resource: every early return and every failure below must close it,
    // or a jump keeps holding a channel for a line that never used it.
    const sock = options.sock || null
    const via = options.via || null
    const hopDevice = options.hopDevice || null
    const viaKeys = Array.isArray(options.viaKeys) ? options.viaKeys : []
    const existing = this.entries.get(key)
    // Share a handshake that is still in flight instead of opening a second
    // connection for every concurrent caller.
    if (existing?.state === 'connecting') {
      destroyQuietly(sock)
      return await existing.ready
    }
    if (existing?.state === 'ready' && existing.connected && this.alive(existing.client)) {
      destroyQuietly(sock)
      return existing.client
    }
    if (existing) {
      // A resolved promise whose socket is gone must not be handed out: the
      // next exec would be written into a dead tunnel and never come back.
      this.entries.delete(key)
      this.closeEntry(existing, key)
      existing.ready?.catch(() => {})
    }
    const connectTimeoutMs = Number(options.timeoutMs) || 30000
    const knownHostKey = `${target.host}:${target.port || 22}`
    // `sock`/`via`/`viaKeys` live on the entry, not just in locals: closing a
    // jump must find every connection riding on it (`closeHost`), and a dropped
    // channel must be closed together with the connection it carried.
    const entry = { client: new Client(), ready: null, connected: false, state: 'connecting', sock, via, hopDevice, viaKeys }
    this.entries.set(key, entry)
    entry.ready = new Promise((resolvePromise, reject) => {
      let settled = false
      let additionalVerificationPrompted = false
      // hostVerifier accepts a first-seen key synchronously during KEX; the
      // negotiated algorithm only arrives with the handshake event, so the
      // record is finalized (and saved) there.
      this.watchHandshake(entry.client, knownHostKey)
      const deadline = setTimeout(() => {
        fail(Object.assign(new Error(`SSH 连接超时（${where}）：${Math.round(connectTimeoutMs / 1000)} 秒内未完成握手`), {
          code: 'remote-connection-timeout'
        }))
        // `fail()` force-destroys the client, which also aborts a handshake
        // stuck on a half-open tunnel; destroying again here would run twice.
      }, connectTimeoutMs)
      const fail = (error) => {
        if (settled) return
        settled = true
        clearTimeout(deadline)
        entry.state = 'closed'
        // Only the generation still owning this key may retire its entry or
        // device-wide credential copy. A superseded handshake still rejects
        // its own callers and closes its own resources.
        const ownsEntry = this.entries.get(key) === entry
        if (ownsEntry) this.entries.delete(key)
        try {
          entry.client.end()
        } catch {
          // ignore
        }
        // A graceful end waits for the peer, and a handshake that failed on a
        // half-open tunnel never hears back. The forced destroy is the cleanup
        // that cannot depend on the peer; `settled` above keeps it to one call
        // per attempt (the timeout handled by this same `fail()`, not twice).
        try {
          entry.client.destroy()
        } catch {
          // ignore
        }
        // The channel this handshake was given belongs to the jump; leaving it
        // open would leak one hop channel per failed attempt.
        destroyQuietly(sock)
        const normalized = normalizeSshError(error, target, { additionalVerificationPrompted })
        // A key accepted by the verifier during a handshake that then died was
        // never confirmed by a `handshake` event: forget it instead of keeping
        // a half-record with an empty algorithm.
        if (ownsEntry) {
          this.discardPendingKnownHost(knownHostKey)
          this.forgetSecret(this.secretIdOf(key))
        }
        if (normalized.code === 'remote-authentication-unsupported') {
          this.log('warn', `[ssh] ${key} password+OTP not supported`)
        }
        reject(normalized)
      }
      entry.client.on('keyboard-interactive', keyboardInteractive(target.auth?.password || '', () => {
        additionalVerificationPrompted = true
      }))
      entry.client.on('error', (error) => {
        entry.connected = false
        // 连接出错后共享 SFTP 通道已不可用，丢掉缓存，下一次操作重建。
        closeSftpSession(entry.client)
        this.log('warn', `[ssh] ${key} error: ${errorText(error)}`)
        // While the handshake is pending, fail() must still see this entry as
        // owner so it can discard a newly accepted, unfinished host key too.
        if (!settled) {
          fail(error)
          return
        }
        // A ready connection may fail long after its handshake settled; retire
        // only this generation, never a newer entry or credential copy.
        const ownsEntry = this.entries.get(key) === entry
        if (ownsEntry) {
          this.entries.delete(key)
          this.forgetSecret(this.secretIdOf(key))
        }
      })
      entry.client.on('close', () => {
        entry.connected = false
        entry.state = 'closed'
        // 连接关闭会带走它的全部 channel；共享 SFTP 记录一并丢弃。
        closeSftpSession(entry.client)
        const ownsEntry = this.entries.get(key) === entry
        if (ownsEntry) this.entries.delete(key)
        // A connection that closes on its own (network drop, server restart)
        // never reaches closeHost(); this is the disconnect path that must
        // still drop the copy, but only when this generation owns that copy.
        if (ownsEntry) this.forgetSecret(this.secretIdOf(key))
        // ssh2 clears `readyTimeout` when the socket closes and emits no
        // error, so a handshake that dies halfway would otherwise leave
        // every `await client(host)` pending forever — the create dialog
        // freezing at 「正在读取」 was exactly this.
        // 0.6.0 (W3a): a channel behind a jump can close without the jump
        // knowing; release it and say which hop broke, not "the target closed".
        destroyQuietly(sock)
        const hopNote = via ? `，跳板${hopLabel(hopDevice)}断开` : ''
        if (via) {
          this.log('warn', `[ssh] ${key} 连接失效：跳板${hopLabel(hopDevice)}断开（不自动重连，下次连接会重建跳板）`)
        }
        fail(Object.assign(new Error(`SSH 连接在握手完成前关闭（${where}${hopNote}）`), {
          code: 'remote-connection-closed'
        }))
      })
      entry.client.once('ready', () => {
        if (settled) return
        settled = true
        clearTimeout(deadline)
        entry.state = 'ready'
        entry.connected = true
        this.log('info', `[ssh] connected ${key}`)
        resolvePromise(entry.client)
      })
      void this.connectConfig(target)
        // 0.6.0 (W3a): with a jump channel, ssh2 must run the whole handshake
        // on that stream instead of opening a socket to the target itself.
        .then((config) => entry.client.connect(sock ? { ...config, sock } : config))
        .catch(fail)
    })
    try {
      return await entry.ready
    } catch (error) {
      if (this.entries.get(key) === entry) this.entries.delete(key)
      throw error
    }
  }

  async exec(host, command, options = {}) {
    const timeoutMs = Number(options.timeoutMs) || 120000
    // Connection setup is bounded separately; otherwise a stalled handshake
    // sits outside the command timeout and the caller waits forever.
    const connectTimeoutMs = Number(options.connectTimeoutMs) || 30000
    const client = await this.client(host, { timeoutMs: connectTimeoutMs, attempts: options.attempts })
    return await new Promise((resolvePromise, reject) => {
      let settled = false
      let channel = null
      let busyRetried = false
      let retryTimer = null
      let stdout = ''
      let stderr = ''
      let stdoutBytes = 0
      let stderrBytes = 0
      const stdoutDecoder = new StringDecoder('utf8')
      const stderrDecoder = new StringDecoder('utf8')
      const finish = (error, code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        clearTimeout(retryTimer)
        stdout += stdoutDecoder.end()
        stderr += stderrDecoder.end()
        if (error) reject(error)
        else resolvePromise({ stdout, stderr, code: code ?? 0 })
      }
      const closeChannel = () => {
        try { channel?.close() } catch { /* ignore */ }
        try { channel?.destroy?.() } catch { /* ignore */ }
      }
      const timer = setTimeout(() => {
        this.log('warn', `[ssh] exec timeout after ${timeoutMs}ms: ${firstLine(command).slice(0, 160)}`)
        // Rejecting without closing leaves the remote command and its sshd
        // session alive; repeated timeouts eventually exhaust MaxSessions.
        closeChannel()
        if (!channel) {
          // The channel never opened: the pooled transport is wedged, so drop
          // it and let the next call reconnect instead of failing the same way.
          try { client.destroy() } catch { /* ignore */ }
        }
        finish(Object.assign(new Error(`远程命令超时（${Math.round(timeoutMs / 1000)}s）`), { code: 'remote-connection-timeout' }))
      }, timeoutMs)
      const openChannel = () => {
        if (settled) return
        try {
          client.exec(command, (error, stream) => {
            if (error) {
              // PERF-08: 通道打开失败（sshd MaxSessions 打满）时命令没执行过，
              // 等一个调度回合让位后重试一次，而不是把设备标成离线。
              if (!busyRetried && isChannelBusyError(error)) {
                busyRetried = true
                this.log('warn', `[ssh] ${host?.id || ''} 通道繁忙，${CHANNEL_BUSY_RETRY_MS}ms 后重试一次：${firstLine(command).slice(0, 80)}`)
                retryTimer = setTimeout(openChannel, CHANNEL_BUSY_RETRY_MS)
                return
              }
              finish(normalizeSshError(error, host))
              return
            }
            if (settled) {
              // The timeout fired before the channel opened: close it immediately.
              try { stream.close() } catch { /* ignore */ }
              return
            }
            channel = stream
            const append = (text, chunk, decoder, used, cap) => {
              if (used >= cap) return { text, used }
              const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              const room = cap - used
              const slice = buffer.length > room ? buffer.subarray(0, room) : buffer
              return { text: text + decoder.write(slice), used: used + slice.length }
            }
            stream.on('data', (chunk) => {
              const next = append(stdout, chunk, stdoutDecoder, stdoutBytes, MAX_OUTPUT_BYTES)
              stdout = next.text
              stdoutBytes = next.used
            })
            stream.stderr.on('data', (chunk) => {
              const next = append(stderr, chunk, stderrDecoder, stderrBytes, MAX_OUTPUT_BYTES)
              stderr = next.text
              stderrBytes = next.used
            })
            stream.on('exit', (code) => {
              stream.__exitCode = code
            })
            stream.on('close', (code) => {
              if (settled) return
              const exitCode = stream.__exitCode ?? code
              // No exit status means the channel ended with the transport, not
              // with the command: a dropped SSH connection used to resolve here
              // with empty stdout, so callers acted on a truncated `test -d` or
              // probe as if it had succeeded.
              if (exitCode == null) {
                finish(Object.assign(new Error(`SSH 连接在命令结束前断开（${firstLine(command).slice(0, 80)}）`), {
                  code: 'remote-connection-closed'
                }))
                return
              }
              finish(null, exitCode)
            })
            stream.on('error', (streamError) => {
              closeChannel()
              finish(streamError)
            })
          })
        } catch (error) {
          finish(normalizeSshError(error, host))
        }
      }
      openChannel()
    })
  }

  /**
   * Exec with incremental stdout/stderr delivery over one SSH channel.
   * The returned handle keeps the channel open until the remote command exits
   * or `close()` is called. Used by the session bridge's `tail -f` transport.
   */
  async execStream(host, command, options = {}) {
    const connectTimeoutMs = Number(options.connectTimeoutMs) || 30000
    const client = await this.client(host, { timeoutMs: connectTimeoutMs, attempts: options.attempts })
    let channel = null
    let settled = false
    const stderr = []
    const openTimeoutMs = Number(options.openTimeoutMs) || 20000
    const done = new Promise((resolvePromise, rejectPromise) => {
      const finish = (error, code) => {
        if (settled) return
        settled = true
        clearTimeout(openTimer)
        if (error) rejectPromise(error)
        else resolvePromise({ code: code ?? 0, stderr: Buffer.concat(stderr).toString('utf8') })
      }
      const openTimer = setTimeout(() => {
        if (channel) return
        this.log('warn', `[ssh] channel open timeout after ${openTimeoutMs}ms: ${firstLine(command).slice(0, 160)}`)
        // A channel that never opens means the pooled connection is wedged;
        // dropping it forces the next call to reconnect.
        try { client.destroy() } catch { /* ignore */ }
        finish(Object.assign(new Error(`SSH 通道打开超时（${Math.round(openTimeoutMs / 1000)}s）`), { code: 'remote-connection-timeout' }))
      }, openTimeoutMs)
      try {
        client.exec(command, (error, stream) => {
          if (error) {
            finish(normalizeSshError(error, host))
            return
          }
          channel = stream
          clearTimeout(openTimer)
          stream.on('data', (chunk) => {
            options.onStdout?.(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          })
          stream.stderr.on('data', (chunk) => {
            if (stderr.length < 64) stderr.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
            options.onStderr?.(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          })
          stream.on('exit', (code) => { stream.__exitCode = code })
          stream.on('close', (code) => finish(null, stream.__exitCode ?? code ?? 0))
          stream.on('error', (streamError) => finish(streamError))
        })
      } catch (error) {
        finish(normalizeSshError(error, host))
      }
    })
    const abort = () => {
      try { channel?.close() } catch { /* ignore */ }
    }
    options.signal?.addEventListener('abort', abort, { once: true })
    return {
      done,
      close() {
        options.signal?.removeEventListener('abort', abort)
        abort()
      }
    }
  }

  /** Exec and throw on a non-zero exit, with the remote stderr in the message. */
  async run(host, command, options = {}) {
    const result = await this.exec(host, command, options)
    if (result.code !== 0) {
      const detail = (result.stderr || result.stdout || '').trim()
      throw new Error(`远程命令失败（exit ${result.code}）${detail ? `: ${detail.slice(0, 800)}` : ''}`)
    }
    return result
  }

  async upload(host, localPath, remotePath, options = {}) {
    const openTimeoutMs = Number(options.openTimeoutMs) || 20000
    // Reset on every chunk: a slow but moving transfer must not be killed,
    // while a stalled SFTP channel has to fail instead of hanging the job.
    const idleTimeoutMs = Number(options.idleTimeoutMs) || 120000
    return await new Promise((resolvePromise, reject) => {
      let lease = null
      let source = null
      let sink = null
      let settled = false
      const settle = (error) => {
        if (settled) return
        settled = true
        clearTimeout(openTimer)
        clearTimeout(idleTimer)
        try { source?.destroy() } catch { /* ignore */ }
        if (error) {
          try { sink?.destroy() } catch { /* ignore */ }
          // 共享通道不能 end()：release 只减引用；连接坏了才销毁 client，
          // 连接池的 close 钩子会连带丢弃这条共享 SFTP 通道。
          lease?.release()
          // A stalled transfer leaves the transport unusable; drop it so the
          // next call reconnects instead of hanging on the same socket. Local
          // read errors (ENOENT and friends) keep their original shape.
          if (isTransientTransportError(error)) {
            try { lease?.client?.destroy() } catch { /* ignore */ }
          }
          reject(error)
        } else {
          lease?.release()
          resolvePromise()
        }
      }
      const timeoutError = () => Object.assign(
        new Error(`SFTP 上传超时（${Math.round(idleTimeoutMs / 1000)}s 无进展）`),
        { code: 'remote-connection-timeout' }
      )
      const openTimer = setTimeout(() => {
        settle(Object.assign(new Error('SFTP 通道打开超时'), { code: 'remote-connection-timeout' }))
      }, openTimeoutMs)
      let idleTimer = setTimeout(() => settle(timeoutError()), idleTimeoutMs)
      const touch = () => {
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => settle(timeoutError()), idleTimeoutMs)
      }
      // PERF-02：复用连接池里这台设备的共享 SFTP 通道；PERF-01：写流按窗口
      // 流水线发 WRITE，不再一块一个 RTT。
      acquireSftp(this, host, { idleMs: SFTP_IDLE_TIMEOUT_MS }).then((handle) => {
        lease = handle
        if (settled) {
          lease.release()
          return
        }
        clearTimeout(openTimer)
        touch()
        source = createReadStream(localPath)
        // 真实 ssh2 走进流水线写流；只有极简 fake 通道退回 createWriteStream。
        sink = createSftpWriteStream(lease.sftp, remotePath, { mode: 0o600 })
          || lease.sftp.createWriteStream(remotePath, { mode: 0o600 })
        let transferred = 0
        source.on('data', (chunk) => {
          transferred += chunk.length
          touch()
          options.onProgress?.(transferred)
        })
        sink.on('close', () => settle(null))
        sink.on('error', (uploadError) => settle(uploadError))
        source.on('error', (uploadError) => settle(uploadError))
        source.pipe(sink)
      }, (error) => settle(normalizeSshError(error, host)))
    })
  }

  /** Write small config files without an OS-specific SFTP path translation. */
  async writeFile(host, remotePath, content, mode = 0o600, options = {}) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8')
    const attempts = options.retry === false ? 1 : 2
    let lastError = null
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        await this.writeFileOnce(host, remotePath, buffer, mode, options)
        return
      } catch (error) {
        lastError = normalizeSshError(error, host)
        if (attempt === attempts - 1 || !isTransientTransportError(lastError)) throw lastError
        this.log('warn', `[ssh] SFTP 写入失败，重建连接后重试：${remotePath}（${lastError.code || firstLine(errorText(lastError))}）`)
      }
    }
    throw lastError
  }

  async writeFileOnce(host, remotePath, buffer, mode, options) {
    const client = await this.client(host, { timeoutMs: Number(options.connectTimeoutMs) || 30000, attempts: options.attempts })
    // Opening the SFTP subsystem is one round-trip. On the reported device a
    // single round-trip measures 1–6s (relayed link), so the budget has to be
    // generous: 30s still bounds a dead transport without failing a slow but
    // healthy host, which is what the old 30s whole-write deadline did.
    const openTimeoutMs = Number(options.openTimeoutMs) || 30000
    const writeTimeoutMs = Number(options.timeoutMs) || 60000
    return await new Promise((resolvePromise, reject) => {
      let sftp = null
      let settled = false
      let timer = null
      const finish = (error, { drop = false } = {}) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try { sftp?.end() } catch { /* ignore */ }
        if (error) {
          // A timed-out request on this connection means the transport is
          // dead or black-holed (sshd never replied). Leaving it in the pool
          // would make every later call — including the session start that
          // triggered this write — hang the same way.
          if (drop) {
            try { client.destroy() } catch { /* ignore */ }
          }
          reject(error)
        } else {
          resolvePromise()
        }
      }
      const arm = (ms, message) => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          finish(Object.assign(new Error(message), { code: 'remote-connection-timeout' }), { drop: true })
        }, ms)
      }
      arm(openTimeoutMs, `SFTP 通道打开超时（${Math.round(openTimeoutMs / 1000)}s）: ${remotePath}`)
      try {
        client.sftp((error, handle) => {
          if (error) {
            finish(normalizeSshError(error, host))
            return
          }
          sftp = handle
          arm(writeTimeoutMs, `SFTP 写入超时（${Math.round(writeTimeoutMs / 1000)}s）: ${remotePath}`)
          sftp.open(remotePath, 'w', (openError, fileHandle) => {
            if (openError) {
              finish(openError)
              return
            }
            sftp.write(fileHandle, buffer, 0, buffer.length, 0, (writeError) => {
              sftp.close(fileHandle, () => {
                sftp.chmod(remotePath, mode, (chmodError) => {
                  finish(writeError || chmodError || null)
                })
              })
            })
          })
        })
      } catch (error) {
        finish(normalizeSshError(error, host))
      }
    })
  }

  /**
   * Cheap reachability/latency probe used by the "test connection" button.
   *
   * 0.6.0 (W3a): a probe closes the device's pooled connections, and a jump
   * device is a device — so probing it also closes every line that rides on it.
   * That is the right trade (a jump proven dead must not linger in the pool),
   * but it has to be announced: the log names them before it happens and
   * `cascadeClosed` tells the caller how many went with it.
   */
  async probe(host) {
    const key = host.id || `${host.username}@${host.host}:${host.port || 22}`
    // Read before the probe: `closeHost` below removes exactly these entries.
    const dependents = this.dependentsOf(key)
    if (dependents.length > 0) {
      this.log('warn', `[ssh] 测试连接「${key}」会断开 ${dependents.length} 条经它跳转的连接：${dependents.map((row) => row.key).join('、')}`)
    }
    try {
      const started = Date.now()
      const result = await this.exec(host, 'printf ok', { timeoutMs: 20000 })
      const latencyMs = Date.now() - started
      const uname = await this.exec(host, 'uname -s; uname -m; printf "home="; printf %s "$HOME"; printf "\\n"; printf "nodePath="; command -v node || true; printf "node="; node -v 2>/dev/null || true', { timeoutMs: 20000 })
      const lines = uname.stdout.trim().split(/\r?\n/u)
      // The verifier already wrote (or matched) this host's key; hand the
      // fingerprint back so the wizard can show what it trusted.
      const keyEntry = this.knownHosts?.[`${host.host}:${host.port || 22}`] || null
      return {
        ok: result.stdout.trim() === 'ok',
        latencyMs,
        platform: lines[0] || '',
        arch: lines[1] || '',
        home: (lines.find((line) => line.startsWith('home=')) || '').slice(5),
        nodePath: (lines.find((line) => line.startsWith('nodePath=')) || '').slice(9),
        node: (lines.find((line) => line.startsWith('node=')) || '').slice(5),
        fingerprint: keyEntry?.fingerprint || '',
        firstSeen: keyEntry?.firstSeen || '',
        // How many other devices' lines this probe disconnected (0 for a
        // device nobody jumps through).
        cascadeClosed: dependents.length
      }
    } catch (error) {
      // The caller shows the failure; the cascade count goes with it so a
      // "connection failed" toast can also say that other lines were dropped.
      if (error && typeof error === 'object') error.cascadeClosed = dependents.length
      throw error
    } finally {
      // A test connection must not keep a pooled client alive after the probe.
      this.closeHost(key)
    }
  }

  /**
   * Drop every pooled connection of one device: the key itself (devices
   * without routes) and all of its `<hostId>#<routeId>` line connections.
   *
   * 0.6.0 (W3a): a jump device also owns every connection built on its
   * channels. Keeping those would hand out a tunnel whose hop is gone — the
   * next exec would be written into a dead channel and never come back — so
   * closing a jump closes its dependents too (design §3.5).
   */
  closeHost(hostId) {
    const id = String(hostId ?? '')
    if (!id) return
    const hostsKey = (key) => key === id || key.startsWith(`${id}#`)
    // A snapshot: closing entries mutates the map.
    for (const [key, entry] of [...this.entries]) {
      const own = hostsKey(key)
      const ridesOnIt = Array.isArray(entry.viaKeys) && entry.viaKeys.some(hostsKey)
      if (!own && !ridesOnIt) continue
      this.entries.delete(key)
      this.closeEntry(entry, key)
    }
    // Every pooled connection of this device is closed, so no copy survives.
    this.forgetSecret(id)
  }

  /**
   * 0.6.0 (W3a): pooled connections that ride on this device's channels.
   *
   * `viaKeys` holds the whole ancestry (not just the direct jump), so closing
   * A in `A -> B -> target` finds the target line as well. Routes/probes use
   * this to say what a close is about to take down.
   */
  dependentsOf(hostId) {
    const id = String(hostId ?? '')
    if (!id) return []
    const hostsKey = (key) => key === id || key.startsWith(`${id}#`)
    const rows = []
    for (const [key, entry] of this.entries) {
      if (hostsKey(key)) continue
      if (Array.isArray(entry.viaKeys) && entry.viaKeys.some(hostsKey)) rows.push({ key, entry })
    }
    return rows
  }

  /**
   * Open one TCP stream through the pooled connection (`direct-tcpip`).
   * This is what lets the desktop open a remote dsh Web UI without a second
   * ssh binary: the caller binds a local port and pipes into this stream.
   */
  async forwardOut(host, dstPort, dstHost = '127.0.0.1', options = {}) {
    const client = await this.client(host, { timeoutMs: Number(options.connectTimeoutMs) || 30000 })
    // A non-zero originator port is friendlier to strict servers than 0.
    const srcPort = 40000 + Math.floor(Math.random() * 20000)
    return await new Promise((resolve, reject) => {
      client.forwardOut('127.0.0.1', srcPort, dstHost, Number(dstPort), (error, stream) => {
        if (error) {
          reject(Object.assign(new Error(`远程端口 ${dstHost}:${dstPort} 无法转发: ${error.message || error}`), {
            code: error.code || 'remote-forward-failed'
          }))
          return
        }
        resolve(stream)
      })
    })
  }

  // -------------------------------------------------------------------------
  // Interactive terminal
  // -------------------------------------------------------------------------

  /**
   * Open an interactive shell on `host`, already sitting in `cwd` where the
   * remote shell can express it: POSIX uses `exec` + PTY with `cd … && exec
   * "$SHELL" -l`; Windows opens a normal shell channel and writes the `cd`
   * command into it (cmd default, Set-Location when the device names
   * PowerShell).
   *
   * Returns `{ stream, where, setWindow(cols, rows), close() }`. The caller
   * owns the stream. Every failure rejects with code `terminal-offline` so the
   * UI can render the catalog hint.
   */
  async shellPty(host, { cwd = '', cols = 80, rows = 24, term = 'xterm-256color' } = {}) {
    const geometry = {
      cols: Math.max(1, Math.min(500, Number(cols) || 80)),
      rows: Math.max(1, Math.min(300, Number(rows) || 24))
    }
    const terminalTerm = String(term || 'xterm-256color')
    const where = `${host.username}@${host.host}:${host.port || 22}`
    try {
      const client = await this.client(host)
      if (await this.remoteIsWindows(host, client)) {
        // Build the `cd` line before opening the shell: an invalid cwd must
        // reject without leaving a half-open PTY behind (SEC-02).
        const command = windowsCdCommand(cwd, host)
        const stream = await new Promise((resolvePromise, reject) => {
          try {
            client.shell({ rows: geometry.rows, cols: geometry.cols, term: terminalTerm }, (error, value) => {
              if (error) reject(error)
              else resolvePromise(value)
            })
          } catch (error) {
            reject(error)
          }
        })
        this.armTerminalStream(stream)
        const handle = this.terminalHandle(stream, { where, ...geometry })
        if (command) stream.write(`${command}\r\n`)
        return handle
      }
      const command = `${posixCdCommand(cwd)} && exec "\${SHELL:-/bin/sh}" -l`
      const stream = await new Promise((resolvePromise, reject) => {
        try {
          client.exec(command, { pty: { rows: geometry.rows, cols: geometry.cols, term: terminalTerm } }, (error, value) => {
            if (error) reject(error)
            else resolvePromise(value)
          })
        } catch (error) {
          reject(error)
        }
      })
      this.armTerminalStream(stream)
      return this.terminalHandle(stream, { where, ...geometry })
    } catch (error) {
      throw this.terminalError(where, error)
    }
  }

  /** The terminal handle contract: raw stream, resize and close helpers. */
  terminalHandle(stream, { where, cols, rows }) {
    return {
      stream,
      where,
      setWindow(nextCols = cols, nextRows = rows) {
        const width = Math.max(1, Math.min(500, Number(nextCols) || cols))
        const height = Math.max(1, Math.min(300, Number(nextRows) || rows))
        try {
          // ssh2 order: rows, cols, height, width.
          stream.setWindow?.(height, width, 0, 0)
        } catch {
          // A resize on a closed channel is not worth failing the UI over.
        }
      },
      close() {
        try {
          stream.close?.()
        } catch {
          // ignore
        }
      }
    }
  }

  /** A consumer may attach its handlers one tick later; never crash on error. */
  armTerminalStream(stream) {
    if (!stream || typeof stream.on !== 'function') return
    stream.on('error', () => {})
    stream.stderr?.on?.('error', () => {})
  }

  terminalError(where, error) {
    if (error?.code === 'terminal-offline') return error
    return Object.assign(new Error(`终端连接失败（${where}）：${firstLine(errorText(error))}`), {
      code: 'terminal-offline',
      cause: error
    })
  }

  /**
   * Windows or POSIX? The saved record may know (`host.os`/`host.info.os`);
   * otherwise ask the remote once and remember it for this process.
   */
  async remoteIsWindows(host, client) {
    const declared = String(host.os || host.info?.os || host.platform || '').trim().toLowerCase()
    if (declared) return /windows|win32|win64|mingw|msys|cygwin/u.test(declared) && !/linux|darwin|bsd/u.test(declared)
    const cacheKey = host.id || `${host.username}@${host.host}:${host.port || 22}`
    if (this.osByName.has(cacheKey)) return this.osByName.get(cacheKey)
    try {
      const output = await this.channelExec(client, 'uname -s || echo Windows', 15000)
      const text = String(output || '').trim().toLowerCase()
      const windows = /windows|mingw|msys|cygwin/u.test(text) && !/linux|darwin|bsd/u.test(text)
      this.osByName.set(cacheKey, windows)
      return windows
    } catch {
      // Can't tell: assume POSIX. A wrong guess only costs the `cd`.
      this.osByName.set(cacheKey, false)
      return false
    }
  }

  /** Run one short command on an existing client; resolves with stdout. */
  channelExec(client, command, timeoutMs = 15000) {
    return new Promise((resolvePromise, reject) => {
      let settled = false
      let stream = null
      const finish = (error, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) reject(error)
        else resolvePromise(value)
      }
      const timer = setTimeout(() => {
        try {
          stream?.close()
        } catch {
          // ignore
        }
        finish(new Error('remote command timed out'))
      }, timeoutMs)
      try {
        client.exec(command, (error, channel) => {
          if (error) {
            finish(error)
            return
          }
          stream = channel
          let output = ''
          channel.on('data', (chunk) => {
            output += String(chunk)
          })
          channel.stderr?.on?.('data', () => {})
          channel.on('error', (channelError) => finish(channelError))
          channel.on('close', () => finish(null, output))
        })
      } catch (error) {
        finish(error)
      }
    })
  }

  // -------------------------------------------------------------------------
  // Remote port forwarding (`ssh -R`)
  // -------------------------------------------------------------------------

  /**
   * Bind `bindHost:bindPort` on the remote host and hand every incoming TCP
   * connection to `options.onConnection(channel, info)` — the caller proxies it
   * to the local service. Without a handler incoming connections are rejected,
   * so the server side sees a refusal instead of a stuck session.
   *
   * Returns `{ port, address, close() }`; `port` is the port the server
   * allocated when `bindPort` was 0. Rejections carry `code:
   * 'forward-remote-denied'`.
   */
  async forwardIn(host, bindHost = '127.0.0.1', bindPort = 0, options = {}) {
    const address = String(bindHost || '127.0.0.1')
    const requested = Math.max(0, Math.min(65535, Number(bindPort) || 0))
    const denied = (error) => Object.assign(
      new Error(`远端拒绝监听 ${address}:${requested || '自动端口'}：${firstLine(errorText(error)).slice(0, 200)}`),
      { code: 'forward-remote-denied', cause: error }
    )
    let client
    try {
      client = await this.client(host, { timeoutMs: Number(options.connectTimeoutMs) || 30000 })
    } catch (error) {
      throw denied(error)
    }
    const port = await new Promise((resolvePromise, reject) => {
      try {
        client.forwardIn(address, requested, (error, realPort) => {
          if (error) reject(denied(error))
          else resolvePromise(Number(realPort) || requested)
        })
      } catch (error) {
        reject(denied(error))
      }
    })
    const entry = {
      address,
      requested,
      port,
      onConnection: typeof options.onConnection === 'function' ? options.onConnection : null
    }
    const registry = this.forwardRegistry(client)
    registry.entries.set(this.forwardKey(entry), entry)
    return {
      port,
      address,
      close: () => this.closeForwardIn(client, registry, entry)
    }
  }

  forwardKey(entry) {
    return `${entry.address}:${entry.port}`
  }

  /**
   * One dispatcher per SSH connection keeps multiple -R registrations from
   * stealing each other's incoming channels.
   */
  forwardRegistry(client) {
    const cached = this.forwardRegistries.get(client)
    if (cached) return cached
    const registry = { client, entries: new Map(), listener: null }
    registry.listener = (info, accept, reject) => this.dispatchIncomingForward(registry, info, accept, reject)
    try {
      client.on('tcp connection', registry.listener)
    } catch {
      // A dead transport will fail forwardIn itself.
    }
    this.forwardRegistries.set(client, registry)
    return registry
  }

  dispatchIncomingForward(registry, info, accept, reject) {
    const destPort = Number(info?.destPort) || 0
    const destIP = String(info?.destIP || '')
    let matched = null
    let exact = false
    for (const entry of registry.entries.values()) {
      if (Number(entry.port) !== destPort) continue
      const addressMatch = !destIP || !entry.address || entry.address === destIP || entry.address === '0.0.0.0' || entry.address === '::'
      if (!matched || (addressMatch && !exact)) {
        matched = entry
        exact = addressMatch
      }
    }
    if (!matched || !matched.onConnection) {
      if (matched) this.log('warn', `[ssh] incoming forward on ${matched.address}:${matched.port} has no handler`)
      try { reject?.() } catch { /* ignore */ }
      return
    }
    let channel
    try {
      channel = accept()
    } catch {
      try { reject?.() } catch { /* ignore */ }
      return
    }
    try {
      const result = matched.onConnection(channel, info)
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          this.log('warn', `[ssh] incoming forward handler failed: ${errorText(error)}`)
          try { channel.close() } catch { /* ignore */ }
        })
      }
    } catch (error) {
      this.log('warn', `[ssh] incoming forward handler failed: ${errorText(error)}`)
      try { channel.close() } catch { /* ignore */ }
    }
  }

  /** Unbind one -R port; resolves true when the server acknowledged. */
  async closeForwardIn(client, registry, entry) {
    registry.entries.delete(this.forwardKey(entry))
    if (registry.entries.size === 0) {
      try { client.removeListener('tcp connection', registry.listener) } catch { /* ignore */ }
      this.forwardRegistries.delete(client)
    }
    return await new Promise((resolvePromise) => {
      let settled = false
      const finish = (value) => {
        if (settled) return
        settled = true
        resolvePromise(value)
      }
      // Never let a dead transport hang a close forever.
      const timer = setTimeout(() => finish(false), 10000)
      if (typeof timer.unref === 'function') timer.unref()
      try {
        client.unforwardIn(entry.address, entry.requested || entry.port, (error) => {
          clearTimeout(timer)
          if (error) this.log('warn', `[ssh] unforwardIn ${entry.address}:${entry.port} failed: ${errorText(error)}`)
          finish(!error)
        })
      } catch (error) {
        clearTimeout(timer)
        this.log('warn', `[ssh] unforwardIn ${entry.address}:${entry.port} failed: ${errorText(error)}`)
        finish(false)
      }
    })
  }

  /** The fingerprint this app learned for a host, if it ever connected. */
  hostKeyFor(host) {
    return this.knownHosts?.[`${host.host}:${host.port || 22}`] || null
  }

  /**
   * The most recent fingerprint this address presented while a host-key check
   * refused it (0.6.0 B-27): `{expected, presented, algorithm, at}` or null.
   * Read-only evidence for the known-hosts dialog; looking at it trusts
   * nothing, drops nothing and writes nothing.
   *
   * The address is the primary lookup; `host.id` finds evidence recorded for a
   * device whose line address differs from the device record. `algorithm` is
   * empty because ssh2 reports the presented key type only with the `handshake`
   * event, which a refusal never reaches.
   */
  hostKeyMismatch(host) {
    const key = `${host?.host ?? ''}:${Number(host?.port) || 22}`
    let evidence = this.hostKeyEvidence.get(key)
    const id = String(host?.id ?? '').trim()
    if (!evidence && id) {
      for (const row of this.hostKeyEvidence.values()) {
        if (row.deviceId === id) {
          evidence = row
          break
        }
      }
    }
    if (!evidence) return null
    // A copy: callers must not be able to edit the pending evidence.
    return {
      expected: evidence.expected,
      presented: evidence.presented,
      algorithm: evidence.algorithm,
      at: evidence.at
    }
  }

  /**
   * Every pending refusal, newest first (0.6.0 B-27). Each row adds `hostKey`,
   * `host`, `port` and `deviceId` to the `hostKeyMismatch()` shape so the
   * known-hosts dialog can list them without guessing the address.
   */
  hostKeyMismatches() {
    return [...this.hostKeyEvidence.values()]
      .map((evidence) => ({
        hostKey: `${evidence.host}:${evidence.port}`,
        host: evidence.host,
        port: evidence.port,
        deviceId: evidence.deviceId,
        expected: evidence.expected,
        presented: evidence.presented,
        algorithm: evidence.algorithm,
        at: evidence.at
      }))
      .sort((left, right) => String(right.at).localeCompare(String(left.at)))
  }

  /**
   * Forget one host key so the next connection trusts whatever the host
   * presents. Only used after the user confirms the change explicitly.
   */
  async forgetHostKey(host) {
    const key = `${host.host}:${host.port || 22}`
    if (!this.knownHosts) await this.loadKnownHosts()
    if (!this.knownHosts[key]) return false
    delete this.knownHosts[key]
    // The key the host presented while it was refused was evidence for the
    // record that just went away; the next connection learns its key afresh.
    this.clearHostKeyMismatch(host)
    this.closeHost(host.id)
    await this.persistKnownHosts()
    this.log('warn', `host key for ${key} forgotten on user request; the next connection will trust it again`)
    return true
  }

  dispose() {
    this.disposed = true
    for (const entry of this.entries.values()) {
      try {
        entry.client.end()
      } catch {
        // ignore
      }
      // 0.6.0 (W3a): a jump channel is a socket of its own; ending the target
      // client does not necessarily close the stream behind it.
      destroyQuietly(entry.sock)
    }
    this.entries.clear()
    // 连接全都闭上了，它们名下的共享 SFTP 通道也必须一起收尾（0.6.0 W1）。
    closeAllSftpSessions()
    // Nothing can be reconnected from this pool, so the pending evidence of a
    // refused key goes with it.
    this.hostKeyEvidence.clear()
    // ST-08 throttle bookkeeping is per-process memory only.
    this.knownHostsSavedSeen.clear()
    this.knownHostsSavedAt = 0
    // The pool owns no live connection any more; hand back every copy.
    this.forgetAllSecrets()
  }
}
