// part: 20-api -- apiPath + terminalFetchJson (long polls must outlive the shared 15s timeout)
    // ── wire helpers ────────────────────────────────────────────────────────
    // `apiPath` is copied unchanged from the aggregate 20-api.js: the Host serves
    // plugin routes under `/api` when the client runs from the `dsh-app:`
    // protocol, and at the bare path in a browser tab.
    function apiPath(path) {
      return window.location && window.location.protocol === 'dsh-app:' ? `/api${path}` : path
    }

    const TERMINAL_REQUEST_TIMEOUT_MS = 15000

    function terminalHintText(data) {
      const zh = !String(document?.documentElement?.lang || '').toLowerCase().startsWith('en')
      const value = zh && typeof data?.hint === 'string' ? data.hint : data?.hintEn
      return typeof value === 'string' ? value : ''
    }

    /**
     * Terminal requests bypass the shared `api()` helper: a 15 s long poll must
     * not be aborted by that helper's own 15 s AbortController. Everything else
     * matches its error shape (`code`/`status`/`reason`/`hint`/`retryable`).
     */
    async function terminalFetchJson(method, path, body, options = {}) {
      const controller = new AbortController()
      const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : TERMINAL_REQUEST_TIMEOUT_MS
      const timer = setTimeout(() => { try { controller.abort() } catch { /* already aborted */ } }, timeoutMs)
      const external = options.signal || null
      const relayAbort = () => { try { controller.abort() } catch { /* already aborted */ } }
      if (external) {
        if (external.aborted) relayAbort()
        else external.addEventListener('abort', relayAbort, { once: true })
      }
      try {
        const init = { method, headers: {}, signal: controller.signal }
        if (body !== undefined) {
          init.headers['content-type'] = 'application/json'
          init.body = JSON.stringify(body)
        }
        const response = await fetch(apiPath(path), init)
        const data = await response.json().catch(() => ({}))
        if (!response.ok || (data && data.ok === false)) {
          const failure = new Error(String(data?.error || data?.message || `HTTP ${response.status}`))
          failure.code = String(data?.code || '')
          failure.status = response.status
          failure.reason = String(data?.reason || data?.error || '')
          failure.hint = terminalHintText(data)
          failure.retryable = data?.retryable
          throw failure
        }
        return data || {}
      } finally {
        clearTimeout(timer)
        if (external) external.removeEventListener('abort', relayAbort)
      }
    }
