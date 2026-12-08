// part: 53-device-detail -- DeviceDetail: header, health/projects/forwards/service/routes, danger zone
    Object.assign(DICT.zh, {
      'panel.projects.openUnavailable': '暂时不能打开：这个项目还没有在 DSH 里建立工作区'
    })
    Object.assign(DICT.en, {
      'panel.projects.openUnavailable': 'Cannot open yet: this project has no DSH workspace'
    })
    // ── Device detail page ─────────────────────────────────────────────────
    // B.6 order: header -> health -> projects -> forwards -> service -> routes
    // -> danger zone. The blocks owned by other parts are rendered as function
    // calls (45/65) and degrade to a placeholder row when their part has not
    // landed yet; anchor sections scroll into view and fade for 600ms.
    function PanelDisclosure({ title, open, onToggle, children, className, count } = {}) {
      return h('div', { className: `sshR-panel-disclosure${className ? ` ${className}` : ''}` },
        h('button', {
          type: 'button',
          className: 'sshR-panel-disclosure-head',
          'aria-expanded': open ? 'true' : 'false',
          onClick: onToggle
        },
          h(Icon, { name: open ? 'chevronDown' : 'chevronRight', size: 12 }),
          h('span', { className: 'sshR-panel-disclosure-title' }, title),
          count != null ? h('span', { className: 'sshR-panel-disclosure-count' }, String(count)) : null
        ),
        open ? h('div', { className: 'sshR-panel-disclosure-body' }, children) : null
      )
    }

    function DeviceHeader({ host, workspaces = [], expectedVersion = '', onAction } = {}) {
      // C10: the header used its own `usePanelSnapshot()` (a sixth store
      // subscription on the detail page) even though DeviceDetail already
      // renders it from that snapshot. Take the already-derived data as props.
      const [menuOpen, setMenuOpen] = useState(false)
      const menuAnchorRef = useRef(null)
      if (!host) return null
      const presence = panelPresence(host, workspaces)
      const version = panelVersionState(host, workspaces, expectedVersion)
      const lastOnline = host.lastOnlineAt ? fmtRelative(host.lastOnlineAt) : ''
      const routes = Array.isArray(host.routes) ? host.routes.length : 0
      const menuItems = [
        { id: 'edit', label: t('device.edit'), icon: h(Icon, { name: 'edit', size: 14 }) },
        { id: 'diagnostics', label: t('device.diagnostics'), icon: h(Icon, { name: 'search', size: 14 }) },
        { id: 'copy-id', label: t('device.copyDeviceId'), icon: h(Icon, { name: 'copy', size: 14 }) },
        host.isDefault ? null : { id: 'set-default', label: t('settings.setDefault'), icon: h(Icon, { name: 'pin', size: 14 }) },
        presence.online
          ? { id: 'disconnect', label: t('device.disconnect'), icon: h(Icon, { name: 'power', size: 14 }) }
          : { id: 'connect', label: t('device.connect'), icon: h(Icon, { name: 'power', size: 14 }) },
        { id: 'restart', label: t('device.restartRemoteService'), icon: h(Icon, { name: 'rotate', size: 14 }) },
        host.serviceState === 'stopped'
          ? null
          : { id: 'stop', label: t('device.stopRemoteService'), icon: h(Icon, { name: 'power', size: 14 }), danger: true },
        { id: 'reinstall', label: t('device.reinstallRemoteService'), icon: h(Icon, { name: 'rotate', size: 14 }) },
        { id: 'delete', label: t('device.removeDevice'), icon: h(Icon, { name: 'trash', size: 14 }), danger: true }
      ].filter(Boolean)

      return h('section', { className: 'sshR-panel-device', 'aria-label': host.name },
        // Native `Jot` header: one wrapping row with a bare 16px status-tinted
        // glyph, the name as the flexible middle, then the state. No icon tile —
        // the tile made the header read as a card, not as a page title.
        h('div', { className: 'sshR-panel-device-row' },
          h('span', { className: 'sshR-panel-device-icon', 'data-tone': presence.tone },
            h(Icon, { name: typeof kindIconName === 'function' ? kindIconName(host.kind) : 'server', size: 16 })
          ),
          h('span', { className: 'sshR-panel-device-name' }, host.name),
          host.isDefault ? h(Tag, { tone: 'neutral' }, t('panel.defaultTag')) : null,
          h('span', { className: 'sshR-panel-state', 'data-tone': presence.tone },
            h(StateDot, { tone: presence.tone, size: 8 }),
            h('span', { className: 'sshR-panel-state-label' }, presence.label)
          )
        ),
        h('div', { className: 'sshR-panel-device-main' },
          h('div', { className: 'sshR-panel-device-line' },
            h('span', { className: 'sshR-mono sshR-truncate' }, typeof targetLabelFor === 'function' ? targetLabelFor(host) : ''),
            typeof kindLabel === 'function' && host.kind !== 'ssh' ? h('span', { className: 'sshR-caption' }, kindLabel(host.kind)) : null,
            routes > 1 ? h('span', { className: 'sshR-caption' }, `· ${t('panel.routesCount', { count: routes })}`) : null
          ),
          h('div', { className: 'sshR-panel-device-line sshR-caption' },
            version.label
              ? h('span', { 'data-tone': version.tone }, version.label)
              : h('span', null, '—'),
            h('span', null, lastOnline ? `· ${t('device.lastOnline', { time: lastOnline })}` : '')
          )
        ),
        h('div', { className: 'sshR-panel-device-actions' },
          h(Btn, {
            kind: 'primary',
            size: 'sm',
            title: t('panel.detail.openTerminal'),
            onClick: () => onAction?.('terminal')
          }, h(Icon, { name: 'terminal', size: 14 }), t('panel.detail.openTerminal')),
          h(IconBtn, {
            name: 'more',
            title: t('row.more'),
            onClick: (event) => {
              const anchor = event?.currentTarget || event?.target
              if (!anchor) return
              menuAnchorRef.current = anchor
              setMenuOpen(true)
            }
          })
        ),
        menuOpen && typeof AnchoredMenu === 'function'
          ? h(AnchoredMenu, {
              open: true,
              anchorRef: menuAnchorRef,
              align: 'end',
              width: 240,
              estimatedHeight: 320,
              className: 'rem-import-menu rem-device-menu',
              onClose: () => setMenuOpen(false)
            },
              menuItems.map((item) => h(MenuItem, {
                key: item.id,
                icon: item.icon,
                danger: item.danger,
                onSelect: () => {
                  setMenuOpen(false)
                  onAction?.(item.id)
                }
              }, item.label))
            )
          : null
      )
    }

    // UI-A11Y-11: a disabled action must explain itself in visible text. The
    // reason used to live only in `title`, which a disabled button cannot show to
    // the mouse (`pointer-events:none`) or to the keyboard (not focusable). The
    // hint stays a real DOM node and is linked with aria-describedby.
    function projectOpenHint(workspace, sectionUid, index) {
      const canOpen = Boolean(workspace?.nativeWorkspaceId)
      return {
        canOpen,
        hintId: canOpen ? '' : `sshR-panel-project-open-hint-${sectionUid}-${index}`
      }
    }

    // The panel can be mounted in the settings surface and the sidebar at the
    // same time, so hint ids are unique per mount, not global.
    let projectsSectionUid = 0

    function ProjectsSection({
      host,
      workspaces = [],
      onOpenWorkspace,
      onOpenTerminal,
      onOpenFiles,
      onNewTask,
      onOpenTerminalHome,
      onAction,
      onRename,
      onRemove,
      onFlash
    } = {}) {
      const [expanded, setExpanded] = useState(false)
      const [menuOpen, setMenuOpen] = useState(false)
      const [menuWorkspaceId, setMenuWorkspaceId] = useState('')
      const menuAnchorRef = useRef(null)
      const [renaming, setRenaming] = useState(null)
      const [renameValue, setRenameValue] = useState('')
      const [removing, setRemoving] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const sectionUidRef = useRef(0)
      if (!sectionUidRef.current) {
        projectsSectionUid += 1
        sectionUidRef.current = projectsSectionUid
      }
      const projects = workspaces
      const shown = expanded ? projects : projects.slice(0, 5)
      const menuProject = projects.find((workspace) => workspace.id === menuWorkspaceId) || null

      const run = async (task) => {
        setBusy(true)
        setError(null)
        try {
          await task()
          return true
        } catch (failure) {
          setError(panelErrorOf(failure))
          return false
        } finally {
          setBusy(false)
        }
      }

      const saveRename = async () => {
        if (!renaming) return
        const ok = await run(() => onRename?.(renaming, renameValue.trim()))
        if (ok) setRenaming(null)
      }

      return h('section', { className: 'sshR-panel-section', 'aria-label': t('panel.section.projects') },
        h('div', { className: 'sshR-section-head' },
          h('h3', null, t('panel.section.projects')),
          h('span', { className: 'sshR-panel-spacer' }),
          projects.length > 5
            ? h('button', {
                type: 'button',
                className: 'sshR-panel-linkbtn',
                'aria-expanded': expanded ? 'true' : 'false',
                onClick: () => setExpanded((value) => !value)
              }, expanded ? t('device.showLessProjects') : t('device.showAllProjects', { count: projects.length }))
            : null
        ),
        error
          ? h(ErrorRow, { message: error.message, detail: [errorDetailOf(error), error.hint].filter(Boolean).join(' · '), code: error.code, onRetry: null })
          : null,
        projects.length === 0
          ? h('div', { className: 'sshR-panel-empty-wrap' },
              h(EmptyState, {
                icon: h(Icon, { name: 'folder', size: 20 }),
                title: t('panel.projects.empty'),
                hint: t('panel.projects.emptyHint'),
                action: typeof onOpenTerminalHome === 'function'
                  ? h(Btn, {
                      key: 'terminal',
                      kind: 'outline',
                      size: 'sm',
                      onClick: () => onOpenTerminalHome()
                    }, t('panel.detail.openTerminal'))
                  : null
              })
            )
          : h('ul', { className: 'sshR-panel-project-list', role: 'list' },
              shown.map((workspace, index) => {
                const status = workspace.status?.state
                const lastOpened = workspace.lastOpenedAt ? fmtRelative(workspace.lastOpenedAt) : ''
                const openState = projectOpenHint(workspace, sectionUidRef.current, index)
                return h('li', { key: workspace.id, role: 'listitem', className: 'sshR-panel-project' },
                  h('button', {
                    type: 'button',
                    className: 'sshR-panel-project-main',
                    title: workspace.remotePath || '',
                    onClick: () => onOpenWorkspace?.(workspace)
                  },
                    h('span', { className: 'sshR-panel-project-name' },
                      h(Icon, { name: 'folder', size: 14 }),
                      workspace.pinned ? h(Icon, { name: 'pin', size: 12 }) : null,
                      h('span', { className: 'sshR-truncate' }, workspace.name)
                    ),
                    h('span', { className: 'sshR-panel-project-path sshR-caption' },
                      workspace.remotePath
                        ? h(PathLabel, { path: workspace.remotePath, mono: true })
                        : '—'
                    ),
                    h('span', { className: 'sshR-panel-project-meta' },
                      status
                        ? h('span', { 'data-tone': status === 'error' ? 'error' : status === 'running' ? 'success' : undefined }, stateLabel(status))
                        : null,
                      h('span', null, lastOpened ? t('panel.projects.lastOpened', { time: lastOpened }) : t('panel.projects.never'))
                    ),
                    // The reason is always-visible text in the row body; the
                    // actions strip is opacity-hidden until hover/focus-within,
                    // so the hint lives here and the disabled button describes
                    // itself through it.
                    openState.hintId
                      ? h('span', { id: openState.hintId, className: 'sshR-caption' }, t('panel.projects.openUnavailable'))
                      : null
                  ),
                  h('span', { className: 'sshR-panel-project-actions' },
                    h(Btn, {
                      kind: 'ghost',
                      size: 'sm',
                      title: openState.canOpen ? t('panel.projects.open') : undefined,
                      disabled: !openState.canOpen,
                      'aria-describedby': openState.hintId || undefined,
                      onClick: () => onOpenWorkspace?.(workspace)
                    }, t('panel.projects.open')),
                    h(IconBtn, {
                      name: 'terminal',
                      title: t('panel.projects.terminal'),
                      onClick: () => onOpenTerminal?.(workspace)
                    }),
                    h(IconBtn, {
                      name: 'folder',
                      title: t('row.viewFiles'),
                      onClick: () => onOpenFiles?.(workspace)
                    }),
                    h(IconBtn, {
                      name: 'more',
                      title: t('panel.projects.more'),
                      onClick: (event) => {
                        const anchor = event?.currentTarget || event?.target
                        if (!anchor) return
                        menuAnchorRef.current = anchor
                        setMenuWorkspaceId(workspace.id)
                        setMenuOpen(true)
                      }
                    })
                  )
                )
              })
            ),
        menuProject && menuOpen && typeof AnchoredMenu === 'function'
          ? h(AnchoredMenu, {
              open: true,
              anchorRef: menuAnchorRef,
              align: 'end',
              width: 200,
              estimatedHeight: 260,
              className: 'rem-import-menu rem-device-menu',
              onClose: () => setMenuOpen(false)
            },
              [
                { id: 'rename', label: t('panel.projects.rename'), icon: h(Icon, { name: 'edit', size: 14 }) },
                { id: 'pin', label: menuProject.pinned ? t('panel.projects.unpin') : t('panel.projects.pin'), icon: h(Icon, { name: 'pin', size: 14 }) },
                menuProject.nativeHidden === true
                  ? { id: 'reveal', label: t('panel.projects.reveal'), icon: h(Icon, { name: 'eye', size: 14 }) }
                  : { id: 'hide', label: t('panel.projects.hide'), icon: h(Icon, { name: 'eyeOff', size: 14 }) },
                menuProject.nativeWorkspaceId
                  ? { id: 'new-task', label: t('row.newTask'), icon: h(Icon, { name: 'terminal', size: 14 }) }
                  : null,
                { id: 'remove', label: t('panel.projects.remove'), icon: h(Icon, { name: 'trash', size: 14 }), danger: true }
              ].filter(Boolean).map((item) => h(MenuItem, {
                key: item.id,
                icon: item.icon,
                danger: item.danger,
                onSelect: () => {
                  const project = menuProject
                  setMenuOpen(false)
                  if (!project) return
                  if (item.id === 'rename') {
                    setRenameValue(project.name || '')
                    setRenaming(project)
                    return
                  }
                  if (item.id === 'remove') {
                    setRemoving(project)
                    return
                  }
                  if (item.id === 'pin') void run(() => onAction?.('pin', project, !project.pinned))
                  else if (item.id === 'hide') void run(() => onAction?.('hide', project))
                  else if (item.id === 'reveal') void run(() => onAction?.('reveal', project))
                  else if (item.id === 'new-task') {
                    if (typeof startNativeSession === 'function') startNativeSession(project.nativeWorkspaceId)
                    else onFlash?.(t('panel.section.unavailable', { name: t('row.newTask') }))
                  }
                }
              }, item.label))
            )
          : null,
        renaming
          ? h(Modal, {
              open: true,
              title: t('panel.projects.renameTitle'),
              onClose: () => { if (!busy) setRenaming(null) },
              footer: [
                h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, onClick: () => setRenaming(null) }, t('settings.cancel')),
                h(Btn, { key: 'save', kind: 'primary', loading: busy, onClick: () => void saveRename() }, t('settings.saveChanges'))
              ]
            },
              h('div', { className: 'sshR-panel-form' },
                h(Field, { label: t('panel.projects.renameLabel') },
                  h(Input, {
                    value: renameValue,
                    autoFocus: true,
                    onChange: (value) => setRenameValue(value),
                    onKeyDown: (event) => { if (event.key === 'Enter') void saveRename() }
                  })
                )
              )
            )
          : null,
        removing
          ? h(Modal, {
              open: true,
              title: t('panel.projects.removeTitle'),
              onClose: () => { if (!busy) setRemoving(null) },
              footer: [
                h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, onClick: () => setRemoving(null) }, t('settings.cancel')),
                h(Btn, {
                  key: 'remove',
                  kind: 'danger',
                  loading: busy,
                  onClick: () => {
                    const project = removing
                    void run(() => onRemove?.(project)).then((ok) => { if (ok) setRemoving(null) })
                  }
                }, t('panel.projects.remove'))
              ]
            },
              h('p', { className: 'sshR-panel-modal-desc' }, t('panel.projects.removeBody', { device: host?.name || '' }))
            )
          : null
      )
    }

    // PERF-07: /hosts/info is the on-demand log source — the device page calls it
    // once when opened (and on a manual refresh), never from the 5s overview
    // poll. The Host now returns the 20 recent lines at the top level; `host.logs`
    // is a compatibility fallback for an older Host, not a second request.
    function deviceInfoLogs(data) {
      if (Array.isArray(data?.logs)) return data.logs.slice(-20)
      if (Array.isArray(data?.host?.logs)) return data.host.logs.slice(-20)
      return []
    }

    function DeviceLogs({ host, info, onFlash } = {}) {
      const [open, setOpen] = useState(false)
      const logs = Array.isArray(info?.logs) ? info.logs.slice(-20) : []
      return h('div', { className: 'sshR-panel-logs-wrap' },
        h(PanelDisclosure, {
          title: t('device.recentLog'),
          open,
          count: logs.length,
          onToggle: () => setOpen((value) => !value)
        },
          info?.error
            ? h(ErrorRow, { message: info.error.message, detail: [errorDetailOf(info.error), info.error.hint].filter(Boolean).join(' · '), code: info.error.code })
            : logs.length === 0
              ? h('p', { className: 'sshR-caption' }, t('device.noLogs'))
              : h('ul', { className: 'sshR-panel-log-list', role: 'list' },
                  logs.map((row, index) => {
                    const level = row.level === 'error' ? 'error' : row.level === 'warn' ? 'warn' : 'info'
                    return h('li', {
                      key: `${row.timestamp || ''}-${index}`,
                      role: 'listitem',
                      className: 'sshR-panel-log',
                      'data-tone': level
                    },
                      h('span', { className: 'sshR-panel-log-time' }, typeof formatLogClock === 'function' ? formatLogClock(row.timestamp) : ''),
                      h('span', { className: 'sshR-panel-log-text' }, String(row.message || ''))
                    )
                  })
                )
        )
      )
    }

    function DangerZone({ host, onRemoved } = {}) {
      const [open, setOpen] = useState(false)
      const [confirming, setConfirming] = useState(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const remove = async () => {
        setBusy(true)
        setError(null)
        try {
          await panelStore.deleteHost(host.id)
          setConfirming(false)
          onRemoved?.()
        } catch (failure) {
          setError(panelErrorOf(failure))
        } finally {
          setBusy(false)
        }
      }
      return h('section', { className: 'sshR-panel-section sshR-panel-danger', 'aria-label': t('panel.danger.title') },
        h(PanelDisclosure, {
          title: t('panel.danger.title'),
          open,
          onToggle: () => setOpen((value) => !value)
        },
          h('div', { className: 'sshR-panel-danger-body' },
            h('p', { className: 'sshR-panel-danger-desc' }, t('panel.danger.description')),
            h('div', { className: 'sshR-panel-danger-actions' },
              h(Btn, {
                kind: 'danger',
                size: 'sm',
                loading: busy,
                onClick: () => setConfirming(true)
              }, t('panel.danger.delete'))
            )
          )
        ),
        confirming
          ? h(Modal, {
              open: true,
              title: t('device.removeDeviceTitle'),
              onClose: () => { if (!busy) setConfirming(false) },
              footer: [
                h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, autoFocus: true, onClick: () => setConfirming(false) }, t('settings.cancel')),
                h(Btn, { key: 'remove', kind: 'danger', loading: busy, onClick: () => void remove() }, t('device.removeDevice'))
              ]
            },
              h('p', { className: 'sshR-panel-modal-desc' }, t('device.removeDeviceDescription')),
              error ? h(ErrorRow, { message: error.message, detail: [errorDetailOf(error), error.hint].filter(Boolean).join(' · '), code: error.code }) : null
            )
          : null
      )
    }

    // ── detail keyboard/focus contract (W7b U-04) ──────────────────────────
    // Spec B.6.1/B.9: `Esc` on the detail page is the keyboard twin of the back
    // button, but only while no dialog/menu/popover is open — those consume
    // Escape first. The list page owns the row elements and is unmounted while
    // the detail page is shown, so the row to focus after a return is handed
    // over through this one module slot instead of a new navigation bus.
    let panelDetailFocusReturn = null

    const PANEL_DETAIL_FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
    // Overlays rendered by the client itself: fallback modal, anchors menu and
    // the fallback Select popup. They all own Escape already.
    const PANEL_DETAIL_OVERLAY_SELECTOR = '[data-rem-popover="true"],.sshR-select-popup,.rem-overlay'
    // Shell/stacked dialogs (including native primitives modals that portal out).
    const PANEL_DETAIL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]'

    /** True when the node is on screen; a hidden dialog must not block Escape. */
    function panelElementVisible(node) {
      if (!node || typeof node !== 'object') return false
      try {
        if (typeof node.checkVisibility === 'function') return node.checkVisibility()
        if (typeof node.getClientRects === 'function') return node.getClientRects().length > 0
      } catch {
        // An exotic host element: treat the overlay as open (fail safe: never
        // navigate back from under something we cannot inspect).
        return true
      }
      return true
    }

    /**
     * B.9: is a dialog/menu/popover open on top of the detail page? A dialog that
     * *contains* the page is the shell surface hosting the panel (e.g. the
     * settings modal), not something the detail page opened — it must not make
     * Escape a no-op forever.
     */
    function panelDetailOverlayOpen(page) {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false
      const root = page || null
      for (const node of document.querySelectorAll(PANEL_DETAIL_OVERLAY_SELECTOR)) {
        if (root && typeof root.contains === 'function' && root.contains(node)) return true
      }
      for (const dialog of document.querySelectorAll(PANEL_DETAIL_DIALOG_SELECTOR)) {
        if (!panelElementVisible(dialog)) continue
        if (root && typeof dialog.contains === 'function' && dialog.contains(root)) continue
        return true
      }
      return false
    }

    /** The list page consumes the pending row target once, right after mounting. */
    function panelTakeDetailFocusReturn() {
      const pending = panelDetailFocusReturn
      panelDetailFocusReturn = null
      return pending
    }

    function DeviceDetail({
      hostId,
      section = '',
      onBack,
      onEdit,
      onDelete,
      onSetDefault,
      onDiagnostics,
      onHostAction,
      onConfirmAction,
      onFlash,
      openNativeWorkspace,
      afterHideProject
    } = {}) {
      const snapshot = usePanelSnapshot()
      const [info, setInfo] = useState({ status: 'idle', host: null, logs: [], error: null })
      const [target, setTarget] = useState('')
      const [logsTick, setLogsTick] = useState(0)
      const sectionRefs = useRef(new Map())
      const anchorCallbacks = useRef(new Map())
      const pageRef = useRef(null)
      const snapshotHost = panelHostOf(snapshot, hostId)
      const workspaces = snapshot.data ? panelProjectsOf(snapshot, hostId) : []
      // W7C-01: the polled `/overview` snapshot is the live source (it refreshes
      // every 5 s); the one-shot `/hosts/info` probe only supplies the initial
      // value before the store has a snapshot. Spreading the probe SECOND froze
      // the header/service/version status at the value captured when the page
      // opened, because the probe does not poll. The snapshot wins every field
      // it has (including `isDefault`, which `/hosts/info` never receives) and
      // the probe stays the fallback while the snapshot is empty.
      const host = snapshotHost ? { ...(info.host || {}), ...snapshotHost } : (info.host || null)

      useEffect(() => {
        if (!hostId) return undefined
        let alive = true
        setInfo({ status: 'loading', host: null, logs: [], error: null })
        api('GET', `/ssh-remote/hosts/info?id=${encodeURIComponent(hostId)}`)
          .then((data) => {
            if (!alive) return
            setInfo({
              status: 'ready',
              host: data?.host || null,
              logs: deviceInfoLogs(data),
              error: data?.error ? panelErrorOf(data.error) : null
            })
          })
          .catch((failure) => {
            if (!alive) return
            setInfo({ status: 'error', host: null, logs: [], error: panelErrorOf(failure) })
          })
        return () => { alive = false }
      }, [hostId, logsTick])

      useEffect(() => () => {
        sectionRefs.current.clear()
        anchorCallbacks.current.clear()
      }, [])

      // Anchor navigation: B.6 asks for a scroll plus a 600ms highlight so the
      // user sees which section the attention item pointed at.
      useEffect(() => {
        if (!section || !host) return undefined
        const node = sectionRefs.current.get(section)
        if (!node) return undefined
        const reduced = typeof window !== 'undefined'
          && window.matchMedia
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        try {
          node.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
        } catch {
          // scrollIntoView is optional on exotic hosts.
        }
        setTarget(section)
        const timer = setTimeout(() => setTarget(''), 600)
        return () => clearTimeout(timer)
      }, [section, hostId, Boolean(host)])

      // B.6.1 (W7b U-04): entering the page moves focus to its first control (the
      // "back to device list" button), so a keyboard user lands on the page
      // instead of on `body`. A surface that merely mounts with a device already
      // selected (the settings page can open on the last device page) must not
      // steal focus from the shell, so only a fresh navigation claims it.
      useEffect(() => {
        if (typeof document === 'undefined') return undefined
        if (typeof panelStore.hasRecentNavigation === 'function' && !panelStore.hasRecentNavigation()) return undefined
        const page = pageRef.current
        if (!page) return undefined
        const first = typeof page.querySelector === 'function' ? page.querySelector(PANEL_DETAIL_FOCUSABLE) : null
        const target = first && typeof first.focus === 'function' ? first : page
        if (target && typeof target.focus === 'function') target.focus()
        return undefined
      }, [hostId])

      // B.6.1: remember the device whose row opened the page. The cleanup only
      // fires for a real return to the list (the store already says
      // `view: 'list'`); closing the panel or switching devices must not move
      // focus later. 51 consumes this through panelTakeDetailFocusReturn().
      useEffect(() => () => {
        const view = typeof panelStore.getState === 'function' ? panelStore.getState().view : ''
        if (view === 'list') panelDetailFocusReturn = { hostId }
      }, [hostId])

      // B.9: `Esc` equals the back button, but a dialog/menu/select popover open
      // on top of the page consumes Escape first.
      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const onKeyDown = (event) => {
          if (!event || event.key !== 'Escape' || event.repeat || event.isComposing) return
          if (event.defaultPrevented) return
          if (panelDetailOverlayOpen(pageRef.current)) return
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (typeof onBack === 'function') onBack()
          else panelStore.showList()
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [hostId])

      const anchorRef = (key) => {
        // C10: a stable ref callback per anchor. Rebuilt every render, React
        // detaches/attaches all six anchors on every poll.
        const existing = anchorCallbacks.current.get(key)
        if (existing) return existing
        const callback = (node) => {
          if (node) sectionRefs.current.set(key, node)
          else sectionRefs.current.delete(key)
        }
        anchorCallbacks.current.set(key, callback)
        return callback
      }

      const openWorkspaceInDsh = (workspace) => {
        const workspaceId = workspace?.nativeWorkspaceId
        if (!workspaceId) {
          onFlash?.(t('z.openFailed'))
          return
        }
        if (openNativeWorkspace?.(workspaceId)) return
        // The settings surface does not inject openNativeWorkspace; the same
        // runtime uiWorkspace handle is still reachable through the shared ctx.
        try {
          const ui = runtimeCtx?.get?.('uiWorkspace')
          if (ui && typeof ui.openWorkspace === 'function') {
            ui.openWorkspace(String(workspaceId))
            return
          }
        } catch {
          // fall through to the explicit failure below
        }
        onFlash?.(t('z.openFailed'))
      }
      const openTerminal = async (workspace) => {
        try {
          panelStore.openTerminal({
            hostId: host.id,
            cwd: workspace?.remotePath || host.defaultPath || '~'
          })
        } catch (failure) {
          onFlash?.(panelErrorOf(failure).message)
        }
      }
      const openHomeTerminal = () => {
        try {
          panelStore.openTerminal({ hostId: host.id, cwd: '~' })
        } catch (failure) {
          onFlash?.(panelErrorOf(failure).message)
        }
      }
      const openFiles = async (workspace) => {
        try {
          await panelStore.openFiles(workspace)
        } catch (failure) {
          onFlash?.(panelErrorOf(failure).message)
        }
      }

      const handleAction = async (action) => {
        if (!host) return
        if (action === 'terminal') return openHomeTerminal()
        if (action === 'edit') return onEdit?.(host)
        if (action === 'diagnostics') return onDiagnostics?.(host)
        if (action === 'delete') return onDelete?.(host)
        if (action === 'set-default') return onSetDefault?.(host)
        if (action === 'copy-id') {
          const ok = await copyText(host.deviceId || host.id)
          if (ok) onFlash?.(t('panel.copyDone'))
          return undefined
        }
        if (action === 'connect' || action === 'disconnect') return onHostAction?.(host, action)
        if (action === 'restart' || action === 'stop' || action === 'reinstall') return onConfirmAction?.(host, action)
        return undefined
      }

      const backRow = h('div', { className: 'sshR-panel-backrow' },
        h(Btn, {
          kind: 'ghost',
          size: 'sm',
          icon: h(Icon, { name: 'chevronLeft', size: 14 }),
          onClick: () => (onBack ? onBack() : panelStore.showList())
        }, t('panel.detail.back'))
      )

      if (snapshot.data && !snapshotHost) {
        return h('div', { ref: pageRef, tabIndex: -1, className: 'sshR-panel-page' },
          backRow,
          h(ScrollArea, { className: 'sshR-panel-detail-body' },
            h(EmptyState, {
              icon: h(Icon, { name: 'alert', size: 20 }),
              title: t('panel.detail.notFound'),
              hint: t('panel.detail.notFoundHint'),
              action: h(Btn, { kind: 'primary', size: 'sm', onClick: () => (onBack ? onBack() : panelStore.showList()) }, t('panel.detail.back'))
            })
          )
        )
      }

      if (!host) {
        return h('div', { ref: pageRef, tabIndex: -1, className: 'sshR-panel-page' },
          backRow,
          h(ScrollArea, { className: 'sshR-panel-detail-body' },
            h('div', { className: 'sshR-panel-loading', role: 'status', 'aria-busy': 'true' },
              h(Spinner, { size: 16 }),
              h('span', null, t('panel.loading'))
            )
          )
        )
      }

      const anchor = (key, title, children) => h('div', {
        key,
        id: `sshR-panel-section-${key}`,
        ref: anchorRef(key),
        className: 'sshR-panel-anchor',
        'data-section': key,
        'data-target': target === key ? 'true' : undefined
      },
        title ? h('div', { className: 'sshR-panel-anchor-title' }, title) : null,
        children
      )

      const missing = (key) => h('p', { className: 'sshR-panel-placeholder' },
        h(Icon, { name: 'info', size: 14 }),
        h('span', null, t('panel.section.unavailable', { name: t(`panel.section.${key}`) }))
      )

      const handleProjectAction = async (op, workspace, value) => {
        if (!workspace) return undefined
        if (op === 'pin') return panelStore.pinWorkspace(workspace.id, value)
        if (op === 'hide' || op === 'reveal') {
          const result = await panelStore.workspaceAction(op, workspace.id)
          if (afterHideProject) afterHideProject()
          return result
        }
        return undefined
      }

      return h('div', { ref: pageRef, tabIndex: -1, className: 'sshR-panel-page' },
        backRow,
        h(ScrollArea, { className: 'sshR-panel-detail-body' },
          h(DeviceHeader, {
            host,
            workspaces,
            expectedVersion: panelExpectedVersion(panelSettingsOf(snapshot)),
            onAction: handleAction
          }),
          anchor('health', null, typeof HealthSection === 'function'
            ? h(HealthSection, { host })
            : missing('health')),
          anchor('projects', null, h(ProjectsSection, {
            host,
            workspaces,
            onOpenWorkspace: openWorkspaceInDsh,
            onOpenTerminal: (workspace) => void openTerminal(workspace),
            onOpenTerminalHome: openHomeTerminal,
            onOpenFiles: (workspace) => void openFiles(workspace),
            onAction: handleProjectAction,
            onRename: async (workspace, name) => {
              if (!name) throw panelFailure(new Error(t('panel.projects.renameLabel')))
              await panelStore.renameWorkspace(workspace.id, name)
            },
            onRemove: (workspace) => panelStore.workspaceAction('remove', workspace.id),
            onFlash
          })),
          anchor('forwards', null, typeof ForwardsSection === 'function'
            ? h(ForwardsSection, { host })
            : missing('forwards')),
          anchor('service', null, h('div', { className: 'sshR-panel-anchor-stack' },
            typeof ServiceSection === 'function'
              ? h(ServiceSection, {
                  host,
                  workspaces,
                  onChanged: () => { setLogsTick((value) => value + 1); void panelStore.refresh({ force: true }) }
                })
              : missing('service'),
            h(DeviceLogs, { host, info, onFlash })
          )),
          anchor('routes', null, typeof RoutesSection === 'function'
            ? h(RoutesSection, {
                host,
                onChanged: () => { setLogsTick((value) => value + 1); void panelStore.refresh({ force: true }) }
              })
            : missing('routes')),
          h('div', {
            id: 'sshR-panel-section-danger',
            ref: anchorRef('danger'),
            className: 'sshR-panel-anchor',
            'data-section': 'danger',
            'data-target': target === 'danger' ? 'true' : undefined
          },
            h(DangerZone, {
              host,
              onRemoved: () => {
                panelStore.showList()
              }
            })
          )
        )
      )
    }