// part: 50-poll-failure -- pollFailure chain lifted from the aggregate 90-apply
// 后台轮询失败的上报链路：从聚合 lib/client/90-apply.js 逐字搬出来的三块
// （L11-50 pollFailure 本体与常量；L60 UNHANDLED_TEXT_LIMIT；L71-145
// unhandledFallbackJson / unhandledReasonText / redactClientText / describeUnhandled）。
//
// 已知差异：本包**没有**搬 90-apply 的 W9-2 unhandled 总闸（window 级
// unhandledrejection/error 监听、showUnhandledNotice、reportUnhandled）。但 pollFailure
// 本身只依赖 describeUnhandled → redactClientText 这条链，不引用总闸，所以搬来的
// 代码一个字符都没改；83/84 的 `pollFailure(err, label)` 调用点因此行为与聚合一致
// （计数 + redact 后的 console.warn + 30s 同 label 去抖）。
// ---- verbatim copy below ----
    const POLL_FAILURE_GLOBAL = '__dshSshPollFailures'
    const POLL_FAILURE_MIN_MS = 30000
    const POLL_FAILURE_LOG_PREFIX = '[dsh-ssh-remote] 后台轮询失败: '
    // One key per background poll site, fixed here so a diagnostic (or a test)
    // can read `window.__dshSshPollFailures` instead of parsing console output.
    // Deliberately NOT part of `unhandledState`: those are failures that escaped
    // with nobody listening, while these were handled on the spot. Keeping them
    // apart keeps the W9-2 counter meaningful as a "something is really wrong".
    const pollFailureState = { health: 0, forwards: 0, transfers: 0, files: 0, decorate: 0, last: '' }
    // Same-label debounce: a poll that keeps failing on every tick must not turn
    // the console into a flood. Unlike UNHANDLED_NOTICE_MIN_MS this throttles a
    // *log line*, not a user-visible notice -- nothing here is ever shown.
    const pollFailureWarnedAt = new Map()

    /**
     * A background poll failed: count it, log one redacted line, stay out of the
     * global unhandled path. Never throws -- it runs as a promise rejection
     * handler, and a throwing handler would be the failure it exists to absorb.
     */
    function pollFailure(error, label) {
      try {
        const key = typeof label === 'string' && label ? label : 'unknown'
        pollFailureState[key] = (Number(pollFailureState[key]) || 0) + 1
        // `describeUnhandled` is the W9-2 pipeline: reason text -> redactClientText
        // -> one trimmed 200-char line. Reusing it keeps a single redaction rule
        // (paths, tokens, userinfo) instead of a second one that silently drifts.
        const detail = describeUnhandled(error)
        pollFailureState.last = detail
        if (typeof window !== 'undefined' && window) window[POLL_FAILURE_GLOBAL] = pollFailureState
        const now = Date.now()
        const warnedAt = Number(pollFailureWarnedAt.get(key)) || 0
        if (warnedAt && now - warnedAt < POLL_FAILURE_MIN_MS) return
        pollFailureWarnedAt.set(key, now)
        if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
          console.warn(`${POLL_FAILURE_LOG_PREFIX}${key}`, detail)
        }
      } catch {
        // a reporting failure must not become a second failure
      }
    }
    const UNHANDLED_TEXT_LIMIT = 200
    function unhandledFallbackJson(value) {
      try {
        const seen = new WeakSet()
        const text = JSON.stringify(value, (key, item) => {
          if (item && typeof item === 'object') {
            if (seen.has(item)) return '[circular]'
            seen.add(item)
          }
          return item
        })
        return typeof text === 'string' ? text : ''
      } catch {
        return ''
      }
    }

    /** Any thrown reason -> raw (still unredacted) text. Never throws, never '' for null. */
    function unhandledReasonText(reason) {
      try {
        if (reason === null) return 'null'
        if (reason === undefined) return 'undefined'
        if (typeof reason === 'string') return reason
        if (typeof reason === 'object') {
          const message = typeof reason.message === 'string' ? reason.message : ''
          const name = typeof reason.name === 'string' ? reason.name : ''
          if (message || name) return name && name !== 'Error' ? `${name}: ${message || name}` : message || name
          const json = unhandledFallbackJson(reason)
          if (json) return json
        }
        const text = String(reason)
        return typeof text === 'string' ? text : ''
      } catch {
        return ''
      }
    }

    /**
     * Minimal client-side redaction. `lib/util.js`'s `redactText` is a host
     * module and a client part cannot import it, so this is the small subset the
     * guard needs: this machine's drive/absolute paths, `Bearer <token>`,
     * `token=...`-style assignments and URL userinfo.
     */
    function redactClientText(value) {
      let text = ''
      try {
        text = String(value === null || value === undefined ? '' : value)
      } catch {
        return ''
      }
      if (!text) return ''
      // Quote characters are spelled as \u escapes: build-client's
      // stripWholeLineComments has no regex-literal mode, and a raw quote or
      // backtick inside a regex would open a string/template it never closes.
      return text
        .replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@]*:[^\s/@]*)@/giu, '$1[redacted]@')
        .replace(/\b(bearer)\s+[A-Za-z0-9._~+/=-]+/giu, '$1 [redacted]')
        .replace(/(\b(?:access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|token|password|passwd|passphrase|secret)\b[\u0022\u0027]?\s*[=:]\s*)[^\s;,)\]}]+/giu, '$1[redacted]')
        .replace(/(?<![A-Za-z0-9_.+-])[A-Za-z]:[\\/][^\s\u0022\u0027;,)\]}]*/gu, '[local path]')
        // `?`/`#` end the path run: a query string is not part of the path, and
        // letting it be swallowed would hide the `token=` rule that ran above.
        .replace(/(^|[\s\u0022\u0027\u0060=(,\[])\/(?!\/)[^\s\u0022\u0027\u0060;,)\]}?#]+/gu, '$1[local path]')
    }

    /** Any thrown reason -> one readable, redacted, truncated sentence. Never throws. */
    function describeUnhandled(reason) {
      let text = ''
      try {
        text = redactClientText(unhandledReasonText(reason)).replace(/\s+/gu, ' ').trim()
      } catch {
        text = ''
      }
      if (!text) text = 'unknown error'
      if (text.length <= UNHANDLED_TEXT_LIMIT) return text
      return `${text.slice(0, UNHANDLED_TEXT_LIMIT)}…`
    }
