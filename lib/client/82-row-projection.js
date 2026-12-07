// part: 82-row-projection -- native sidebar row projection (RemoteRow)
    // ── Native sidebar row projection (RemoteRow) ──────────────────────────────
    // DSH workspace rows expose no icon/badge field, so remote rows are
    // decorated in place: cloud status glyph + device label + row menu. The
    // native row menu is hidden because it would rename/delete only the local
    // projection and drift away from the plugin's state.
    let runtimeCtx = null
    const rowMeta = { at: 0, workspaces: [], hosts: [], settings: null }
    let rowMetaPromise = null
    // Told after every successful /overview refresh. The hover patch (87) uses
    // this to resolve anchors it had to hide while the map was not ready, with
    // no polling scan of its own.
    const rowMetaListeners = new Set()

    // 项目行 → 远程设备设置: the row opens the device-management surface
    // with that device in edit mode. The SSH panel owns the form, so the request
    // is parked here until the panel mounts and its host list is ready.
    const deviceSettingsFlow = {
      pendingHostId: '',
      seq: 0,
      listeners: new Set(),
      request(hostId) {
        this.pendingHostId = String(hostId || '')
        this.seq += 1
        for (const listener of [...this.listeners]) {
          try { listener(this.seq) } catch { /* keep other subscribers alive */ }
        }
      },
      consume() {
        const hostId = this.pendingHostId
        this.pendingHostId = ''
        return hostId
      },
      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      }
    }

    function openDeviceSettings(hostId) {
      if (!hostId) return false
      deviceSettingsFlow.request(hostId)
      try {
        runtimeCtx?.get?.('layout')?.selectPanel('ssh-remote')
      } catch {
        // layout may not be ready; the pending request survives for the panel
      }
      return true
    }

    /**
     * Replace the rowMeta cache with one `/overview` payload, stamp the fetch
     * time and tell every subscriber. Written so the panel's poller can hand
     * over the payload it already fetched (C3): the row decorator and the panel
     * poll the same endpoint, and the decorator's 5 s tick only needs to reuse
     * this cache instead of issuing a second request.
     */
    function applyRowMeta(data) {
      if (!data || typeof data !== 'object') return rowMeta
      rowMeta.workspaces = Array.isArray(data.workspaces) ? data.workspaces : []
      rowMeta.hosts = Array.isArray(data.hosts) ? data.hosts : []
      rowMeta.settings = data.settings || null
      rowMeta.at = Date.now()
      notifyRowMeta()
      return rowMeta
    }

    async function loadRowMeta(force = false) {
      // 6 s: the decorator tick is 5 s and calls loadRowMeta(false), so a normal
      // tick reuses the cache; only an explicit force (first paint, visibility,
      // user action) may hit the network. The panel backfill (applyRowMeta)
      // also resets this window, so an open panel makes the tick free.
      if (!force && Date.now() - rowMeta.at < 6000) return rowMeta
      if (rowMetaPromise) return rowMetaPromise
      // One request covers hosts, workspaces and settings. The row decorator
      // runs on a 5 s timer, so three separate fetches were pure overhead.
      rowMetaPromise = api('GET', '/ssh-remote/overview')
        .then((data) => applyRowMeta(data))
        .catch(() => rowMeta)
        .finally(() => { rowMetaPromise = null })
      return rowMetaPromise
    }

    /** Subscribe to /overview refreshes; returns the disposer. */
    function subscribeRowMeta(listener) {
      rowMetaListeners.add(listener)
      return () => rowMetaListeners.delete(listener)
    }

    function notifyRowMeta() {
      for (const listener of [...rowMetaListeners]) {
        try {
          listener(rowMeta)
        } catch {
          // A broken subscriber must not starve the others.
        }
      }
    }

    // ---- display identity readers (spec S.2) --------------------------------
    // Plugin-owned surfaces prefer the display fields the server derives
    // (`displayPath`/`displayCwd`/`deviceLabel`, plus the record's own
    // `displayName`/`deviceName`) and fall back to the raw record, so an older
    // payload still renders instead of going blank.
    function rowDisplayPath(workspace) {
      return String(workspace?.displayPath || workspace?.displayCwd || workspace?.remotePath || '').trim()
    }

    function rowDisplayCwd(workspace) {
      return String(workspace?.displayCwd || workspace?.displayPath || workspace?.remotePath || '').trim()
    }

    function rowDeviceLabel(workspace) {
      return String(workspace?.deviceLabel || workspace?.deviceName || workspace?.hostName || '').trim()
    }

    function rowDisplayTitle(workspace) {
      return String(workspace?.displayName || workspace?.name || rowDisplayPath(workspace) || workspace?.id || '').trim()
    }

    // Rename/remove stay plugin dialogs (they own the remote-side cleanup), but
    // the menu that used to host them is gone: the native workspace context menu
    // now calls the actions and only the dialog surface remains here.
    const rowDialogFlow = {
      snapshot: { open: false, mode: 'rename', workspace: null },
      listeners: new Set(),
      set(patch) {
        this.snapshot = { ...this.snapshot, ...patch }
        for (const listener of [...this.listeners]) {
          try { listener() } catch { /* keep other subscribers alive */ }
        }
      },
      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
      request(workspace, mode) {
        this.set({ open: true, mode: mode === 'remove' ? 'remove' : 'rename', workspace })
      },
      close() {
        this.set({ open: false, mode: 'rename', workspace: null })
      }
    }

    // One status model for every surface: device page, sidebar icon and sidebar
// label all read this, so the same moment never renders two different states.
    function workspaceStatusView(workspace, host) {
      if (host?.serviceState === 'stopped') {
        return { icon: 'offline', label: t('device.status.stopped'), online: false }
      }
      if (host?.disconnectedAt) {
        return { icon: 'offline', label: t('device.status.disconnected'), online: false }
      }
      const state = workspace?.status?.state
      if (state === 'running') return { icon: 'online', label: '', online: true }
      if (state === 'starting') return { icon: 'starting', label: t('row.connecting'), online: false }
      if (state === 'error') return { icon: 'error', label: t('row.failed'), online: false }
      if (host?.connState === 'connecting') {
        return { icon: 'starting', label: t('device.status.connecting'), online: false }
      }
      return { icon: 'offline', label: t('row.offline'), online: false }
    }

    // Row quick actions have to read exactly like the host's own trailing
    // action area, so they carry no art of their own: 35 owns the one table that
    // maps an action to the host glyph plus its artwork, and these two helpers
    // only turn that into a node -- the sprite reference the host's product
    // icons use (`<svg data-icon><use href="#symbol">`, exactly what productIcon
    // renders) and a local copy of the same geometry for the moment before the
    // theme injects the sprite, so a button is never blank.
    function rowActionIconSvg(kind, size, useSprite) {
      const icon = typeof rowActionIcon === 'function' ? rowActionIcon(kind) : null
      const NS = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(NS, 'svg')
      svg.setAttribute('width', String(size))
      svg.setAttribute('height', String(size))
      svg.setAttribute('aria-hidden', 'true')
      if (icon) svg.setAttribute('data-icon', icon.symbol)
      if (useSprite && icon && typeof document.getElementById === 'function' && document.getElementById(icon.symbol)) {
        const use = document.createElementNS(NS, 'use')
        use.setAttribute('href', `#${icon.symbol}`)
        svg.appendChild(use)
        return svg
      }
      svg.setAttribute('viewBox', '0 0 16 16')
      svg.setAttribute('fill', 'none')
      svg.setAttribute('stroke', 'currentColor')
      svg.setAttribute('stroke-width', '1')
      svg.setAttribute('stroke-linecap', 'round')
      svg.setAttribute('stroke-linejoin', 'round')
      for (const d of icon ? icon.paths : []) {
        const node = document.createElementNS(NS, 'path')
        node.setAttribute('d', d)
        svg.appendChild(node)
      }
      return svg
    }

    // The host paints icons from a sprite it injects into document.body, and a
    // row can be built before that happens; referencing a symbol that is not in
    // the document yet would render an empty button, so the sprite form is only
    // used when the symbol is really there.
    function rowActionIconNode(kind, size) {
      const icon = typeof rowActionIcon === 'function' ? rowActionIcon(kind) : null
      if (!icon) return null
      if (typeof document.getElementById !== 'function' || !document.getElementById(icon.symbol)) return null
      return rowActionIconSvg(kind, size, true)
    }

    function rowActionFallbackIcon(kind, size = 14) {
      return rowActionIconSvg(kind, size, false)
    }

    // `kind` is an action name from 35's table, never a glyph here.
    function rowActionButton(kind, label) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'dsh-ssh-row-btn'
      button.title = label
      button.setAttribute('aria-label', label)
      button.appendChild(rowActionIconNode(kind, 14) || rowActionFallbackIcon(kind, 14))
      return button
    }

    function startNativeSession(nativeWorkspaceId) {
      try {
        const workspace = runtimeCtx?.get?.('uiWorkspace')
        if (!workspace) return false
        if (typeof workspace.startSession === 'function') {
          workspace.startSession(String(nativeWorkspaceId))
          return true
        }
        if (typeof workspace.openWorkspace === 'function') {
          workspace.openWorkspace(String(nativeWorkspaceId))
          return true
        }
      } catch {
        // fall back below
      }
      return false
    }

