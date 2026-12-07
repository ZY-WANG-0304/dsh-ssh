// AUTO-GENERATED from lib/jobs.js by scripts/vendor-packages.mjs - do not edit by hand.
// In-memory progress jobs for long remote operations (npm install, service
// restart). The client polls a job by id and renders its log lines.
//
// 0.6.0 优化（本文件）：
// 1. 快照支持 `since` 游标：只回 cursor 之后的新日志行；不带参数时仍然是最近 400 行。
// 2. 已结束任务惰性回收（条数 + 时长双上限），dispose 会 abort 正在跑的任务。
// 3. 日志/错误在写入时就脱敏，本机路径不会进快照。

import { errorText, nowIso, randomId, redactText } from './util.js'

/** 单个任务最多保留的日志行数（超出丢最旧的）。 */
const MAX_LINES = 4000
/** 不带 since 的老快照返回的尾部行数（与 0.6.0 之前一致）。 */
const SNAPSHOT_LINES = 400
/** 已结束任务最多保留的条数（只在任务完成/轮询时惰性回收）。 */
export const MAX_FINISHED_JOBS = 20
/** 已结束任务最多保留的时长；客户端最长按 4 分钟轮询，10 分钟足够回看。 */
export const JOB_RETENTION_MS = 10 * 60 * 1000

export class JobManager {
  /**
   * `options.redact` 可换成自定义脱敏函数；默认用 util 的 `redactText`。
   * `options.log` 是插件日志函数。
   */
  constructor({ log = () => {}, redact = null } = {}) {
    this.jobs = new Map()
    this.log = log
    // store 由路由注册时注入，让 store 根/工作区本机路径也进脱敏词表。
    this.redactContext = null
    this.redact = typeof redact === 'function' ? redact : null
  }

  /**
   * `options.timeoutMs` caps the whole job; `options.idleMs` fails it when no
   * line was appended for that long. Both exist so a wedged remote operation
   * can never leave the dialog spinning at 「执行中…」 forever.
   */
  start(title, run, options = {}) {
    const id = randomId('job')
    const timeoutMs = Number(options.timeoutMs) || 0
    const idleMs = Number(options.idleMs) || 0
    const controller = new AbortController()
    const job = {
      id,
      title,
      state: 'running',
      lines: [],
      result: null,
      error: '',
      timedOut: false,
      startedAt: nowIso(),
      lastActivityAt: nowIso(),
      endedAt: null,
      // 游标：appended 是历史写过的总行数，dropped 是缓冲头部被丢的行数。
      appended: 0,
      dropped: 0
    }
    // 新任务开始时顺手回收旧的，任务再多也不留无界内存。
    this.sweep()
    this.jobs.set(id, job)
    let timer = null
    let idleTimer = null
    const stopWatchdogs = () => {
      if (timer) clearTimeout(timer)
      if (idleTimer) clearInterval(idleTimer)
      timer = null
      idleTimer = null
    }
    // 控制面挂到 job 上，dispose 时才能真的中止并停表。
    job.abort = () => {
      try { controller.abort() } catch { /* ignore */ }
    }
    job.stopWatchdogs = stopWatchdogs
    const append = (line) => {
      const text = String(line ?? '')
      for (const row of text.replace(/\r\n/gu, '\n').split('\n')) {
        if (row.trim() === '') continue
        // 写入时就脱敏：快照每次轮询直接读取，出口不再重复付脱敏成本。
        job.lines.push(this.redactLine(row))
        job.appended += 1
      }
      job.lastActivityAt = nowIso()
      if (job.lines.length > MAX_LINES) {
        const excess = job.lines.length - MAX_LINES
        job.lines.splice(0, excess)
        job.dropped += excess
      }
    }
    const settle = (state, patch = {}) => {
      if (job.state !== 'running') return false
      job.state = state
      Object.assign(job, patch)
      job.endedAt = nowIso()
      stopWatchdogs()
      return true
    }
    const expire = (message) => {
      if (!settle('failed', { error: message, timedOut: true })) return
      append(`失败: ${message}`)
      this.log('warn', `[ssh-remote] job ${id} (${title}) timed out: ${message}`)
      try { controller.abort() } catch { /* ignore */ }
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => expire(`任务超时（${Math.round(timeoutMs / 60000)} 分钟未完成）`), timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
    }
    if (idleMs > 0) {
      idleTimer = setInterval(() => {
        const idleFor = Date.now() - Date.parse(job.lastActivityAt)
        if (idleFor >= idleMs) expire(`任务超过 ${Math.round(idleMs / 60000)} 分钟没有进展`)
      }, Math.min(Math.max(Math.floor(idleMs / 4), 100), 60000))
      if (typeof idleTimer.unref === 'function') idleTimer.unref()
    }
    Promise.resolve()
      .then(() => run(append, { signal: controller.signal }))
      .then((result) => {
        // A timed-out job must not flip back to succeeded when the remote
        // operation finally returns.
        if (!settle('succeeded', { result })) return
        append('完成')
      })
      .catch((error) => {
        // 错误文本同样在落库前脱敏：任务弹窗会原样显示它。
        const message = this.redactLine(errorText(error))
        // Code and reason survive into the snapshot so the wizard can show
        // a headline plus a reason line (e.g. source-server-update-in-progress)
        // instead of only a flat message.
        if (!settle('failed', {
          error: message,
          errorCode: error?.code || '',
          errorReason: error?.reason || '',
          // The next action travels with the failure so the wizard can show
          // it after a reload of the plugin process.
          errorHint: this.redactLine(error?.hint || ''),
          errorRetryable: error?.retryable === true
        })) return
        append(`失败: ${message}`)
        this.log('warn', `[ssh-remote] job ${id} (${title}) failed: ${message}`)
      })
      .finally(() => {
        // Covers a run that resolves before its watchdogs were armed.
        stopWatchdogs()
        if (!job.endedAt) job.endedAt = nowIso()
        // 完成即回收一次，连续创建任务时内存也不会无界。
        this.sweep()
      })
    return job
  }

  /** 把 store 交给脱敏函数使用；行/错误在写入前都会过它。 */
  setRedactContext(context) {
    this.redactContext = context && typeof context === 'object' ? context : null
    return this
  }

  /** 脱敏出错不能影响任务本身：规则抛错时退回原文。 */
  redactLine(text) {
    const raw = String(text ?? '')
    try {
      const output = this.redact ? this.redact(raw) : redactText(raw, this.redactContext)
      return typeof output === 'string' ? output : raw
    } catch {
      return raw
    }
  }

  /**
   * 惰性回收已结束任务：超过 JOB_RETENTION_MS 或超过 MAX_FINISHED_JOBS 条。
   * 正在跑的任务永不回收；不新增定时器。
   */
  sweep() {
    const now = Date.now()
    const finished = []
    for (const [id, job] of this.jobs) {
      if (job.state === 'running') continue
      const endedAt = Date.parse(job.endedAt || '')
      if (!Number.isFinite(endedAt) || now - endedAt >= JOB_RETENTION_MS) {
        this.jobs.delete(id)
        continue
      }
      finished.push(job)
    }
    if (finished.length <= MAX_FINISHED_JOBS) return
    finished.sort((left, right) => Date.parse(left.endedAt) - Date.parse(right.endedAt))
    for (const job of finished.slice(0, finished.length - MAX_FINISHED_JOBS)) {
      this.jobs.delete(job.id)
    }
  }

  get(id) {
    // 轮询也是回收时机：没人再看的老任务在这里释放。
    this.sweep()
    return this.jobs.get(id) || null
  }

  /**
   * 快照 DTO。`options.since` 是上一包拿到的 cursor：只返回它之后的日志行。
   * 不传 options 时与旧版一致（最近 400 行），行为不变。
   * `incremental` 告诉客户端这个入口支持 since；老入口不传 options 时为 false。
   */
  snapshot(job, options) {
    if (!job) return null
    const appended = job.appended || 0
    const dropped = job.dropped || 0
    const hasSince = options != null && typeof options === 'object'
    // since 为 null/undefined 表示首包：整包返回最近 N 行（旧行为）。
    const requested = hasSince && options.since != null ? Number(options.since) : Number.NaN
    const since = Number.isFinite(requested) ? Math.max(0, requested) : null
    // 游标落在已丢弃区间：告诉客户端整段替换，别续接。
    const lost = since !== null && since < dropped
    const lines = since === null
      ? job.lines.slice(-SNAPSHOT_LINES)
      : job.lines.slice(Math.max(0, since - dropped))
    return {
      id: job.id,
      title: job.title,
      state: job.state,
      lines,
      // 本包可见的最后一行序号：下次请求把它当 since 传回来。
      cursor: appended,
      lost,
      incremental: hasSince,
      result: job.result,
      error: job.error,
      errorCode: job.errorCode || '',
      errorReason: job.errorReason || '',
      errorHint: job.errorHint || '',
      errorRetryable: job.errorRetryable === true,
      timedOut: job.timedOut,
      startedAt: job.startedAt,
      lastActivityAt: job.lastActivityAt,
      endedAt: job.endedAt
    }
  }

  dispose() {
    for (const job of this.jobs.values()) {
      // 先停 watchdog，再 abort：卸载后不再有任何定时器或远程操作。
      if (typeof job.stopWatchdogs === 'function') {
        try { job.stopWatchdogs() } catch { /* ignore */ }
      }
      if (job.state === 'running') {
        // 先标取消再 abort：run 的 catch 看到非 running 会静默退出。
        job.state = 'cancelled'
        job.endedAt = nowIso()
        if (typeof job.abort === 'function') job.abort()
      }
    }
    this.jobs.clear()
  }
}
