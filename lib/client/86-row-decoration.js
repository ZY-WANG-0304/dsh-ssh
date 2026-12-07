// part: 86-row-decoration -- row decorator, native workspace menu, rename/remove dialogs, directory flow
    // part-owned i18n keys: one pair, so test/i18n-parity stays balanced.
    Object.assign(DICT.zh, { 'row.menuActionFailed': '操作失败，请重试' })
    Object.assign(DICT.en, { 'row.menuActionFailed': 'Action failed. Try again.' })

    // The device glyph replaces only the visual of the native folder glyph in
    // the already allocated slot. Keep the native SVG in place (opacity only)
    // so its box and any host handlers remain intact; the overlay cannot take
    // pointer events and adds no layout dimensions.
    const ROW_DEVICE_ICON_SHAPES = {
      ssh: [['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }]],
      wsl: [['rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }], ['path', { d: 'M8 21h8' }], ['path', { d: 'M12 17v4' }]],
      docker: [['path', { d: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z' }], ['path', { d: 'm3.3 7 8.7 5 8.7-5' }], ['path', { d: 'M12 22V12' }]]
    }

    function rowDeviceKind(host) {
      return host?.kind === 'wsl' || host?.kind === 'docker' ? host.kind : 'ssh'
    }

    const rowIconDecorations = new WeakMap()

    function restoreRowDeviceIcon(row) {
      const decoration = rowIconDecorations.get(row)
      if (!decoration) return
      if (decoration.overlay?.parentNode) decoration.overlay.remove()
      for (const nativeIcon of decoration.nativeIcons || []) {
        if (nativeIcon.style.opacity === '0') nativeIcon.style.opacity = decoration.nativeOpacity.get(nativeIcon) ?? ''
      }
      if (decoration.slot.style.position === 'relative') decoration.slot.style.position = decoration.originalPosition
      if (decoration.slot.style.getPropertyValue?.('display') === 'inline-flex') {
        if (decoration.originalDisplay) decoration.slot.style.setProperty('display', decoration.originalDisplay, decoration.originalDisplayPriority)
        else decoration.slot.style.removeProperty('display')
      }
      rowIconDecorations.delete(row)
    }

    function restoreVisibleRowDeviceIcons(keepIds = new Set()) {
      const rows = new Set(document.querySelectorAll('[data-dsh-ssh-row]'))
      for (const overlay of document.querySelectorAll('[data-dsh-ssh-device-icon]')) {
        const row = overlay.closest('[data-row-key^="workspace:"]')
        if (row) rows.add(row)
        else overlay.remove()
      }
      for (const row of rows) {
        const key = row.getAttribute('data-row-key') || ''
        const nativeId = key.startsWith('workspace:') ? key.slice('workspace:'.length) : ''
        if (!keepIds.has(nativeId)) restoreRowDeviceIcon(row)
      }
    }

    function restoreDetachedRowDeviceIcons(records) {
      for (const record of records) {
        for (const node of record.removedNodes || []) {
          if (node.nodeType !== 1) continue
          if (node.matches?.('[data-dsh-ssh-row]')) restoreRowDeviceIcon(node)
          for (const row of node.querySelectorAll?.('[data-dsh-ssh-row]') || []) restoreRowDeviceIcon(row)
        }
      }
    }

    function decorateRowDeviceIcon(row, slot, host) {
      const kind = rowDeviceKind(host)
      let decoration = rowIconDecorations.get(row)
      if (decoration && decoration.slot !== slot) {
        restoreRowDeviceIcon(row)
        decoration = null
      }
      const nativeIcons = [...slot.querySelectorAll(':scope > svg:not([data-dsh-ssh-device-icon])')]
      if (!nativeIcons.length) {
        restoreRowDeviceIcon(row)
        return null
      }
      if (!decoration) {
        decoration = {
          slot,
          nativeIcons: new Set(),
          nativeOpacity: new WeakMap(),
          originalPosition: slot.style.position,
          originalDisplay: slot.style.getPropertyValue?.('display') ?? slot.style.display ?? '',
          originalDisplayPriority: slot.style.getPropertyPriority?.('display') || '',
          overlay: null
        }
        rowIconDecorations.set(row, decoration)
      }
      for (const nativeIcon of decoration.nativeIcons) {
        if (nativeIcon.parentNode === slot) continue
        if (nativeIcon.style.opacity === '0') nativeIcon.style.opacity = decoration.nativeOpacity.get(nativeIcon) ?? ''
        decoration.nativeIcons.delete(nativeIcon)
      }
      for (const nativeIcon of nativeIcons) {
        if (!decoration.nativeOpacity.has(nativeIcon)) decoration.nativeOpacity.set(nativeIcon, nativeIcon.style.opacity ?? '')
        decoration.nativeIcons.add(nativeIcon)
        if (nativeIcon.style.opacity !== '0') nativeIcon.style.opacity = '0'
      }
      if (!slot.style.position || slot.style.position === 'static') slot.style.position = 'relative'
      // The host swaps this folder slot for its chevron on hover and can write
      // inline styles during reconciliation; keep remote rows' icon slot visible
      // with important priority. Local rows are never decorated by this path.
      if (slot.style.getPropertyValue('display') !== 'inline-flex' || slot.style.getPropertyPriority('display') !== 'important') {
        slot.style.setProperty('display', 'inline-flex', 'important')
      }

      let svg = slot.querySelector(':scope > [data-dsh-ssh-device-icon]')
      if (svg?.getAttribute('data-dsh-ssh-device-icon') === kind) {
        decoration.overlay = svg
        return svg
      }
      if (svg) svg.remove()
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('data-dsh-ssh-device-icon', kind)
      svg.setAttribute('viewBox', '0 0 24 24')
      svg.setAttribute('width', '16')
      svg.setAttribute('height', '16')
      svg.setAttribute('fill', 'none')
      svg.setAttribute('stroke', 'currentColor')
      svg.setAttribute('stroke-width', '2')
      svg.setAttribute('stroke-linecap', 'round')
      svg.setAttribute('stroke-linejoin', 'round')
      svg.setAttribute('aria-hidden', 'true')
      svg.style.position = 'absolute'
      svg.style.inset = '0'
      svg.style.margin = 'auto'
      svg.style.pointerEvents = 'none'
      const namespace = 'http://www.w3.org/2000/svg'
      for (const [tag, attrs] of ROW_DEVICE_ICON_SHAPES[kind]) {
        const child = document.createElementNS(namespace, tag)
        for (const [name, value] of Object.entries(attrs)) child.setAttribute(name, String(value))
        svg.appendChild(child)
      }
      slot.appendChild(svg)
      decoration.overlay = svg
      return svg
    }

    function nativeWorkspaceOrder() {
      try {
        const items = runtimeCtx?.get?.('workspaces')?.list?.getSnapshot?.()?.items || []
        return Array.isArray(items) ? items.map((row) => String(row.workspaceId || '')) : []
      } catch {
        return []
      }
    }

    // 置顶: the project moves to the front of the sidebar order. DSH
    // keeps workspace order on the Host (`insertBefore`), so the same reorder
    // the native drag writes is used here; the flag is stored with the plugin
    // workspace so the menu can offer 取消置顶 later.
    async function setRowPinned(workspace, pinned) {
      const id = String(workspace?.id || '')
      if (!id) return false
      if (pinned && workspace.nativeWorkspaceId) {
        try {
          const order = nativeWorkspaceOrder()
          const first = order.find((rowId) => rowId && rowId !== String(workspace.nativeWorkspaceId))
          const controller = runtimeCtx?.get?.('workspaces')
          if (first && controller && typeof controller.insertBefore === 'function') {
            await controller.insertBefore(String(workspace.nativeWorkspaceId), first)
          }
        } catch (error) {
          console.warn('[dsh-ssh-remote] workspace reorder failed', error)
        }
      }
      try {
        await api('POST', '/ssh-remote/workspaces/pin', { id, pinned })
        await loadRowMeta(true)
        scheduleRowDecorate(true)
        return true
      } catch (error) {
        console.warn('[dsh-ssh-remote] pin state failed', error)
        return false
      }
    }

    // `.dsh-ssh-row-btn` sets `display: inline-flex`, which beats the browser's
    // `[hidden]` rule, so the attribute alone would leave an inert button on
    // screen. Hide with the attribute plus inline display, and drop the inline
    // style again when the button becomes usable.
    function rowSetButtonHidden(button, hidden) {
      if (!button) return
      button.hidden = hidden
      if (hidden) button.style.setProperty('display', 'none')
      else button.style.removeProperty('display')
    }

    // ---- native workspace context menu (spec S.4) ---------------------------
    // The row no longer owns a contextmenu listener or a self-drawn popover:
    // DSH's native menu is extended with one 'workspace' contribution. Resolve
    // is synchronous and reads only the rowMeta cache (filled by /overview);
    // it must never probe SSH or hit the network while a menu opens.
    const NATIVE_WORKSPACE_MENU_ID = 'ssh-remote.workspace'

    function nativeMenuPathKey(path) {
      return String(path || '').trim().replace(/[\\/]+$/u, '').replace(/\\/gu, '/').toLowerCase()
    }

    // target.workspaceId is the *native* registry id; the fallback path match
    // exists for a row the projection has not re-read yet. Neither the anchor
    // path nor the native id is ever shown: labels/copy use remotePath only.
    function nativeMenuWorkspace(target) {
      const nativeId = String(target?.workspaceId || '')
      const list = Array.isArray(rowMeta.workspaces) ? rowMeta.workspaces : []
      if (nativeId) {
        const byId = list.find((workspace) => String(workspace.nativeWorkspaceId || '') === nativeId
          && workspace.nativeHidden !== true)
        if (byId) return byId
      }
      const anchor = nativeMenuPathKey(target?.path)
      if (!anchor) return null
      return list.find((workspace) => workspace.nativeHidden !== true
        && nativeMenuPathKey(workspace.anchorPath) === anchor) || null
    }

    function nativeWorkspaceMenuActions(target) {
      const workspace = nativeMenuWorkspace(target)
      if (!workspace) return []
      const host = rowMeta.hosts.find((row) => String(row.id) === String(workspace.hostId)) || null
      const online = workspaceStatusView(workspace, host).online
      const actions = []
      if (online && String(workspace.remotePath || '')) {
        actions.push({
          id: 'sshRemote.openTerminal',
          label: t('row.openTerminal'),
          run: () => { openWorkspaceTerminal(workspace) }
        })
      }
      if (online) {
        actions.push({
          id: 'sshRemote.newTask',
          label: t('row.newTask'),
          failureLabel: t('row.menuActionFailed'),
          run: () => {
            if (!startNativeSession(workspace.nativeWorkspaceId)) throw new Error(t('row.menuActionFailed'))
          }
        })
        actions.push({
          id: 'sshRemote.files',
          label: t('row.viewFiles'),
          run: () => { openWorkspaceFiles(workspace) }
        })
      }
      if (host) {
        actions.push({
          id: 'sshRemote.deviceSettings',
          label: t('row.deviceSettings'),
          separatorBefore: online,
          run: () => { openDeviceSettings(host.id) }
        })
      }
      // Copies the real remote path, never the local anchor path. Works offline.
      if (String(workspace.remotePath || '').trim()) {
        actions.push({
          id: 'sshRemote.copyPath',
          label: t('row.copyRemotePath'),
          failureLabel: t('row.menuActionFailed'),
          run: () => copyWorkspaceRemotePath(workspace)
        })
      }
      const pinned = workspace.pinned === true
      actions.push({
        id: 'sshRemote.rename',
        label: t('row.edit'),
        run: () => rowDialogFlow.request(workspace, 'rename')
      })
      actions.push({
        id: 'sshRemote.pin',
        label: pinned ? t('row.unpin') : t('row.pin'),
        failureLabel: t('row.menuActionFailed'),
        run: async () => {
          if (!await setRowPinned(workspace, !pinned)) throw new Error(t('row.menuActionFailed'))
        }
      })
      // 从侧栏隐藏: stops projecting the row but keeps the remote service and
      // the record, so tasks/files stay usable. The panel can show it again.
      actions.push({
        id: 'sshRemote.hide',
        label: t('row.hideFromSidebar'),
        failureLabel: t('row.menuActionFailed'),
        run: async () => {
          await api('POST', '/ssh-remote/workspaces/action', { op: 'hide', id: workspace.id })
          await loadRowMeta(true)
          scheduleRowDecorate(true)
        }
      })
      actions.push({
        id: 'sshRemote.delete',
        label: t('row.delete'),
        danger: true,
        separatorBefore: true,
        run: () => rowDialogFlow.request(workspace, 'remove')
      })
      return actions
    }

    /**
     * Register the native 'workspace' menu contribution. Returns its disposer;
     * the caller owns it through ctx.effect. The service can arrive slightly
     * after this plugin's apply (same as sidebarRightTabs), so a bounded retry
     * waits for it; every timer is cleared by the returned disposer.
     */
    function installNativeWorkspaceMenu(ctx) {
      let disposed = false
      let timer = null
      let unregister = null
      let attempts = 0
      const readMenus = () => {
        try {
          return ctx?.contextMenus || ctx?.get?.('contextMenus') || null
        } catch {
          return null
        }
      }
      const attempt = () => {
        if (disposed || unregister) return
        const menus = readMenus()
        if (!menus || typeof menus.register !== 'function') {
          attempts += 1
          if (attempts < 40 && typeof setTimeout === 'function') {
            timer = setTimeout(attempt, 250)
          } else {
            console.warn('[dsh-ssh-remote] contextMenus unavailable; the workspace menu extension stays off')
          }
          return
        }
        try {
          const dispose = menus.register({
            id: NATIVE_WORKSPACE_MENU_ID,
            target: 'workspace',
            order: 150,
            resolve: (target) => nativeWorkspaceMenuActions(target)
          })
          unregister = typeof dispose === 'function' ? dispose : () => {}
        } catch (error) {
          console.warn('[dsh-ssh-remote] workspace menu registration failed', error)
        }
      }
      attempt()
      return () => {
        disposed = true
        if (timer) clearTimeout(timer)
        timer = null
        if (unregister) {
          const dispose = unregister
          unregister = null
          try { dispose() } catch { /* already gone */ }
        }
      }
    }

    // 在设备上打开终端: opens the remote terminal tab at the project directory.
    // The tab kind and address belong to 61 (spec D.4); the click handler only
    // resolves the current workspace lazily, because a host re-render can swap
    // the row's project while this node is detached.
    function rowTerminalActionButton(row) {
      const label = t('row.openTerminal')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'dsh-ssh-row-btn'
      button.title = label
      button.setAttribute('aria-label', label)
      button.setAttribute('data-dsh-ssh-action', 'terminal')
      button.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const currentWorkspace = row.__dshSshWorkspace
        if (currentWorkspace) openWorkspaceTerminal(currentWorkspace)
      })
      button.appendChild(rowActionIconNode('terminal', 14) || rowActionFallbackIcon('terminal'))
      return button
    }

    function decorateRemoteRow(row, workspace) {
      const children = Array.from(row.children)
      const folderSlot = children.find((node) => node.querySelector?.(':scope > svg:not([data-dsh-ssh-device-icon])')) || null
      let projectText = children[2] === folderSlot ? null : children[2]
      if (!projectText || !projectText.querySelector('span')) {
        projectText = children.find((node) => node.tagName === 'SPAN'
          && node.querySelector('span')
          && node.textContent === workspace.name) || null
      }
      if (!folderSlot || !projectText) return
      row.setAttribute('data-dsh-ssh-row', workspace.id)
      const chevronSlot = children[1]
      if (chevronSlot) chevronSlot.classList.add('dsh-ssh-chevron')
      projectText.classList.add('dsh-ssh-project-text')
      const nativeActions = children[3]
      if (nativeActions) nativeActions.classList.add('dsh-ssh-native-actions')

      const host = rowMeta.hosts.find((row) => row.id === workspace.hostId) || null
      decorateRowDeviceIcon(row, folderSlot, host)
      const iconKind = rowDeviceKind(host)
      const view = workspaceStatusView(workspace, host)
      const label = workspace.hostName || workspace.host || ''
      const hideDeviceName = rowMeta.settings?.hideProjectDeviceNames === true
      const statusText = view.label
      const online = view.online
      // The native row can be re-rendered by the host at any time, but most
      // 5 s ticks carry identical data. Skip the DOM writes when nothing that
      // this decorator renders has changed.
      const signature = [
        workspace.id,
        workspace.name,
        label,
        hideDeviceName ? 1 : 0,
        iconKind,
        statusText,
        online ? 1 : 0,
        // The terminal action needs the remote directory; a project whose
        // directory appears/disappears must re-run this decorator.
        String(workspace.remotePath || '')
      ].join('|')
      row.__dshSshWorkspace = workspace
      // Skip only when the row still carries every node this decorator owns; a
      // host re-render can drop them while the data signature is unchanged.
      const decorated = folderSlot.querySelector(':scope > [data-dsh-ssh-device-icon]')
        && folderSlot.querySelector(':scope > [data-dsh-ssh-device-icon]').getAttribute('data-dsh-ssh-device-icon') === iconKind
        && projectText.querySelector(':scope > .dsh-ssh-device')
        && projectText.querySelector(':scope > .dsh-ssh-status')
        && row.querySelector(':scope > .dsh-ssh-row-actions')
        && row.querySelector(':scope > .dsh-ssh-row-actions > button[data-dsh-ssh-action="terminal"]')
      if (row.__dshSshSig === signature && decorated) return
      row.__dshSshSig = signature

      const title = projectText.firstElementChild
      if (title) title.classList.add('dsh-ssh-row-title')
      let device = projectText.querySelector(':scope > .dsh-ssh-device')
      if (!device) {
        device = document.createElement('span')
        device.className = 'dsh-ssh-device'
        projectText.appendChild(device)
      }
      if (device.textContent !== label) device.textContent = label
      // 偏好设置 → 隐藏项目行设备名: keep the label available on hover.
      device.hidden = hideDeviceName
      if (hideDeviceName) {
        device.title = label
        if (projectText.getAttribute('title') !== label) projectText.setAttribute('title', label)
      } else if (projectText.getAttribute('title')) {
        projectText.removeAttribute('title')
      }

      let status = projectText.querySelector(':scope > .dsh-ssh-status')
      if (!status) {
        status = document.createElement('span')
        status.className = 'dsh-ssh-status'
        projectText.appendChild(status)
      }
      if (status.textContent !== statusText) status.textContent = statusText
      status.hidden = statusText === ''

      let actions = row.querySelector(':scope > .dsh-ssh-row-actions')
      if (!actions) {
        actions = document.createElement('span')
        actions.className = 'dsh-ssh-row-actions'
        // Quick row actions only; the full action set lives in the native
        // workspace context menu.
        const terminalButton = rowTerminalActionButton(row)
        const filesButton = rowActionButton('files', t('row.viewFiles'))
        const newButton = rowActionButton('new', t('row.newTask'))
        filesButton.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation()
          const currentWorkspace = row.__dshSshWorkspace
          if (currentWorkspace) openWorkspaceFiles(currentWorkspace)
        })
        newButton.addEventListener('click', (event) => {
          event.preventDefault(); event.stopPropagation()
          const currentWorkspace = row.__dshSshWorkspace
          if (currentWorkspace) startNativeSession(currentWorkspace.nativeWorkspaceId)
        })
        actions.appendChild(terminalButton)
        actions.appendChild(filesButton)
        actions.appendChild(newButton)
        actions.__dshSshTerminalButton = terminalButton
        actions.__dshSshFilesButton = filesButton
        actions.__dshSshNewButton = newButton
        row.appendChild(actions)
      }
      // A host re-render can keep the action container while dropping buttons we
      // added later (e.g. after a plugin update without a full reload).
      if (!actions.querySelector(':scope > button[data-dsh-ssh-action="terminal"]')) {
        const terminalButton = rowTerminalActionButton(row)
        actions.insertBefore(terminalButton, actions.children[0] || null)
        actions.__dshSshTerminalButton = terminalButton
      }
      // The terminal action needs a reachable device and a known remote
      // directory; files and new-task only need the device.
      rowSetButtonHidden(actions.__dshSshTerminalButton, !online || !String(workspace.remotePath || ''))
      rowSetButtonHidden(actions.__dshSshFilesButton, !online)
      rowSetButtonHidden(actions.__dshSshNewButton, !online)
    }

    function decorateRemoteRows() {
      // 从侧栏隐藏: a hidden record has no row, and must not decorate one even
      // if an old DOM node lingers until the host re-renders the sidebar.
      const remote = rowMeta.workspaces.filter((workspace) => workspace.nativeWorkspaceId && workspace.nativeHidden !== true)
      const byNativeId = new Map(remote.map((workspace) => [String(workspace.nativeWorkspaceId), workspace]))
      restoreVisibleRowDeviceIcons(new Set(byNativeId.keys()))
      if (remote.length === 0) return
      for (const row of document.querySelectorAll('[data-row-key^="workspace:"]')) {
        const key = row.getAttribute('data-row-key') || ''
        const workspace = byNativeId.get(key.slice('workspace:'.length))
        if (!workspace) continue
        try {
          decorateRemoteRow(row, workspace)
        } catch {
          // decoration is best-effort; never break the native row
        }
      }
    }

    function decorateCachedRemoteRowDeviceIcons() {
      const remoteByNativeId = new Map(rowMeta.workspaces
        .filter((workspace) => workspace.nativeWorkspaceId && workspace.nativeHidden !== true)
        .map((workspace) => [String(workspace.nativeWorkspaceId), workspace]))
      for (const row of document.querySelectorAll('[data-row-key^="workspace:"]')) {
        const key = row.getAttribute('data-row-key') || ''
        const workspace = remoteByNativeId.get(key.slice('workspace:'.length))
        if (!workspace) continue
        const slot = Array.from(row.children).find((node) => node.querySelector?.(':scope > svg:not([data-dsh-ssh-device-icon])'))
        if (!slot) continue
        const host = rowMeta.hosts.find((item) => item.id === workspace.hostId) || null
        try { decorateRowDeviceIcon(row, slot, host) } catch { /* row icon recovery is best-effort */ }
      }
    }

    let decorateScheduled = false
    // The pending animation frame and the decorator's own stopped flag. A frame
    // queued just before unload would otherwise still run loadRowMeta() (one
    // HTTP request) and write into rows React has already detached.
    let decorateFrame = 0
    let decorateStopped = false
    function scheduleRowDecorate(force = false) {
      if (decorateStopped) return
      // Nobody can see the rows while the window is hidden; skip the request
      // and let visibilitychange refresh once on return.
      if (typeof document !== 'undefined' && document.hidden) return
      if (decorateScheduled) return
      decorateScheduled = true
      const run = () => {
        decorateScheduled = false
        void loadRowMeta(force).then(() => {
          try { decorateRemoteRows() } catch { /* ignore */ }
        }).catch((error) => pollFailure(error, 'decorate')) // 后台轮询失败只降级不外报
      }
      // requestAnimationFrame is paused while the window is hidden/minimized;
      // the timer keeps row decoration current in the background too.
      let fired = false
      const once = () => {
        if (fired || decorateStopped) return
        fired = true
        run()
      }
      // The frame handle is dropped as it fires so the disposer only cancels a
      // frame that is still queued; whichever of the two wins, `once` makes the
      // loser a no-op.
      const onFrame = () => {
        decorateFrame = 0
        once()
      }
      if (typeof requestAnimationFrame === 'function') decorateFrame = requestAnimationFrame(onFrame)
      setTimeout(once, 50)
    }

    function isRemoteWorkspaceRowOrDescendant(node, remoteNativeIds) {
      const selector = '[data-row-key^="workspace:"]'
      const row = node?.matches?.(selector) ? node : node?.closest?.(selector)
      const key = row?.getAttribute?.('data-row-key') || ''
      return key.startsWith('workspace:') && remoteNativeIds.has(key.slice('workspace:'.length))
    }

    function containsRemoteWorkspaceRow(node, remoteNativeIds) {
      const selector = '[data-row-key^="workspace:"]'
      if (isRemoteWorkspaceRowOrDescendant(node, remoteNativeIds)) return true
      return Array.from(node?.querySelectorAll?.(selector) || []).some((row) => isRemoteWorkspaceRowOrDescendant(row, remoteNativeIds))
    }

    function installRemoteRowDecorator() {
      // A disposal can stop a pending `once` before run() clears the flag, so a
      // re-install starts from a known state instead of a latched "scheduled".
      decorateStopped = false
      decorateScheduled = false
      let lastMutation = 0
      let reconcilingRowIcons = false
      const observer = new MutationObserver((records) => {
        restoreDetachedRowDeviceIcons(records)
        const remoteNativeIds = new Set(rowMeta.workspaces
          .filter((workspace) => workspace.nativeWorkspaceId && workspace.nativeHidden !== true)
          .map((workspace) => String(workspace.nativeWorkspaceId)))
        // STAB-10: 没有任何远程行可装饰时，每条 DOM 变更（流式输出、拖拽、滚动
        // 重渲染）都不可能有本插件的候选行；不再对 target/新增子树跑选择器扫描。
        if (remoteNativeIds.size === 0) return
        const hasRemoteRowMutation = records.some((record) => {
          if (record.type === 'attributes' && record.attributeName === 'style') {
            const row = record.target.closest?.('[data-row-key^="workspace:"]')
            const key = row?.getAttribute('data-row-key') || ''
            return key.startsWith('workspace:') && remoteNativeIds.has(key.slice('workspace:'.length))
          }
          if (record.type !== 'childList') return false
          if (containsRemoteWorkspaceRow(record.target, remoteNativeIds)) return true
          return [...record.addedNodes, ...record.removedNodes]
            .some((node) => containsRemoteWorkspaceRow(node, remoteNativeIds))
        })
        if (!hasRemoteRowMutation) return
        // Reconcile icon nodes synchronously from cached remote metadata. Host
        // hover renders can replace the SVG or its slot without changing data;
        // waiting for the next network-backed row refresh leaves a visible gap.
        if (!reconcilingRowIcons) {
          reconcilingRowIcons = true
          try { decorateCachedRemoteRowDeviceIcons() } finally { reconcilingRowIcons = false }
        }
        const now = Date.now()
        if (now - lastMutation < 250) return
        lastMutation = now
        scheduleRowDecorate(false)
      })
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] })
      const timer = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return
        // decorator-no-device / STAB-01: 没有任何远程设备/工作区时没有行可装饰，
        // 这一 tick 不发请求；等 visibilitychange、用户操作或面板刷新把数据带回来。
        if (rowMeta.hosts.length === 0 && rowMeta.workspaces.length === 0) return
        // 走 82 的新鲜度缓存而不是 force：配合它的节流窗口，不再每 5 秒强拉
        // /overview；首次安装/focus/用户操作仍各自 force 一次（语义不变）。
        // 后台轮询失败只降级不外报：装饰是尽力而为，下一 tick 会重试，不弹通知。
        // scheduleRowDecorate() 是同步函数（只排一次 rAF/50ms 的 run），它没有
        // 返回值可以挂 .catch，所以这里用 try/catch 包住同步抛错；异步失败由
        // 上面 run() 里 loadRowMeta 的 .catch 收口。
        try { scheduleRowDecorate(false) } catch (error) { pollFailure(error, 'decorate') }
      }, 5000)
      const onVisible = () => {
        if (typeof document !== 'undefined' && !document.hidden) scheduleRowDecorate(true)
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
      scheduleRowDecorate(true)
      // The hover-card/picker path patch (87) has its own observer and timers,
      // but shares this lifecycle: 90-apply only ever disposes the row decorator.
      let stopHoverPatch = null
      try {
        if (typeof installHoverPathPatch === 'function') stopHoverPatch = installHoverPathPatch()
      } catch (error) {
        console.warn('[dsh-ssh-remote] hover path patch failed to install', error)
      }
      return () => {
        decorateStopped = true
        if (decorateFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(decorateFrame)
        decorateFrame = 0
        restoreDetachedRowDeviceIcons(observer.takeRecords())
        observer.disconnect()
        restoreVisibleRowDeviceIcons()
        clearInterval(timer)
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
        if (typeof stopHoverPatch === 'function') {
          try {
            stopHoverPatch()
          } catch {
            // teardown is best-effort; a stale listener must never break unload
          }
        }
      }
    }

    async function waitForJob(jobId) {
      // 36-job-polling 的增量协议：首包不带 since（老 Host 回整包），之后只带上一
      // 包的 cursor，服务端只回新增日志行。节奏契约保持 400ms × 600 次不变，变小
      // 的只是每次的响应体。老 Host 没有 incremental/cursor 时一直整包读取。
      let cursor = null
      for (let attempt = 0; attempt < 600; attempt += 1) {
        const data = await api('GET', jobPollUrl(jobId, cursor))
        const job = data.job || data
        cursor = job && job.incremental === true && typeof job.cursor === 'number' ? job.cursor : null
        if (job && job.state && job.state !== 'running') {
          if (job.state !== 'succeeded') throw new Error(job.error || t('row.removeFailed'))
          return job
        }
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 400))
      }
      throw new Error(t('row.removeFailed'))
    }

    function RenameRemoteDialog({ workspace, onClose }) {
      const [name, setName] = useState(workspace.name || '')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const save = async () => {
        const value = name.trim()
        if (!value || busy) return
        setBusy(true); setError('')
        try {
          await api('POST', '/ssh-remote/workspaces/rename', { id: workspace.id, name: value })
          onClose()
          scheduleRowDecorate(true)
        } catch (err) {
          setError(errorMessage(err))
        } finally {
          setBusy(false)
        }
      }
      return h(Modal, {
        title: t('row.renameTitle'),
        onClose: busy ? undefined : onClose,
        footer: h('div', { className: 'sshR-inline', style: { justifyContent: 'flex-end' } },
          h(Btn, { onClick: onClose, disabled: busy }, t('common.cancel')),
          h(Btn, { kind: 'primary', onClick: () => void save(), disabled: busy || !name.trim() }, t('common.save'))
        )
      },
        h(Field, { label: t('row.name') },
          h(Input, {
            value: name,
            onChange: setName,
            onKeyDown: (event) => { if (event.key === 'Enter') void save() }
          })
        ),
        error ? h('div', { className: 'sshR-errorBox', style: { marginTop: 12 } }, error) : null
      )
    }

    function RemoveRemoteDialog({ workspace, onClose }) {
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const device = workspace.hostName || workspace.host || t('panel.title')
      const remove = async () => {
        if (busy) return
        setBusy(true); setError('')
        try {
          const data = await api('POST', '/ssh-remote/workspaces/action', { op: 'remove', id: workspace.id })
          if (data.jobId) await waitForJob(data.jobId)
          onClose()
          scheduleRowDecorate(true)
        } catch (err) {
          setError(errorMessage(err))
        } finally {
          setBusy(false)
        }
      }
      return h(Modal, {
        title: t('row.deleteTitle'),
        onClose: busy ? undefined : onClose,
        footer: h('div', { className: 'sshR-inline', style: { justifyContent: 'flex-end' } },
          h(Btn, { onClick: onClose, disabled: busy }, t('common.cancel')),
          h(Btn, { kind: 'danger', onClick: () => void remove(), disabled: busy }, busy ? t('row.deleting') : t('common.delete'))
        )
      },
        h('p', { className: 'sshR-sub', style: { margin: '0 0 10px' } }, t('row.deleteBody', { device })),
        h('p', { className: 'sshR-sub', style: { margin: 0 } }, workspace.name),
        error ? h('div', { className: 'sshR-errorBox', style: { marginTop: 12 } }, error) : null
      )
    }

    // Dialog host for the rename/remove actions. The old row menu/popover is
    // gone: actions come from the native workspace context menu, this component
    // only owns their modal surfaces.
    function RemoteRowDialogs() {
      const [state, setState] = useState({ ...rowDialogFlow.snapshot })
      useEffect(() => rowDialogFlow.subscribe(() => setState({ ...rowDialogFlow.snapshot })), [])
      if (!state.open || !state.workspace) return null
      if (state.mode === 'rename') {
        return h(RenameRemoteDialog, { workspace: state.workspace, onClose: () => rowDialogFlow.close() })
      }
      return h(RemoveRemoteDialog, { workspace: state.workspace, onClose: () => rowDialogFlow.close() })
    }

    async function pickNativeLocalDirectory() {
      try {
        const desktop = globalThis.__DSH_DIRECTORY_PICKER__
        if (desktop && typeof desktop.pick === 'function') {
          const path = await desktop.pick()
          return path ? { kind: 'picked', path } : { kind: 'cancelled' }
        }
      } catch (error) {
        return { kind: 'error', error: errorMessage(error) }
      }
      try {
        const workspace = runtimeCtx?.get?.('uiWorkspace')
        if (workspace && typeof workspace.pickDirectory === 'function') {
          const path = await workspace.pickDirectory()
          return path ? { kind: 'picked', path } : { kind: 'cancelled' }
        }
      } catch (error) {
        return { kind: 'error', error: errorMessage(error) }
      }
      return { kind: 'unavailable' }
    }

    function DirectoryFlow(props) {
      const { open, onPicked, onCancel, openNativeWorkspace, defaultDeviceId } = props
      if (!open) return null
      return h(CreateProjectDialog, {
        onClose: onCancel,
        onLocalCreate: typeof onPicked === 'function' ? onPicked : null,
        localAvailable: typeof onPicked === 'function',
        openNativeWorkspace,
        defaultDeviceId: defaultDeviceId || 'local'
      })
    }

    function PanelIcon() {
      return h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('rect', { x: 3, y: 4, width: 18, height: 6, rx: 2 }),
        h('rect', { x: 3, y: 14, width: 18, height: 6, rx: 2 }),
        h('path', { d: 'M7 7h.01M7 17h.01' }),
        h('path', { d: 'M12 7h5M12 17h5' })
      )
    }

