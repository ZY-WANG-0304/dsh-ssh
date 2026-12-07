// Device health metrics (spec G.1/G.2).
//
// One exec per sample: the platform command prints `key=value` lines and the
// parser tolerates missing tools (`nproc` on old Linux, `vm_stat` on macOS,
// `Get-CimInstance` on PowerShell 2) instead of failing the whole sample. The
// sample is cached for 15s; `fresh:1` bypasses the cache but still joins an
// in-flight request, so a fast refresh button cannot stampede the device. If a
// refresh fails while an older sample exists, the old sample is returned with
// `stale:true` plus the failure message, which is what keeps the four health
// cards from going blank on one hiccup.
//
// The command is bounded (8s POSIX / 12s Windows) and retried once. On an
// undeclared platform the first attempt is the POSIX branch; if the remote shell
// answers like Windows cmd (`'printf' is not recognized...`) the retry switches
// to PowerShell instead of wasting the second attempt on the same branch.
//
// `read(host, {fresh, minAgeMs})`: `fresh` alone still forces a sample (manual
// refresh). The optional `minAgeMs` is a *share window* for automatic pollers —
// a cache sample younger than it is returned even to a `fresh` request, so N
// windows polling every 10s sample the device about once per window instead of
// N times. It never extends the 15s TTL and never turns `fresh` into "return a
// stale sample": an expired cache is always re-collected.

import { ERROR_CATALOG } from './errors.js'
import { errorText, firstLine } from './util.js'

export const METRICS_TTL_MS = 15000
export const METRICS_TIMEOUT_MS = 8000
export const METRICS_WINDOWS_TIMEOUT_MS = 12000
export const METRICS_SPARK_POINTS = 60
// Upper bound for the optional `minAgeMs` share window (one minute); callers
// below this cap cannot pin a sample forever, and the TTL still wins anyway.
export const METRICS_MIN_AGE_MAX_MS = 60000

// Shells that answered "this command does not exist" in a Windows way. The retry
// path uses this to switch the sample to the PowerShell command.
const WINDOWS_SHELL_HINT = /not recognized as an internal|is not recognized as the name of a cmdlet|is not recognized as a name of a cmdlet|CommandNotFoundException|不是内部或外部命令|无法将.*识别为/iu

function looksLikeWindowsShell(message) {
  return WINDOWS_SHELL_HINT.test(String(message ?? ''))
}

function codedError(code, message) {
  const error = new Error(message)
  if (code) error.code = code
  return error
}

/** Linux sample: /proc + df, no dependency beyond coreutils + awk. */
export function linuxMetricsCommand() {
  return String.raw`printf 'platform=%s\n' "$(uname -s 2>/dev/null || echo Linux)"
printf 'uptimeSec=%s\n' "$(cut -d. -f1 /proc/uptime 2>/dev/null)"
printf 'load1=%s\n' "$(cut -d' ' -f1 /proc/loadavg 2>/dev/null)"
printf 'load5=%s\n' "$(cut -d' ' -f2 /proc/loadavg 2>/dev/null)"
printf 'load15=%s\n' "$(cut -d' ' -f3 /proc/loadavg 2>/dev/null)"
printf 'cpuCount=%s\n' "$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)"
printf 'memTotalBytes=%s\n' "$(awk '/^MemTotal:/{print $2*1024; exit}' /proc/meminfo 2>/dev/null)"
printf 'memAvailableBytes=%s\n' "$(awk '/^MemAvailable:/{print $2*1024; exit}' /proc/meminfo 2>/dev/null)"
printf 'diskMount=/\n'
printf 'diskTotalBytes=%s\n' "$(df -kP / 2>/dev/null | awk 'NR==2{print $2*1024}')"
printf 'diskAvailableBytes=%s\n' "$(df -kP / 2>/dev/null | awk 'NR==2{print $4*1024}')"`
}

/** macOS sample: sysctl + vm_stat, disk through df. */
export function darwinMetricsCommand() {
  return String.raw`now=$(date +%s)
printf 'platform=%s\n' "$(uname -s 2>/dev/null || echo Darwin)"
printf 'uptimeSec=%s\n' "$(sysctl -n kern.boottime 2>/dev/null | awk -v now=$now '{boot=$4; gsub(/,/,"",boot); if(boot!=""){print now-boot}}')"
printf 'load1=%s\n' "$(sysctl -n vm.loadavg 2>/dev/null | awk '{print $2}')"
printf 'load5=%s\n' "$(sysctl -n vm.loadavg 2>/dev/null | awk '{print $3}')"
printf 'load15=%s\n' "$(sysctl -n vm.loadavg 2>/dev/null | awk '{print $4}')"
printf 'cpuCount=%s\n' "$(sysctl -n hw.ncpu 2>/dev/null)"
printf 'memTotalBytes=%s\n' "$(sysctl -n hw.memsize 2>/dev/null)"
printf 'memAvailableBytes=%s\n' "$(vm_stat 2>/dev/null | awk 'BEGIN{size=4096} /page size of/{for(i=1;i<=NF;i++){if($i ~ /^[0-9]+$/){size=$i;break}}} /^Pages free:/{free=$3} /^Pages inactive:/{inactive=$3} END{if(free==""||inactive==""){print ""}else{gsub(/\./,"",free);gsub(/\./,"",inactive);print (free+inactive)*size}}')"
printf 'diskMount=/\n'
printf 'diskTotalBytes=%s\n' "$(df -kP / 2>/dev/null | awk 'NR==2{print $2*1024}')"
printf 'diskAvailableBytes=%s\n' "$(df -kP / 2>/dev/null | awk 'NR==2{print $4*1024}')"`
}

/**
 * Windows sample. `powershell.exe` is present on every supported Windows and its
 * stdout is the only thing parsed, so localized messages do not matter. Each
 * block is guarded: a missing CIM cmdlet degrades that field, not the sample.
 */
export function windowsMetricsCommand() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '$os=Get-CimInstance Win32_OperatingSystem',
    '$cpu=Get-CimInstance Win32_Processor|Measure-Object -Property LoadPercentage -Average',
    '$sd=$env:SystemDrive',
    "if($sd){$d=Get-PSDrive ($sd.TrimEnd(':'))}else{$d=$null}",
    "Write-Output 'platform=Windows'",
    "if($os){Write-Output ('uptimeSec='+[int64](((Get-Date)-$os.LastBootUpTime).TotalSeconds))}else{Write-Output 'uptimeSec='}",
    "Write-Output ('cpuCount='+[Environment]::ProcessorCount)",
    "if($os){Write-Output ('memTotalBytes='+([int64]$os.TotalVisibleMemorySize*1024))}else{Write-Output 'memTotalBytes='}",
    "if($os){Write-Output ('memAvailableBytes='+([int64]$os.FreePhysicalMemory*1024))}else{Write-Output 'memAvailableBytes='}",
    "if($cpu.Average -ne $null){Write-Output ('load1='+([double]$cpu.Average/100))}else{Write-Output 'load1='}",
    "if($sd){Write-Output ('diskMount='+$sd)}else{Write-Output 'diskMount='}",
    "if($d -and $d.Used -ne $null){Write-Output ('diskTotalBytes='+([int64]$d.Used+[int64]$d.Free))}else{Write-Output 'diskTotalBytes='}",
    "if($d){Write-Output ('diskAvailableBytes='+[int64]$d.Free)}else{Write-Output 'diskAvailableBytes='}"
  ].join(';')
  return `powershell.exe -NoProfile -NonInteractive -Command "${script}"`
}

/**
 * POSIX branch that works on both Linux and macOS: it prints `platform=` from
 * `uname -s` and then chooses the matching block, so an undeclared POSIX device
 * needs one exec even though Linux and macOS read different files.
 */
export function posixMetricsCommand() {
  return String.raw`printf 'platform=%s\n' "$(uname -s 2>/dev/null)"
if [ "$(uname -s 2>/dev/null)" = "Darwin" ]; then
${darwinMetricsCommand()}
else
${linuxMetricsCommand()}
fi`
}

/** The single command for one sample. `posix` means "unknown POSIX". */
export function metricsCommand(platform = 'posix') {
  if (platform === 'windows') return windowsMetricsCommand()
  if (platform === 'darwin') return darwinMetricsCommand()
  if (platform === 'linux') return linuxMetricsCommand()
  return posixMetricsCommand()
}

function text(value) {
  return String(value ?? '').trim()
}

/** First non-empty value wins; a later line may fill a value the first one left blank. */
function firstValue(values, key) {
  const value = values.get(key)
  if (value === undefined) return ''
  return value
}

function collectValues(output) {
  const values = new Map()
  for (const raw of String(output ?? '').split(/\r?\n/u)) {
    const line = raw.trim()
    if (!line) continue
    const index = line.indexOf('=')
    if (index <= 0) continue
    const key = line.slice(0, index).trim()
    if (!/^[A-Za-z][A-Za-z0-9]*$/u.test(key)) continue
    const value = line.slice(index + 1).trim()
    const previous = values.get(key)
    if (previous === undefined || (previous === '' && value !== '')) values.set(key, value)
  }
  return values
}

/**
 * Tolerant `key=value` parser (G.1). Missing, empty and unparsable fields come
 * back as `null` (or are omitted, for byte pairs); the caller decides whether
 * enough fields arrived to call the sample usable. Never throws.
 */
export function parseMetricsOutput(output) {
  const values = collectValues(output)

  const number = (key) => {
    const value = firstValue(values, key)
    if (!value) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  const integer = (key) => {
    const parsed = number(key)
    return parsed === null ? null : Math.trunc(parsed)
  }
  const bytes = (key) => {
    const parsed = number(key)
    if (parsed === null || !Number.isFinite(parsed) || parsed < 0) return null
    return Math.round(parsed)
  }

  const platform = firstValue(values, 'platform')
  const memory = {}
  const totalBytes = bytes('memTotalBytes')
  if (totalBytes !== null) memory.totalBytes = totalBytes
  const availableBytes = bytes('memAvailableBytes')
  if (availableBytes !== null) memory.availableBytes = availableBytes

  const disk = []
  const mount = firstValue(values, 'diskMount') || (looksLikeWindowsPlatform(platform) ? 'C:' : '/')
  const diskTotal = bytes('diskTotalBytes')
  const diskAvailable = bytes('diskAvailableBytes')
  if (diskTotal !== null || diskAvailable !== null) {
    const entry = { mount }
    if (diskTotal !== null) entry.totalBytes = diskTotal
    if (diskAvailable !== null) entry.availableBytes = diskAvailable
    disk.push(entry)
  }

  const uptimeSec = integer('uptimeSec')
  return {
    platform,
    uptimeSec: uptimeSec !== null && uptimeSec >= 0 ? uptimeSec : null,
    cpu: {
      count: integer('cpuCount'),
      load1: number('load1'),
      load5: number('load5'),
      load15: number('load15')
    },
    memory,
    disk
  }
}

function looksLikeWindowsPlatform(platform) {
  return /windows|win32|win64|mingw|msys|cygwin/iu.test(String(platform ?? ''))
}

/** How many usable fields the sample has; zero means "run did not sample". */
export function metricsFieldCount(parsed) {
  if (!parsed) return 0
  let count = 0
  if (parsed.uptimeSec !== null && parsed.uptimeSec !== undefined) count += 1
  for (const key of ['count', 'load1', 'load5', 'load15']) {
    if (parsed.cpu?.[key] !== null && parsed.cpu?.[key] !== undefined) count += 1
  }
  for (const key of ['totalBytes', 'availableBytes']) {
    if (parsed.memory?.[key] !== undefined) count += 1
  }
  count += Array.isArray(parsed.disk) ? parsed.disk.length : 0
  return count
}

/** Platform declared on the saved host (`os`, `info.os` or `platform`), if any. */
export function declaredPlatform(host = {}) {
  const declared = text(host.os || host.info?.os || host.platform).toLowerCase()
  if (!declared) return ''
  if (looksLikeWindowsPlatform(declared) && !/linux|darwin|bsd/iu.test(declared)) return 'windows'
  if (/darwin|mac ?os|osx/iu.test(declared)) return 'darwin'
  if (/linux|ubuntu|debian|centos|fedora|redhat|rhel|alpine|arch|suse/iu.test(declared)) return 'linux'
  if (/bsd/iu.test(declared)) return 'posix'
  return ''
}

function normalizePlatformName(platform) {
  const value = text(platform).toLowerCase()
  if (!value) return ''
  if (looksLikeWindowsPlatform(value)) return 'windows'
  if (/darwin/iu.test(value)) return 'darwin'
  if (/linux/iu.test(value)) return 'linux'
  if (/bsd/iu.test(value)) return 'posix'
  return ''
}

function cacheKey(host = {}) {
  if (host.id) return String(host.id)
  return `${text(host.username)}@${text(host.host)}:${Number(host.port) || 22}`
}

/**
 * Normalise the optional `minAgeMs` share window: a non-finite/negative/zero
 * value means "no sharing" (0), anything larger is floored and capped so one
 * request cannot ask to serve a sample for an arbitrary time.
 */
export function normalizeMinAgeMs(value) {
  const ms = Number(value)
  if (!Number.isFinite(ms) || ms <= 0) return 0
  return Math.min(Math.floor(ms), METRICS_MIN_AGE_MAX_MS)
}

function buildSample(parsed, latencyMs) {
  return {
    at: new Date().toISOString(),
    uptimeSec: parsed.uptimeSec,
    cpu: { ...parsed.cpu },
    memory: { ...parsed.memory },
    disk: parsed.disk.map((entry) => ({ ...entry })),
    latencyMs: Math.max(0, Math.round(latencyMs)),
    stale: false
  }
}

/** One bounded exec + parse; throws a tagged error when nothing was sampled. */
async function execSample(pool, host, platform) {
  const command = metricsCommand(platform)
  const timeoutMs = platform === 'windows' ? METRICS_WINDOWS_TIMEOUT_MS : METRICS_TIMEOUT_MS
  const startedAt = Date.now()
  let result
  try {
    result = await pool.exec(host, command, { timeoutMs, connectTimeoutMs: timeoutMs })
  } catch (error) {
    const message = errorText(error)
    const failure = codedError(error?.code, message)
    failure.windowsShell = looksLikeWindowsShell(message)
    failure.cause = error
    throw failure
  }
  const latencyMs = Date.now() - startedAt
  const parsed = parseMetricsOutput(result?.stdout ?? '')
  const fields = metricsFieldCount(parsed)
  if (fields === 0) {
    const detail = firstLine(result?.stderr ?? '') || firstLine(result?.stdout ?? '')
    const message = detail ? `没有读取到健康指标：${detail}` : '没有读取到健康指标'
    const failure = codedError(result?.code ? `exit-${result.code}` : '', message)
    failure.windowsShell = looksLikeWindowsShell(`${result?.stderr ?? ''} ${result?.stdout ?? ''}`)
    throw failure
  }
  return { sample: buildSample(parsed, latencyMs), platform: normalizePlatformName(parsed.platform) }
}

/**
 * One host's metrics with a 15s cache and a single in-flight request.
 *
 * `read(host, {fresh, minAgeMs})` resolves the G.2 body (without the `ok`
 * envelope) or throws a decorated failure; the API layer maps that to 400/404.
 * A failure that has an older sample resolves the older sample with `stale:true`
 * and `error`.
 */
export class MetricsCache {
  constructor({ pool = null, log = () => {}, ttlMs = METRICS_TTL_MS } = {}) {
    this.pool = pool
    this.log = log
    this.ttlMs = Number.isFinite(Number(ttlMs)) ? Math.max(0, Number(ttlMs)) : METRICS_TTL_MS
    this.samples = new Map()
    this.inflight = new Map()
    this.platforms = new Map()
  }

  attachPool(pool) {
    this.pool = pool || null
    return this
  }

  platformFor(host) {
    const declared = declaredPlatform(host)
    if (declared) return declared
    return this.platforms.get(cacheKey(host)) || 'posix'
  }

  /** Bypass nothing: returns the cached sample if it is still inside the TTL. */
  cached(host) {
    const entry = this.samples.get(cacheKey(host))
    if (!entry) return null
    if (Date.now() - entry.atMs >= this.ttlMs) return null
    return entry
  }

  async collect(host) {
    const pool = this.pool
    if (!pool || typeof pool.exec !== 'function') {
      throw codedError('terminal-offline', '健康指标需要 SSH 连接池')
    }
    const key = cacheKey(host)
    let platform = this.platformFor(host)
    let lastError = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const outcome = await execSample(pool, host, platform)
        const discovered = outcome.platform
        if (discovered) this.platforms.set(key, discovered)
        else if (platform !== 'posix') this.platforms.set(key, platform)
        return outcome.sample
      } catch (error) {
        lastError = error
        if (platform !== 'windows' && error?.windowsShell) {
          platform = 'windows'
          continue
        }
      }
    }
    throw lastError || codedError('terminal-offline', '健康指标采样失败')
  }

  async read(host, { fresh = false, minAgeMs = 0 } = {}) {
    if (!host) throw codedError('terminal-offline', '缺少设备信息')
    const key = cacheKey(host)
    const cached = this.cached(host)
    const share = normalizeMinAgeMs(minAgeMs)
    // Automatic pollers pass a share window: a cache entry younger than it is
    // returned even to a `fresh` request. Without the window `fresh` keeps its
    // old meaning and bypasses the settled cache entirely.
    if (cached && (!fresh || (share > 0 && Date.now() - cached.atMs < share))) {
      return { ...cached.sample }
    }
    const running = this.inflight.get(key)
    // A fresh request still joins the in-flight one: the point of `fresh` is to
    // bypass a *settled* cache, not to run two execs against the same device.
    if (running) return await running
    const promise = this.collect(host)
      .then((sample) => {
        this.samples.set(key, { sample, atMs: Date.now() })
        return { ...sample }
      })
      .catch((error) => {
        const older = this.samples.get(key)
        if (older) {
          return { ...older.sample, stale: true, error: errorText(error) }
        }
        throw decorateMetricsFailure(host, error)
      })
      .finally(() => {
        this.inflight.delete(key)
      })
    this.inflight.set(key, promise)
    return await promise
  }

  invalidate(hostId) {
    this.samples.delete(String(hostId ?? ''))
    this.platforms.delete(String(hostId ?? ''))
  }

  clear() {
    this.samples.clear()
    this.inflight.clear()
    this.platforms.clear()
  }
}

/**
 * Metrics failures keep a catalogued code when there is one; otherwise a device
 * that has no line yet is `route-none` (the local DSH never came up) and a device
 * with lines is `terminal-offline` (we reached it through a line and failed).
 */
const PRESERVED_CODES = new Set(['route-none', 'route-all-failed', 'terminal-offline', 'known-host-not-found'])

function decorateMetricsFailure(host, error) {
  const routes = Array.isArray(host?.routes) ? host.routes : []
  const code = String(error?.code ?? '')
  const failure = new Error(errorText(error))
  failure.cause = error
  if (PRESERVED_CODES.has(code) || ERROR_CATALOG[code]) failure.code = code
  else failure.code = routes.length ? 'terminal-offline' : 'route-none'
  return failure
}

const defaultCache = new MetricsCache()

/**
 * G.2 metrics for one host. `pool` is the route-level `TargetPool`; passing it
 * re-attaches the process-wide cache used by the HTTP route.
 */
export async function readMetrics(host, { pool = null, fresh = false, minAgeMs = 0, cache = null } = {}) {
  const target = cache instanceof MetricsCache ? cache : defaultCache
  if (pool && target.pool !== pool) target.attachPool(pool)
  return await target.read(host, { fresh, minAgeMs })
}

/** Drop the process-wide cache (tests and host removal). */
export function clearMetricsCache() {
  defaultCache.clear()
}