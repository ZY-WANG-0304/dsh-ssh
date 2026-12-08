// part: 20-api -- apiPath + filesFetchJson (own 15s timeout, external abort relay)
    // ── wire helpers ───────────────────────────────────────────────────────
    // `apiPath` is copied unchanged from the aggregate 20-api.js: the Host serves
    // plugin routes under `/api` when the client runs from the `dsh-app:`
    // protocol, and at the bare path in a browser tab.
    function apiPath(path) {
      return window.location && window.location.protocol === 'dsh-app:' ? `/api${path}` : path
    }

    const FILES_REQUEST_TIMEOUT_MS = 15000

    function filesHintText(data) {
      const zh = !String(document?.documentElement?.lang || '').toLowerCase().startsWith('en')
      const value = zh && typeof data?.hint === 'string' ? data.hint : data?.hintEn
      return typeof value === 'string' ? value : ''
    }

    /**
     * Files requests bypass the aggregate `api()` helper: a 15 s long poll must
     * not be aborted by that helper's own 15 s AbortController. Everything else
     * matches its error shape (`code`/`status`/`reason`/`hint`/`retryable`) and
     * it also throws when the envelope says `ok === false`.
     *
     * S4 seam: the copied 83-transfers.js / 84-remote-files.js parts call the
     * aggregate helper as `api(method, path, body)`. `filesFetchJson` already has
     * that exact call shape, so S4 only needs a one-line alias in its shard
     * (`const api = filesFetchJson`) instead of editing every call site.
     */
    async function filesFetchJson(method, path, body, options = {}) {
      const controller = new AbortController()
      const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : FILES_REQUEST_TIMEOUT_MS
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
          failure.hint = filesHintText(data)
          failure.retryable = data?.retryable
          throw failure
        }
        return data || {}
      } finally {
        clearTimeout(timer)
        if (external) external.removeEventListener('abort', relayAbort)
      }
    }

    // S4 seam: 83-transfers / 84-remote-files call the aggregate helper as
    // `api(method, path, body)`. `filesFetchJson` has that exact call shape (the
    // fourth parameter is optional options), so this one-line alias keeps every
    // copied call site verbatim instead of rewriting them to a different name.
    const api = filesFetchJson

