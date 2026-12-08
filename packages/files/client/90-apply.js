// part: 90-apply -- apply(ctx): real files tabs + stylesheet + optional client service
    // ── apply ──────────────────────────────────────────────────────────────
    // The files package's own code (not a verbatim port). S4 replaced the S3
    // placeholder with the real wiring, mirroring the aggregate files block in
    // aggregate 90-apply.js and the split terminal package's apply:
    //
    //   1. installFilesStyles()  -- mount CSS_ATOMS + CSS_FILES + CSS_TRANSFERS;
    //   2. registerFilesTabs()   -- two real tab types, four slot injections and
    //                               84's own REMOTE_FILE_KIND close handler;
    //   3. provideFilesService() -- optional `sshRemoteFiles` service for other
    //                               packages (ctx.provide may be unavailable).
    //
    // The three installs are torn down in reverse order, so a plugin unload
    // releases the service, then the tab registrations, then the stylesheet.
    //
    // Retry: the sidebar-right registry may arrive after `apply`, so the lookup
    // retries every 250 ms up to 40 times (~10 s, the same budget as the split
    // terminal package). A *thrown* registration is a different, transient
    // failure: it is retried a bounded number of times (2 extra attempts, 250 ->
    // 500 ms backoff) after rolling the partial attempt back, and only then gives
    // up with one warning (the F-07 shape, matching the aggregate 90-apply). The
    // chain dies with the disposer: `filesTabsDisposed` stops scheduling and the
    // teardown clears the pending timer, so an unloaded plugin never leaves a
    // timer behind (AGENTS §11).
    const FILES_TAB_RETRY_MS = 250
    const FILES_TAB_ATTEMPTS = 40
    // Waiting for the registry to appear and a *thrown* registration are two
    // different failures. A throw usually means a transient hiccup (the registry
    // is still warming up, or a slot service is momentarily busy), so retry it a
    // bounded number of times with growing backoff before falling back to the old
    // "files tab missing until a reload" end state. Unbounded retries are
    // forbidden (AGENTS §11); the 2 extra attempts ride the one tracked
    // `filesTabTimer` slot that clearTimer()/uninstall() always clears.
    const FILES_TAB_REGISTER_RETRIES = 2

    let filesTabsDisposed = false
    let filesTabTimer = 0
    let tabAttempts = 0
    let filesProvideWarned = false

    /**
     * Registers the two real tab types, their four slot injections and the
     * REMOTE_FILE_KIND close handler, then flips `remoteFilesTabReady`.
     * Returns the uninstall closure (called by installFilesClient).
     */
    function registerFilesTabs(ctx) {
      filesTabsDisposed = false
      filesTabTimer = 0
      tabAttempts = 0
      remoteFilesTabReady = false
      const disposers = []
      let registerFailures = 0

      const clearTimer = () => {
        if (!filesTabTimer) return
        clearTimeout(filesTabTimer)
        filesTabTimer = 0
      }
      const uninstall = () => {
        filesTabsDisposed = true
        clearTimer()
        for (const dispose of disposers.splice(0).reverse()) {
          try { dispose() } catch { /* already disposed */ }
        }
        remoteFilesTabReady = false
      }
      // `schedule` is the one tracked timer slot. `delayMs` lets the throw retry
      // reuse it with its own backoff (250 ms, then 500 ms).
      const schedule = (delayMs = FILES_TAB_RETRY_MS) => {
        if (filesTabsDisposed || filesTabTimer) return
        filesTabTimer = setTimeout(attempt, delayMs)
      }
      // Waiting for the registry to appear keeps its own 40 x 250 ms (~10 s)
      // budget; a throw must not consume it.
      const scheduleAvailabilityRetry = () => {
        tabAttempts += 1
        if (tabAttempts < FILES_TAB_ATTEMPTS) schedule()
      }
      // A throw is retried a small, finite number of times. registerFailures
      // counts throws only, so it cannot extend or shorten the availability wait.
      const retryRegistration = (error) => {
        registerFailures += 1
        if (registerFailures > FILES_TAB_REGISTER_RETRIES) {
          // Retries exhausted; the visible end state is the same as before the
          // fix (one warning, no files tab until the page reloads), but it is
          // only reached after the bounded retries, not on the first hiccup.
          console.warn('[dsh-ssh-files] files tab registration failed', error)
          return
        }
        schedule(FILES_TAB_RETRY_MS * registerFailures)
      }

      const attempt = () => {
        filesTabTimer = 0
        if (filesTabsDisposed) return
        let tabTypes = null
        let slots = null
        try { tabTypes = ctx.get('sidebarRightTabs') } catch { tabTypes = null }
        try { slots = ctx.get('slots') } catch { slots = null }
        // Both registries are required before anything is registered: a partial
        // attempt would otherwise register the tab types a second time on retry.
        if (!tabTypes || typeof tabTypes.register !== 'function') {
          scheduleAvailabilityRetry()
          return
        }
        if (!slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') {
          scheduleAvailabilityRetry()
          return
        }
        // Snapshot the disposer list before registering: both tab types register
        // before the slots, so a throw after the first registration must undo
        // that partial attempt before the retry starts from a clean registry.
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
          for (const registration of [
            { name: 'sidebar.right.pane.tab', key: REMOTE_FILES_ID, component: RemoteFilesBody },
            { name: 'sidebar.right.pane.tab', key: REMOTE_FILE_ID, component: RemoteFilePreviewBody },
            { name: 'sidebar.right.pane.tab.title', key: REMOTE_FILES_ID, component: RemoteFilesTitle },
            { name: 'sidebar.right.pane.tab.title', key: REMOTE_FILE_ID, component: RemoteFileTitle }
          ]) {
            const { name, key, component } = registration
            const dispose = slots.inject(name, () => slots.register({ name, key }, component))
            if (typeof dispose === 'function') disposers.push(dispose)
          }
          // 84's own close handler: closing the preview tab stops the remote edit
          // session and sweeps the local temp directory. Keep it exactly as 84
          // implements it (it is idempotent through `filesCloseHandlerReady`, and
          // a missing sidebarRight registry is a silent no-op there too).
          ensureFilesCloseHandler()
          remoteFilesTabReady = true
        } catch (error) {
          // Undo whatever part of the registration completed (for example the tab
          // types registered but a slot injection threw) so the retry starts from
          // a clean registry instead of colliding with a duplicate kind.
          for (const dispose of disposers.splice(mark)) {
            try { dispose() } catch { /* already gone */ }
          }
          retryRegistration(error)
        }
      }

      attempt()
      return uninstall
    }

    /**
     * Optional `sshRemoteFiles` client service, the same shape the split terminal
     * package exposes for its own surface: other packages can open the files view
     * or reuse the address codec without importing this bundle. A missing
     * `ctx.provide` only warns once -- the tabs keep working.
     */
    function provideFilesService(ctx) {
      if (typeof ctx?.provide !== 'function') {
        if (!filesProvideWarned) {
          filesProvideWarned = true
          console.warn('[dsh-ssh-files] files client service not exposed: ctx.provide is unavailable')
        }
        return () => {}
      }
      let dispose = null
      try {
        dispose = ctx.provide('sshRemoteFiles', {
          open: openWorkspaceFiles,
          parseAddress: parseRemoteAddress,
          address: remoteFilesAddress
        })
      } catch (error) {
        console.warn('[dsh-ssh-files] files client service registration failed', error)
        return () => {}
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        if (typeof dispose !== 'function') return
        try { dispose() } catch { /* already disposed */ }
      }
    }

    /** One install step, returning the closure that undoes it. */
    function installFilesClient(ctx) {
      runtimeCtx = ctx
      const disposers = []
      const track = (dispose) => {
        if (typeof dispose === 'function') disposers.push(dispose)
      }
      // Stylesheet first: a restored layout can paint the tab body immediately,
      // so the rules must exist before the first paint.
      try {
        track(installFilesStyles())
      } catch (error) {
        console.warn('[dsh-ssh-files] files stylesheet install failed', error)
      }
      try {
        track(registerFilesTabs(ctx))
      } catch (error) {
        console.warn('[dsh-ssh-files] files tab install failed', error)
      }
      try {
        track(provideFilesService(ctx))
      } catch (error) {
        console.warn('[dsh-ssh-files] files client service install failed', error)
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        // Reverse order: service, then tab registry, then stylesheet.
        for (const dispose of disposers.splice(0).reverse()) {
          try { dispose() } catch { /* keep releasing the rest */ }
        }
        if (runtimeCtx === ctx) runtimeCtx = null
        remoteFilesTabReady = false
      }
    }

    function apply(ctx) {
      let dispose = null
      const install = () => {
        if (!dispose) dispose = installFilesClient(ctx)
        return dispose
      }
      if (typeof ctx?.effect === 'function') {
        try {
          // Cordis runs the callback immediately and owns its returned disposer.
          ctx.effect(install, 'dsh-ssh-files.client')
        } catch (error) {
          console.warn('[dsh-ssh-files] files client effect registration failed', error)
        }
      }
      // A host whose `effect` did not run the callback still gets a working
      // stylesheet/tab registration; `install` is idempotent.
      if (!dispose) install()
      return () => {
        if (!dispose) return
        const run = dispose
        dispose = null
        run()
      }
    }
