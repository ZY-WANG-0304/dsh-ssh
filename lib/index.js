// Host half of @looooong/dsh-ssh. It owns the SSH pool, the remote dsh runtime
// lifecycle, the local status cache, the native workspace projection, and the
// JSON API used by the client half.

import { mkdir, writeFile } from 'node:fs/promises'
import { AsyncLocalStorage } from 'node:async_hooks'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { RemoteStore } from './store.js'
import { SSHPool } from './ssh.js'
import { TargetPool } from './targets.js'
import { RemoteManager } from './remote.js'
import { JobManager } from './jobs.js'
import { TerminalManager } from './terminal.js'
import { ForwarderPool } from './forwards.js'
import { EditorManager } from './editor.js'
import { TransferManager } from './transfer.js'
import { createRoutes, registerTransports } from './routes.js'
import { reconcileNativeWorkspaces, clearLocalPathCache } from './native.js'
import { SessionBridge } from './bridge.js'
import { createVisibilityPoll } from './bridge/runtime-poll.js'
import { readBody, sendJson } from './routes/support.js'
import { REDACTED_PATH, clampPollInterval, errorText, redactText } from './util.js'

const name = '@looooong/dsh-ssh'
const inject = []

// ---------------------------------------------------------------------------
// 0.6.0 SEC-08：插件唯一的日志出口。
//
// Every line this plugin writes to the console goes through one sink. The
// `log` function is created before the store exists, so its redaction context
// starts as this run's DSH home and is swapped for the store as soon as the
// store is constructed; every module that receives the injected `log` (SSH
// pool, remote manager, native projection, credential store) is then covered
// without touching each call site.
//
// The mask is the same `redactText` used by user-visible surfaces, so remote
// paths, host names, version numbers and error codes survive. A quoted local
// file path loses its directory but keeps a plain file-name tail
// (`[local path] (file: state.json)`): the console is not one of the S.8
// user-visible surfaces, and the file name is the part that makes an fs error
// diagnosable while the directory is the part that names this machine.
// ---------------------------------------------------------------------------

/** A quoted absolute path, either separator; `//` is a URL, not a local path. */
const QUOTED_LOCAL_PATH = /(['"`])((?:[A-Za-z]:[\\/]|\/(?!\/))[^'"`\r\n]*)\1/gu
/** Only plain file names with an extension are kept; a directory name can be a user name. */
const SAFE_FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\.[A-Za-z0-9]{1,8}$/u

function baseNameOf(path) {
  const parts = String(path).split(/[\\/]+/u).filter(Boolean)
  return parts[parts.length - 1] || ''
}

/** The local file names a masked line may keep for diagnosis (at most three). */
function keptFileNames(raw, masked) {
  const names = []
  if (!masked.includes(REDACTED_PATH)) return names
  for (const match of raw.matchAll(QUOTED_LOCAL_PATH)) {
    const title = baseNameOf(match[2])
    if (!SAFE_FILE_NAME.test(title)) continue
    if (masked.includes(title)) continue
    if (!names.includes(title)) names.push(title)
    if (names.length >= 3) break
  }
  return names
}

/**
 * Mask one log message. Exported so the SEC-08 gate can unit-test the boundary
 * without booting the plugin. Never throws: a log line must not take the
 * process down with it.
 */
export function redactLogLine(message, context) {
  const raw = String(message ?? '')
  if (!raw) return raw
  let masked
  try {
    masked = redactText(raw, context)
  } catch {
    return raw
  }
  const keep = keptFileNames(raw, masked)
  return keep.length ? `${masked} (file: ${keep.join(', ')})` : masked
}

/**
 * Build the anchored "this text already carries our prefix" matcher.
 *
 * W7A H-3: the sink adds `[ssh-remote] `, but dozens of call sites also wrote it
 * into the message, so the console showed `[ssh-remote] [ssh-remote] …`. Instead
 * of deleting 52 literals we canonicalise a message that already starts with a
 * prefix. Leading indentation, case (`[SSH-Remote]`) and repeated prefixes all
 * collapse to exactly one prefix. The token must be followed by whitespace or the
 * end of the line, so a bracketless custom prefix such as `LOG` does not match
 * `LOGIN failed`. Returns `null` for an empty prefix (nothing to dedupe).
 */
function leadingPrefixMatcher(prefix) {
  if (!prefix) return null
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`^[ \\t]*${escaped}(?:\\s+|$)`, 'iu')
}

/** Strip every leading copy of the sink prefix (the sink re-adds exactly one). */
function stripLeadingPrefixes(text, matcher) {
  if (!matcher) return text
  let body = text
  for (;;) {
    const match = matcher.exec(body)
    if (!match) return body
    body = body.slice(match[0].length)
  }
}

/**
 * Build the plugin's console sink: `[ssh-remote]` prefix, redaction, and the
 * console method picked by level. `context` returns the current redaction
 * context (a store once loaded); `out` is injectable for tests. A call may pass
 * `{ raw: true }` for the single line whose literal value is itself a test
 * contract (see the startup line below).
 *
 * W7A H-3: a message that already starts with the configured prefix (after
 * redaction) keeps exactly one prefix instead of getting a second one. Both this
 * sink and the split `createCoreLog` implement the same rule; the parity contract
 * is pinned by `test/0.6.0-w7a-log-prefix.test.mjs`.
 */
export function createPluginLog({ context = () => null, out = console, prefix = '[ssh-remote]' } = {}) {
  const prefixText = String(prefix)
  const matcher = leadingPrefixMatcher(prefixText)
  return (level, message, options = {}) => {
    const text = options?.raw === true ? String(message ?? '') : redactLogLine(message, context())
    const line = `${prefixText} ${stripLeadingPrefixes(text, matcher)}`
    if (level === 'error' && typeof out.error === 'function') out.error(line)
    else if (level === 'warn' && typeof out.warn === 'function') out.warn(line)
    else if (typeof out.log === 'function') out.log(line)
  }
}

// 0.6.0 Wave 2 (PERF-05)：后台探测一轮只做一次握手，并且给连接一个短预算。
// 收窄只作用于「后台 poll 的 async context 里发出的 exec/run」：用户动作不在这个
// context 里，测试连接/创建/终端等路径保留传输层完整的 5 次重试。唯一例外是
// `/hosts/warm`：它走 `manager.probeConnection`，而探测本身按设备用 connProbes
// 去重 —— 同一设备已有后台探测在飞时，预热会 await 那条 promise，于是也共享
// 后台的 attempts:1 + 10 s 预算（行为如此，非本段收窄失效）。其它用户动作不走
// 这条去重，不受影响。
const BACKGROUND_CONNECT_TIMEOUT_MS = 10000
// 0.6.0 Wave 2 (offline-probe-storm / host-status-no-backoff)：按设备跳过轮询
// 的上限（约 60 s）与“连续多少轮没有变化才开始放慢”。
const BACKGROUND_PROBE_MAX_DELAY_MS = 60000
const PROBE_IDLE_ROUNDS = 2

function resolveDshHome() {
  const fromEnv = process.env.DSH_HOME?.trim()
  if (fromEnv) return fromEnv
  return join(homedir(), '.dsh')
}

function apply(ctx) {
  const dshHome = resolveDshHome()
  // SEC-08: until the store is loaded the only local layout this run knows is
  // the DSH home; from `logContext = store` on, the store root, anchor paths
  // and every workspace's nativePath join the redaction plan automatically.
  let logContext = { paths: [dshHome] }
  const log = createPluginLog({ context: () => logContext })
  // SEC-08 的唯一豁免：`scripts/sandbox.mjs` 的 boot 阶段（:826-833）把这一行
  // 当作「import 时读到的是沙箱 DSH_HOME」的直接证据，要求字面量完整出现；
  // 脱敏后沙箱门禁无法自证隔离。其它所有日志（含 state 加载失败）都走脱敏。
  log('info', `starting (dsh home: ${dshHome})`, { raw: true })

  // 0.6.0 Wave 2 (PERF-05)：后台探测的“降级重试/短连接预算”作用域。状态探针在
  // lib/remote/status.js 里自己拼 pool.exec 的 options（不在本文件写作用域），
  // 所以不靠调用参数传递，而是把“这是后台探测”放进 async context：同一轮 poll
  // 里所有 exec 自动带上 attempts:1 + 短 connectTimeoutMs，而并发的用户动作在
  // 自己的 context 里，仍保留完整重试。
  const backgroundProbe = new AsyncLocalStorage()

  // 0.6.0 ST-01：lazy 模式启动时不读凭据，第一次真正连接该设备时由
  // SSHPool.hydrateSecret（下面注入）调 store.ensureSecrets 补读一次。
  const store = new RemoteStore({ dshHome, log, secretsMode: 'lazy' })
  // SEC-08: from here on every injected `log` line is also masked for the
  // store root and the anchor/native paths it holds.
  logContext = store
  const ready = store.load()
  ready
    .then(() => log('info', `loaded ${store.hosts.length} host(s), ${store.workspaces.length} workspace(s)`))
    .catch((error) => log('error', `store load failed: ${errorText(error)}`))

  // The pool mutates host.routes[*] health counters in place (lastOkAt,
  // lastErrorAt, failCount) and host.activeRouteId on every connect attempt.
  // Persisting each event would rewrite state.json several times per probe, so
  // changed host ids are coalesced into one patch per window. Only the fields
  // the pool owns are written; everything else in the host record is untouched.
  const routePersist = { ids: new Set(), timer: null }
  let disposed = false
  const ownedTimers = new Set()
  const scheduleOwned = (fn, delay) => {
    const timer = setTimeout(() => {
      ownedTimers.delete(timer)
      if (disposed) return
      fn()
    }, delay)
    ownedTimers.add(timer)
    if (typeof timer.unref === 'function') timer.unref()
    return timer
  }
  const cancelOwnedTimers = () => {
    for (const timer of ownedTimers) clearTimeout(timer)
    ownedTimers.clear()
  }
  const flushRoutePersist = async () => {
    if (routePersist.timer) {
      clearTimeout(routePersist.timer)
      routePersist.timer = null
    }
    const ids = [...routePersist.ids]
    routePersist.ids.clear()
    if (!ids.length) return
    try {
      await ready
    } catch {
      return // state load failed: never write over the file we could not read
    }
    for (const id of ids) {
      const host = store.host(id)
      if (!host) continue
      try {
        await store.patchHost(id, {
          activeRouteId: String(host.activeRouteId || ''),
          routes: Array.isArray(host.routes) ? host.routes.map((row) => ({ ...row })) : []
        })
      } catch (error) {
        log('warn', `[ssh] route persist failed for ${id}: ${errorText(error)}`)
      }
    }
  }
  const onRouteChanged = (host) => {
    if (!host?.id || disposed) return
    routePersist.ids.add(String(host.id))
    if (routePersist.timer) return
    // The flush runs detached on a timer, and only its `await ready` is inside a
    // try: a throw from `store.host()` would otherwise become an unhandled
    // rejection and exit the whole DSH process.
    routePersist.timer = scheduleOwned(() => {
      routePersist.timer = null
      void flushRoutePersist().catch((error) => log('warn', `[ssh] route persist failed: ${errorText(error)}`))
    }, 750)
  }

  const knownHostsPath = join(store.root, 'known_hosts.json')
  const sshPool = new SSHPool({
    knownHostsPath,
    secrets: store.secretStore,
    log,
    onRouteChanged,
    // 0.6.0 (B-02): the one door from the store into the transport. A line that
    // names `route.via` resolves its jump device here, at connect time, so a
    // deleted or non-SSH jump is `proxy-jump-missing` instead of a silent hang.
    resolveDevice: (id) => store.host(id),
    // 0.6.0 ST-01：连接前按需补读该设备的凭据（lazy 模式的安全前提）。
    // store 内部有进程级缓存，同一设备并发/重复连接只读一次凭据库。
    hydrateSecret: (host) => store.ensureSecrets(host),
    saveKnownHosts: async (value) => {
      await mkdir(dirname(knownHostsPath), { recursive: true })
      await writeFile(knownHostsPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    }
  })
  const pool = new TargetPool({ sshPool, log })
  // 0.6.0 Wave 2 (PERF-05)：只给 RemoteManager 一个“后台探测感知”的池视图。
  // 后台 poll 用 backgroundProbe.run() 包住整轮探测；在这段 async context 里
  // pool.exec/run 会把连接预算收窄到 attempts:1 + 10 s。并发的用户动作不在该
  // context 里，仍用传输层默认的 5 次重试/30 s。其它调用方拿到的是原始 pool。
  const backgroundPool = new Proxy(pool, {
    get(target, property) {
      if (property === 'exec' || property === 'run') {
        const original = target[property]
        return (host, command, options = {}) => {
          if (!backgroundProbe.getStore()) return original.call(target, host, command, options)
          const narrowed = {
            ...options,
            attempts: 1,
            connectTimeoutMs: Math.min(
              Number(options.connectTimeoutMs) || BACKGROUND_CONNECT_TIMEOUT_MS,
              BACKGROUND_CONNECT_TIMEOUT_MS
            )
          }
          return original.call(target, host, command, narrowed)
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
  const manager = new RemoteManager({ dshHome, pool: backgroundPool, store, log })
  // 0.6.0 Wave 2 (offline-probe-storm / host-status-no-backoff)：按设备的内存
  // 探测节奏。`fails` 是连续失败次数，`skip` 是接下来要跳过的轮询轮数，
  // `unchanged` 是连续“状态摘要没变化”的轮数。只放内存、不写 store、不改
  // schema；设备探测成功一次就清零失败计数，用户动作直接删掉这台设备的节奏行。
  const probePacing = new Map()
  const probePacingFor = (host) => {
    const id = String(host?.id || '')
    let pacing = probePacing.get(id)
    if (!pacing) {
      pacing = { fails: 0, skip: 0, unchanged: 0, digest: '' }
      probePacing.set(id, pacing)
    }
    return pacing
  }
  const clearProbePacing = (host) => {
    const id = String(host?.id || '')
    if (id) probePacing.delete(id)
  }
  // 用户动作（routes 调 manager.probeConnection / manager.statusMany）必须保持
  // 传输层完整的重连重试，并且立刻恢复到正常轮询节奏。后台 poll 自己调用时带
  // `background: true`，因此不会触发这里的清零。
  // 注意：清零只恢复「下一次探测的节奏」，不改变已经在飞的探测。`/hosts/warm`
  // 与后台 poll 共用 manager.probeConnection 的 connProbes 按设备去重：若同一
  // 设备的后台探测还在飞，预热会 await 同一个 promise，也就共享了后台的
  // attempts:1 + 10 s 预算（F4，行为保持，只把语义写在注释里）。
  const userProbeConnection = manager.probeConnection.bind(manager)
  manager.probeConnection = async (host, options = {}) => {
    if (!options.background) clearProbePacing(host)
    return await userProbeConnection(host, options)
  }
  const userStatusMany = manager.statusMany.bind(manager)
  manager.statusMany = async (host, workspaces, options = {}) => {
    if (!options.background) clearProbePacing(host)
    return await userStatusMany(host, workspaces, options)
  }
  const jobs = new JobManager({ log })
  const bridge = new SessionBridge({ pool, store, manager, log, ctx })
  // 0.5.0 services: interactive PTY sessions (D), port forwards (F) and the
  // local-editor sync loop (E.3). They live above the transport facade, so the
  // terminal/forwards layers keep talking to the SSHPool primitives the spec
  // names while the editor gets both the facade and the raw pool.
  const terminal = new TerminalManager({ pool: sshPool, store, log })
  const forwards = new ForwarderPool({ store, pool: sshPool, log })
  const editor = new EditorManager({ store, targets: pool, ssh: sshPool, log })
  // 0.6.0 (B-01/B-04): the transfer queue. It rides the same two seams the editor
  // already uses — SFTP through `sshPool`, the shell-side atomic move through
  // `pool` — and keeps its own FIFO queue, so a 2 GB upload never queues behind
  // an npm install or a service restart.
  const transfer = new TransferManager({ ssh: sshPool, targets: pool, log })

  // Spec F.5: deleting a device releases its running port forwards (the rules
  // go away with the record, the tunnels are owned by this process) and closes
  // its terminal sessions. The delete route lives in a core-owned module and is
  // deliberately frozen, so the hook is attached to the store method every
  // delete path (`hosts/delete`, ssh-config sync removal) already goes through.
  const removeHostRecord = store.removeHost.bind(store)
  store.removeHost = async (id, options) => {
    const host = store.host(String(id || ''))
    const sessionIds = []
    if (host) {
      try {
        for (const row of terminal.list(host.id) || []) sessionIds.push(row.id)
      } catch {
        // a device whose terminals cannot be listed has none to close
      }
    }
    const result = await removeHostRecord(id, options)
    if (host) {
      for (const sessionId of sessionIds) {
        try {
          terminal.close(sessionId)
        } catch {
          // the session may already be reaped; deletion must not fail for it
        }
      }
      forwards.stopAll(host).catch((error) => log('warn', `[forward] stopAll after device delete failed: ${errorText(error)}`))
    }
    return result
  }

  // If a bridged chat ever falls back to the stock local compaction (closed
  // runtime, no remote history), that summarize call must use a route this
  // machine can reach; local chats keep their own model. `/compact` itself is
  // shadowed per bridged agent on attach, so nothing is needed here for it.
  // The llm service can mount after this plugin, so retry once the profile has
  // composed.
  const installRouting = (label) => {
    let ready = true
    try {
      if (!bridge.installLlmRouting()) {
        ready = false
        log('warn', `llm service not ready for compaction routing (${label})`)
      }
    } catch (error) {
      ready = false
      log('warn', `compaction routing failed (${label}): ${errorText(error)}`)
    }
    return ready
  }
  installRouting('apply')
  const routingTimer = scheduleOwned(() => installRouting('deferred'), 5000)

  // The projection also re-attaches anchor sessions the registry dropped from a
  // row. Persistence listings can still be warming up right after startup, so
  // repeat the pass a couple of times instead of trusting the first one.
  const syncNative = async (label) => {
    if (disposed) return
    try {
      const result = await reconcileNativeWorkspaces({ ctx, store, log })
      if (result.available) {
        log('info', `native projection (${label}): ${result.rows.length} workspace row(s), ${result.attached || 0} session(s) re-attached`)
      }
    } catch (error) {
      log('warn', `native projection failed (${label}): ${errorText(error)}`)
    }
  }

  // Installed bundles drift silently: the desktop profile gains a plugin while
  // the remote profile keeps the old set, and nothing fails until the remote
  // misses a route the client calls. `pluginSync` decides what a start does —
  // `off`, `check` (default: report the drift in the log) or `apply` (install it
  // too). The panel drives the same code through /ssh-remote/plugins/sync.
  const syncPlugins = async (label) => {
    if (disposed) return
    const mode = String(store.settings.pluginSync || 'check')
    if (mode === 'off') return
    try {
      const result = await manager.syncAllPlugins({ onLog: log, dryRun: mode !== 'apply' })
      if (!result.available) {
        log('warn', `plugin sync (${label}): local profile unreadable (${result.error || 'unknown'})`)
        return
      }
      const drifted = result.rows.filter((row) => row.changed || row.error)
      for (const row of drifted) {
        const detail = row.error || row.summary || ''
        log(mode === 'apply' && row.applied ? 'info' : 'warn', `plugin sync (${label}): ${row.name || row.workspaceId} ${detail}`.trim())
      }
      if (!drifted.length) log('info', `plugin sync (${label}): ${result.rows.length} workspace(s) in sync`)
    } catch (error) {
      log('warn', `plugin sync failed (${label}): ${errorText(error)}`)
    }
  }

  void ready.then(async () => {
    if (disposed) return
    await syncNative('startup')
    if (disposed) return
    // Let the remote service settle first: an install is slow and must never
    // delay the first projection pass.
    // syncPlugins reads `store.settings` before its try block, so a detached
    // reject here would exit the process instead of just skipping the sync.
    const pluginTimer = scheduleOwned(() => {
      void syncPlugins('startup').catch((error) => log('warn', `plugin sync failed (startup): ${errorText(error)}`))
    }, 15000)
    for (const delay of [8000, 30000]) {
      scheduleOwned(() => {
        void syncNative(`+${delay}ms`).catch((error) => log('warn', `native projection failed (+${delay}ms): ${errorText(error)}`))
      }, delay)
    }
    try {
      const agents = ctx.get?.('agents')
      for (const agent of agents?.list?.() || []) {
        if (disposed) return
        void bridge.handleAgentCreated({ agent }).catch((error) => log('warn', `bridge attach failed: ${errorText(error)}`))
      }
    } catch (error) {
      log('warn', `bridge attach scan failed: ${errorText(error)}`)
    }
  }).catch((error) => log('warn', `startup projection skipped: ${errorText(error)}`))

  const disposeAgentCreated = (() => {
    try {
      return ctx.on('agent/created', (payload) => {
        void bridge.handleAgentCreated(payload).catch((error) => log('warn', `bridge attach failed: ${errorText(error)}`))
      })
    } catch (error) {
      log('warn', `agent/created listener unavailable: ${errorText(error)}`)
      return () => {}
    }
  })()

  const routes = createRoutes({ ctx, store, pool, manager, jobs, bridge, terminal, forwards, editor, transfer, log, ready })
  let visibilityPoller = null
  // V: the browser reports whether any SSH surface is mounted and visible. The
  // host only polls on that evidence, so a closed/hidden panel costs zero SSH
  // round trips instead of one probe per device every few seconds.
  routes.push({
    kind: 'exact',
    path: '/ssh-remote/runtime/visibility',
    methods: ['POST'],
    handler: async (req, res) => {
      let body = {}
      try {
        body = await readBody(req)
      } catch (error) {
        log('warn', `visibility report rejected: ${errorText(error)}`)
      }
      const mounted = body?.mounted !== false
      const visible = body?.visible !== false
      // 0.6.0 Wave 2 (visibility-single-slot)：把窗口 id 透传给 poller，多窗口
      // 的 mounted/visible 才会按窗口合并而不是“最后一个覆盖”。旧客户端不带
      // clientId，poller 用一个固定 legacy 槽兜底，行为与 0.5.0 相同。
      const result = visibilityPoller?.setVisibility({ mounted, visible, clientId: body?.clientId }) ||
        { running: false, mounted, visible }
      sendJson(res, 200, { ok: true, ...result })
    }
  })
  const disposeRoutes = registerTransports(ctx, routes, log)

  let polling = false
  let loadWarned = false
  let startupReset = false
  // 后台探测节奏参数：每轮基础间隔就是 settings.pollIntervalMs（clamp 到
  // 2–60 s）；跳过的轮数折算成“最多约 60 s 再探测”，不引入新的设置项。
  const pollBaseDelay = () => clampPollInterval(store.settings?.pollIntervalMs, 5000)
  const maxSkippedRounds = () => Math.max(0, Math.ceil(BACKGROUND_PROBE_MAX_DELAY_MS / pollBaseDelay()) - 1)
  // 状态摘要只装“会改变用户看到的状态”的字段：设备连接态 + 每个工作区的
  // state/httpStatus。uptime、rss 这种每轮都在变的数字故意不进摘要，否则设备
  // 永远不会被判成“没变化”。
  const probeDigest = (host, list) => [
    String(host.connState || ''),
    ...list.map((workspace) => `${workspace.id}:${workspace.lastStatus?.state || ''}:${workspace.lastStatus?.httpStatus || ''}`)
  ].join('|')
  const noteProbeResult = (host, list, connected) => {
    const pacing = probePacingFor(host)
    const cap = maxSkippedRounds()
    if (!connected) {
      pacing.fails += 1
      pacing.unchanged = 0
      pacing.digest = ''
      // 连续失败 1/2/3/4… → 跳过 1/2/4/8… 轮，封顶约 60 s。
      pacing.skip = Math.min(2 ** Math.min(pacing.fails - 1, 8), cap)
      return
    }
    pacing.fails = 0
    const digest = probeDigest(host, list)
    if (digest === pacing.digest) {
      pacing.unchanged += 1
    } else {
      pacing.unchanged = 0
      pacing.digest = digest
    }
    // 连续 PROBE_IDLE_ROUNDS 轮没变化后放慢：跳过 1/3/7… 轮（间隔 ×2、×4、
    // ×8…），上限约 60 s；任何一次状态变化立即回到每轮探测。
    pacing.skip = pacing.unchanged >= PROBE_IDLE_ROUNDS
      ? Math.min(2 ** Math.min(pacing.unchanged - 1, 8) - 1, cap)
      : 0
  }
  const poll = async () => {
    if (polling || disposed) return
    polling = true
    try {
      await ready
      if (!startupReset) {
        startupReset = true
        // After a plugin/app restart the persisted reachability is stale: show
        // 连接中 until this cycle actually probes each device.
        for (const host of store.hosts) {
          if (host.disconnectedAt || host.serviceState === 'stopped') continue
          host.connState = 'connecting'
          host.connCheckedAt = ''
        }
      }
      // A long turn only makes its own workspace slow to probe; other devices
      // should keep refreshing. Devices are probed on every cycle even when
      // they have no projects, so the sidebar shows 已连接 / 无连接 live.
      const hosts = store.hosts.filter((host) => !host.disconnectedAt && host.serviceState !== 'stopped')
      // 删除/停用设备的节奏行要回收，否则这张 Map 随运行时间无限增长。
      const activeIds = new Set(hosts.map((host) => String(host.id || '')))
      for (const id of [...probePacing.keys()]) {
        if (!activeIds.has(id)) probePacing.delete(id)
      }
      // Group by device: one tagged exec reports every project on that device,
      // which is cheaper than opening one shell channel per project.
      const byHost = new Map()
      for (const workspace of store.workspaces) {
        if (bridge.busyWorkspace?.(workspace.id)) continue
        const list = byHost.get(workspace.hostId) || []
        list.push(workspace)
        byHost.set(workspace.hostId, list)
      }
      const tasks = hosts.map((host) => async () => {
        const pacing = probePacingFor(host)
        if (pacing.skip > 0) {
          // 冷却/静置期：这一轮完全不建立 SSH 连接。skip 递减保证冷却结束后
          // 下一轮一定会探测。
          pacing.skip -= 1
          return
        }
        const list = byHost.get(host.id) || []
        const wasConnected = host.connState === 'connected'
        const settleStage = () => {
          // T: after a previously connected probe fails, "unreachable" is a
          // reconnecting transport, not a device the user disconnected.
          if (wasConnected && host.connState === 'unreachable') host.connState = 'reconnecting'
        }
        try {
          // 这一整轮探测算“后台”：连接预算收窄到单次握手 + 短超时（见
          // backgroundProbe / backgroundPool）；并发的用户动作不受影响。
          await backgroundProbe.run(true, () => (
            list.length === 0
              ? manager.probeConnection(host, {
                background: true,
                attempts: 1,
                connectTimeoutMs: BACKGROUND_CONNECT_TIMEOUT_MS
              })
              // statusMany 自己拼 pool.exec 的参数（在 lib/remote/status.js），
              // 所以 attempts/超时由 backgroundProbe 这个 async context 注入。
              : manager.statusMany(host, list, { background: true, fresh: true, skipLog: true })
          ))
        } catch (error) {
          log('warn', `${list.length === 0 ? 'connection probe' : 'status probe'} failed for ${host.name}: ${errorText(error)}`)
        } finally {
          settleStage()
        }
        noteProbeResult(host, list, host.connState === 'connected')
      })
      if (tasks.length === 0) return
      let cursor = 0
      const worker = async () => {
        while (!disposed) {
          const task = tasks[cursor]
          cursor += 1
          if (!task) return
          await task()
        }
      }
      // Bound the fan-out: a large device list must not open one shell
      // channel per host at the same instant.
      const concurrency = Math.min(2, tasks.length)
      await Promise.all(Array.from({ length: concurrency }, () => worker()))
    } catch (error) {
      // A rejected `ready` means state.json could not be loaded safely. Do not
      // overwrite it; surface the cause once and keep the timer idle.
      if (!disposed && !loadWarned) {
        log('warn', `status poll paused: ${errorText(error)}`)
        loadWarned = true
      }
    } finally {
      polling = false
    }
  }

  visibilityPoller = createVisibilityPoll({
    poll,
    // Re-read the setting every cycle so a change takes effect without a
    // plugin restart; the same clamp is used by the settings route.
    delay: () => clampPollInterval(store.settings?.pollIntervalMs, 5000),
    hiddenPolling: () => store.settings?.pollWhenHidden === true,
    log
  })

  void ready.then(() => {
    if (!disposed) return visibilityPoller.start()
  }).catch(() => {
    // store load failure is already logged; do not start polling or writes.
  })

  ctx.effect(() => () => {
    if (disposed) return
    disposed = true
    cancelOwnedTimers()
    routePersist.timer = null
    visibilityPoller?.dispose()
    try {
      disposeAgentCreated()
    } catch {
      // ignore
    }
    try {
      disposeRoutes()
    } catch (error) {
      log('warn', `route disposal failed: ${errorText(error)}`)
    }
    const cleanup = async () => {
      try {
        await flushRoutePersist()
      } catch (error) {
        log('warn', `[ssh] route persist failed during disposal: ${errorText(error)}`)
      }
      // Channels held by the 0.5.0 services are closed before the transport they
      // ride on: PTY sessions first, then port forwards, then the editor sync.
      try {
        terminal.dispose()
      } catch (error) {
        log('warn', `terminal disposal failed: ${errorText(error)}`)
      }
      // 0.6.0 Wave 2 (STAB-02)：forwards/editor 的 dispose 是异步的，而且会
      // 通过 SSH 池发远程关闭（-R 释放、编辑器同步停止）。以前这里只挂
      // `.catch` 不等待，紧跟着的 pool.dispose() 先把连接销毁，于是清理变成
      // 事后失败、远端 warm 运行器只能等 5 分钟兜底。这里先等它们真正结束，
      // 再销毁传输层；单个服务失败只记日志，不阻断后续清理（每个链自带
      // .catch，既满足 fire-and-forget 门禁，也不会把拒绝漏给 process）。
      await Promise.allSettled([
        Promise.resolve().then(() => forwards.dispose()).catch((error) => {
          log('warn', `forward disposal failed: ${errorText(error)}`)
        }),
        Promise.resolve().then(() => editor.dispose()).catch((error) => {
          log('warn', `editor disposal failed: ${errorText(error)}`)
        })
      ])
      // Transfer tasks hold SFTP channels on the same pool: settle and abort them
      // before the transport goes away, so a half-written `.part` never outlives
      // the process that owns the queue.
      try {
        transfer.dispose()
      } catch (error) {
        log('warn', `transfer disposal failed: ${errorText(error)}`)
      }
      bridge.dispose()
      jobs.dispose()
      manager.dispose()
      pool.dispose()
      // 0.6.0 ST-01/ST-03：把防抖中的 state.json 写入落盘（dispose 自身不抛）。
      try {
        await store.dispose()
      } catch (error) {
        log('warn', `store disposal failed: ${errorText(error)}`)
      }
      // ST-02：realpath 缓存是进程内派生数据，插件卸载后没有理由留着。
      try {
        clearLocalPathCache()
      } catch {
        // ignore
      }
    }
    return cleanup()
  }, 'dsh-ssh-remote.dispose')
}

const plugin = { name, inject, apply }
export { name, inject, apply }
export default plugin
