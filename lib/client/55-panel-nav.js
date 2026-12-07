// part: 55-panel-nav -- panel navigation helpers shared by menus, quick connect and slots
    // ── Panel navigation ───────────────────────────────────────────────────
    // The panel is a single main-slot surface: "open the panel on device X" is
    // two steps (select the ssh-remote panel, then set the panel's own route).
    // Callers outside the panel (sidebar icon, row menus, quick connect, 90-apply)
    // use these three functions instead of touching the store's UI state.
    // F-05: the old pub/sub pair (the unused subscribe/emit helpers) had no
    // subscribers anywhere; navigation state lives in panelStore, so a second
    // event bus only duplicated it. Keep the three entry points below.
    let panelNavOpener = null

    function navigatePanel(options = {}) {
      const deviceId = options.deviceId === undefined || options.deviceId === null ? '' : String(options.deviceId)
      const section = options.section === undefined || options.section === null ? '' : String(options.section)
      if (deviceId) panelStore.navigate({ deviceId, section })
      else if (section) panelStore.setSection(section)
      else panelStore.showList()
    }

    // Opens the DSH main panel and routes it. `registerPanelOpener` lets 90-apply
    // bind the layout call; without it the panel falls back to 82's shared
    // runtime context, which is the same `layout.selectPanel` path.
    function openPanel(options = {}) {
      try {
        if (typeof panelNavOpener === 'function') panelNavOpener()
        else {
          const runtime = typeof runtimeCtx === 'undefined' ? null : runtimeCtx
          runtime?.get?.('layout')?.selectPanel?.('ssh-remote')
        }
      } catch {
        // Selecting the panel is best effort: the navigation below still applies
        // if the user opens the panel by hand.
      }
      navigatePanel(options)
    }

    function registerPanelOpener(opener) {
      panelNavOpener = typeof opener === 'function' ? opener : null
      return () => {
        if (panelNavOpener === opener) panelNavOpener = null
      }
    }