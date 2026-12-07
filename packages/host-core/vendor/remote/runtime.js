// AUTO-GENERATED from lib/remote/runtime.js by scripts/vendor-packages.mjs - do not edit by hand.
// RemoteManager methods: remote runtime discovery and installation.
//
// Moved verbatim out of lib/remote.js (the bodies still use `this`) and assigned
// onto RemoteManager.prototype at the end of that module.

import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { errorText, firstLine, joinRemote, q, stripAnsi, tailLines } from '../util.js'
import { portableNodeVersion, resolveRuntimeTarget, versionAtLeast } from '../dsh-version.js'
import { DEFAULT_ASSET_INSTALL_MODE, INSTALL_TIMEOUT_MS, PROBE_INTERVAL_MS, assetInstallModeOf, directorySize, downloadToFile, formatMegabytes, runLocal, sleep } from './shared.js'

// A holder older than INSTALL_LOCK_STALE_MS only passes a best-effort cutoff;
// detached npm may outlive the foreground timeout, so age does not prove the
// old installer exited.
const INSTALL_LOCK_STALE_MS = 30 * 60 * 1000
const RUNTIME_CANDIDATE_LIMIT = 8
// PERF-12：`hostHome` 缓存上限。
const HOST_HOME_CACHE_MAX = 64

function lockError(code, message, reason) {
  const error = new Error(message)
  error.code = code
  if (reason) error.reason = reason
  return error
}

// The version becomes a directory name (`runtime/dsh-<version>`) that a force
// reinstall deletes, and the reinstall action (`POST /ssh-remote/hosts/action`
// with `op: 'reinstall'`) passes `body.version` through unvalidated. `joinRemote`
// happily resolves `..` segments, so the rule is checked here, once, and every
// consumer shares it.
//
// `prepareLocalDshBundle`'s pattern, carried over unchanged except for the end
// anchor: `$` also matches before a trailing newline, so `1.2.3\n` passed and
// would have put a line break into a path and a log. `\z`-style exact end is
// spelled `(?![\s\S])` because JavaScript has no end-of-input anchor. The grammar
// itself is not widened or redefined -- only the length of the match is pinned.
const DSH_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?(?![\s\S])/u

/** Throws `runtime-version-invalid` without repeating what was supplied: the
 * value may be an attacker's path, and echoing it would put that path in a log
 * the user then shares. A separate code from `runtime-install-failed`: this is
 * request input that never reached npm, so it must not show the npm-registry
 * hint. */
function assertDshVersion(version) {
  if (DSH_VERSION_PATTERN.test(String(version ?? ''))) return
  throw lockError('runtime-version-invalid', 'dsh 版本格式无效')
}

function lockFailureMessage(code, host) {
  const target = host?.name || host?.host || '远端主机'
  if (code === 'source-server-lock-recovery-required') return `无法确认 ${target} 的安装锁状态，请检查远端安装锁与保护目录`
  if (code === 'source-server-lock-release-failed') return `远端服务已安装，但 ${target} 的安装锁释放未确认`
  return `无法在 ${target} 上安全操作远端安装锁，请检查目录权限与磁盘空间`
}

export const runtimeMethods = {
  /**
   * PERF-12：`$HOME` 的缓存键不能只是 `host.id`。设备页允许改 host/port/
   * username，同 id 换了账号或地址后旧 home 会被一直返回（指向另一台机器的
   * 路径），而且缓存没有上限。键带上身份字段，命中面不变、串号不可能。
   */
  hostHomeKey(host) {
    const id = String(host?.id ?? '')
    const address = [host?.host, host?.port, host?.username].map((value) => String(value ?? '').trim()).join(':')
    return `${id}|${address}`
  },

  /** 设备被编辑/删除后由路由调用，避免下一次解析仍拿旧 home。 */
  invalidateHostHome(hostId) {
    const id = String(hostId ?? '')
    let dropped = 0
    for (const key of [...this.homeCache.keys()]) {
      if (key === id || key.startsWith(`${id}|`)) {
        this.homeCache.delete(key)
        dropped += 1
      }
    }
    return dropped
  },

  async hostHome(host) {
    const key = this.hostHomeKey(host)
    if (this.homeCache.has(key)) return this.homeCache.get(key)
    const result = await this.pool.run(host, 'printf %s "$HOME"', { timeoutMs: 20000 })
    const home = result.stdout.trim()
    if (!home) throw new Error('无法解析远程 $HOME')
    // 有界缓存：设备很多时不让它无上限增长（键含地址，条目数约等于设备数）。
    if (this.homeCache.size >= HOST_HOME_CACHE_MAX) {
      const oldest = this.homeCache.keys().next().value
      if (oldest !== undefined) this.homeCache.delete(oldest)
    }
    this.homeCache.set(key, home)
    return home
  },

  async resolveRemotePath(host, input) {
    const raw = String(input || '').trim()
    if (!raw) throw new Error('远程工作区路径不能为空')
    const home = await this.hostHome(host)
    if (raw === '~') return home
    if (raw.startsWith('~/')) return joinRemote(home, raw.slice(2))
    if (raw.startsWith('/')) return joinRemote(raw)
    return joinRemote(home, raw)
  },

  /** The installer's version rule, exposed so a caller can refuse a bad version
   * before doing anything expensive or destructive — the reinstall action stops
   * services before installing, and `runtimeCheck` builds a remote path. Pure:
   * no local or remote filesystem call. */
  assertRuntimeVersion(version) {
    assertDshVersion(version)
  },

  async ensureRemoteDir(host, path, mode = 0o755) {
    await this.pool.run(host, `mkdir -p ${q(path)} && chmod ${mode.toString(8)} ${q(path)}`, { timeoutMs: 20000 })
  },

  /** Resolve (and optionally install) the Node + dsh binary pair. */
  async ensureRuntime(host, options = {}) {
    const settings = this.store.settings
    // An empty settings.dshVersion means "the build this desktop runs"; the
    // bridge only works when both sides speak the same SDK dialect.
    const version = options.version || resolveRuntimeTarget(settings).version
    const key = `${host.id}@${version}${options.force ? `@force-${Date.now()}` : ''}`
    if (this.runtimePromises.has(key)) return this.runtimePromises.get(key)
    // The remote install lock is taken before force preflight or when a normal
    // install is needed, and released here so a throw cannot leave it behind.
    const lock = {}
    let promise
    const release = async () => {
      if (!lock.release) return
      try {
        await Promise.resolve().then(() => lock.release())
      } catch (cause) {
        const failure = cause?.code === 'source-server-lock-release-failed'
          ? cause
          : lockError('source-server-lock-release-failed', lockFailureMessage('source-server-lock-release-failed', host), cause?.message || String(cause))
        throw failure
      }
    }
    promise = this.ensureRuntimeInner(host, { ...options, version, settings, lock })
      .then(async (value) => {
        await release()
        return value
      }, async (primaryError) => {
        try {
          await release()
        } catch (releaseError) {
          const detail = {
            code: releaseError.code || 'source-server-lock-release-failed',
            message: errorText(releaseError)
          }
          try {
            primaryError.lockReleaseFailure = detail
          } catch {}
          try {
            this.log('warn', `install lock release failed on ${host.name || host.host}: ${detail.message}`)
          } catch {}
        }
        throw primaryError
      })
      .finally(() => {
        if (this.runtimePromises.get(key) === promise) this.runtimePromises.delete(key)
      })
    this.runtimePromises.set(key, promise)
    return promise
  },

  /** Serialize every lock mutation with one sibling guard. A stranded guard is
   * deliberately never reaped by age: another process may still be inside it.
   * SIGKILL or server loss can strand it; manual inspection/recovery is the
   * remaining option. Holder age is only a best-effort heuristic; detached npm
   * can outlive it. */
  async acquireInstallLock(host, runtimeRoot, version) {
    const lockDir = joinRemote(runtimeRoot, 'install.lock')
    const guardDir = joinRemote(runtimeRoot, 'install.lock.guard')
    const token = randomUUID()
    const staleSec = Math.round(INSTALL_LOCK_STALE_MS / 1000)
    const maxAgeSec = 365 * 24 * 60 * 60
    // Best-effort EXIT/signal cleanup begins after the mkdir-success flag; the
    // tiny mkdir/flag window and SIGKILL/server loss cannot be made recoverable.
    const script = [
      `lock=${q(lockDir)}`,
      `guard=${q(guardDir)}`,
      `root=${q(runtimeRoot)}`,
      `if ! mkdir -p ${q(runtimeRoot)} 2>/dev/null; then printf '@@LOCK-CREATE-ERROR@@\\n'; exit 0; fi`,
      'attempt=0',
      'vanished=0',
      // A failed mkdir proves the guard may have existed only a moment ago. If it is now
      // absent while the root is still a usable directory, the holder released it between
      // the two commands: that is a transferred guard, not a broken path, so retry at once
      // instead of reporting a false path failure. Do not use `-e` here: filesystems may
      // briefly report a just-removed directory as existing while `-d` already says no.
      // A non-directory guard path also retries only a bounded number of times below, then
      // fails closed. An absent/unwritable/unsearchable root is immediately a real path error.
      'until mkdir "$guard" 2>/dev/null; do',
      '  if [ ! -d "$guard" ]; then',
      '    if [ ! -d "$root" ] || [ ! -w "$root" ] || [ ! -x "$root" ]; then printf "@@GUARD-PATH-ERROR@@\\n"; exit 0; fi',
      '    vanished=$((vanished + 1))',
      '    if [ "$vanished" -ge 10 ]; then printf "@@GUARD-PATH-ERROR@@\\n"; exit 0; fi',
      '    continue',
      '  fi',
      '  attempt=$((attempt + 1))',
      '  if [ "$attempt" -ge 5 ]; then printf "@@GUARD-BUSY@@\\n"; exit 0; fi',
      '  sleep 1',
      'done',
      'guard_owned=1',
      'created=0',
      'completed=0',
      'cleanup_guard() {',
      '  trap - 0 1 2 15',
      '  if [ "$created" = 1 ] && [ "$completed" != 1 ]; then',
      '    if [ "$guard_owned" != 1 ]; then if mkdir "$guard" 2>/dev/null; then guard_owned=1; else return; fi; fi',
      '    cleanup_owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
      `    if [ "$cleanup_owner" = ${q(token)} ]; then rm -f "$lock/holder" "$lock/heartbeat"; fi`,
      '    rmdir "$lock" 2>/dev/null || true',
      '  fi',
      '  if [ "$guard_owned" = 1 ]; then rmdir "$guard" 2>/dev/null || true; fi',
      '}',
      'trap cleanup_guard 0',
      "trap 'exit 129' 1",
      "trap 'exit 130' 2",
      "trap 'exit 143' 15",
      'status=@@LOCK-MALFORMED@@',
      'if [ -d "$lock" ]; then',
      '  if [ ! -f "$lock/holder" ]; then',
      '    status=@@LOCK-MALFORMED@@',
      '  else',
      '    holder=$(cat "$lock/holder" 2>/dev/null || true)',
      '    started=$(sed -n "s/^started=//p" "$lock/holder" 2>/dev/null | head -1)',
      '    holder_version=$(sed -n "s/^version=//p" "$lock/holder" 2>/dev/null | head -1)',
      '    owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
      '    case $started in ""|*[!0-9]*) started=;; esac',
      '    if [ "${#started}" -gt 10 ]; then started=; fi',
      '    if [ -z "$started" ] || [ -z "$holder_version" ]; then',
      '      status=@@LOCK-MALFORMED@@',
      '    elif [ -z "$owner" ]; then',
      '      age=$(( $(date +%s) - started ))',
      `      if [ "$age" -lt 0 ]; then age=0; elif [ "$age" -gt ${maxAgeSec} ]; then age=${maxAgeSec}; fi`,
      '      status=@@LOCK-LEGACY@@',
      '    else',
      '      heartbeat=$(cat "$lock/heartbeat" 2>/dev/null || true)',
      '      case $heartbeat in ""|*[!0-9]*) heartbeat=;; esac',
      '      if [ "${#heartbeat}" -gt 10 ]; then heartbeat=; fi',
      '      if [ -z "$heartbeat" ]; then',
      '        status=@@LOCK-MALFORMED@@',
      '      else',
      '        age=$(( $(date +%s) - heartbeat ))',
      `        if [ "$age" -lt 0 ]; then age=0; elif [ "$age" -gt ${maxAgeSec} ]; then age=${maxAgeSec}; fi`,
      `        if [ "$age" -ge ${staleSec} ]; then`,
      '          check_owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
      '          check_heartbeat=$(cat "$lock/heartbeat" 2>/dev/null || true)',
      '          case $check_heartbeat in ""|*[!0-9]*) check_heartbeat=;; esac',
      '          if [ "${#check_heartbeat}" -gt 10 ]; then check_heartbeat=; fi',
      '          if [ "$check_owner" = "$owner" ] && [ "$check_heartbeat" = "$heartbeat" ]; then',
      '            if rm -rf "$lock"; then status=@@CREATE@@; else status=@@LOCK-REMOVE-ERROR@@; fi',
      '          else',
      '            status=@@LOCK-MALFORMED@@',
      '          fi',
      '        else',
      '          status=@@LOCK-HELD@@',
      '        fi',
      '      fi',
      '    fi',
      '  fi',
      'else',
      '  status=@@CREATE@@',
      'fi',
      'if [ "$status" = @@CREATE@@ ]; then',
      '  if mkdir "$lock" 2>/dev/null; then',
      '    created=1',
      `    if printf 'started=%s\\nversion=%s\\nowner=%s\\n' "$(date +%s)" ${q(version)} ${q(token)} > "$lock/holder" && printf '%s\\n' "$(date +%s)" > "$lock/heartbeat"; then`,
      '      status=@@ACQUIRED@@',
      '    else',
      '      cleanup_owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
      `      if [ "$cleanup_owner" = ${q(token)} ]; then rm -f "$lock/holder" "$lock/heartbeat"; fi`,
      '      rmdir "$lock" 2>/dev/null || true',
      '      status=@@LOCK-CREATE-ERROR@@',
      '    fi',
      '  else',
      '    status=@@LOCK-CREATE-ERROR@@',
      '  fi',
      'fi',
      'if ! rmdir "$guard" 2>/dev/null; then',
      '  if [ "$status" = @@ACQUIRED@@ ]; then',
      '    cleanup_owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
      `    if [ "$cleanup_owner" = ${q(token)} ]; then rm -rf "$lock"; fi`,
      '  fi',
      '  status=@@GUARD-RELEASE-ERROR@@',
      'else',
      '  guard_owned=0',
      'fi',
      'if [ "$status" = @@LOCK-HELD@@ ] || [ "$status" = @@LOCK-LEGACY@@ ] || [ "$status" = @@LOCK-MALFORMED@@ ]; then',
      '  printf "%s\\n" "$holder"',
      '  printf "age=%s\\n" "${age:-0}"',
      'fi',
      'completed=1',
      'printf "%s\\n" "$status"'
    ].join('\n')
    const warnCleanup = (message) => {
      try { this.log('warn', message) } catch {}
    }
    const cleanupOwnedLock = async () => {
      const cleanupScript = [
        `lock=${q(lockDir)}`,
        `guard=${q(guardDir)}`,
        'attempt=0',
        'until mkdir "$guard" 2>/dev/null; do',
        '  if [ ! -d "$guard" ]; then printf "@@CLEANUP-GUARD-ERROR@@\\n"; exit 0; fi',
        '  attempt=$((attempt + 1))',
        '  if [ "$attempt" -ge 5 ]; then printf "@@CLEANUP-GUARD-BUSY@@\\n"; exit 0; fi',
        '  sleep 1',
        'done',
        'guard_owned=1',
        'cleanup_guard() { trap - 0 1 2 15; if [ "$guard_owned" = 1 ]; then rmdir "$guard" 2>/dev/null || true; fi; }',
        'trap cleanup_guard 0',
        "trap 'exit 129' 1",
        "trap 'exit 130' 2",
        "trap 'exit 143' 15",
        'cleanup_owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
        `if [ "$cleanup_owner" = ${q(token)} ]; then if rm -rf "$lock"; then status=@@CLEANED@@; else status=@@CLEANUP-ERROR@@; fi; else status=@@NOT-OWNED@@; fi`,
        'if rmdir "$guard" 2>/dev/null; then guard_owned=0; else status=@@CLEANUP-GUARD-ERROR@@; fi',
        'printf "%s\\n" "$status"'
      ].join('\n')
      try {
        const cleanupResult = await this.pool.exec(host, cleanupScript, { timeoutMs: 12000 })
        if (!cleanupResult || typeof cleanupResult !== 'object' || Array.isArray(cleanupResult) || typeof cleanupResult.stdout !== 'string') {
          warnCleanup(`install lock cleanup returned an invalid response on ${host.name || host.host}`)
          return
        }
        const cleanupLines = cleanupResult.stdout.split(/\r?\n/u).filter(Boolean)
        const cleanupStatus = cleanupLines.at(-1)
        if (cleanupStatus !== '@@CLEANED@@' || (cleanupResult.code != null && Number(cleanupResult.code) !== 0)) {
          warnCleanup(`install lock cleanup did not confirm owner cleanup on ${host.name || host.host}: ${cleanupStatus || 'no status'}`)
        }
      } catch (cleanupError) {
        warnCleanup(`install lock cleanup failed on ${host.name || host.host}: ${errorText(cleanupError)}`)
      }
    }
    let response
    try {
      response = await this.pool.exec(host, script, { timeoutMs: 20000 })
    } catch (error) {
      await cleanupOwnedLock()
      throw error
    }
    const responseIsObject = response !== null && typeof response === 'object' && !Array.isArray(response)
    const text = responseIsObject && typeof response.stdout === 'string' ? response.stdout : ''
    const outputLines = text.split(/\r?\n/u)
    while (outputLines.length && outputLines[outputLines.length - 1] === '') outputLines.pop()
    const status = outputLines.pop() || ''
    const payload = outputLines.join('\n')
    const recognizedStatuses = new Set(['@@GUARD-BUSY@@', '@@GUARD-PATH-ERROR@@', '@@GUARD-RELEASE-ERROR@@', '@@LOCK-CREATE-ERROR@@', '@@LOCK-REMOVE-ERROR@@', '@@ACQUIRED@@', '@@LOCK-LEGACY@@', '@@LOCK-MALFORMED@@', '@@LOCK-HELD@@'])
    const invalidAcquireResponse = !responseIsObject
      || typeof response.stdout !== 'string'
      || !recognizedStatuses.has(status)
      || (status === '@@ACQUIRED@@' && outputLines.length !== 0)
      || (response.code != null && Number(response.code) !== 0)
    if (invalidAcquireResponse) {
      await cleanupOwnedLock()
      throw lockError('source-server-lock-operation-failed', lockFailureMessage('source-server-lock-operation-failed', host), '远端没有返回有效的安装锁状态')
    }
    const fields = Object.fromEntries(payload.split(/\r?\n/u).flatMap((line) => {
      const match = line.match(/^(started|version|owner|age)=(.*)$/u)
      return match ? [[match[1], match[2]]] : []
    }))
    const rawAge = Number(fields.age)
    const ageSec = Number.isFinite(rawAge) ? Math.max(0, Math.min(maxAgeSec, Math.floor(rawAge))) : 0
    const inProgress = () => {
      const error = lockError('source-server-update-in-progress', '远程设备正在更新远端服务', '这次连接没有发起。等更新完成后点击重试。')
      error.hostVersion = fields.version || ''
      error.ageSec = ageSec
      return error
    }
    const recoveryRequired = (reason) => {
      const error = lockError('source-server-lock-recovery-required', '远端安装锁状态无法确认，需要人工检查', reason)
      error.hostVersion = fields.version || ''
      error.ageSec = ageSec
      return error
    }
    const operationFailed = (reason) => lockError('source-server-lock-operation-failed', lockFailureMessage('source-server-lock-operation-failed', host), reason)
    if (status === '@@GUARD-BUSY@@') {
      throw recoveryRequired('保护目录持续繁忙，等待超时。请检查是否仍有远端安装进程；若没有，再人工检查保护目录。')
    }
    if (status === '@@GUARD-RELEASE-ERROR@@') throw recoveryRequired('安装锁保护目录无法释放；本次锁已尽力按 owner 清理。请先确认远端没有安装进程，再手动检查保护目录。')
    if (status === '@@GUARD-PATH-ERROR@@') throw operationFailed(`无法访问安装锁保护目录 ${guardDir}`)
    if (status === '@@LOCK-CREATE-ERROR@@') throw operationFailed(`无法在 ${runtimeRoot} 创建安装锁`)
    if (status === '@@LOCK-REMOVE-ERROR@@') throw operationFailed(`无法从 ${runtimeRoot} 移除过期安装锁`)
    if (status === '@@LOCK-LEGACY@@') {
      throw recoveryRequired(ageSec >= staleSec
        ? '旧版安装锁没有所有者标识，不能自动接管。请确认没有安装进程后手动检查并清理安装锁。'
        : '旧版远端安装锁没有 owner 心跳，不能确认仍在运行；请确认后人工检查。')
    }
    if (status === '@@LOCK-MALFORMED@@') {
      throw recoveryRequired('远端安装锁信息缺失或损坏，不能安全接管。请确认没有安装进程后手动检查安装锁。')
    }
    if (status === '@@LOCK-HELD@@') {
      const credibleLiveOwner = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(fields.owner || '')
        && Boolean(fields.version)
        && fields.age !== undefined
        && Number.isFinite(rawAge)
        && rawAge >= 0
        && rawAge < staleSec
      if (credibleLiveOwner) throw inProgress()
      throw recoveryRequired('远端报告锁仍在使用，但没有可信 owner 与新鲜心跳，不能安全判断。')
    }
    if (status === '@@ACQUIRED@@') {
      const entry = { version, startedAt: Date.now(), lockDir, token }
      this.installing.set(host.id, entry)
      this.log('info', `install lock acquired on ${host.name || host.host} for dsh ${version}`)
      let stopped = false
      let heartbeatInFlight = null
      const heartbeatScript = [
        `lock=${q(lockDir)}`,
        `guard=${q(guardDir)}`,
        'attempt=0',
        'until mkdir "$guard" 2>/dev/null; do',
        '  if [ ! -d "$guard" ]; then printf "@@HEARTBEAT-GUARD-ERROR@@\\n"; exit 0; fi',
        '  attempt=$((attempt + 1))',
        '  if [ "$attempt" -ge 5 ]; then printf "@@HEARTBEAT-GUARD-BUSY@@\\n"; exit 0; fi',
        '  sleep 1',
        'done',
        'guard_owned=1',
        'cleanup_guard() { trap - 0 1 2 15; if [ "$guard_owned" = 1 ]; then rmdir "$guard" 2>/dev/null || true; fi; }',
        'trap cleanup_guard 0',
        "trap 'exit 129' 1",
        "trap 'exit 130' 2",
        "trap 'exit 143' 15",
        'owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
        `if [ "$owner" != ${q(token)} ]; then status=@@HEARTBEAT-OWNER-MISMATCH@@; elif printf '%s\\n' "$(date +%s)" > "$lock/heartbeat"; then status=@@HEARTBEAT-OK@@; else status=@@HEARTBEAT-WRITE-ERROR@@; fi`,
        'if rmdir "$guard" 2>/dev/null; then guard_owned=0; else status=@@HEARTBEAT-GUARD-ERROR@@; fi',
        'printf "%s\\n" "$status"'
      ].join('\n')
      const heartbeatTimer = setInterval(() => {
        if (stopped || heartbeatInFlight) return
        heartbeatInFlight = this.pool.exec(host, heartbeatScript, { timeoutMs: 15000 })
          .then((heartbeatResult) => {
            const heartbeatLines = String(heartbeatResult.stdout || '').split(/\r?\n/u).filter(Boolean)
            const heartbeatStatus = heartbeatLines.at(-1)
            if (heartbeatStatus !== '@@HEARTBEAT-OK@@' || (heartbeatResult.code != null && Number(heartbeatResult.code) !== 0)) {
              this.log('warn', `install lock heartbeat refresh failed on ${host.name || host.host}: ${heartbeatStatus || 'no status'}${heartbeatResult.code ? ` (exit ${heartbeatResult.code})` : ''}`)
              if (heartbeatStatus === '@@HEARTBEAT-OWNER-MISMATCH@@') {
                stopped = true
                clearInterval(heartbeatTimer)
              }
            }
          })
          .catch((error) => {
            this.log('warn', `install lock heartbeat refresh failed on ${host.name || host.host}: ${errorText(error)}`)
          })
          .finally(() => { heartbeatInFlight = null })
      }, 60 * 1000)
      heartbeatTimer.unref?.()
      return {
        release: async () => {
          stopped = true
          clearInterval(heartbeatTimer)
          try {
            if (heartbeatInFlight) await heartbeatInFlight
            // A bounded wait handles an active contender, never an age-based
            // recovery. Even on timeout/error, never delete without this guard.
            const release = [
              `lock=${q(lockDir)}`,
              `guard=${q(guardDir)}`,
              'attempt=0',
              'until mkdir "$guard" 2>/dev/null; do',
              '  if [ ! -d "$guard" ]; then printf "@@GUARD-PATH-ERROR@@\\n"; exit 0; fi',
              '  attempt=$((attempt + 1))',
              '  if [ "$attempt" -ge 5 ]; then printf "@@GUARD-BUSY@@\\n"; exit 0; fi',
              '  sleep 1',
              'done',
              'guard_owned=1',
              'cleanup_guard() { trap - 0 1 2 15; if [ "$guard_owned" = 1 ]; then rmdir "$guard" 2>/dev/null || true; fi; }',
              'trap cleanup_guard 0',
              "trap 'exit 129' 1",
              "trap 'exit 130' 2",
              "trap 'exit 143' 15",
              'if [ -d "$lock" ]; then',
              '  owner=$(sed -n "s/^owner=//p" "$lock/holder" 2>/dev/null | head -1)',
              `  if [ "$owner" = ${q(token)} ]; then if rm -rf "$lock"; then status=@@RELEASED@@; else status=@@LOCK-REMOVE-ERROR@@; fi; else status=@@OWNER-MISMATCH@@; fi`,
              'else',
              '  status=@@OWNER-MISMATCH@@',
              'fi',
              'if rmdir "$guard" 2>/dev/null; then guard_owned=0; else status=@@GUARD-RELEASE-ERROR@@; fi',
              'printf "%s\\n" "$status"'
            ].join('\n')
            const result = await this.pool.exec(host, release, { timeoutMs: 15000 })
            const validResult = result !== null && typeof result === 'object' && !Array.isArray(result) && typeof result.stdout === 'string'
            const outputLines = validResult ? result.stdout.split(/\r?\n/u).filter(Boolean) : []
            if (!validResult || (result.code != null && Number(result.code) !== 0) || outputLines.at(-1) !== '@@RELEASED@@') {
              throw lockError('source-server-lock-release-failed', lockFailureMessage('source-server-lock-release-failed', host), '安装锁释放未完成：保护目录忙、owner 不匹配或远端未返回确认状态')
            }
          } catch (cause) {
            if (cause?.code === 'source-server-lock-release-failed') throw cause
            throw lockError('source-server-lock-release-failed', lockFailureMessage('source-server-lock-release-failed', host), errorText(cause))
          } finally {
            if (this.installing.get(host.id) === entry) this.installing.delete(host.id)
          }
        }
      }
    }

  },

  async ensureRuntimeInner(host, { version, settings, force = false, onLog = () => {}, lock = {} }) {
    // First statement on purpose: any remote command -- even the $HOME probe --
    // would mean the unvalidated version had already influenced work.
    assertDshVersion(version)
    const home = await this.hostHome(host)
    const root = joinRemote(home, '.dsh-remote')
    const runtimeRoot = joinRemote(root, 'runtime')
    const dshRoot = joinRemote(runtimeRoot, `dsh-${version}`)
    const dshBin = joinRemote(dshRoot, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
    const dshPkg = joinRemote(dshRoot, 'node_modules/@deepseek-ai/dsh/package.json')
    // Stage tags mirror ZCode's [source-server:*] log markers; the client's
    // wizard parses them to drive per-stage sub-messages.
    const tag = (stage, line) => onLog(`[ssh-remote:${stage}] ${line}`)
    const installMode = assetInstallModeOf(host)

    await this.ensureRemoteDir(host, runtimeRoot)

    // ZCode 重新安装远端服务: replace the program files with this computer's
    // version while leaving the remote home (projects, tasks, credentials)
    // untouched. Lock before Node preflight, which may prepare portable Node.
    if (force) {
      tag('install', `用本机版本重新安装 dsh ${version}（保留项目与任务）…`)
      lock.release = (await this.acquireInstallLock(host, runtimeRoot, version)).release
    }

    // 1. Node: reuse the host's Node when it satisfies this dsh build, otherwise
    // unpack a portable official build under the remote home.
    const target = resolveRuntimeTarget(settings)
    const nodeMinimum = target.nodeMinimum
    let nodeBin = ''
    let nodeDir = ''
    tag('preflight', '检查远程运行环境…')
    const nodeProbe = await this.pool.exec(host, 'command -v node 2>/dev/null; node -v 2>/dev/null || true; node -p process.platform 2>/dev/null || true', { timeoutMs: 20000 })
    const nodeLines = nodeProbe.stdout.trim().split(/\r?\n/u).filter(Boolean)
    const systemNode = nodeLines[0] || ''
    const systemVersion = nodeLines[1] || ''
    const systemPlatform = (nodeLines[2] || '').trim()
    // WSL exposes Windows executables through interop (/mnt/c/...). A Windows
    // node.exe cannot run a Linux dsh install, so treat it as missing.
    const usableSystemNode = systemNode
      && !systemNode.startsWith('/mnt/')
      && (systemPlatform === '' || systemPlatform === 'linux')
    if (usableSystemNode && versionAtLeast(systemVersion, nodeMinimum)) {
      nodeBin = systemNode
      nodeDir = dirname(systemNode)
      tag('verify', `使用远程 Node ${systemVersion} (${systemNode})`)
    } else {
      if (usableSystemNode) tag('verify', `远程 Node ${systemVersion || '未知'} 低于 dsh ${version} 的要求 (>=${nodeMinimum})，改用便携 Node`)
      nodeBin = await this.installPortableNode(host, { runtimeRoot, version: portableNodeVersion(settings), onLog, mode: installMode })
      nodeDir = dirname(nodeBin)
      const check = await this.pool.run(host, `${q(nodeBin)} -v`, { timeoutMs: 20000 })
      tag('verify', `便携 Node: ${check.stdout.trim()} (${nodeBin})`)
    }

    // Only replace the existing version after Node and environment validation
    // succeeds; keep the install lock held through deletion and replacement.
    if (force) await this.pool.exec(host, `rm -rf ${q(dshRoot)}`, { timeoutMs: 60000 })

    // 2. dsh: install the npm package once per version.
    const pkgCheck = await this.pool.exec(host, `if [ -f ${q(dshPkg)} ]; then grep -m1 '"version"' ${q(dshPkg)}; fi`, { timeoutMs: 20000 })
    // grep is only a cheap presence hint; the complete root manifest establishes
    // both package identity and exact version. Reuse also requires a nonempty
    // entrypoint that the already-selected compatible node can syntax-check.
    const hasPackageHint = pkgCheck.stdout.trim().length > 0
    const manifest = hasPackageHint ? await this.readInstalledPackageManifest(host, dshPkg) : null
    const reuseCheck = await this.verifyInstalledDsh(host, {
      manifest,
      manifestLoaded: true,
      pkgPath: dshPkg,
      binPath: dshBin,
      version,
      nodeBin
    })
    if (reuseCheck.valid) {
      tag('install', `dsh ${version} 已部署 (${dshRoot})`)
      return { nodeBin, nodeDir, dshBin, dshRoot, dshVersion: version, home, root }
    }

    tag('install', `安装 @deepseek-ai/dsh@${version} 到 ${dshRoot} …`)
    // Another desktop may be installing the same directory right now; report
    // that as source-server-update-in-progress instead of racing it.
    if (!lock.release) lock.release = (await this.acquireInstallLock(host, runtimeRoot, version)).release
    await this.ensureRemoteDir(host, dshRoot)
    const packageJson = JSON.stringify({ name: 'dsh-ssh-remote-runtime', private: true, version: '1.0.0' }, null, 2)
    const registry = settings.npmRegistry || 'https://registry.npmmirror.com'
    let localBundle = null
    let localBundleDir = null
    if (installMode === 'local-download-upload') {
      try {
        // npm's `--libc` matches the `libc` field of optional dependencies,
        // whose values are glibc/musl — not the `gnu` ABI suffix used in the
        // package names.
        const uname = await this.pool.exec(host, 'uname -s 2>/dev/null; uname -m 2>/dev/null; if ldd --version 2>&1 | grep -qi musl; then printf musl; elif command -v ldd >/dev/null 2>&1; then printf glibc; else printf unknown; fi', { timeoutMs: 15000 })
        const [systemName = '', machine = '', libcName = ''] = uname.stdout.trim().split(/\r?\n/u)
        const platform = /darwin/iu.test(systemName) ? 'darwin' : 'linux'
        const cpu = ({ x86_64: 'x64', amd64: 'x64', aarch64: 'arm64', arm64: 'arm64', armv7l: 'armv7l', ppc64le: 'ppc64le', s390x: 's390x' })[machine.trim()] || 'x64'
        const libc = platform === 'linux' && ['glibc', 'musl'].includes(libcName) ? libcName : ''
        localBundle = await this.prepareLocalDshBundle({ version, registry, onLog, platform, cpu, libc })
        localBundleDir = localBundle.dir
        const remoteTar = joinRemote(dshRoot, 'runtime.tgz')
        const size = (await stat(localBundle.tarPath)).size
        onLog(`[ssh-remote:upload] 上传 dsh 运行时（${formatMegabytes(size)}）`)
        let lastUpload = -1
        await this.pool.upload(host, localBundle.tarPath, remoteTar, {
          onProgress: (transferred) => {
            if (!size) return
            const pct = Math.floor((transferred / size) * 100)
            if (pct >= lastUpload + 10) {
              lastUpload = pct
              onLog(`[ssh-remote:upload] ${pct}%`)
            }
          }
        })
        onLog('[ssh-remote:extract] 解压 dsh 运行时 …')
        await this.pool.run(host, `cd ${q(dshRoot)} && tar -xzf ${q(remoteTar)} && rm -f ${q(remoteTar)}`, { timeoutMs: 10 * 60 * 1000 })
        onLog(`[ssh-remote:install] dsh ${version} 安装完成（本地上传）`)
      } catch (error) {
        // Keep the workspace usable when the local machine has no npm/tar:
        // the server-side path is the documented fallback, and the log says so.
        onLog(`[ssh-remote:verify] 本地准备失败，改用远端服务器下载：${firstLine(errorText(error))}`)
        localBundle = null
      } finally {
        if (localBundleDir) await rm(localBundleDir, { recursive: true, force: true }).catch(() => {})
      }
    }
    if (!localBundle) {
      await this.pool.writeFile(host, joinRemote(dshRoot, 'package.json'), `${packageJson}\n`, 0o600)
      const npm = await this.resolveNpm(host, nodeBin)
      const logPath = joinRemote(dshRoot, 'install.log')
      const exitPath = joinRemote(dshRoot, 'install.exit')
      const install = [
        `cd ${q(dshRoot)}`,
        `rm -f ${q(exitPath)}`,
        `(${q(npm)} install ${q(`@deepseek-ai/dsh@${version}`)} --registry=${q(registry)} --no-audit --no-fund --omit=dev --loglevel=notice > ${q(logPath)} 2>&1; echo $? > ${q(exitPath)})`,
        'echo started'
      ].join(' && ')
      // The installer owns a detached session; a lingering exec channel is not a
      // failure because the exit file below is the source of truth.
      await this.pool.exec(host, `setsid nohup sh -c ${q(install)} </dev/null >/dev/null 2>&1 & echo ok`, { timeoutMs: 15000 }).catch(() => {})
      const started = Date.now()
      let lastSize = 0
      while (Date.now() - started < INSTALL_TIMEOUT_MS) {
        await sleep(PROBE_INTERVAL_MS)
        const exit = await this.pool.exec(host, `cat ${q(exitPath)} 2>/dev/null || true`, { timeoutMs: 15000 })
        const log = await this.pool.exec(host, `tail -c +${lastSize + 1} ${q(logPath)} 2>/dev/null | tail -n 40 || true`, { timeoutMs: 15000 })
        if (log.stdout.trim()) {
          lastSize += Buffer.byteLength(log.stdout, 'utf8')
          // npm output is file-verification detail, not the install step itself;
          // tagging it `verify` keeps the wizard's install sub-message accurate.
          for (const line of stripAnsi(log.stdout).trim().split(/\r?\n/u).slice(-8)) tag('verify', line)
        }
        const code = exit.stdout.trim()
        if (code !== '') {
          if (code !== '0') {
            const tail = await this.pool.exec(host, `tail -n 40 ${q(logPath)} 2>/dev/null || true`, { timeoutMs: 15000 })
            throw new Error(`远程 dsh 安装失败（exit ${code}）: ${tailLines(stripAnsi(tail.stdout), 12)}`)
          }
          break
        }
        if (Date.now() - started > INSTALL_TIMEOUT_MS - 1000) throw new Error('远程 dsh 安装超时')
      }
    }
    const installedCheck = await this.verifyInstalledDsh(host, {
      pkgPath: dshPkg,
      binPath: dshBin,
      version,
      nodeBin
    })
    if (!installedCheck.valid) {
      const reason = {
        package: '安装后的 dsh 包名或版本不匹配',
        entrypoint: '安装后的 dsh 入口缺失或为空',
        node: '无法找到可用于校验 dsh 入口的 Node.js',
        syntax: '安装后的 dsh 入口语法校验失败'
      }[installedCheck.reason] || '安装后的 dsh 入口校验失败'
      throw new Error(`${reason}: ${dshBin}`)
    }
    tag('install', `dsh ${version} 安装完成`)
    return { nodeBin, nodeDir, dshBin, dshRoot, dshVersion: version, home, root }
  },

  // Install the dsh package on the local machine and pack node_modules for
  // upload. This is the "本机下载后上传" mode; dependency resolution happens
  // locally, so the remote host needs no registry access.
  async prepareLocalDshBundle({ version, registry, onLog, platform = 'linux', cpu = 'x64', libc = '' }) {
    assertDshVersion(version)
    const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-runtime-'))
    try {
      const packageJson = JSON.stringify({ name: 'dsh-ssh-remote-runtime', private: true, version: '1.0.0' }, null, 2)
      await writeFile(join(dir, 'package.json'), `${packageJson}\n`, 'utf8')
      const target = platform === 'linux' && libc ? `${platform}/${cpu}/${libc}` : `${platform}/${cpu}`
      onLog(`[ssh-remote:download] 本地安装 @deepseek-ai/dsh@${version}（目标 ${target}）…`)
      // npm on a pipe prints nothing until it finishes, and the dependency
      // download regularly takes minutes. Report the growing node_modules as
      // the download progress so the wizard's 正在下载安装包 keeps moving.
      let reportedMb = 0
      let lastActivity = Date.now()
      const startedAt = Date.now()
      const probe = setInterval(() => {
        void directorySize(join(dir, 'node_modules')).then((bytes) => {
          const mb = Math.floor(bytes / 1048576)
          if (mb >= reportedMb + 10) {
            reportedMb = mb
            lastActivity = Date.now()
            onLog(`[ssh-remote:download] 已获取 ${mb} MB …`)
            return
          }
          if (Date.now() - lastActivity >= 30000) {
            lastActivity = Date.now()
            onLog(`[ssh-remote:download] 仍在获取依赖… ${Math.round((Date.now() - startedAt) / 1000)}s`)
          }
        }).catch(() => {})
      }, 2500)
      try {
        // --os/--cpu pick platform-specific optional deps, but a native binding
        // such as node-addon-require-builtin-linux-x64-gnu is also constrained
        // by libc. Without --libc, npm on a Windows/macOS client silently
        // resolves only the base package and the remote dsh dies at startup
        // with "No usable native binding found". --libc needs npm >= 10.1.
        const npmArgs = [
          'install', `@deepseek-ai/dsh@${version}`,
          '--registry', registry,
          `--os=${platform}`, `--cpu=${cpu}`,
          // Cross-platform bundle: postinstall scripts run on the wrong platform
          // (e.g. koffi/CMake). Platform-specific optional packages are already
          // selected by --os/--cpu/--libc, so scripts are not needed locally.
          '--ignore-scripts',
          '--no-audit', '--no-fund', '--omit=dev', '--loglevel=error'
        ]
        if (platform === 'linux' && libc) {
          const npmVersion = await runLocal('npm', ['--version'], { timeoutMs: 30000 }).then((out) => out.stdout.trim()).catch(() => '')
          const [major = 0, minor = 0] = npmVersion.split('.').map((part) => Number.parseInt(part, 10) || 0)
          if (major > 10 || (major === 10 && minor >= 1)) npmArgs.push(`--libc=${libc}`)
          else onLog(`[ssh-remote:verify] 本地 npm ${npmVersion || '未知'} 不支持 --libc，无法选择 ${libc} 原生依赖`)
        }
        await runLocal('npm', npmArgs, { cwd: dir, timeoutMs: 15 * 60 * 1000 })
      } finally {
        clearInterval(probe)
      }
      // The binding package the remote runtime loads is named after the target
      // triplet. If npm resolved only the libc-agnostic base package, uploading
      // this bundle would just move the failure to the server; throw so the
      // caller falls back to the remote install.
      if (platform === 'linux' && libc) {
        // The optional dependency is named after the ABI suffix (gnu/musl)
        // while npm's libc field uses glibc/musl.
        const abi = libc === 'glibc' ? 'gnu' : libc
        const bindingName = `node-addon-require-builtin-linux-${cpu}-${abi}`
        const binding = join(dir, 'node_modules', bindingName)
        const base = join(dir, 'node_modules', 'node-addon-require-builtin')
        const [bindingExists, baseExists] = await Promise.all([
          stat(binding).then((s) => s.isDirectory(), () => false),
          stat(base).then((s) => s.isDirectory(), () => false)
        ])
        if (baseExists && !bindingExists) {
          throw new Error(`本地依赖缺少 ${libc} 原生绑定（${bindingName}）`)
        }
      }
      const totalBytes = await directorySize(join(dir, 'node_modules'))
      onLog(`[ssh-remote:extract] 本地打包运行时（${formatMegabytes(totalBytes)}）…`)
      const tarPath = join(dir, 'runtime.tgz')
      // Relative output: Git's GNU tar on Windows parses "C:\..." as a remote
      // host, and the process already runs with cwd = dir.
      await runLocal('tar', ['-czf', 'runtime.tgz', 'package.json', 'node_modules'], { cwd: dir, timeoutMs: 5 * 60 * 1000 })
      return { dir, tarPath }
    } catch (error) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      throw error
    }
  },

  /** Resolve only a Node that is already present and compatible; this preview
   * helper must never download or install portable Node. Node is used solely for
   * `--check`, with NODE_OPTIONS cleared so inherited preloads cannot execute. */
  async resolveCompatibleRuntimeNode(host, { settings, runtimeRoot }) {
    const minimum = resolveRuntimeTarget(settings).nodeMinimum
    const systemProbeCommand = [
      'node_path=$(command -v node 2>/dev/null || true)',
      'case "$node_path" in',
      '  /mnt/*|"") ;;',
      '  *)',
      '    node_version=$(NODE_OPTIONS=\'\' "$node_path" -v 2>/dev/null || true)',
      '    node_platform=$(NODE_OPTIONS=\'\' "$node_path" -p process.platform 2>/dev/null || true)',
      '    printf "%s\\n%s\\n%s\\n" "$node_path" "$node_version" "$node_platform"',
      '    ;;',
      'esac'
    ].join('\n')
    const systemResult = await this.pool.exec(host, systemProbeCommand, { timeoutMs: 20000 })
    const systemLines = String(systemResult?.stdout || '').trim().split(/\r?\n/u)
    const [systemNode = '', systemVersion = '', systemPlatform = ''] = systemLines
    if (systemNode && !systemNode.startsWith('/mnt/') && systemPlatform === 'linux' && versionAtLeast(systemVersion, minimum)) {
      return systemNode
    }

    const portableNode = joinRemote(runtimeRoot, 'node/bin/node')
    const portableProbeCommand = [
      `node_path=${q(portableNode)}`,
      'if [ -x "$node_path" ]; then',
      '  node_version=$(NODE_OPTIONS=\'\' "$node_path" -v 2>/dev/null || true)',
      '  node_platform=$(NODE_OPTIONS=\'\' "$node_path" -p process.platform 2>/dev/null || true)',
      '  printf "%s\\n%s\\n%s\\n" "$node_path" "$node_version" "$node_platform"',
      'fi'
    ].join('\n')
    const portableResult = await this.pool.exec(host, portableProbeCommand, { timeoutMs: 20000 })
    const portableLines = String(portableResult?.stdout || '').trim().split(/\r?\n/u)
    const [portablePath = '', portableVersion = '', portablePlatform = ''] = portableLines
    if (portablePath === portableNode && portablePlatform === 'linux' && versionAtLeast(portableVersion, minimum)) {
      return portableNode
    }
    return ''
  },

  /** Validate only package metadata, nonempty entrypoint bytes, and JavaScript
   * syntax. `node --check` neither executes bin.js nor resolves/loads imports; it
   * also does not establish provenance or runtime functionality. */
  async verifyInstalledDsh(host, { pkgPath, binPath, version, nodeBin, manifest, manifestLoaded = false }) {
    const packageInfo = manifestLoaded ? manifest : await this.readInstalledPackageManifest(host, pkgPath)
    if (packageInfo?.name !== '@deepseek-ai/dsh' || packageInfo?.version !== version) {
      return { valid: false, reason: 'package', manifest: packageInfo }
    }
    const entryProbe = await this.pool.exec(host, `test -s ${q(binPath)} && printf yes`, { timeoutMs: 20000 })
    if (entryProbe?.code != null && Number(entryProbe.code) !== 0 || !String(entryProbe?.stdout || '').includes('yes')) {
      return { valid: false, reason: 'entrypoint', manifest: packageInfo }
    }
    if (!nodeBin) return { valid: false, reason: 'node', manifest: packageInfo }
    const syntaxProbe = await this.pool.exec(host, `NODE_OPTIONS='' ${q(nodeBin)} --check ${q(binPath)}`, { timeoutMs: 20000 })
    const syntaxOk = syntaxProbe?.code != null && Number(syntaxProbe.code) === 0
    return { valid: syntaxOk, reason: syntaxOk ? '' : 'syntax', manifest: packageInfo }
  },

  // ZCode's install confirmation preview: is the dsh runtime present, and if
  // not, how big would the install be? Size comes from the npm registry's
  // dist.unpackedSize via the remote npm; null renders as 暂无法获取.
  async runtimeCheck(host, { version, settings }) {
    // First statement: the version becomes a remote path below, so a caller's
    // unvalidated value must not reach `joinRemote` (or the home probe).
    assertDshVersion(version)
    const home = await this.hostHome(host)
    const runtimeRoot = joinRemote(home, '.dsh-remote/runtime')
    const dshRoot = joinRemote(runtimeRoot, `dsh-${version}`)
    const dshPkg = joinRemote(dshRoot, 'node_modules/@deepseek-ai/dsh/package.json')
    const dshBin = joinRemote(dshRoot, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
    const manifest = await this.readInstalledPackageManifest(host, dshPkg)
    const pkgVersion = manifest?.name === '@deepseek-ai/dsh' ? manifest.version : ''
    let compatibleNode = ''
    let compatibleNodeResolved = false
    let requestedCandidateChecked = false
    let present = false
    if (pkgVersion === version) {
      compatibleNode = await this.resolveCompatibleRuntimeNode(host, { settings, runtimeRoot })
      compatibleNodeResolved = true
      if (compatibleNode) {
        const result = await this.verifyInstalledDsh(host, {
          manifest,
          manifestLoaded: true,
          pkgPath: dshPkg,
          binPath: dshBin,
          version,
          nodeBin: compatibleNode
        })
        requestedCandidateChecked = true
        present = result.valid
      }
    }
    if (present) {
      return { present: true, version, installPath: dshRoot, sizeBytes: null, installedVersion: pkgVersion, outdated: false }
    }
    // The newest directory name is only a nomination. Try at most eight
    // descending candidates, accepting only a manifest that identifies the
    // package and a nonempty, syntax-valid entrypoint. A manifest read for the
    // requested directory is reused if that directory appears in the list.
    const candidates = await this.detectInstalledRuntimeCandidates(host, runtimeRoot)
    let installedVersion = pkgVersion === version ? pkgVersion : ''
    for (const candidate of candidates) {
      if (!DSH_VERSION_PATTERN.test(candidate)) continue
      if (candidate === version && requestedCandidateChecked) continue
      const candidateRoot = joinRemote(runtimeRoot, `dsh-${candidate}`)
      const candidatePkg = joinRemote(candidateRoot, 'node_modules/@deepseek-ai/dsh/package.json')
      const candidateManifest = candidate === version
        ? manifest
        : await this.readInstalledPackageManifest(host, candidatePkg)
      if (
        candidateManifest?.name !== '@deepseek-ai/dsh'
        || typeof candidateManifest.version !== 'string'
        || !DSH_VERSION_PATTERN.test(candidateManifest.version)
      ) continue
      if (!compatibleNodeResolved) {
        compatibleNode = await this.resolveCompatibleRuntimeNode(host, { settings, runtimeRoot })
        compatibleNodeResolved = true
      }
      // Preview must not fetch or install Node. Without a compatible existing
      // runtime, package metadata alone cannot establish a fallback deployment.
      if (!compatibleNode) break
      const candidateCheck = await this.verifyInstalledDsh(host, {
        manifest: candidateManifest,
        manifestLoaded: true,
        pkgPath: candidatePkg,
        binPath: joinRemote(candidateRoot, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
        version: candidateManifest.version,
        nodeBin: compatibleNode
      })
      if (!candidateCheck.valid) continue
      installedVersion = candidateManifest.version
      break
    }
    let sizeBytes = null
    try {
      const nodeBin = await this.pool.exec(host, 'command -v node 2>/dev/null || true', { timeoutMs: 15000 })
      const nodePath = nodeBin.stdout.trim()
      if (nodePath && !nodePath.startsWith('/mnt/')) {
        const nodeDir = dirname(nodePath)
        const npmProbe = await this.pool.exec(host, `command -v ${q(joinRemote(nodeDir, 'npm'))} 2>/dev/null || command -v npm 2>/dev/null || true`, { timeoutMs: 15000 })
        const npm = npmProbe.stdout.trim()
        if (npm) {
          const registry = settings?.npmRegistry || 'https://registry.npmmirror.com'
          const view = await this.pool.exec(host, `${q(npm)} view ${q(`@deepseek-ai/dsh@${version}`)} dist.unpackedSize --registry=${q(registry)}`, { timeoutMs: 30000 })
          const parsed = Number(view.stdout.trim())
          if (Number.isFinite(parsed) && parsed > 0) sizeBytes = parsed
        }
      }
    } catch {
      sizeBytes = null
    }
    return {
      present: false,
      version,
      installPath: dshRoot,
      sizeBytes,
      installedVersion,
      outdated: Boolean(installedVersion && installedVersion !== version)
    }
  },

  /** The root package identity from package.json, or null when the file is
   * missing, unreadable, or not JSON. A rejected exec is not "no evidence": it
   * means the transport died or the command timed out, and must propagate. */
  async readInstalledPackageManifest(host, pkgPath) {
    const result = await this.pool.exec(host, `cat ${q(pkgPath)} 2>/dev/null`, { timeoutMs: 20000 })
    if (result?.code != null && Number(result.code) !== 0) return null
    try {
      const parsed = JSON.parse(String(result?.stdout || ''))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      return {
        name: typeof parsed.name === 'string' ? parsed.name : '',
        version: typeof parsed.version === 'string' ? parsed.version : ''
      }
    } catch {
      return null
    }
  },

  /** Root version only, retained for diagnostics that do not need package identity. */
  async readInstalledPackageVersion(host, pkgPath) {
    const manifest = await this.readInstalledPackageManifest(host, pkgPath)
    return manifest?.version || ''
  },

  /** Highest runtime directory candidates, newest first, without trusting any
   * directory name as an installed version. The remote tail bounds the response;
   * the local cap and version grammar bound which names can become paths. */
  async detectInstalledRuntimeCandidates(host, runtimeRoot) {
    const result = await this.pool.exec(
      host,
      `ls -1d ${q(runtimeRoot)}/dsh-* 2>/dev/null | sed 's#^.*/dsh-##' | sort -V | tail -n ${RUNTIME_CANDIDATE_LIMIT}`,
      { timeoutMs: 20000 }
    )
    return String(result?.stdout || '')
      .split(/\r?\n/u)
      .map((candidate) => candidate.trim())
      .filter((candidate) => DSH_VERSION_PATTERN.test(candidate))
      .reverse()
      .slice(0, RUNTIME_CANDIDATE_LIMIT)
  },

  /**
   * Newest deployed runtime *directory name* under
   * `<home>/.dsh-remote/runtime`, or ''. The name carries a version, so `sort -V`
   * nominates a candidate without reading package.json five times — but a name is
   * only a candidate: a half-installed or hand-renamed directory keeps its name
   * while holding another version, so anything reported to the user has to be
   * confirmed through `readInstalledPackageVersion` first.
   */
  async detectInstalledRuntime(host, runtimeRoot) {
    // Same distinction as `readInstalledPackageVersion`: the listing itself
    // resolves (an empty one just means nothing is deployed), while a rejection is
    // the transport failing — and answering '' there would report an unreachable
    // host as having no runtime at all.
    const result = await this.pool.exec(host, `ls -1d ${q(runtimeRoot)}/dsh-* 2>/dev/null | sed 's#^.*/dsh-##' | sort -V | tail -1`, { timeoutMs: 20000 })
    return String(result?.stdout || '').trim().split(/\r?\n/u).pop() || ''
  },

  async resolveNpm(host, nodeBin) {
    const nodeDir = dirname(nodeBin)
    const candidates = [joinRemote(nodeDir, 'npm'), 'npm']
    for (const candidate of candidates) {
      const found = await this.pool.exec(host, `command -v ${q(candidate)} 2>/dev/null || true`, { timeoutMs: 15000 })
      if (found.stdout.trim()) return found.stdout.trim()
    }
    throw new Error('远程未找到 npm；请在服务器安装 Node.js/npm 或检查 PATH')
  },

  // systemd runs a service unit in `initrc_t`, and a portable Node unpacked
  // under the SSH user's home carries that home's label (`admin_home_t`).
  // That domain can read and list the runtime but not execute the binary, so
  // the unit dies with status=203/EXEC while the same command works in an
  // interactive (unconfined) SSH shell. Relabeling the executable is the fix;
  // every command is best-effort because most hosts run no SELinux at all.
  async relabelExecutable(host, bin) {
    try {
      await this.pool.exec(host, `chcon -t bin_t ${q(bin)} >/dev/null 2>&1 || true`, { timeoutMs: 15000 })
    } catch {
      // chcon missing or the host forbids relabeling: keep the install usable
      // for interactive shells and let systemd report its own error.
    }
  },

  async installPortableNode(host, { runtimeRoot, version, onLog, mode = DEFAULT_ASSET_INSTALL_MODE }) {
    const archProbe = await this.pool.run(host, 'uname -m', { timeoutMs: 15000 })
    const machine = archProbe.stdout.trim()
    const arch = ({ x86_64: 'x64', amd64: 'x64', aarch64: 'arm64', arm64: 'arm64', armv7l: 'armv7l', ppc64le: 'ppc64le', s390x: 's390x' })[machine]
    if (!arch) throw new Error(`不支持的远程 CPU 架构: ${machine}`)
    const nodeRoot = joinRemote(runtimeRoot, 'node')
    const nodeBin = joinRemote(nodeRoot, 'bin/node')
    // Relabel before the version probe so a runtime installed by an older
    // plugin build (or by an interactive shell) is repaired instead of being
    // reinstalled.
    await this.relabelExecutable(host, nodeBin)
    const existing = await this.pool.exec(host, `${q(nodeBin)} -v 2>/dev/null || true`, { timeoutMs: 15000 })
    // Reuse an already unpacked build only when it satisfies the requirement;
    // 22.x used to be enough, but current dsh builds ask for 24.9+.
    if (versionAtLeast(existing.stdout, version)) return nodeBin
    await this.ensureRemoteDir(host, nodeRoot)
    const dist = `node-v${version}-linux-${arch}`
    const tar = joinRemote(runtimeRoot, `${dist}.tar.gz`)
    const url = `https://npmmirror.com/mirrors/node/v${version}/${dist}.tar.gz`
    if (mode === 'local-download-upload') {
      if (!/^\d+\.\d+\.\d+$/u.test(String(version))) throw new Error(`Node 版本格式无效: ${version}`)
      const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-node-'))
      try {
        const localTar = join(dir, `${dist}.tar.gz`)
        onLog(`[ssh-remote:download] 本地下载 ${url}`)
        let lastDownload = -1
        const bytes = await downloadToFile(url, localTar, {
          onProgress: (received, total) => {
            if (!total) return
            const pct = Math.floor((received / total) * 100)
            if (pct >= lastDownload + 10) {
              lastDownload = pct
              onLog(`[ssh-remote:download] ${pct}%`)
            }
          }
        })
        onLog(`[ssh-remote:upload] 上传 ${dist}.tar.gz（${formatMegabytes(bytes)}）`)
        let lastUpload = -1
        await this.pool.upload(host, localTar, tar, {
          onProgress: (transferred) => {
            if (!bytes) return
            const pct = Math.floor((transferred / bytes) * 100)
            if (pct >= lastUpload + 10) {
              lastUpload = pct
              onLog(`[ssh-remote:upload] ${pct}%`)
            }
          }
        })
        onLog(`[ssh-remote:extract] 解压 ${dist} …`)
        const result = await this.pool.run(host, `tar -xzf ${q(tar)} -C ${q(nodeRoot)} --strip-components=1 && rm -f ${q(tar)} && (chcon -t bin_t ${q(nodeBin)} >/dev/null 2>&1 || true) && ${q(nodeBin)} -v`, { timeoutMs: 10 * 60 * 1000 })
        onLog(`[ssh-remote:verify] 便携 Node: ${result.stdout.trim() || version} (${nodeBin})`)
        return nodeBin
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
      }
    }
    // One command per line: joining these with spaces runs `cd` and `rm` as
    // arguments of each other and makes the shell choke on `then`.
    const download = [
      'set -e',
      `cd ${q(runtimeRoot)}`,
      `rm -f ${q(tar)}`,
      'if command -v curl >/dev/null 2>&1; then',
      `  curl -fL --retry 3 --connect-timeout 20 -o ${q(tar)} ${q(url)}`,
      'elif command -v wget >/dev/null 2>&1; then',
      `  wget -q -O ${q(tar)} ${q(url)}`,
      'elif command -v node >/dev/null 2>&1; then',
      // Minimal Docker images often ship neither curl nor wget. The system
      // Node that is already present can follow the mirror redirect itself.
      `  node -e ${q('const https=require("https");const http=require("http");const get=(url,depth=0)=>{const mod=url.startsWith("https:")?https:http;mod.get(url,res=>{if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location&&depth<5){res.resume();get(new URL(res.headers.location,url).toString(),depth+1);return}if(res.statusCode!==200){process.exit(2)}res.pipe(process.stdout)}).on("error",()=>process.exit(1))};get(process.argv[1])')} ${q(url)} > ${q(tar)}`,
      'else',
      `  echo 'curl/wget/node not found' >&2`,
      '  exit 127',
      'fi',
      `tar -xzf ${q(tar)} -C ${q(nodeRoot)} --strip-components=1`,
      `rm -f ${q(tar)}`,
      `(chcon -t bin_t ${q(nodeBin)} >/dev/null 2>&1 || true)`,
      `${q(nodeBin)} -v`
    ].join('\n')
       onLog(`[ssh-remote:download] 下载 ${url}`)
    const result = await this.pool.run(host, download, { timeoutMs: 10 * 60 * 1000 })
    onLog(`[ssh-remote:verify-archive] ${result.stdout.trim() || '下载完成'}`)
    return nodeBin
  }
}
