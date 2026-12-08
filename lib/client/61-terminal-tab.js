// part: 61-terminal-tab -- terminal tab type, addresses and titles, open entry, close handler
    // ── terminal tab (spec D.4) ─────────────────────────────────────────────
    // One right-sidebar tab type over a remote PTY. The DSH tab is only a view;
    // the Host owns the process, so closing the tab is the only way to stop it.
    //
    // The content address carries device, host terminal session ('' = create on
    // first mount) and working directory. DSH persists the address with the
    // layout, so the session id is written back into it as soon as the Host
    // answers: a page refresh then restores the same shell instead of opening a
    // second one. Titles arrive in the open/read payloads (`项目名 · 设备名`);
    // until the first answer the panel snapshot mirrors the Host's title rule.
    Object.assign(DICT.zh, {
      'terminal.title': '终端',
      'terminal.connecting': '正在连接终端…',
      'terminal.engineLoading': '正在加载终端引擎…',
      'terminal.engineFailed': '终端引擎加载失败',
      // w6-engine-ux: a chunk load failure is a network/page-lifetime problem, not
      // an old-install problem. Wave 5B made the chunk re-executable, so an old
      // PAGE (one opened before the plugin was rebuilt) is the remaining case that
      // only a refresh fixes. Keep both languages paired (AGENTS §4).
      'terminal.engineHint': '检查网络后重试；若一直失败，请刷新页面',
      'terminal.dead': '远端进程已结束（exit {code}）',
      'terminal.deadUnknown': '远端进程已结束',
      'terminal.closed': '会话已结束',
      'terminal.reconnecting': '连接中断，正在重连…',
      'terminal.lost': '连接已断开，会话无法恢复',
      'terminal.waiting': '等待刷新',
      'terminal.reopen': '重新打开',
      'terminal.retryNow': '立即重试',
      'terminal.copy': '复制',
      'terminal.paste': '粘贴',
      'terminal.clear': '清屏',
      'terminal.screenReaderOn': '开启屏幕阅读器模式',
      'terminal.screenReaderOff': '关闭屏幕阅读器模式',
      'terminal.invalidAddress': '终端地址无效',
      'terminal.limit': '终端数量已达上限',
      'terminal.offline': '无法连接设备',
      'terminal.openFailed': '无法打开终端'
    })
    Object.assign(DICT.en, {
      'terminal.title': 'Terminal',
      'terminal.connecting': 'Connecting terminal…',
      'terminal.engineLoading': 'Loading terminal engine…',
      'terminal.engineFailed': 'Terminal engine failed to load',
      'terminal.engineHint': 'Check the network and retry; if it keeps failing, refresh the page',
      'terminal.dead': 'Remote process ended (exit {code})',
      'terminal.deadUnknown': 'Remote process ended',
      'terminal.closed': 'Session ended',
      'terminal.reconnecting': 'Connection lost, reconnecting…',
      'terminal.lost': 'Connection lost; the session cannot be restored',
      'terminal.waiting': 'Waiting to refresh',
      'terminal.reopen': 'Reopen',
      'terminal.retryNow': 'Retry now',
      'terminal.copy': 'Copy',
      'terminal.paste': 'Paste',
      'terminal.clear': 'Clear',
      'terminal.screenReaderOn': 'Enable screen reader mode',
      'terminal.screenReaderOff': 'Disable screen reader mode',
      'terminal.invalidAddress': 'Invalid terminal address',
      'terminal.limit': 'Terminal limit reached',
      'terminal.offline': 'Could not reach the device',
      'terminal.openFailed': 'Could not open the terminal'
    })

    const TERMINAL_TAB_ID = 'dsh-ssh-remote-terminal'
    const TERMINAL_KIND = 'dsh-ssh-remote-terminal'
    const TERMINAL_ADDRESS_PREFIX = 'dsh-resource://ssh-terminal/'
    const TERMINAL_HINT_STORE = 'dsh-ssh-remote.terminal-sessions'
    const TERMINAL_HINT_TTL_MS = 12 * 60 * 60 * 1000
    const TERMINAL_HINT_LIMIT = 40
    const TERMINAL_TITLE_META_TTL_MS = 4000
    // While the workspace navigation settles, opening the tab throws because no
    // session or pane exists yet: 12 tries x 120 ms, like the files tab.
    const TERMINAL_OPEN_RETRY_MS = 120
    const TERMINAL_OPEN_ATTEMPTS = 12
    // The sidebar-right registry is provided by its plugin and can arrive after
    // apply(): 40 tries x 250 ms, like the files tab registration.
    const TERMINAL_TAB_RETRY_MS = 250
    const TERMINAL_TAB_ATTEMPTS = 40
    // Waiting for the registry to *appear* and a *thrown* registration are two
    // different failures. A throw usually means a transient hiccup (the registry
    // is still warming up, or a slot service is momentarily busy), so retry it a
    // bounded number of times with growing backoff before falling back to the
    // old "terminal tab missing until a reload" end state. Unbounded retries are
    // forbidden (AGENTS §11); the 2 extra attempts ride the one tracked `timer`
    // slot that clearTimer()/uninstall() always clears.
    const TERMINAL_TAB_REGISTER_RETRIES = 2

    const terminalTitleCache = new Map()
    const terminalTitleListeners = new Set()
    // Opening the tab retries while the sidebar-right navigation settles. The
    // handles live in one set so a newer open (or uninstall) cancels the old
    // retry chain instead of leaving bare timers behind (AGENTS §11).
    const terminalOpenTimers = new Set()
    let terminalAddressHints = null
    let terminalTitleMetaRequestedAt = 0

    function terminalClearOpenTimers() {
      for (const id of terminalOpenTimers) clearTimeout(id)
      terminalOpenTimers.clear()
    }

    function terminalAddress(hostId, sessionId, cwd) {
      return `${TERMINAL_ADDRESS_PREFIX}${encodeURIComponent(String(hostId || ''))}/${encodeURIComponent(String(sessionId || ''))}/${encodeURIComponent(String(cwd || ''))}`
    }

    function parseTerminalAddress(address) {
      const text = String(address || '')
      if (!text.startsWith(TERMINAL_ADDRESS_PREFIX)) return null
      const rest = text.slice(TERMINAL_ADDRESS_PREFIX.length)
      const parts = rest.split('/')
      if (parts.length !== 3) return null
      try {
        const hostId = decodeURIComponent(parts[0])
        const sessionId = decodeURIComponent(parts[1])
        const cwd = decodeURIComponent(parts[2])
        return hostId && cwd ? { hostId, sessionId, cwd } : null
      } catch {
        return null
      }
    }

    // The slot title component receives slot props, the registry title receives
    // the address string; this tolerant reader serves both call sites.
    function terminalTabAddress(value) {
      if (typeof value === 'string') return value
      try {
        const info = typeof value?.useTabInfo === 'function' ? value.useTabInfo() : null
        return String(info?.tab?.contentId || info?.tab?.navigation?.address || '')
      } catch {
        return ''
      }
    }

    function terminalDirectoryName(cwd) {
      const text = String(cwd || '').replace(/\\/gu, '/')
      const parts = text.split('/').filter(Boolean)
      return parts.length ? parts[parts.length - 1] : text
    }

    function terminalNotifyTitles() {
      for (const listener of [...terminalTitleListeners]) {
        try { listener() } catch { /* keep other subscribers alive */ }
      }
    }

    function terminalSubscribeTitles(listener) {
      terminalTitleListeners.add(listener)
      return () => terminalTitleListeners.delete(listener)
    }

    function terminalRememberTitle(sessionId, title) {
      const key = String(sessionId || '')
      const text = String(title || '')
      if (!key || !text || terminalTitleCache.get(key) === text) return
      terminalTitleCache.set(key, text)
      terminalNotifyTitles()
    }

    /**
     * Refresh restore hint: page refresh keeps sessionStorage, so the address
     * backfill can be recovered even if DSH persisted the layout before it.
     * A fresh app window drops it, which is why the address is the real store.
     */
    function terminalHintStore() {
      if (terminalAddressHints) return terminalAddressHints
      const hints = new Map()
      try {
        const raw = window.sessionStorage.getItem(TERMINAL_HINT_STORE)
        const parsed = raw ? JSON.parse(raw) : null
        if (parsed && typeof parsed === 'object') {
          const now = Date.now()
          for (const [key, value] of Object.entries(parsed)) {
            if (!value || typeof value !== 'object') continue
            const sessionId = String(value.sessionId || '')
            const at = Number(value.at) || 0
            if (!sessionId || now - at > TERMINAL_HINT_TTL_MS) continue
            hints.set(key, { sessionId, title: String(value.title || ''), at })
          }
        }
      } catch {
        // sessionStorage can be unavailable (sandboxed frame); the tab still works
      }
      terminalAddressHints = hints
      return hints
    }

    function terminalPersistHints() {
      const hints = terminalHintStore()
      const record = {}
      for (const [key, value] of [...hints.entries()]
        .sort((left, right) => right[1].at - left[1].at)
        .slice(0, TERMINAL_HINT_LIMIT)) {
        record[key] = value
      }
      try {
        window.sessionStorage.setItem(TERMINAL_HINT_STORE, JSON.stringify(record))
      } catch {
        // quota/disabled storage: hints are an optimization only
      }
    }

    function terminalHintKey(coords) {
      if (!coords?.hostId || !coords?.cwd) return ''
      return terminalAddress(coords.hostId, '', coords.cwd)
    }

    function terminalRememberSessionAddress(coords, sessionId, title) {
      const key = terminalHintKey(coords)
      const id = String(sessionId || '')
      if (!key || !id) return
      const hints = terminalHintStore()
      hints.set(key, { sessionId: id, title: String(title || ''), at: Date.now() })
      terminalPersistHints()
    }

    function terminalRecallSessionAddress(coords) {
      const key = terminalHintKey(coords)
      if (!key) return null
      const hints = terminalHintStore()
      const hint = hints.get(key)
      if (!hint) return null
      if (Date.now() - hint.at > TERMINAL_HINT_TTL_MS) {
        hints.delete(key)
        terminalPersistHints()
        return null
      }
      return hint
    }

    function terminalPurgeSessionAddress(coords) {
      const key = terminalHintKey(coords)
      if (!key) return false
      const hints = terminalHintStore()
      if (!hints.delete(key)) return false
      terminalPersistHints()
      return true
    }

    function terminalPanelData() {
      try {
        if (!panelStore || typeof panelStore.getSnapshot !== 'function') return null
        const snapshot = panelStore.getSnapshot()
        const data = snapshot?.data
        return data && typeof data === 'object' ? data : null
      } catch {
        return null
      }
    }

    function terminalRowMetaSnapshot() {
      try {
        if (!rowMeta || !Array.isArray(rowMeta.workspaces) || !rowMeta.workspaces.length) return null
        return rowMeta
      } catch {
        // 82 may not have initialized yet during a very early title read
        return null
      }
    }

    function terminalPrimeTitleMeta() {
      const now = Date.now()
      if (now - terminalTitleMetaRequestedAt < TERMINAL_TITLE_META_TTL_MS) return
      terminalTitleMetaRequestedAt = now
      try {
        if (typeof loadRowMeta !== 'function') return
        void loadRowMeta().then(terminalNotifyTitles).catch(() => {})
      } catch {
        // title fallback is best effort
      }
    }

    // Mirrors lib/terminal.js titleFor(): `<project> · <device>` when the cwd is
    // a known workspace, else `<device> · <dir>`.
    function terminalTitleFromMeta(meta, coords) {
      if (!meta || !coords) return ''
      const hosts = Array.isArray(meta.hosts) ? meta.hosts : []
      const host = hosts.find((row) => row && row.id === coords.hostId) || null
      const device = String(host?.name || host?.host || host?.id || '')
      if (!device) return ''
      const workspaces = Array.isArray(meta.workspaces) ? meta.workspaces : []
      const project = workspaces.find((row) => row && row.hostId === coords.hostId && row.remotePath === coords.cwd)
      if (project && project.name) return `${project.name} · ${device}`
      const directory = terminalDirectoryName(coords.cwd)
      return directory ? `${device} · ${directory}` : device
    }

    function terminalTitleFor(coords) {
      if (!coords) return t('terminal.title')
      const known = coords.sessionId ? terminalTitleCache.get(coords.sessionId) : ''
      if (known) return known
      const hint = terminalRecallSessionAddress(coords)
      if (hint?.title) return hint.title
      const built = terminalTitleFromMeta(terminalPanelData(), coords)
        || terminalTitleFromMeta(terminalRowMetaSnapshot(), coords)
      if (built) return built
      terminalPrimeTitleMeta()
      return t('terminal.title')
    }

    // Registry `title(address)` (D.4) and the slot title component share this.
    function terminalTabTitle(value) {
      return terminalTitleFor(parseTerminalAddress(terminalTabAddress(value)))
    }

    function TerminalTabTitle(props) {
      const [, setRevision] = useState(0)
      useEffect(() => terminalSubscribeTitles(() => setRevision((value) => value + 1)), [])
      const coords = parseTerminalAddress(terminalTabAddress(props))
      return h('span', { className: 'sshR-terminal-title', title: coords?.cwd || '' }, terminalTitleFor(coords))
    }

    function terminalTabInfo(props) {
      try {
        return typeof props?.useTabInfo === 'function' ? props.useTabInfo() : null
      } catch {
        return null
      }
    }

    function TerminalTabBody(props) {
      const info = terminalTabInfo(props)
      const tab = info?.tab
      const address = String(tab?.contentId || tab?.navigation?.address || terminalTabAddress(props))
      const visible = tab?.visible !== false
      return h(TerminalView, {
        address,
        visible,
        tabId: String(tab?.id || ''),
        tabActions: tab?.actions || null
      })
    }

    // D.4: closing the DSH tab kills the PTY. Failures only warn — the Host
    // reaps the session on its own idle timer either way.
    function terminalTabCloseHandler(_conversationSessionId, tab) {
      const coords = parseTerminalAddress(String(tab?.contentId || ''))
      const id = String(coords?.sessionId || '')
      if (!coords || !id) return
      terminalPurgeSessionAddress(coords)
      terminalTitleCache.delete(id)
      terminalNotifyTitles()
      try {
        void terminalForgetSession(id)
        terminalFetchJson('POST', '/ssh-remote/terminal/close', { id }, { timeoutMs: 10000 })
          .catch((error) => console.warn('[dsh-ssh-remote] closing the terminal failed', error))
      } catch (error) {
        console.warn('[dsh-ssh-remote] closing the terminal failed', error)
      }
    }

    // The panel list and the row menu call this. Like the files tab it retries
    // briefly: openResource throws until the navigation opened a session.
    function openRemoteTerminal(options) {
      const hostId = String(options?.hostId || '')
      const cwd = String(options?.cwd || '')
      const sessionId = String(options?.sessionId || '')
      if (!hostId || !cwd) return false
      let right = null
      try { right = runtimeCtx?.get?.('sidebarRight') || null } catch { right = null }
      if (!right || (typeof right.openResource !== 'function' && typeof right.openTab !== 'function')) {
        console.warn('[dsh-ssh-remote] terminal tab is not available')
        return false
      }
      const address = terminalAddress(hostId, sessionId, cwd)
      // A second open (row menu double click, panel + row action) restarts the
      // retry chain instead of stacking timers.
      terminalClearOpenTimers()
      let attempts = 0
      let openTimer = 0
      const show = () => {
        terminalOpenTimers.delete(openTimer)
        openTimer = 0
        try {
          if (typeof right.openResource === 'function') {
            right.openResource(address, { kind: TERMINAL_KIND })
          } else {
            right.openTab(TERMINAL_KIND, { params: { hostId, cwd, sessionId } })
          }
        } catch (error) {
          attempts += 1
          if (attempts >= TERMINAL_OPEN_ATTEMPTS) {
            console.warn('[dsh-ssh-remote] opening the terminal tab failed', error)
            return
          }
          openTimer = setTimeout(show, TERMINAL_OPEN_RETRY_MS)
          terminalOpenTimers.add(openTimer)
        }
      }
      openTimer = setTimeout(show, TERMINAL_OPEN_RETRY_MS)
      terminalOpenTimers.add(openTimer)
      return true
    }

    /**
     * D.4 registration: tab type + body/title slots + the close handler. The
     * registry is owned by the sidebar-right plugin, so both lookups retry for
     * ~10 s; returns an uninstall closure for 90-apply's ctx.effect.
     */
    function registerTerminalTabs(ctx) {
      let disposed = false
      let timer = 0
      let attempts = 0
      let tabTypesReady = false
      let closeReady = false
      const disposers = []

      const clearTimer = () => {
        if (!timer) return
        clearTimeout(timer)
        timer = 0
      }
      const uninstall = () => {
        disposed = true
        clearTimer()
        terminalClearOpenTimers()
        for (const dispose of disposers.splice(0)) {
          try { dispose() } catch { /* already disposed */ }
        }
      }
      const schedule = (delayMs = TERMINAL_TAB_RETRY_MS) => {
        if (disposed || timer) return
        timer = setTimeout(attempt, delayMs)
      }
      // Waiting for the registry to appear keeps its own ~10 s budget (the
      // existing 40 x 250 ms chain).
      const scheduleAvailabilityRetry = () => {
        attempts += 1
        if (attempts < TERMINAL_TAB_ATTEMPTS) schedule()
      }
      // A throw is retried a small, finite number of times. registerFailures
      // counts throws only, so it cannot extend or shorten the availability wait;
      // the backoff grows with each failure (250 ms, then 500 ms).
      let registerFailures = 0
      const retryRegistration = (error) => {
        registerFailures += 1
        if (registerFailures > TERMINAL_TAB_REGISTER_RETRIES) {
          // Retries exhausted; the visible end state is the same as before the
          // fix (one warning, no terminal tab until the page reloads), but it is
          // only reached after the bounded retries, not on the first hiccup.
          console.warn('[dsh-ssh-remote] terminal tab registration failed', error)
          return
        }
        schedule(TERMINAL_TAB_RETRY_MS * registerFailures)
      }

      const registerClose = () => {
        if (closeReady || disposed) return
        let right = null
        try { right = ctx.get('sidebarRight') } catch { right = null }
        if (!right || typeof right.registerCloseHandler !== 'function') return
        try {
          const dispose = right.registerCloseHandler(TERMINAL_KIND, terminalTabCloseHandler)
          if (typeof dispose === 'function') disposers.push(dispose)
        } catch (error) {
          // A kind that already has a handler is a registry conflict, not a race:
          // retrying would only throw again.
          console.warn('[dsh-ssh-remote] terminal close handler registration failed', error)
        }
        closeReady = true
      }

      const attempt = () => {
        timer = 0
        if (disposed) return
        if (!tabTypesReady) {
          let tabTypes = null
          try { tabTypes = ctx.get('sidebarRightTabs') } catch { tabTypes = null }
          let slots = null
          try { slots = ctx.get('slots') } catch { slots = null }
          if (!tabTypes || typeof tabTypes.register !== 'function' || !slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') {
            scheduleAvailabilityRetry()
            return
          }
          const mark = disposers.length
          try {
            const dispose = tabTypes.register({
              id: TERMINAL_TAB_ID,
              kind: TERMINAL_KIND,
              patterns: [`${TERMINAL_ADDRESS_PREFIX}**`],
              canOpen: (address) => parseTerminalAddress(address) !== null,
              title: terminalTabTitle,
              priority: 'extension',
              // D.5 background tabs stay mounted and switch to short polling;
              // an unmounted view would lose its screen and re-snapshot instead.
              keepMounted: true
            })
            if (typeof dispose === 'function') disposers.push(dispose)
            const bodyDispose = slots.inject('sidebar.right.pane.tab', () => slots.register({
              name: 'sidebar.right.pane.tab',
              key: TERMINAL_TAB_ID
            }, TerminalTabBody))
            if (typeof bodyDispose === 'function') disposers.push(bodyDispose)
            const titleDispose = slots.inject('sidebar.right.pane.tab.title', () => slots.register({
              name: 'sidebar.right.pane.tab.title',
              key: TERMINAL_TAB_ID
            }, TerminalTabTitle))
            if (typeof titleDispose === 'function') disposers.push(titleDispose)
            tabTypesReady = true
          } catch (error) {
            // Undo whatever part of the registration completed (for example the
            // tab type registered but a slot injection threw) so the retry starts
            // from a clean registry instead of colliding with a duplicate kind.
            for (const dispose of disposers.splice(mark)) {
              try { dispose() } catch { /* already gone */ }
            }
            retryRegistration(error)
            return
          }
        }
        if (!closeReady) registerClose()
        if (!closeReady) scheduleAvailabilityRetry()
      }

      attempt()
      return uninstall
    }