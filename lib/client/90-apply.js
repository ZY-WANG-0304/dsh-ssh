// part: 90-apply -- apply(ctx): slot registration
    // ── W9-5: background poll resilience ────────────────────────────────────
    // Five `setInterval` polls (45 device health, 65 forwards, 83 transfers, 84
    // remote-edit status, 86 row decoration) each start a detached async call in
    // their tick. Their own state already degrades correctly (`silent: true`
    // keeps the old rows, the next tick retries), but the *rejection* used to
    // escape to W9-2's global guard, so the user got a "background action
    // failed" notice for a failure that heals itself one tick later. Background
    // polls therefore handle their own rejection here: one redacted console
    // line, one counter for diagnosis, and NO notice.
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

    // ── W9-2: unhandled async failure guard ─────────────────────────────────
    // The client parts fire a lot of `void someAsync()` (171 call sites): nothing
    // is listening for the rejection, so a failed click leaves the panel clean,
    // the state stale, and the next poll paints the old snapshot back. This layer
    // does NOT fix those call sites; it only makes an *escaped* failure leave a
    // trace -- one redacted console line, one readable counter
    // (`window.__dshSshUnhandled`), and at most one quiet notice every 30s.
    const UNHANDLED_GLOBAL = '__dshSshUnhandled'
    const UNHANDLED_TEXT_LIMIT = 200
    const UNHANDLED_NOTICE_MIN_MS = 30000
    const UNHANDLED_LOG_PREFIX = '[dsh-ssh-remote] 未处理的异步错误: '
    // Counters live here and are published by reference, so a diagnostic surface
    // (or a test) can read them without the guard holding a closure over `window`.
    const unhandledState = { rejections: 0, errors: 0, last: '' }
    let unhandledNoticeAt = 0
    let unhandledGuardInstalled = false

    // Circular references, throwing getters and BigInt must not blow up the
    // guard itself; a fallback that throws turns one silent failure into two.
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

    // 84's `showFilesNotice` is the only notice path callable straight from
    // `apply`: a fixed bottom-right line that removes itself, keeps its own
    // disposer and swallows its own failures. 56's `sshDialogToast` only works
    // from inside the dialog flow, so it is not an option here.
    function showUnhandledNotice() {
      try {
        const now = Date.now()
        if (unhandledNoticeAt && now - unhandledNoticeAt < UNHANDLED_NOTICE_MIN_MS) return
        unhandledNoticeAt = now
        showFilesNotice(t('app.unhandledError'))
      } catch {
        // a notice must never be the reason a failure handler throws
      }
    }

    /** Count, log, hint. The whole body is guarded: this must never throw twice. */
    function reportUnhandled(kind, reason) {
      try {
        const text = describeUnhandled(reason)
        if (kind === 'errors') unhandledState.errors += 1
        else unhandledState.rejections += 1
        unhandledState.last = text
        if (typeof window !== 'undefined' && window) window[UNHANDLED_GLOBAL] = unhandledState
        if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
          console.warn(`${UNHANDLED_LOG_PREFIX}${text}`)
        }
        showUnhandledNotice()
      } catch {
        // nothing to do: a throwing guard is a worse failure than the one it saw
      }
    }

    function onUnhandledRejection(event) {
      try {
        reportUnhandled('rejections', event && typeof event === 'object' ? event.reason : event)
      } catch {
        // handler bodies never throw
      }
    }

    /** `window` 'error': script errors only. A resource load error has no
     *  `error`/`message` and a non-window target, so it is ignored on purpose. */
    function onWindowScriptError(event) {
      try {
        if (!event || typeof event !== 'object') return
        if (event.target && event.target !== window) return
        const hasError = event.error !== undefined && event.error !== null
        const reason = hasError ? event.error : event.message
        if (reason === undefined || reason === null || reason === '') return
        reportUnhandled('errors', reason)
      } catch {
        // handler bodies never throw
      }
    }

    /** Idempotent: a second `apply` must not stack a second pair of listeners. */
    function installUnhandledGuard() {
      if (typeof window === 'undefined' || !window || typeof window.addEventListener !== 'function') return null
      if (unhandledGuardInstalled) return null
      try {
        window.addEventListener('unhandledrejection', onUnhandledRejection)
        window.addEventListener('error', onWindowScriptError)
        // Publish the shape immediately so a diagnostic can read `{0,0,''}`
        // instead of `undefined` before the first failure ever lands.
        window[UNHANDLED_GLOBAL] = unhandledState
      } catch {
        return null
      }
      unhandledGuardInstalled = true
      return disposeUnhandledGuard
    }

    function disposeUnhandledGuard() {
      if (!unhandledGuardInstalled) return
      unhandledGuardInstalled = false
      try {
        window.removeEventListener('unhandledrejection', onUnhandledRejection)
        window.removeEventListener('error', onWindowScriptError)
      } catch {
        // the host window may already be gone during unload
      }
    }

    Object.assign(DICT.zh, {
      'app.unhandledError': 'SSH 远程：后台有操作没成功，详情已记到控制台；界面没更新就重试一次',
    })
    Object.assign(DICT.en, {
      'app.unhandledError': 'SSH Remote: a background action failed and was logged to the console; retry if the UI did not update',
    })

    // ── remote files tab registration ──────────────────────────────────────
    // The tab registry is provided by the sidebar-right plugin, so it can arrive
    // after apply(). Two different failures are handled separately, exactly like
    // 61-terminal-tab:
    //   * the registry (or the slot service) is not there yet: wait for it for
    //     ~10 s (40 x 250 ms);
    //   * the registration itself throws: one transient throw used to leave the
    //     page without the remote files tab until a reload. Retry it a bounded
    //     number of times (2 extra attempts, 250 -> 500 ms backoff) on the same
    //     single timer slot, roll a partially finished registration back before
    //     each retry, and give up with one warning once the budget is exhausted
    //     (AGENTS §11 forbids unbounded retries). The returned uninstall clears
    //     the retry timer and every registration this helper acquired.
    const FILES_TAB_RETRY_MS = 250
    const FILES_TAB_ATTEMPTS = 40
    const FILES_TAB_REGISTER_RETRIES = 2

    function registerFilesTabs(ctx) {
      let filesTabsDisposed = false
      let filesTabTimer = 0
      let tabAttempts = 0
      let registerFailures = 0
      let tabTypesReady = false
      const disposers = []

      const clearTimer = () => {
        if (!filesTabTimer) return
        clearTimeout(filesTabTimer)
        filesTabTimer = 0
      }
      const uninstall = () => {
        filesTabsDisposed = true
        clearTimer()
        remoteFilesTabReady = false
        for (const dispose of disposers.splice(0).reverse()) {
          try { dispose() } catch { /* already disposed */ }
        }
      }
      const schedule = (delayMs = FILES_TAB_RETRY_MS) => {
        if (filesTabsDisposed || filesTabTimer) return
        filesTabTimer = setTimeout(attempt, delayMs)
      }
      // Waiting for the registry to appear keeps its own ~10 s budget (the
      // existing 40 x 250 ms chain); a throw must not consume it.
      const scheduleAvailabilityRetry = () => {
        tabAttempts += 1
        if (tabAttempts < FILES_TAB_ATTEMPTS) schedule()
      }
      // A throw is retried a small, finite number of times: 250 ms, then 500 ms.
      const retryRegistration = (error) => {
        registerFailures += 1
        if (registerFailures > FILES_TAB_REGISTER_RETRIES) {
          // Retries exhausted; the visible end state is the same as before the
          // fix (one warning, no files tab until the page reloads), but it is
          // only reached after the bounded retries, not on the first hiccup.
          console.warn('[dsh-ssh-remote] remote files tab registration failed', error)
          return
        }
        schedule(FILES_TAB_RETRY_MS * registerFailures)
      }

      const attempt = () => {
        filesTabTimer = 0
        if (filesTabsDisposed) return
        if (tabTypesReady) return
        let tabTypes = null
        let slots = null
        try { tabTypes = ctx.get('sidebarRightTabs') } catch { tabTypes = null }
        try { slots = ctx.get('slots') } catch { slots = null }
        // Both registries are required before anything is registered: a partial
        // attempt would otherwise collide with its own retry on a duplicate kind.
        if (!tabTypes || typeof tabTypes.register !== 'function') {
          scheduleAvailabilityRetry()
          return
        }
        if (!slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') {
          scheduleAvailabilityRetry()
          return
        }
        const mark = disposers.length
        try {
          for (const definition of [
            {
              id: REMOTE_FILES_ID,
              kind: REMOTE_FILES_KIND,
              patterns: [`${REMOTE_FILES_PREFIX}**`],
              canOpen: (address) => parseRemoteAddress(address, REMOTE_FILES_PREFIX) !== null,
              title: () => t('files.title')
            },
            {
              id: REMOTE_FILE_ID,
              kind: REMOTE_FILE_KIND,
              patterns: [`${REMOTE_FILE_PREFIX}**`],
              canOpen: (address) => parseRemoteAddress(address, REMOTE_FILE_PREFIX) !== null,
              title: (address) => {
                const coords = parseRemoteAddress(address, REMOTE_FILE_PREFIX)
                const base = coords ? coords.path.split('/').filter(Boolean).pop() : ''
                return base || t('files.previewTitle')
              }
            }
          ]) {
            const dispose = tabTypes.register(definition)
            if (typeof dispose === 'function') disposers.push(dispose)
          }
          // The slot injectors are captured for the same reason: a throw after
          // the third registration must not leave duplicate slot entries behind
          // for the retry.
          for (const registration of [
            ['sidebar.right.pane.tab', REMOTE_FILES_ID, RemoteFilesBody],
            ['sidebar.right.pane.tab', REMOTE_FILE_ID, RemoteFilePreviewBody],
            ['sidebar.right.pane.tab.title', REMOTE_FILES_ID, RemoteFilesTitle],
            ['sidebar.right.pane.tab.title', REMOTE_FILE_ID, RemoteFileTitle]
          ]) {
            const [name, key, component] = registration
            const dispose = slots.inject(name, () => slots.register({ name, key }, component))
            if (typeof dispose === 'function') disposers.push(dispose)
          }
          tabTypesReady = true
          remoteFilesTabReady = true
        } catch (error) {
          // Undo whatever part of the registration completed (for example the
          // tab types registered but a slot injection threw) so the retry starts
          // from a clean registry instead of colliding with a duplicate kind.
          for (const dispose of disposers.splice(mark)) {
            try { dispose() } catch { /* already gone */ }
          }
          retryRegistration(error)
        }
      }

      attempt()
      return uninstall
    }

    function apply(ctx) {
      // W9-2: install the guard before any DOM touch, and drop it on unload.
      // A second `apply` returns null here, so it registers no second disposer.
      const stopUnhandledGuard = installUnhandledGuard()
      if (typeof stopUnhandledGuard === 'function' && typeof ctx.effect === 'function') {
        ctx.effect(() => stopUnhandledGuard, 'dsh-ssh-remote.unhandled-guard')
      }
      ensureCss()
      runtimeCtx = ctx
      // C8: no `/discover` here. The host platform is only read by the panel
      // surfaces, and PanelRoot fetches it when it mounts (52); probing at
      // apply() added one more parallel GET to the launch burst (four total)
      // for a value nothing on screen was waiting for.
      // 启动时自动重连: reattach devices seen online in the last 7 days.
      // This only rebuilds the local relay; remote daemons and tasks are left
      // untouched, so an app launch never interrupts running work. Failures are
      // reported by 59-reconnect as one banner with a retry.
      void runStartupReconnect()
      const slots = ctx.get('slots')
      // B.3: openPanel({deviceId}) first selects the DSH main panel, then routes
      // the plugin panel (55). `registerPanelOpener` binds that layout call for
      // every caller, including the ones that only have the shared runtime ctx.
      const disposePanelOpener = registerPanelOpener(() => {
        try {
          ctx.get('layout')?.selectPanel?.('ssh-remote')
        } catch {
          // layout may not be ready yet
        }
      })
      // B.4 footer: 「设置」 must either really open the settings page or not be
      // rendered at all; a visible button that does nothing was the 0.5.0-beta.1
      // bug. Levels, in order (every one is guarded so a DSH change degrades
      // instead of throwing):
      //   1. the `sidebar.settings` entry's store handle — the official write
      //      face (`handle.create().actions.openSection(...)`, a BakedAction);
      //   2. the account menu sitting in `settings.launcher`, which has a 设置 item;
      //   3. neither -> pass `undefined`, and 51-panel-list hides the button.
      // `ctx.layout.selectPanel('settings')` is gone for good: `settings` is not
      // a `main` key, so it always threw and the catch made the button dead.
      const SETTINGS_SECTION_ID = 'ssh-remote'
      const SETTINGS_MODAL_SELECTOR = '[data-shortcut-modal="settings"][role="dialog"][aria-modal="true"]'
      const SETTINGS_LAUNCHER_SELECTOR = '[data-slot="settings.launcher"] button[aria-haspopup="menu"]'
      let settingsWarned = false
      let settingsFailed = false
      let settingsDisposed = false
      let settingsOpening = false
      const settingsListeners = new Set()
      const warnSettings = (message, error) => {
        if (settingsWarned) return
        settingsWarned = true
        if (error === undefined) console.warn(`[dsh-ssh-remote] ${message}`)
        else console.warn(`[dsh-ssh-remote] ${message}`, error)
      }
      // Both settings defers are one-shot, but the panel can be torn down (or the
      // user can click twice) while one is still pending, and a bare timer would
      // fire against a dead shell and then leak its handle (AGENTS §11). Track
      // them in one set so dispose clears whatever is still armed.
      const settingsTimers = new Set()
      const settingsDefer = (callback, delay) => {
        const timer = setTimeout(() => {
          settingsTimers.delete(timer)
          callback()
        }, delay)
        settingsTimers.add(timer)
        return timer
      }
      const disposeSettingsTimers = () => {
        settingsDisposed = true
        for (const timer of settingsTimers) clearTimeout(timer)
        settingsTimers.clear()
        settingsListeners.clear()
      }
      // Level 1: the entry's `store` is a public StoredEntry field. `StoreDecl`
      // is StoreHandle | StoreFactory, so a function must be called to get the
      // handle. The snapshot shape is probed before any action is driven.
      const resolveSettingsStoreRunner = () => {
        try {
          const registry = ctx.get('slots')
          if (!registry || typeof registry.entries !== 'function') return null
          for (const entry of registry.entries('sidebar.settings') || []) {
            const declaration = entry && entry.store
            if (!declaration) continue
            const handle = typeof declaration === 'function' ? declaration() : declaration
            if (!handle || typeof handle.create !== 'function') continue
            const instance = handle.create()
            if (!instance || typeof instance.getSnapshot !== 'function') continue
            const snapshot = instance.getSnapshot()
            // Only drive a store that really looks like the settings shell.
            if (!snapshot || typeof snapshot.open !== 'boolean') continue
            const actions = instance.actions || {}
            if (typeof actions.openSection === 'function') return () => actions.openSection(SETTINGS_SECTION_ID)
            if (typeof actions.open === 'function') return () => actions.open()
          }
        } catch (error) {
          warnSettings('settings store unavailable', error)
        }
        return null
      }
      // Level 2: the account menu's 设置 item. Two clicks, locale-dependent
      // label, so it is a fallback only — and it must never be left half-open.
      const resolveSettingsMenuRunner = () => {
        if (typeof document === 'undefined') return null
        const trigger = document.querySelector(SETTINGS_LAUNCHER_SELECTOR)
        if (!trigger) return null
        return (failed) => {
          try {
            trigger.click()
          } catch (error) {
            warnSettings('settings menu unavailable', error)
            failed()
            return
          }
          // The menu mounts on the next frame; search for the 设置 item then.
          settingsDefer(() => {
            try {
              const menuId = trigger.getAttribute('aria-controls')
              const menu = menuId && trigger.getAttribute('aria-expanded') === 'true' && document.getElementById(menuId)
              if (!menu || menu.getAttribute('role') !== 'menu') throw new Error('account menu is not identifiable')
              // Both spellings, on purpose — these are NOT duplicates of the
              // `panel.settings` dictionary entry. This menu belongs to DSH, and
              // its label follows the *host's* language (`documentElement.lang`),
              // which this plugin reads but never sets. Our own LANG follows that
              // tag by default ('follow' mode), but an explicit zh/en choice can
              // disagree, so both spellings must stay: `t()` covers only our
              // language and would miss the item when the host runs the other one.
              const wanted = new Set([t('panel.settings'), '设置', 'Settings'])
              for (const item of menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')) {
                const text = String(item.textContent || item.getAttribute('aria-label') || '').trim()
                if (!wanted.has(text)) continue
                item.click()
                return
              }
            } catch (error) {
              warnSettings('settings menu item unavailable', error)
            }
            // Never leave the account menu open behind a failed attempt.
            try {
              document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }))
            } catch {
              // a menu we cannot close is still better than a thrown click
            }
            failed()
          }, 60)
        }
      }
      // Success is judged by the modal really appearing: these entries can fail
      // by silently doing nothing, so "it did not throw" proves nothing.
      const settingsModalOpen = () => {
        try { return Boolean(document.querySelector(SETTINGS_MODAL_SELECTOR)) } catch { return false }
      }
      // Resolved when the panel first renders, NOT in apply(): settings-general
      // publishes `sidebar.settings` behind an async access gate, so at boot
      // time the entry may still be missing and a boot-time probe would cache
      // "no way in" for the whole session. The panel renders on user action,
      // long after that gate settled.
      //
      // The inject face is memoized per entry by the renderer, so this runs
      // once per panel mount: decide *availability* here (that is what hides
      // the button) but re-resolve on every click, so a settings plugin that
      // reloads under HMR does not leave a stale handle behind.
      const buildOpenSettings = () => {
        if (settingsDisposed || settingsFailed) return undefined
        const first = (() => {
          try {
            const fromStore = resolveSettingsStoreRunner()
            if (fromStore) return fromStore
          } catch {
            // fall through to the menu fallback
          }
          try {
            return resolveSettingsMenuRunner()
          } catch {
            return null
          }
        })()
        if (!first) {
          warnSettings('no way to open settings; the panel shortcut stays hidden')
          return undefined
        }
        return openSettingsSurface
      }
      const failSettings = () => {
        if (settingsDisposed || settingsFailed) return
        settingsOpening = false
        settingsFailed = true
        warnSettings('settings page did not open; the panel shortcut will be hidden')
        for (const listener of [...settingsListeners]) listener()
      }
      const openSettingsSurface = () => {
        if (settingsDisposed || settingsFailed || settingsOpening) return
        if (settingsModalOpen()) return
        settingsOpening = true
        const tryMenu = () => {
          if (settingsDisposed) return
          if (settingsModalOpen()) { settingsOpening = false; return }
          let menu = null
          try { menu = resolveSettingsMenuRunner() } catch {}
          if (!menu) { failSettings(); return }
          try { menu(failSettings) } catch { failSettings(); return }
          settingsDefer(() => {
            if (settingsModalOpen()) settingsOpening = false
            else failSettings()
          }, 800)
        }
        let store = null
        try { store = resolveSettingsStoreRunner() } catch {}
        if (!store) { tryMenu(); return }
        try { store() } catch { tryMenu(); return }
        settingsDefer(() => {
          if (settingsModalOpen()) settingsOpening = false
          else tryMenu()
        }, 800)
      }
      function SettingsAwarePanel(props) {
        const [, update] = useState(0)
        useEffect(() => {
          const listener = () => update((value) => value + 1)
          settingsListeners.add(listener)
          if (settingsFailed) {
            settingsFailed = false
            listener()
          }
          return () => settingsListeners.delete(listener)
        }, [])
        return h(PanelRoot, Object.assign({}, props, { openSettings: buildOpenSettings() }))
      }
      // Host service that selects a workspace row and opens its blank session.
      // This is what makes "click a recent remote directory" land in the
      // native workspace instead of stopping at a status dialog.
      const openNativeWorkspace = (workspaceId) => {
        try {
          const uiWorkspace = ctx.get('uiWorkspace')
          if (uiWorkspace && typeof uiWorkspace.openWorkspace === 'function') {
            uiWorkspace.openWorkspace(String(workspaceId))
            return true
          }
        } catch {
          // fall back to the status panel
        }
        return false
      }
      slots.inject('settings.section', () => slots.register({
        name: 'settings.section',
        id: 'ssh-remote',
        order: 41,
        label: () => t('settings.title')
      }, SettingsSection))
      slots.inject('sidebar.panellist', () => slots.register({
        name: 'sidebar.panellist',
        id: 'ssh-remote',
        order: 45,
        label: () => t('panel.title')
      }, PanelIcon))
      // B.3: the panel itself replaces the removed MainPanel: same key, but the
      // sidebar surface (272px) with its own open helpers.
      slots.inject('main', function* () {
        yield slots.register({
          name: 'main',
          key: 'ssh-remote',
          inject: () => ({ surface: 'sidebar', openPanel, openNativeWorkspace })
        }, SettingsAwarePanel)
      })
      // B.3: the floating background pill is gone; progress lives in the
      // panel's 需要处理区 only.
      // 56: one dialog root renders the import and known-hosts dialogs (68 is a
      // fragment, not a component). O.4 pins the id.
      slots.inject('shell.overlay', () => slots.register({
        name: 'shell.overlay',
        id: 'ssh-remote-dialogs'
      }, DialogRoot))
      // H: Quick connect draws its own mask inside the overlay slot
      // (spec H.5) so focus handling stays with the shell.
      slots.inject('shell.overlay', () => slots.register({
        name: 'shell.overlay',
        id: 'ssh-remote-quick'
      }, QuickConnectOverlay))
      slots.inject('shell.overlay', () => slots.register({
        name: 'shell.overlay',
        id: 'ssh-remote-reconnect'
      }, ReconnectBanner))
      slots.inject('shell.overlay', () => slots.register({
        name: 'shell.overlay',
        id: 'ssh-remote-row-dialogs'
      }, RemoteRowDialogs))
      for (const slot of ['sidebar.workspaces.directoryFlow']) {
        slots.inject(slot, () => slots.register({
          name: slot,
          id: 'ssh-remote',
          priority: -100,
          inject: () => ({ openPanel, openNativeWorkspace })
        }, DirectoryFlow))
      }
      // Remote file panel: 查看文件 has to read the project's real tree, which the
      // native files tab cannot do off the local anchor. The helper retries both a
      // late tab registry and a transient registration throw (the F-07 shape), and
      // its uninstall owns the retry timer and every registration it acquired, so
      // the chain dies with the plugin instead of leaking up to 40 timers.
      const stopFilesTabs = registerFilesTabs(ctx)
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => stopFilesTabs, 'dsh-ssh-remote.files-tabs-retry')
      }
      // O.4: terminal tabs (61) own their own retry/close-handler registration;
      // the quick-connect palette needs the global shortcut installed once the
      // overlay is mounted. Both are imperative installs, so chain them into one
      // effect disposer (slots.inject registrations are torn down by the slot
      // service itself).
      const chainedDisposers = [disposePanelOpener]
      const track = (dispose) => {
        if (typeof dispose === 'function') chainedDisposers.push(dispose)
      }
      track(installQuickConnectShortcut(ctx))
      track(registerTerminalTabs(ctx))
      // B.4 #8: the palette and the panel footer must open settings the same
      // way, so the palette asks this module for an opener instead of guessing
      // at the DOM on its own.
      track(registerSettingsSurfaceProvider(() => {
        try {
          return buildOpenSettings()
        } catch {
          return null
        }
      }))
      track(disposeSettingsTimers)
      track(disposeQuickSettingsTimers)
      // S.4: extend DSH's native workspace context menu. Registering inside
      // ctx.effect ties the contribution (and its retry timer) to plugin unload.
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => installNativeWorkspaceMenu(ctx), 'dsh-ssh-remote.native-menu')
      } else {
        track(installNativeWorkspaceMenu(ctx))
      }
      const stopRowDecorator = installRemoteRowDecorator()
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => {
          for (const dispose of chainedDisposers.splice(0).reverse()) {
            try {
              dispose()
            } catch {
              // an installer that already removed itself is fine
            }
          }
        }, 'dsh-ssh-remote.0.5.0')
        ctx.effect(() => stopRowDecorator, 'dsh-ssh-remote.rows')
      }
    }