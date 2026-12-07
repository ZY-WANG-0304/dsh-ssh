// part: 90-apply -- apply(ctx): stylesheet, tab registration, optional client service
    // ── apply ───────────────────────────────────────────────────────────────
    // The split terminal package installs three things and owns all three:
    //   1. its stylesheet (30-styles) through the local `addTerminalCss` writer;
    //   2. the tab type, both slots and the close handler (40-tab);
    //   3. an optional `sshRemoteTerminal` client service so other packages can
    //      open a terminal without importing this bundle.
    // Every step is guarded: a missing sidebar-right registry or a host without
    // `ctx.provide` only warns and never throws out of `apply`, because the
    // terminal capability is optional. `ctx.effect` owns the install and its
    // teardown (the aggregate client's pattern), so a plugin unload releases the
    // service, the slots, the retry chain and the stylesheet.
    let terminalProvideWarned = false

    function provideTerminalService(ctx) {
      if (typeof ctx?.provide !== 'function') {
        // Not a failure: hosts without a service registry still get the tab.
        if (!terminalProvideWarned) {
          terminalProvideWarned = true
          console.warn('[dsh-ssh-remote] terminal client service not exposed: ctx.provide is unavailable')
        }
        return () => {}
      }
      let dispose = null
      try {
        dispose = ctx.provide('sshRemoteTerminal', {
          open: openRemoteTerminal,
          parseAddress: parseTerminalAddress,
          address: terminalAddress
        })
      } catch (error) {
        console.warn('[dsh-ssh-remote] terminal client service registration failed', error)
        return () => {}
      }
      return () => {
        if (typeof dispose !== 'function') return
        try { dispose() } catch { /* the registry already released it */ }
      }
    }

    /** One install step, returning the closure that undoes it. */
    function installTerminalClient(ctx) {
      terminalRuntimeCtx = ctx
      const disposers = []
      const track = (dispose) => {
        if (typeof dispose === 'function') disposers.push(dispose)
      }
      // Stylesheet first: the tab body renders as soon as a layout restores it,
      // so the rules must exist before the first paint.
      try {
        track(addTerminalCss(TERMINAL_CSS))
      } catch (error) {
        console.warn('[dsh-ssh-remote] terminal stylesheet install failed', error)
      }
      try {
        track(registerTerminalTabs(ctx))
      } catch (error) {
        console.warn('[dsh-ssh-remote] terminal tab install failed', error)
      }
      try {
        track(provideTerminalService(ctx))
      } catch (error) {
        console.warn('[dsh-ssh-remote] terminal client service install failed', error)
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        // Reverse order: service, tab, stylesheet -- the same teardown order the
        // aggregate client uses for its chained disposers.
        for (const dispose of disposers.splice(0).reverse()) {
          try { dispose() } catch { /* keep releasing the rest */ }
        }
        if (terminalRuntimeCtx === ctx) terminalRuntimeCtx = null
      }
    }

    function apply(ctx) {
      let dispose = null
      const install = () => {
        if (!dispose) dispose = installTerminalClient(ctx)
        return dispose
      }
      if (typeof ctx?.effect === 'function') {
        try {
          // Cordis runs the callback immediately and owns its returned disposer
          // (the aggregate client's `ctx.effect(() => install…, label)` pattern).
          ctx.effect(install, 'dsh-ssh-remote.terminal-client')
        } catch (error) {
          console.warn('[dsh-ssh-remote] terminal client effect registration failed', error)
        }
      }
      // A host whose `effect` did not run the callback still gets a working tab;
      // `install` is idempotent, so a later run only returns the same disposer.
      if (!dispose) install()
      return () => {
        if (!dispose) return
        const run = dispose
        dispose = null
        run()
      }
    }
