// part: 63-terminal-view -- xterm view, long/short poll scheduler, theme, clipboard
    // ── terminal view (spec D.5) ─────────────────────────────────────────────
    // One xterm instance per tab body, fed by a shared poll scheduler: the DSH
    // carrier has no terminal event stream, so output is read with the same
    // long-poll route the PTY manager exposes. Separate files hold the tab type
    // (61) and the stylesheet (32); this part owns everything that touches the
    // terminal DOM or the network.
    //
    // Scheduler invariants (D.5):
    //   * one read in flight per session, tracked in a module Map
    //   * at most TERMINAL_POLL_LIMIT long polls in flight globally (HTTP/1.1
    //     keeps ~6 sockets per host); overflow waits with「等待刷新」, input stays
    //     unblocked because it is a separate POST
    //   * a visible tab long-polls with waitMs 15000; a hidden but mounted tab
    //     short-polls waitMs 1000 roughly every 7 s (background-shortpoll) and
    //     never holds a slot; switching back cancels the timer and long-polls
    //     immediately from the cursor the short poll kept current
    //   * visibilitychange pauses every poll and the resume path reconciles with
    //     GET snapshot before long polling again
    // xterm's `DEFAULT_ANSI_COLORS`, byte for byte. These are data, not theme:
    // xterm renders the 16 ANSI slots from this table unless the theme overrides
    // them, and the native DSH terminal leaves them alone too. The shell
    // ThemePresenter publishes no ANSI colour tokens (only font size/family), so
    // there is nothing to read them from — dropping the table would repaint every
    // coloured shell prompt with xterm's built-in palette instead.
    const TERMINAL_ANSI_PALETTE = {
      black: '#2e3436',
      red: '#cc0000',
      green: '#4e9a06',
      yellow: '#c4a000',
      blue: '#3465a4',
      magenta: '#75507b',
      cyan: '#06989a',
      white: '#d3d7cf',
      brightBlack: '#555753',
      brightRed: '#ef2929',
      brightGreen: '#8ae234',
      brightYellow: '#fce94f',
      brightBlue: '#729fcf',
      brightMagenta: '#ad7fa8',
      brightCyan: '#34e2e2',
      brightWhite: '#eeeeec'
    }
    const TERMINAL_DEFAULT_FONT_SIZE = 13
    const TERMINAL_DEFAULT_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    const TERMINAL_MIN_FONT_SIZE = 8
    const TERMINAL_MAX_FONT_SIZE = 40
    const TERMINAL_FIT_DEBOUNCE_MS = 150
    const TERMINAL_INPUT_BATCH_MS = 16
    const TERMINAL_INPUT_CHUNK_BYTES = 48 * 1024
    // A dropped input POST keeps its keystrokes: they are re-queued ahead of
    // newer ones and retried once the transport is back (bounded backlog).
    const TERMINAL_INPUT_RETRY_MS = 400
    const TERMINAL_INPUT_BACKLOG_LIMIT = 128 * 1024
    const TERMINAL_LONG_WAIT_MS = 15000
    const TERMINAL_SHORT_WAIT_MS = 1000
    // terminal-background-shortpoll: a hidden tab keeps its screen alive with a
    // short poll every ~7 s (1 s wait + 6 s gap, ~9 reads/min instead of ~30).
    // Switching back cancels the timer and long-polls immediately with the same
    // cursor, so the first packet catches up; the extra latency is bounded and
    // never applies to the tab the user is looking at.
    const TERMINAL_SHORT_POLL_GAP_MS = 6000
    const TERMINAL_POLL_LIMIT = 4
    const TERMINAL_RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 10000]
    const TERMINAL_REQUEST_TIMEOUT_MS = 15000
    // A read waits on the Host, so its HTTP timeout must exceed waitMs instead
    // of racing it (the shared 20-api helper would abort every long poll).
    const TERMINAL_READ_TIMEOUT_SLACK_MS = 10000
    // w6-engine-ux F8: the engine chunk is a one-off network request with no
    // progress events (and the old-shell <script> fallback can stall with no
    // error at all), so without a deadline the view sits on
    // 「正在加载终端引擎…」forever -- a state with no Retry button. 20 s is well
    // above a slow first-open (~292 KB chunk) while short enough that a hung
    // request becomes a visible, retryable status. The deadline is status-only:
    // the load promise is never cancelled, so a late success still heals the tab
    // (see terminalEngineWatch below).
    const TERMINAL_ENGINE_LOAD_TIMEOUT_MS = 20000
    // ── screen reader mode (UI-A11Y-07) ─────────────────────────────────────
    // xterm's accessibility layer is opt-in: it mirrors every screen line into an
    // ARIA tree and slows large-output rendering, which normal users must not
    // pay for. The choice is a client-local preference (no store schema change):
    // default off, toggled from the terminal context menu, remembered in
    // localStorage. `term.options.screenReaderMode` is runtime-settable in xterm
    // 5.5, so a toggle does not recreate the terminal or lose the scrollback.
    const TERMINAL_SCREEN_READER_STORE = 'dsh-ssh-remote.terminal-screen-reader'

    function terminalScreenReaderEnabled() {
      try {
        return window.localStorage.getItem(TERMINAL_SCREEN_READER_STORE) === '1'
      } catch {
        // private mode / storage disabled: stay on the safe default (off)
        return false
      }
    }

    function terminalSetScreenReaderEnabled(enabled) {
      const on = Boolean(enabled)
      try {
        if (on) window.localStorage.setItem(TERMINAL_SCREEN_READER_STORE, '1')
        else window.localStorage.removeItem(TERMINAL_SCREEN_READER_STORE)
      } catch {
        // storage unavailable: the toggle still applies to the open terminal
      }
      return on
    }

    const terminalPollers = new Map()
    const terminalPollState = {
      installed: false,
      paused: false,
      slots: 0,
      onVisibility: null
    }

    // ── wire helpers ────────────────────────────────────────────────────────
    function terminalErrorText(error) {
      return String(error?.message || error?.reason || '')
    }

    function terminalErrorHint(error) {
      return String(error?.hint || '')
    }

    function terminalIsClosedError(error) {
      return String(error?.code || '') === 'terminal-closed' || Number(error?.status) === 404
    }

    function terminalHintText(data) {
      // i18n-02/U-06: read the plugin's effective language through
      // isEnglishUi() (explicit choice, else the host's <html lang>), never
      // documentElement.lang directly: that would ignore an explicit choice.
      const value = !isEnglishUi() && typeof data?.hint === 'string' ? data.hint : data?.hintEn
      return typeof value === 'string' ? value : ''
    }

    /**
     * Terminal requests bypass `api()`: a 15 s long poll must not be aborted by
     * the shared 15 s AbortController. Everything else matches its error shape.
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

    function terminalBytesToBase64(bytes) {
      let binary = ''
      const chunk = 0x8000
      for (let offset = 0; offset < bytes.length; offset += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(bytes.length, offset + chunk)))
      }
      return btoa(binary)
    }

    function terminalBase64ToBytes(text) {
      const binary = atob(String(text || ''))
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      return bytes
    }

    function terminalTextBytes(text) {
      const source = String(text || '')
      if (typeof TextEncoder === 'function') return new TextEncoder().encode(source)
      const bytes = []
      for (let index = 0; index < source.length; index += 1) {
        let code = source.charCodeAt(index)
        if (code >= 0xd800 && code <= 0xdbff && index + 1 < source.length) {
          const next = source.charCodeAt(index + 1)
          if (next >= 0xdc00 && next <= 0xdfff) {
            code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000
            index += 1
          }
        }
        if (code < 0x80) bytes.push(code)
        else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
        else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
        else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
      }
      return Uint8Array.from(bytes)
    }

    function terminalSnapshotBase64(value) {
      if (!value) return ''
      if (typeof value === 'string') return value
      return typeof value.base64 === 'string' ? value.base64 : ''
    }

    /**
     * Longest character prefix of `text` whose UTF-8 encoding fits `limitBytes`.
     * Chunking on character boundaries keeps a multi-byte character from being
     * split between two POSTs; the remote PTY still receives one byte stream.
     */
    function terminalInputPrefix(text, limitBytes) {
      const source = String(text || '')
      if (!source) return { head: '', rest: '' }
      let bytes = 0
      let index = 0
      for (const character of source) {
        const size = terminalTextBytes(character).length
        if (bytes + size > limitBytes && bytes > 0) break
        bytes += size
        index += character.length
      }
      if (index <= 0) return { head: '', rest: source }
      return { head: source.slice(0, index), rest: source.slice(index) }
    }

    function terminalResize(sessionId, cols, rows) {
      return terminalFetchJson('POST', '/ssh-remote/terminal/resize', { id: sessionId, cols, rows })
    }

    async function terminalSendInput(sessionId, text) {
      const bytes = terminalTextBytes(text)
      for (let offset = 0; offset < bytes.length; offset += TERMINAL_INPUT_CHUNK_BYTES) {
        const slice = bytes.subarray(offset, Math.min(bytes.length, offset + TERMINAL_INPUT_CHUNK_BYTES))
        await terminalFetchJson('POST', '/ssh-remote/terminal/input', { id: sessionId, data: terminalBytesToBase64(slice) })
      }
    }

    // ── theme ───────────────────────────────────────────────────────────────
    function terminalColorTransparent(value) {
      const text = String(value || '').trim()
      if (!text || text === 'transparent') return true
      return /^rgba?\([^)]*,\s*0\s*\)$/u.test(text) || /^[a-z]+\([^)]*\/\s*0\s*\)$/u.test(text)
    }

    // Last-resort literal, only reached when no computed style exists at all
    // (detached node in a test harness). The live path reads the DSH token.
    const TERMINAL_FALLBACK_BACKGROUND = '#1e1e1e'
    const TERMINAL_FALLBACK_FOREGROUND = 'rgb(212, 212, 212)'

    // Read a `--dsw-*` custom property off an element, same idiom as
    // `terminalFontSettings` below. Returns '' when the element is detached or
    // the token is not published, so callers can keep their own fallback.
    function terminalToken(element, name) {
      if (!element || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return ''
      try {
        const style = window.getComputedStyle(element)
        return String((style && style.getPropertyValue(name)) || '').trim()
      } catch {
        return ''
      }
    }

    // The terminal ground is the theme's base surface, and the text colour is the
    // theme's primary label — the same pair the surrounding pane paints with, so
    // the terminal stops carrying its own private dark palette. Both fall back to
    // the literal only when the tokens are unavailable.
    function terminalResolveBackground(node) {
      let element = node && node.nodeType === 1 ? node : null
      while (element) {
        let value = ''
        try { value = window.getComputedStyle(element).backgroundColor } catch { value = '' }
        if (!terminalColorTransparent(value)) return value
        element = element.parentElement
      }
      try {
        const body = window.getComputedStyle(document.body).backgroundColor
        if (!terminalColorTransparent(body)) return body
      } catch {
        // jsdom or an early render: fall through to the token/literal below
      }
      const token = terminalToken(node && node.nodeType === 1 ? node : null, '--dsw-alias-bg-base')
      if (token) return token
      return TERMINAL_FALLBACK_BACKGROUND
    }

    function terminalAlphaColor(color, alpha) {
      const text = String(color || '').trim()
      const match = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)/iu.exec(text)
      if (!match) return text
      return `rgba(${Number(match[1])}, ${Number(match[2])}, ${Number(match[3])}, ${alpha})`
    }

    function terminalThemeFromCss(container) {
      let foreground = ''
      if (container) {
        try { foreground = window.getComputedStyle(container).color || '' } catch { foreground = '' }
      }
      if (!foreground || terminalColorTransparent(foreground)) {
        foreground = terminalToken(container, '--dsw-alias-label-primary') || TERMINAL_FALLBACK_FOREGROUND
      }
      const background = terminalResolveBackground(container)
      return {
        ...TERMINAL_ANSI_PALETTE,
        background,
        foreground,
        cursor: foreground,
        cursorAccent: background,
        selectionBackground: terminalAlphaColor(foreground, 0.32),
        selectionInactiveBackground: terminalAlphaColor(foreground, 0.18),
        selectionForeground: background
      }
    }

    /**
     * Rebuild the theme object on a theme switch (MutationObserver on the
     * documentElement class/data attributes + the OS colour scheme) without
     * recreating the terminal, as D.5 requires.
     */
    function terminalWatchAppearance(apply) {
      let frame = 0
      let disposed = false
      const schedule = () => {
        if (disposed || frame) return
        if (typeof window.requestAnimationFrame === 'function') {
          frame = window.requestAnimationFrame(() => { frame = 0; if (!disposed) apply() })
        } else {
          frame = setTimeout(() => { frame = 0; if (!disposed) apply() }, 16)
        }
      }
      let observer = null
      if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
        observer = new MutationObserver(schedule)
        const attributes = ['class', 'style', 'data-theme', 'data-theme-source', 'data-ds-theme-source', 'data-ds-dark-theme', 'data-color-scheme']
        try { observer.observe(document.documentElement, { attributes: true, attributeFilter: attributes }) } catch { /* detached document */ }
        if (document.body) {
          try { observer.observe(document.body, { attributes: true, attributeFilter: attributes }) } catch { /* detached document */ }
        }
      }
      const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
      const onMedia = () => schedule()
      if (media && typeof media.addEventListener === 'function') media.addEventListener('change', onMedia)
      return () => {
        disposed = true
        if (frame) {
          if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frame)
          else clearTimeout(frame)
          frame = 0
        }
        if (observer) { try { observer.disconnect() } catch { /* already disconnected */ } }
        if (media && typeof media.removeEventListener === 'function') media.removeEventListener('change', onMedia)
      }
    }

    // ── terminal settings ───────────────────────────────────────────────────
    // The shell ThemePresenter writes the user's terminal font size/family to
    // `--dsh-terminal-font-size` / `--dsh-font-family-terminal` on <body>, so
    // reading the computed variables keeps the terminal in sync with Settings —
    // no private theme seat to guess at. The native terminal always appends its
    // own stack after the user's list (xterm resolves the first installed
    // family, so a lone "JetBrains Mono" would otherwise fall back to xterm's
    // built-in default instead of the app's). Empty list = the default stack.
    function terminalFontFamily(value) {
      const list = String(value || '').trim()
      if (!list) return TERMINAL_DEFAULT_FONT_FAMILY
      // De-duplicate on the stack, not on single families: a user list that
      // already ends in the app stack must not grow a second copy of it.
      const compact = list.replace(/\s+/gu, ' ')
      if (compact === TERMINAL_DEFAULT_FONT_FAMILY || compact.endsWith(`, ${TERMINAL_DEFAULT_FONT_FAMILY}`)) return list
      return `${list}, ${TERMINAL_DEFAULT_FONT_FAMILY}`
    }

    function terminalFontSettings(host) {
      let fontSize = TERMINAL_DEFAULT_FONT_SIZE
      let fontFamily = TERMINAL_DEFAULT_FONT_FAMILY
      try {
        const style = host && typeof window.getComputedStyle === 'function' ? window.getComputedStyle(host) : null
        if (style) {
          const size = Number.parseFloat(style.getPropertyValue('--dsh-terminal-font-size'))
          if (Number.isFinite(size) && size >= TERMINAL_MIN_FONT_SIZE && size <= TERMINAL_MAX_FONT_SIZE) fontSize = Math.round(size)
          fontFamily = terminalFontFamily(style.getPropertyValue('--dsh-font-family-terminal'))
        }
      } catch {
        // detached container: keep the spring-13 default
      }
      return { fontSize, fontFamily }
    }

    // ── clipboard ───────────────────────────────────────────────────────────
    async function terminalReadClipboard() {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          return String(await navigator.clipboard.readText())
        }
      } catch (error) {
        console.warn('[dsh-ssh-remote] clipboard read failed', error)
      }
      return ''
    }

    async function terminalWriteClipboard(text) {
      const value = String(text || '')
      if (!value) return false
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value)
          return true
        }
      } catch (error) {
        console.warn('[dsh-ssh-remote] clipboard write failed', error)
      }
      try {
        if (typeof hoverWriteClipboard === 'function') {
          await hoverWriteClipboard(value)
          return true
        }
      } catch (error) {
        console.warn('[dsh-ssh-remote] clipboard fallback failed', error)
      }
      return false
    }

    // ── address backfill ────────────────────────────────────────────────────
    /**
     * D.4: persist the new session id into the tab address so a refresh can
     * restore it. `replaceTab` is the only address-replacing API the right
     * sidebar exposes; it closes this tab and opens the same content with the
     * new address in its place (one clean mount, no history entry). Without it
     * the view keeps working from its in-memory id and only loses refresh
     * restore, which is the documented fallback.
     *
     * The tab id/actions must be captured during render (they come from the
     * slot's `useTabInfo` hook) and passed in; this function only runs later.
     */
    function terminalReplaceTabAddress(tabActions, tabId, address) {
      if (!address) return false
      try {
        if (!tabActions || typeof tabActions.openResource !== 'function' || !tabId) return false
        tabActions.openResource(String(address), { kind: TERMINAL_KIND, replaceTab: tabId })
        return true
      } catch (error) {
        console.warn('[dsh-ssh-remote] terminal address backfill failed', error)
        return false
      }
    }

    // ── poll scheduler ──────────────────────────────────────────────────────
    /**
     * Does this poller belong to a foreground tab? Deliberately ignores
     * `terminalPollState.paused`: terminalApplyPageVisibility snapshots it while
     * pausing, and the pause itself must not change the answer (w7a F-02 — asking
     * terminalPollerForeground() after setting `paused` always returned false and
     * turned the D.5 resume catch-up into dead code).
     */
    function terminalPollerWantsForeground(poller) {
      if (!poller || !poller.active) return false
      // `subscribers` is a Set (see terminalCreatePoller), so spread it before
      // the Array check. `Set.prototype.some` does not exist.
      return [...poller.subscribers].some((subscriber) => subscriber.visible)
    }

    function terminalPollerForeground(poller) {
      if (!poller || terminalPollState.paused) return false
      return terminalPollerWantsForeground(poller)
    }

    function terminalPollerStatus(poller) {
      if (poller.state === 'dead') return poller.lost ? { kind: 'lost' } : { kind: 'dead', exitCode: poller.exitCode }
      if (poller.state === 'closed') return { kind: 'closed' }
      // `reconnecting` is the client transport; `serverReconnecting` is the
      // Host re-opening the PTY after an SSH blip (read payload evidence).
      if (poller.reconnecting || poller.serverReconnecting) return { kind: 'reconnecting', retry: true }
      if (poller.waiting) return { kind: 'queued' }
      return { kind: 'live' }
    }

    function terminalPollerBroadcast(poller, method, ...args) {
      for (const subscriber of [...poller.subscribers]) {
        try {
          const handler = subscriber[method]
          if (typeof handler === 'function') handler(...args)
        } catch (error) {
          console.warn('[dsh-ssh-remote] terminal subscriber failed', error)
        }
      }
    }

    function terminalPollerNotifyStatus(poller) {
      terminalPollerBroadcast(poller, 'onStatus', terminalPollerStatus(poller))
    }

    function terminalCancelTimer(poller) {
      if (!poller || !poller.timer) return
      clearTimeout(poller.timer)
      poller.timer = 0
    }

    function terminalReleaseSlot(poller) {
      if (!poller.slot) return
      poller.slot = false
      terminalPollState.slots = Math.max(0, terminalPollState.slots - 1)
    }

    function terminalWakeWaiting() {
      if (terminalPollState.paused) return
      while (terminalPollState.slots < TERMINAL_POLL_LIMIT) {
        const candidates = [...terminalPollers.values()].filter((poller) => poller.waiting
          && poller.active
          && poller.state === 'live'
          && terminalPollerForeground(poller))
        if (candidates.length === 0) return
        candidates.sort((left, right) => right.activeAt - left.activeAt)
        let acquired = false
        for (const poller of candidates) {
          poller.waiting = false
          const slots = terminalPollState.slots
          terminalKick(poller)
          if (terminalPollState.slots > slots) {
            acquired = true
            break
          }
        }
        if (!acquired) return
      }
    }

    function terminalInstallPolling() {
      if (terminalPollState.installed) return
      terminalPollState.installed = true
      terminalPollState.paused = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      terminalPollState.onVisibility = () => terminalApplyPageVisibility()
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', terminalPollState.onVisibility)
    }

    function terminalMaybeUninstallPolling() {
      if ([...terminalPollers.values()].some((poller) => poller.active)) return
      if (!terminalPollState.installed) return
      terminalPollState.installed = false
      if (terminalPollState.onVisibility && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', terminalPollState.onVisibility)
      }
      terminalPollState.onVisibility = null
      terminalPollState.paused = false
      terminalPollState.slots = 0
    }

    function terminalApplyPageVisibility() {
      const hidden = typeof document !== 'undefined' && (document.visibilityState === 'hidden' || document.hidden === true)
      terminalPollState.paused = Boolean(hidden)
      if (hidden) {
        for (const poller of terminalPollers.values()) {
          if (!poller.active) continue
          // w7a F-02: snapshot the foreground state with the pause-independent
          // predicate. Asking terminalPollerForeground() here would always see
          // `paused = true` and remember false, so the resume branch below could
          // never reconcile.
          poller.pausedForeground = terminalPollerWantsForeground(poller)
          terminalCancelTimer(poller)
          poller.waiting = false
          if (poller.inFlight) { try { poller.inFlight.abort() } catch { /* already aborted */ } }
        }
        return
      }
      for (const poller of terminalPollers.values()) {
        if (!poller.active || poller.state !== 'live') continue
        // A foreground session was paused mid-long-poll, so its cursor can be
        // far behind: catch up with GET snapshot first (D.5「先追平再继续」).
        // A hidden-tab short poll only lost a second or two and can resume from
        // its cursor (the Host ring still holds the bytes).
        if (poller.pausedForeground) poller.reconcilePending = true
        poller.pausedForeground = false
        terminalKick(poller)
      }
    }

    function terminalCreatePoller(sessionId, cursor, state, title) {
      const poller = {
        sessionId,
        cursor: Math.max(0, Number(cursor) || 0),
        state: state === 'dead' || state === 'closed' ? state : 'live',
        exitCode: null,
        title: String(title || ''),
        subscribers: new Set(),
        active: false,
        disposed: false,
        slot: false,
        waiting: false,
        inFlight: null,
        timer: 0,
        attempts: 0,
        reconnecting: false,
        serverReconnecting: false,
        lost: false,
        reconcilePending: false,
        reconciling: false,
        pausedForeground: false,
        activeAt: Date.now()
      }
      terminalPollers.set(sessionId, poller)
      return poller
    }

    /**
     * Attach a view to the session's poller. The caller just fetched a
     * snapshot/open payload, so its cursor is authoritative; no catch-up read is
     * needed. Returns the detach closure for the view's unmount cleanup.
     */
    function terminalAttachPoller(options) {
      const sessionId = String(options.sessionId || '')
      const delegate = options.delegate
      if (!sessionId || !delegate) return () => {}
      let poller = terminalPollers.get(sessionId)
      const first = !poller
      if (!poller) {
        poller = terminalCreatePoller(sessionId, options.cursor, options.state, options.title)
      } else {
        // A remount resyncs from a fresh snapshot, so a read the old view left
        // in flight must not append bytes the new screen already contains.
        if (poller.inFlight) { try { poller.inFlight.abort() } catch { /* already aborted */ } }
        poller.cursor = Math.max(0, Number(options.cursor) || 0)
        poller.state = options.state === 'dead' || options.state === 'closed' ? options.state : 'live'
        poller.exitCode = null
        poller.attempts = 0
        poller.reconnecting = false
        poller.serverReconnecting = false
        poller.lost = false
        poller.disposed = false
        poller.reconcilePending = false
      }
      if (options.title) poller.title = String(options.title)
      delegate.visible = Boolean(delegate.visible)
      delegate.poller = poller
      poller.subscribers.add(delegate)
      poller.active = true
      poller.activeAt = Date.now()
      terminalInstallPolling()
      terminalPollerNotifyStatus(poller)
      if (poller.state !== 'live') return () => terminalDetachPoller(delegate)
      if (first) poller.activeAt = Date.now()
      terminalKick(poller)
      return () => terminalDetachPoller(delegate)
    }

    function terminalDetachPoller(delegate) {
      const poller = delegate?.poller
      if (!poller) return
      delegate.poller = null
      poller.subscribers.delete(delegate)
      poller.active = poller.subscribers.size > 0
      if (poller.active) return
      if (poller.inFlight) { try { poller.inFlight.abort() } catch { /* already aborted */ } }
      // w7a F-04: release this poller's global slot here, like the forget path
      // does. The aborted read's own release lands later and is a no-op because
      // terminalReleaseSlot() clears `slot`; waiting for it would let
      // terminalMaybeUninstallPolling() zero the ledger first, after which the
      // late release would decrement a slot a remounted poller now owns.
      if (poller.slot) terminalReleaseSlot(poller)
      terminalCancelTimer(poller)
      poller.waiting = false
      // The last view of a session dropped the poller: a remount re-fetches a
      // snapshot, so keeping an idle entry (e.g. the pre-backfill address after
      // replaceTab) would only leak one map slot per created session.
      terminalPollers.delete(poller.sessionId)
      terminalMaybeUninstallPolling()
      terminalWakeWaiting()
    }

    function terminalSetPollerVisible(delegate, visible) {
      const poller = delegate?.poller
      if (!poller || poller.state !== 'live') return
      const next = Boolean(visible)
      if (delegate.visible === next) return
      delegate.visible = next
      poller.activeAt = Date.now()
      if (next) {
        terminalCancelTimer(poller)
        terminalKick(poller)
        return
      }
      if (terminalPollerForeground(poller)) return
      terminalCancelTimer(poller)
      if (poller.inFlight) { try { poller.inFlight.abort() } catch { /* already aborted */ } }
    }

    function terminalRetryNow(delegate) {
      const poller = delegate?.poller
      if (!poller) return
      terminalCancelTimer(poller)
      poller.attempts = 0
      poller.reconcilePending = true
      terminalKick(poller)
    }

    function terminalForgetSession(sessionId) {
      const poller = terminalPollers.get(String(sessionId || ''))
      if (!poller) return
      poller.disposed = true
      poller.active = false
      terminalCancelTimer(poller)
      if (poller.inFlight) { try { poller.inFlight.abort() } catch { /* already aborted */ } }
      if (poller.slot) terminalReleaseSlot(poller)
      poller.subscribers.clear()
      terminalPollers.delete(poller.sessionId)
      terminalMaybeUninstallPolling()
      terminalWakeWaiting()
    }

    /** One scheduling step: reconcile, long poll, background short poll, or wait. */
    function terminalKick(poller) {
      if (!poller || poller.disposed || !poller.active || poller.state !== 'live') return
      if (terminalPollState.paused) return
      if (poller.inFlight || poller.timer || poller.reconciling) return
      if (poller.reconcilePending) {
        poller.reconcilePending = false
        void terminalReconcile(poller)
        return
      }
      if (terminalPollerForeground(poller)) {
        if (terminalPollState.slots >= TERMINAL_POLL_LIMIT) {
          if (!poller.waiting) {
            poller.waiting = true
            terminalPollerNotifyStatus(poller)
          }
          return
        }
        if (poller.waiting) {
          poller.waiting = false
          terminalPollerNotifyStatus(poller)
        }
        terminalPollState.slots += 1
        poller.slot = true
        void terminalRead(poller, TERMINAL_LONG_WAIT_MS)
        return
      }
      // Hidden tab: one short poll per ~7 s, outside the global slot budget
      // (terminal-background-shortpoll). The timer is cancelled the moment the
      // tab becomes foreground again (terminalSetPollerVisible), which also
      // aborts a short read in flight, so the switch back to a long poll is
      // immediate and the cursor never needs a snapshot catch-up.
      poller.timer = setTimeout(() => {
        poller.timer = 0
        if (!poller.active || poller.state !== 'live' || terminalPollState.paused) return
        if (terminalPollerForeground(poller)) {
          terminalKick(poller)
          return
        }
        void terminalRead(poller, TERMINAL_SHORT_WAIT_MS)
      }, TERMINAL_SHORT_POLL_GAP_MS)
    }

    async function terminalRead(poller, waitMs) {
      if (poller.disposed || !poller.active) {
        terminalReleaseSlot(poller)
        return
      }
      const controller = new AbortController()
      poller.inFlight = controller
      poller.activeAt = Date.now()
      let packet = null
      let failure = null
      try {
        const path = `/ssh-remote/terminal/read?id=${encodeURIComponent(poller.sessionId)}&cursor=${poller.cursor}&waitMs=${waitMs}`
        packet = await terminalFetchJson('GET', path, undefined, {
          signal: controller.signal,
          timeoutMs: waitMs + TERMINAL_READ_TIMEOUT_SLACK_MS
        })
      } catch (error) {
        failure = error
      }
      if (poller.inFlight === controller) poller.inFlight = null
      terminalReleaseSlot(poller)
      terminalWakeWaiting()
      if (poller.disposed || !poller.active) return
      if (failure) {
        if (failure.name === 'AbortError' && (terminalPollState.paused || !terminalPollerForeground(poller))) {
          // Pause/visibility or tab-switch aborted the request; resume paths kick.
          terminalKick(poller)
          return
        }
        terminalReadFailed(poller, failure)
        return
      }
      if (controller.signal.aborted) {
        terminalKick(poller)
        return
      }
      if (poller.reconnecting) {
        // Output is only corrected by the snapshot after a dropped connection.
        poller.reconnecting = false
        poller.attempts = 0
        poller.reconcilePending = true
        terminalKick(poller)
        return
      }
      terminalApplyRead(poller, packet)
      if (poller.state === 'live' && !poller.disposed && poller.active) terminalKick(poller)
    }

    function terminalReadFailed(poller, failure) {
      if (terminalIsClosedError(failure)) {
        terminalPollerSetState(poller, 'closed')
        return
      }
      poller.reconnecting = true
      poller.attempts += 1
      terminalPollerNotifyStatus(poller)
      const delay = TERMINAL_RECONNECT_DELAYS[Math.min(poller.attempts - 1, TERMINAL_RECONNECT_DELAYS.length - 1)]
      terminalCancelTimer(poller)
      poller.timer = setTimeout(() => {
        poller.timer = 0
        terminalKick(poller)
      }, delay)
    }

    function terminalApplyRead(poller, packet) {
      if (!packet || typeof packet !== 'object') return
      const title = typeof packet.title === 'string' ? packet.title : ''
      if (title && title !== poller.title) {
        poller.title = title
        terminalPollerBroadcast(poller, 'onTitle', title)
      }
      if (packet.reset && typeof packet.reset === 'object') {
        const next = Number(packet.reset.cursor)
        if (Number.isFinite(next) && next >= 0) poller.cursor = next
        terminalPollerBroadcast(poller, 'onReset', terminalSnapshotBase64(packet.reset), poller.cursor)
      } else {
        const next = Number(packet.cursor)
        if (Number.isFinite(next) && next >= 0) poller.cursor = next
        const chunks = Array.isArray(packet.data) ? packet.data : []
        for (const chunk of chunks) {
          if (typeof chunk === 'string' && chunk) terminalPollerBroadcast(poller, 'onData', chunk)
        }
      }
      const state = String(packet.state || 'live')
      if (state !== 'live') {
        // Render the last bytes first: the Host clears `reconnecting` when it
        // gives up, so the evidence must be captured from the previous packet.
        terminalPollerSetState(poller, state, packet.exitCode)
        return
      }
      // Host-side blip evidence: the PTY is being re-opened for this session.
      // The bytes/screen are intact, so only the status copy changes.
      const serverReconnecting = packet.reconnecting === true
      if (serverReconnecting !== poller.serverReconnecting) {
        poller.serverReconnecting = serverReconnecting
        terminalPollerNotifyStatus(poller)
      }
    }

    function terminalPollerSetState(poller, state, exitCode) {
      const wasReconnecting = poller.serverReconnecting === true
      poller.state = state === 'dead' ? 'dead' : 'closed'
      poller.serverReconnecting = false
      const code = Number(exitCode)
      poller.exitCode = Number.isFinite(code) ? code : null
      // A dead session without an exit code right after a Host reconnect means
      // the SSH transport never came back: say 已断开, not 远端进程已结束.
      poller.lost = poller.state === 'dead' && poller.exitCode === null && wasReconnecting
      terminalCancelTimer(poller)
      if (poller.inFlight) { try { poller.inFlight.abort() } catch { /* already aborted */ } }
      poller.waiting = false
      terminalPollerNotifyStatus(poller)
      if (!poller.active) terminalPollers.delete(poller.sessionId)
    }

    /** GET snapshot: the cursor catch-up used after pauses and reconnects. */
    async function terminalReconcile(poller) {
      if (poller.disposed || !poller.active || poller.state !== 'live' || poller.reconciling) return
      // A snapshot resets the screen, so it must never interleave with a read:
      // the flag keeps terminalKick from starting one while this is in flight.
      poller.reconciling = true
      let data = null
      let failure = null
      try {
        data = await terminalFetchJson('GET', `/ssh-remote/terminal/snapshot?id=${encodeURIComponent(poller.sessionId)}`, undefined, {
          timeoutMs: TERMINAL_REQUEST_TIMEOUT_MS
        })
      } catch (error) {
        failure = error
      }
      poller.reconciling = false
      if (poller.disposed || !poller.active) return
      if (failure) {
        if (terminalIsClosedError(failure)) {
          terminalPollerSetState(poller, 'closed')
          return
        }
        poller.reconnecting = true
        poller.attempts += 1
        terminalPollerNotifyStatus(poller)
        const delay = TERMINAL_RECONNECT_DELAYS[Math.min(poller.attempts - 1, TERMINAL_RECONNECT_DELAYS.length - 1)]
        terminalCancelTimer(poller)
        poller.timer = setTimeout(() => {
          poller.timer = 0
          poller.reconcilePending = true
          terminalKick(poller)
        }, delay)
        return
      }
      poller.reconnecting = false
      poller.attempts = 0
      poller.activeAt = Date.now()
      const next = Number(data.cursor)
      if (Number.isFinite(next) && next >= 0) poller.cursor = next
      const title = typeof data.title === 'string' ? data.title : ''
      if (title && title !== poller.title) {
        poller.title = title
        terminalPollerBroadcast(poller, 'onTitle', title)
      }
      terminalPollerBroadcast(poller, 'onReset', terminalSnapshotBase64(data.snapshot), poller.cursor)
      const state = String(data.state || 'live')
      if (state !== 'live') {
        terminalPollerSetState(poller, state)
        return
      }
      const serverReconnecting = data.reconnecting === true
      if (serverReconnecting !== poller.serverReconnecting) {
        poller.serverReconnecting = serverReconnecting
        terminalPollerNotifyStatus(poller)
      }
      terminalPollerNotifyStatus(poller)
      terminalKick(poller)
    }

    // ── status bar copy ─────────────────────────────────────────────────────
    function terminalStatusText(status) {
      const kind = String(status?.kind || '')
      if (kind === 'dead') {
        return status?.exitCode === null || status?.exitCode === undefined
          ? t('terminal.deadUnknown')
          : t('terminal.dead', { code: status.exitCode })
      }
      if (kind === 'closed') return t('terminal.closed')
      if (kind === 'lost') return t('terminal.lost')
      if (kind === 'reconnecting' || kind === 'restoring') return t('terminal.reconnecting')
      if (kind === 'engine') return t('terminal.engineLoading')
      if (kind === 'engineFailed') return t('terminal.engineFailed')
      if (kind === 'queued') return t('terminal.waiting')
      if (kind === 'limit') return t('terminal.limit')
      if (kind === 'offline') return t('terminal.offline')
      if (kind === 'failed') return t('terminal.openFailed')
      if (kind === 'invalid') return t('terminal.invalidAddress')
      return t('terminal.connecting')
    }

    function terminalStatusDetail(status) {
      const parts = []
      const hint = String(status?.hint || '').trim()
      const detail = String(status?.detail || '').trim()
      if (hint) parts.push(hint)
      if (detail && detail !== hint) parts.push(detail)
      return parts.join(' · ')
    }

    // ── context menu ────────────────────────────────────────────────────────
    function terminalContextMenuItems(hasSelection) {
      return [
        { id: 'copy', label: t('terminal.copy'), disabled: !hasSelection },
        { id: 'paste', label: t('terminal.paste') },
        { id: 'clear', label: t('terminal.clear') },
        // UI-A11Y-07: opt-in switch, labelled with the action it will perform.
        {
          id: 'screenReader',
          label: terminalScreenReaderEnabled() ? t('terminal.screenReaderOff') : t('terminal.screenReaderOn')
        }
      ]
    }

    /**
     * Primitives Menu (D.5) positioned at the pointer: the shell Menu takes
     * `anchorPoint` in client-viewport coordinates, the wrapper fallback paints
     * the same rows on a fixed surface for shells without that atom.
     */
    function TerminalContextMenu(props) {
      const point = props.point
      const items = terminalContextMenuItems(Boolean(props.hasSelection))
      const labelOf = (id) => {
        const item = items.find((row) => row.id === id)
        return item ? item.label : ''
      }
      const select = (id) => {
        props.onClose()
        props.onSelect(id)
      }
      if (DshUI && typeof DshUI.Menu === 'function') {
        return h(DshUI.Menu, {
          open: true,
          anchor: null,
          portal: true,
          autoFocus: true,
          contextual: true,
          anchorPoint: { x: point.x, y: point.y },
          items,
          onClose: props.onClose,
          onSelect: select
        })
      }
      return h('div', {
        className: 'sshR-menu sshR-terminal-menu',
        role: 'menu',
        style: { left: `${point.x}px`, top: `${point.y}px` }
      }, items.map((item) => h('button', {
        key: item.id,
        type: 'button',
        role: 'menuitem',
        className: 'sshR-menu-item',
        disabled: Boolean(item.disabled),
        onClick: () => select(item.id)
      }, labelOf(item.id))))
    }

    // ── lazy engine watchdog ────────────────────────────────────────────────
    /**
     * Bounded wait for the on-demand terminal engine chunk (w6-engine-ux F8).
     *
     * The chunk request can hang instead of failing (a dead network, or a stale
     * shell whose <script> fallback never fires load/error). This watcher turns
     * the deadline into one retryable status: on timeout it reports the failure
     * but KEEPS listening, because the underlying promise is not cancelled -- a
     * `require.async`/`<script>` load has no abort handle we own -- and a late
     * success still lands in the page cache. The same subscription heals a tab
     * whose load already failed while another tab later succeeds, so a failed
     * tab follows the page instead of needing a manual Retry per tab.
     *
     * @param {object} options
     * @param {() => Promise<object>} options.load shared page-level loader
     *   (loadTerminalVendor in 05-vendor-xterm.js).
     * @param {(listener: () => void) => () => void} options.subscribe page-level
     *   engine-ready notification (onTerminalVendorReady in 05-vendor-xterm.js).
     * @param {number} options.timeoutMs deadline for the first attempt.
     * @param {() => void} options.onReady engine landed: remount the terminal.
     * @param {(error: Error) => void} options.onFailed the load failed or stalled.
     * @returns {() => void} disposer for the mount effect: clears the deadline and
     *   drops the subscription; any late callback is ignored.
     */
    function terminalEngineWatch(options) {
      const { load, subscribe, timeoutMs, onReady, onFailed } = options
      let timer = 0
      let unsubscribe = null
      let ready = false
      let reported = false
      const stopTimer = () => {
        if (!timer) return
        clearTimeout(timer)
        timer = 0
      }
      const dropSubscription = () => {
        const drop = unsubscribe
        unsubscribe = null
        if (typeof drop !== 'function') return
        try { drop() } catch { /* already dropped */ }
      }
      const land = () => {
        if (ready) return
        ready = true
        stopTimer()
        dropSubscription()
        onReady()
      }
      const fail = (error) => {
        if (ready || reported) return
        reported = true
        stopTimer()
        // The subscription stays: a later success in another tab must heal this one.
        onFailed(error)
      }
      unsubscribe = subscribe(land)
      timer = setTimeout(() => {
        timer = 0
        fail(new Error(`terminal engine chunk load timed out after ${timeoutMs} ms`))
      }, timeoutMs)
      try {
        load().then(land, fail)
      } catch (error) {
        // loadTerminalVendor() always returns a promise; keep the failure state
        // reachable even if a future loader breaks that contract.
        fail(error)
      }
      return () => {
        ready = true
        stopTimer()
        dropSubscription()
      }
    }

    // ── xterm view ──────────────────────────────────────────────────────────
    function TerminalView(props) {
      const address = typeof props?.address === 'string' ? props.address : ''
      const visible = props?.visible !== false
      const visibleRef = useRef(visible)
      visibleRef.current = visible
      const hostRef = useRef(null)
      const runtimeRef = useRef({ term: null, fit: null, delegate: null, reopen: null, retry: null, restoreFocus: null, tabId: '', tabActions: null })
      // Slot props are hooks; capture the plain tab id/actions during render and
      // use the captured pair later (the backfill runs outside render).
      runtimeRef.current.tabId = String(props?.tabId || '')
      runtimeRef.current.tabActions = props?.tabActions || null
      const [status, setStatus] = useState({ kind: 'connecting' })
      const [menu, setMenu] = useState(null)
      // C7/F-02: the terminal engine arrives as a lazy chunk, so mounting may have
      // to wait for one fetch. The counter re-runs the mount effect once it lands.
      const [engineEpoch, setEngineEpoch] = useState(0)

      useEffect(() => {
        const host = hostRef.current
        if (!host) return undefined
        const coords = parseTerminalAddress(address)
        let alive = true
        let term = null
        let fitAddon = null
        let resizeObserver = null
        let sessionId = ''
        let sessionState = 'live'
        let sentCols = 0
        let sentRows = 0
        let inputBuffer = ''
        let inputTimer = 0
        let inputSending = false
        let inputRetryTimer = 0
        let fitTimer = 0
        let detach = null
        let delegate = null
        const pending = new AbortController()
        const timers = new Set()

        const later = (callback, delay) => {
          const id = setTimeout(() => {
            timers.delete(id)
            if (alive) callback()
          }, delay)
          timers.add(id)
          return id
        }
        const setLiveStatus = (next) => { if (alive) setStatus(next) }

        // C7/F-02: has the terminal engine chunk landed yet? The first terminal of
        // the page fetches it here (one download for every later tab); a failed
        // fetch is a visible retryable status, never a white pane.
        const engine = terminalVendorReady()
        if (!engine) {
          setStatus({ kind: 'engine' })
          let cancelled = false
          // w6-engine-ux F8: bounded wait + page-level ready subscription. A
          // stalled request becomes engineFailed after the deadline instead of
          // 「正在加载终端引擎…」forever, and a failed tab recovers on its own when
          // any other tab (or the stalled request itself) brings the engine in.
          const stopEngineWatch = terminalEngineWatch({
            load: loadTerminalVendor,
            subscribe: onTerminalVendorReady,
            timeoutMs: TERMINAL_ENGINE_LOAD_TIMEOUT_MS,
            onReady: () => {
              if (cancelled || !alive) return
              setEngineEpoch((value) => value + 1)
            },
            onFailed: (error) => {
              if (cancelled || !alive) return
              console.warn('[dsh-ssh-remote] terminal engine failed to load', error)
              setLiveStatus({ kind: 'engineFailed', detail: terminalErrorText(error), hint: t('terminal.engineHint') })
            }
          })
          runtimeRef.current.retry = () => {
            if (cancelled) return
            // A stalled request can stay pending in 05's single-flight slot
            // forever; drop the slot so this retry issues a fresh request instead
            // of re-waiting on the same hung promise. The old attempt is not
            // cancelled and still publishes if it ever lands.
            terminalVendorRetryLoad()
            setEngineEpoch((value) => value + 1)
          }
          return () => {
            cancelled = true
            alive = false
            stopEngineWatch()
            runtimeRef.current.retry = null
          }
        }

        const currentGeometry = () => ({
          cols: Math.max(2, Number(term?.cols) || 0),
          rows: Math.max(2, Number(term?.rows) || 0)
        })

        const measure = () => {
          if (!alive || !term || !fitAddon || !host.isConnected) return
          if (host.clientWidth < 2 || host.clientHeight < 2) return
          try { fitAddon.fit() } catch { /* hidden pane: the observer retries */ }
        }

        const scheduleFit = () => {
          if (!alive) return
          if (fitTimer) clearTimeout(fitTimer)
          fitTimer = setTimeout(() => { fitTimer = 0; if (alive) measure() }, TERMINAL_FIT_DEBOUNCE_MS)
        }

        const sendResize = () => {
          if (!alive || !term || !sessionId || sessionState !== 'live') return
          const geometry = currentGeometry()
          if (geometry.cols === sentCols && geometry.rows === sentRows) return
          sentCols = geometry.cols
          sentRows = geometry.rows
          void terminalResize(sessionId, geometry.cols, geometry.rows)
            .catch((error) => console.warn('[dsh-ssh-remote] terminal resize failed', error))
        }

        const writeSnapshot = (base64) => {
          if (!term || !base64) return
          try { term.write(terminalBase64ToBytes(base64)) } catch (error) {
            console.warn('[dsh-ssh-remote] terminal snapshot write failed', error)
          }
        }

        const cancelInputRetry = () => {
          if (!inputRetryTimer) return
          clearTimeout(inputRetryTimer)
          timers.delete(inputRetryTimer)
          inputRetryTimer = 0
        }

        /**
         * Drain the input backlog one POST-sized slice at a time. A slice is
         * removed from the buffer only after its POST resolves, so a dropped
         * request puts the same text back at the front and nothing is lost or
         * reordered (S.6: no lost input on a blip).
         */
        const pumpInput = () => {
          if (inputTimer) { clearTimeout(inputTimer); inputTimer = 0 }
          if (!alive || inputSending) return
          if (!inputBuffer || !sessionId || sessionState !== 'live') return
          const text = terminalTextBytes(inputBuffer).length <= TERMINAL_INPUT_CHUNK_BYTES
            ? inputBuffer
            : terminalInputPrefix(inputBuffer, TERMINAL_INPUT_CHUNK_BYTES).head
          if (!text) return
          inputBuffer = inputBuffer.slice(text.length)
          inputSending = true
          void terminalSendInput(sessionId, text)
            .then(() => {
              inputSending = false
              if (!alive) return
              if (inputBuffer) { pumpInput(); return }
              cancelInputRetry()
            })
            .catch((error) => {
              inputSending = false
              if (!alive) return
              inputBuffer = text + inputBuffer
              if (inputBuffer.length > TERMINAL_INPUT_BACKLOG_LIMIT) {
                inputBuffer = inputBuffer.slice(-TERMINAL_INPUT_BACKLOG_LIMIT)
              }
              // A closed/dead session cannot accept the backlog; the poller's
              // status path shows the state and Reopen starts a new shell.
              if (terminalIsClosedError(error)) return
              console.warn('[dsh-ssh-remote] terminal input failed', error)
              if (inputRetryTimer) return
              inputRetryTimer = later(() => { inputRetryTimer = 0; pumpInput() }, TERMINAL_INPUT_RETRY_MS)
            })
        }

        const scheduleInput = (text) => {
          if (!text) return
          inputBuffer += text
          if (inputBuffer.length > TERMINAL_INPUT_BACKLOG_LIMIT) {
            inputBuffer = inputBuffer.slice(-TERMINAL_INPUT_BACKLOG_LIMIT)
          }
          if (inputTimer) return
          inputTimer = setTimeout(() => { inputTimer = 0; pumpInput() }, TERMINAL_INPUT_BATCH_MS)
        }

        const attachSession = (id, cursor, state) => {
          sessionId = id
          sessionState = state === 'dead' || state === 'closed' ? state : 'live'
          if (detach) { detach(); detach = null }
          delegate = {
            visible: visibleRef.current,
            onData: (base64) => writeSnapshot(base64),
            onReset: (base64) => {
              if (!alive || !term) return
              try { term.reset() } catch { /* disposed */ }
              writeSnapshot(base64)
            },
            onStatus: (next) => {
              if (!alive) return
              const kind = String(next?.kind || '')
              if (kind === 'dead' || kind === 'closed') sessionState = kind
              else if (kind === 'lost') sessionState = 'dead'
              else if (kind === 'live') sessionState = 'live'
              setStatus(kind === 'live' ? { kind: 'live' } : { ...next })
            },
            onTitle: (text) => { if (text) terminalRememberTitle(id, text) }
          }
          detach = terminalAttachPoller({ sessionId: id, cursor, state: sessionState, title: '' , delegate })
          runtimeRef.current.delegate = delegate
          runtimeRef.current.retry = () => terminalRetryNow(delegate)
          // A foreground tab reattached (open/restore) resumes typing at once.
          if (visibleRef.current) runtimeRef.current.restoreFocus?.()
        }

        const restoreSession = async (id) => {
          setLiveStatus({ kind: 'connecting' })
          try {
            const data = await terminalFetchJson('GET', `/ssh-remote/terminal/snapshot?id=${encodeURIComponent(id)}`, undefined, {
              signal: pending.signal,
              timeoutMs: TERMINAL_REQUEST_TIMEOUT_MS
            })
            if (!alive) return
            sessionId = id
            sessionState = data.state === 'dead' || data.state === 'closed' ? data.state : 'live'
            if (term) { try { term.reset() } catch { /* disposed */ } }
            writeSnapshot(terminalSnapshotBase64(data.snapshot))
            terminalRememberSessionAddress(coords, id, data.title)
            if (data.title) terminalRememberTitle(id, data.title)
            attachSession(id, Number(data.cursor) || 0, sessionState)
          } catch (error) {
            if (!alive || pending.signal.aborted) return
            if (terminalIsClosedError(error)) {
              // D.5 restore: the page refresh found the session already gone. Do
              // not silently mint a new PTY — show 「会话已结束」 and let the
              // 「重新打开」 action reopen at the saved cwd.
              terminalPurgeSessionAddress(coords)
              sessionState = 'closed'
              setLiveStatus({ kind: 'closed' })
              return
            }
            setLiveStatus({ kind: 'reconnecting', detail: terminalErrorText(error), hint: terminalErrorHint(error), retry: true })
            runtimeRef.current.retry = () => { if (alive) void restoreSession(id) }
          }
        }

        const createSession = async () => {
          setLiveStatus({ kind: 'connecting' })
          measure()
          const geometry = currentGeometry()
          try {
            const data = await terminalFetchJson('POST', '/ssh-remote/terminal/open', {
              hostId: coords.hostId,
              cwd: coords.cwd,
              cols: geometry.cols,
              rows: geometry.rows
            }, { signal: pending.signal, timeoutMs: 30000 })
            if (!alive) return
            const id = String(data.id || '')
            if (!id) throw Object.assign(new Error('terminal open returned no id'), { code: 'terminal-open-failed' })
            sessionId = id
            sessionState = data.state === 'dead' || data.state === 'closed' ? data.state : 'live'
            const cols = Number(data.cols)
            const rows = Number(data.rows)
            if (Number.isFinite(cols) && cols >= 2) sentCols = cols
            if (Number.isFinite(rows) && rows >= 2) sentRows = rows
            if (term) { try { term.reset() } catch { /* disposed */ } }
            writeSnapshot(terminalSnapshotBase64(data.snapshot))
            terminalRememberSessionAddress(coords, id, data.title)
            if (data.title) terminalRememberTitle(id, data.title)
            attachSession(id, Number(data.cursor) || 0, sessionState)
            // Write the session id back into the address for refresh restore.
            const backfill = terminalAddress(coords.hostId, id, coords.cwd)
            later(() => {
              if (!alive || !sessionId) return
              terminalReplaceTabAddress(runtimeRef.current.tabActions, runtimeRef.current.tabId, backfill)
            }, 0)
          } catch (error) {
            if (!alive || pending.signal.aborted) return
            if (terminalIsClosedError(error)) { setLiveStatus({ kind: 'closed' }); return }
            const code = String(error?.code || '')
            const kind = code === 'terminal-limit' ? 'limit' : code === 'terminal-offline' ? 'offline' : 'failed'
            setLiveStatus({
              kind,
              detail: terminalErrorText(error),
              hint: terminalErrorHint(error),
              retry: kind !== 'limit'
            })
          }
        }

        runtimeRef.current.reopen = () => {
          if (!alive) return
          if (detach) { detach(); detach = null }
          sessionId = ''
          sessionState = 'live'
          sentCols = 0
          sentRows = 0
          inputBuffer = ''
          if (inputTimer) { clearTimeout(inputTimer); inputTimer = 0 }
          if (term) { try { term.reset() } catch { /* disposed */ } }
          void createSession()
        }

        // C7/F-02: the engine chunk is already loaded (or this effect is running
        // again after it landed); the body below is the pre-chunk code unchanged.
        const { XTerm, FitAddon } = engine

        // 1. Build the terminal on the fresh theme, then fit before opening the
        //    remote session so the first POST open already carries the real size.
        const settings = terminalFontSettings(host)
        term = new XTerm({
          cursorBlink: true,
          fontSize: settings.fontSize,
          fontFamily: settings.fontFamily,
          minimumContrastRatio: 4.5,
          scrollback: 5000,
          allowProposedApi: false,
          // UI-A11Y-07: opt-in; see terminalScreenReaderEnabled(). A screen
          // reader user turns this on from the context menu, and the preference
          // sticks for the next terminal.
          screenReaderMode: terminalScreenReaderEnabled(),
          theme: terminalThemeFromCss(host)
        })
        fitAddon = new FitAddon()
        term.loadAddon(fitAddon)
        try { term.open(host) } catch (error) {
          console.warn('[dsh-ssh-remote] terminal open failed', error)
        }
        runtimeRef.current.term = term
        runtimeRef.current.fit = fitAddon

        const resizeSubscription = term.onResize(() => sendResize())
        const dataSubscription = term.onData((data) => scheduleInput(data))

        // D.5: focus belongs to the shell while the tab is open. Clicks on the
        // wrapper or scrollbars land outside xterm's textarea; put the caret
        // back so the next keystroke is not swallowed.
        runtimeRef.current.restoreFocus = () => {
          if (!alive || !term || !term.textarea || !visibleRef.current) return
          try { term.focus() } catch { /* disposed */ }
        }
        const onFocusIn = (event) => {
          if (!alive || !term) return
          if (event.target === term.textarea) return
          const selection = term.getSelection()
          if (selection) return
          runtimeRef.current.restoreFocus()
        }
        host.addEventListener('focusin', onFocusIn)

        // D.5 / D.6: only the two clipboard chords are intercepted; Ctrl+C and
        // every other key reach the remote shell through xterm's default path.
        term.attachCustomKeyEventHandler((event) => {
          if (event.type !== 'keydown') return true
          if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return true
          const key = String(event.key || '').toLowerCase()
          if (key === 'c') {
            const selection = term ? term.getSelection() : ''
            if (!selection) return true
            event.preventDefault()
            void terminalWriteClipboard(selection)
            return false
          }
          if (key === 'v') {
            event.preventDefault()
            void terminalReadClipboard().then((text) => {
              if (!text || !alive || !term) return
              try { term.paste(text) } catch { /* disposed */ }
              try { term.focus() } catch { /* disposed */ }
            })
            return false
          }
          return true
        })

        measure()
        if (typeof ResizeObserver === 'function') {
          resizeObserver = new ResizeObserver(() => scheduleFit())
          try { resizeObserver.observe(host) } catch { /* detached node */ }
        }

        let applyFrame = 0
        const stopAppearance = terminalWatchAppearance(() => {
          if (!alive || !term) return
          const next = terminalFontSettings(host)
          let changed = false
          if (term.options.fontSize !== next.fontSize) {
            try { term.options.fontSize = next.fontSize } catch { /* disposed */ }
            changed = true
          }
          if (term.options.fontFamily !== next.fontFamily) {
            try { term.options.fontFamily = next.fontFamily } catch { /* disposed */ }
            changed = true
          }
          try { term.options.theme = terminalThemeFromCss(host) } catch { /* disposed */ }
          if (changed) measure()
          else if (!applyFrame) applyFrame = window.requestAnimationFrame(() => { applyFrame = 0; measure() })
        })

        const onContextMenu = (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (!term) return
          setMenu({
            x: Math.max(4, Math.min(event.clientX, Math.max(4, window.innerWidth - 180))),
            y: Math.max(4, Math.min(event.clientY, Math.max(4, window.innerHeight - 132))),
            hasSelection: Boolean(term.getSelection())
          })
        }
        host.addEventListener('contextmenu', onContextMenu)

        if (!coords || !coords.hostId || !coords.cwd) {
          setLiveStatus({ kind: 'invalid' })
        } else {
          const hint = terminalRecallSessionAddress(coords)
          const candidate = String(coords.sessionId || hint?.sessionId || '')
          if (candidate) void restoreSession(candidate)
          else void createSession()
        }

        return () => {
          alive = false
          try { pending.abort() } catch { /* already aborted */ }
          const rest = inputBuffer
          inputBuffer = ''
          inputSending = false
          inputRetryTimer = 0
          if (inputTimer) { clearTimeout(inputTimer); inputTimer = 0 }
          if (rest && sessionId) {
            void terminalSendInput(sessionId, rest).catch(() => {})
          }
          for (const id of [...timers]) clearTimeout(id)
          timers.clear()
          if (fitTimer) { clearTimeout(fitTimer); fitTimer = 0 }
          if (applyFrame && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(applyFrame)
          if (resizeObserver) { try { resizeObserver.disconnect() } catch { /* already disconnected */ } }
          try { stopAppearance() } catch { /* already stopped */ }
          host.removeEventListener('contextmenu', onContextMenu)
          host.removeEventListener('focusin', onFocusIn)
          if (detach) { try { detach() } catch { /* already detached */ } }
          detach = null
          delegate = null
          runtimeRef.current.term = null
          runtimeRef.current.fit = null
          runtimeRef.current.delegate = null
          runtimeRef.current.reopen = null
          runtimeRef.current.retry = null
          runtimeRef.current.restoreFocus = null
          try { resizeSubscription?.dispose?.() } catch { /* disposed with the terminal */ }
          try { dataSubscription?.dispose?.() } catch { /* disposed with the terminal */ }
          if (term) { try { term.dispose() } catch { /* already disposed */ } }
          term = null
        }
      }, [address, engineEpoch])

      useEffect(() => {
        const delegate = runtimeRef.current.delegate
        if (!delegate) return
        terminalSetPollerVisible(delegate, visible)
        if (visible) {
          try { runtimeRef.current.fit?.fit() } catch { /* hidden pane */ }
          // Coming back to the tab resumes typing: the shell owned the focus
          // before the switch and should own it again (D.5).
          runtimeRef.current.restoreFocus?.()
        }
      }, [visible])

      useEffect(() => {
        if (!menu) return undefined
        const dismiss = () => setMenu(null)
        const onPointer = (event) => {
          const target = event.target
          // Never steal the pointer from a menu row: the primitives Menu closes
          // itself via onClose/onSelect, and unmounting it on pointerdown would
          // cancel the click that runs the action.
          if (target instanceof Element && target.closest('.sshR-terminal-menu, [role="menu"], [data-menu-overlay]')) return
          dismiss()
        }
        const onKey = (event) => { if (event.key === 'Escape') dismiss() }
        document.addEventListener('pointerdown', onPointer, true)
        document.addEventListener('keydown', onKey, true)
        window.addEventListener('blur', dismiss)
        return () => {
          document.removeEventListener('pointerdown', onPointer, true)
          document.removeEventListener('keydown', onKey, true)
          window.removeEventListener('blur', dismiss)
        }
      }, [menu])

      const statusKind = String(status.kind || 'connecting')
      const showStatus = statusKind !== 'live'
      const statusText = terminalStatusText(status)
      const detail = terminalStatusDetail(status)
      const statusLine = detail ? `${statusText} · ${detail}` : statusText
      const actions = []
      const addAction = (label, handler) => {
        actions.push(h('button', {
          key: label,
          type: 'button',
          className: 'sshR-btn small ghost',
          onClick: handler
        }, label))
      }
      if (statusKind === 'dead' || statusKind === 'closed' || statusKind === 'lost') {
        addAction(t('terminal.reopen'), () => runtimeRef.current.reopen?.())
      } else if (statusKind === 'reconnecting' || statusKind === 'engineFailed') {
        addAction(t('terminal.retryNow'), () => runtimeRef.current.retry?.())
      } else if (statusKind === 'offline' || statusKind === 'failed') {
        if (status.retry !== false) addAction(t('terminal.reopen'), () => runtimeRef.current.reopen?.())
      }
      const onMenuSelect = (id) => {
        const target = runtimeRef.current.term
        if (!target) return
        if (id === 'copy') {
          const selection = target.getSelection()
          if (selection) void terminalWriteClipboard(selection)
          return
        }
        if (id === 'paste') {
          void terminalReadClipboard().then((text) => {
            if (!text || !runtimeRef.current.term) return
            try { runtimeRef.current.term.paste(text) } catch { /* disposed */ }
            try { runtimeRef.current.term.focus() } catch { /* disposed */ }
          })
          return
        }
        if (id === 'clear') {
          try { target.clear() } catch { /* disposed */ }
          return
        }
        if (id === 'screenReader') {
          // UI-A11Y-07: xterm supports a runtime toggle, so the scrollback and
          // the PTY session survive; the ARIA tree appears/disappears with it.
          const enabled = terminalSetScreenReaderEnabled(!terminalScreenReaderEnabled())
          try { target.options.screenReaderMode = enabled } catch { /* disposed */ }
        }
      }

      return h('div', { className: 'sshR-terminal', 'data-dsh-ssh-terminal': address },
        h('div', { className: 'sshR-terminal-body', ref: hostRef }),
        showStatus
          ? h('div', { className: 'sshR-terminal-status', role: 'status' },
              h('span', { className: 'sshR-terminal-status-text', title: statusLine }, statusLine),
              actions.length ? h('span', { className: 'sshR-terminal-status-actions' }, actions) : null
            )
          : null,
        menu
          ? h(TerminalContextMenu, {
              point: { x: menu.x, y: menu.y },
              hasSelection: menu.hasSelection,
              onSelect: onMenuSelect,
              onClose: () => setMenu(null)
            })
          : null
      )
    }
