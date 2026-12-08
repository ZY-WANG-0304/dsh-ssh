// part: 56-import-dialog -- dialog root stack (overlay/Esc/focus) + SSH config import dialog (C.3)
    // ── 0.5.0 C.3/C.4: shared dialog root ─────────────────────────────────
    // The 0.5.0 dialogs are intentionally not rendered inside RemoteDialog: the
    // import dialog must survive the wizard behind it, and the known-hosts
    // dialog is opened from the settings pane. Both are pushed onto one small
    // stack that the integrator mounts once on the shell overlay layer:
    //
    //   slots.inject('shell.overlay', () => slots.register(
    //     { name: 'shell.overlay', id: 'ssh-remote-dialogs' }, DialogRoot))
    //
    // Esc and Tab are handled in the capture phase on window and only while a
    // dialog is on the stack, so the RemoteDialog's own Esc chain keeps working
    // whenever no stacked dialog is open (O.4).
    let sshDialogSeq = 0
    let sshDialogStack = []
    let sshDialogToasts = []
    let sshDialogListeners = new Set()
    let sshDialogRootInstances = 0
    let sshDialogFallbackRoot = null
    let sshDialogFallbackTimer = 0
    let sshDialogSnapshot = { stack: [], toasts: [] }
    const SSH_DIALOG_FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

    function sshDialogEmit() {
      sshDialogSnapshot = { stack: sshDialogStack.slice(), toasts: sshDialogToasts.slice() }
      for (const listener of [...sshDialogListeners]) {
        try {
          listener()
        } catch (error) {
          // A broken subscriber must not starve the others.
        }
      }
    }

    function useSshDialogSnapshot() {
      const [snapshot, setSnapshot] = useState(sshDialogSnapshot)
      useEffect(() => {
        sshDialogSnapshot = { stack: sshDialogStack.slice(), toasts: sshDialogToasts.slice() }
        setSnapshot(sshDialogSnapshot)
        const listener = () => setSnapshot(sshDialogSnapshot)
        sshDialogListeners.add(listener)
        return () => {
          sshDialogListeners.delete(listener)
        }
      }, [])
      return snapshot
    }

    /** Push a dialog component. Resolves when the dialog closes; null = dismissed. */
    function pushSshDialog(options = {}) {
      const render = typeof options.render === 'function' ? options.render : null
      if (!render) return { id: '', result: Promise.resolve(null), close: () => {} }
      sshDialogSeq += 1
      const id = `ssh-dialog-${sshDialogSeq}`
      let settle = null
      const result = new Promise((resolve) => {
        settle = resolve
      })
      const entry = {
        id,
        render,
        props: options.props || null,
        resolve: (value) => {
          if (!settle) return
          const done = settle
          settle = null
          done(value)
        }
      }
      sshDialogStack.push(entry)
      sshDialogEmit()
      ensureSshDialogRoot()
      return { id, result, close: (value) => closeSshDialog(id, value) }
    }

    function closeSshDialog(id, value) {
      const index = sshDialogStack.findIndex((entry) => entry.id === id)
      if (index < 0) return false
      const [entry] = sshDialogStack.splice(index, 1)
      sshDialogEmit()
      try {
        entry.resolve(value === undefined ? null : value)
      } catch (error) {
        // The caller's continuation must not break the close path.
      }
      return true
    }

    /** Bottom-right result toast; lives on the same root so it survives the close. */
    function sshDialogToast(text, options = {}) {
      const message = String(text || '').trim()
      if (!message) return ''
      sshDialogSeq += 1
      const id = `ssh-dialog-toast-${sshDialogSeq}`
      sshDialogToasts.push({ id, text: message, tone: options.tone || 'success' })
      if (sshDialogToasts.length > 3) sshDialogToasts.splice(0, sshDialogToasts.length - 3)
      sshDialogEmit()
      if (typeof setTimeout === 'function') {
        const timeout = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000
        setTimeout(() => {
          const index = sshDialogToasts.findIndex((toast) => toast.id === id)
          if (index < 0) return
          sshDialogToasts.splice(index, 1)
          sshDialogEmit()
        }, timeout)
      }
      return id
    }

    // UI-A11Y-10: dialog copy buttons used to call navigator.clipboard directly,
    // so a rejected call (insecure context, permission denied) became an
    // unhandled rejection with no visible result. One helper keeps the failure
    // visible: the toast host is a polite live region.
    function copyDialogText(value) {
      const text = String(value || '')
      if (!text) return
      Promise.resolve()
        .then(() => copyText(text, { silent: true }))
        .then((ok) => {
          if (!ok) sshDialogToast(t('z.copyFailed'), { tone: 'error' })
        })
        .catch(() => {
          sshDialogToast(t('z.copyFailed'), { tone: 'error' })
        })
    }

    function ensureSshDialogRoot() {
      if (sshDialogRootInstances > 0 || sshDialogFallbackRoot || sshDialogFallbackTimer) return
      if (typeof setTimeout !== 'function') return
      // The integrator normally mounts DialogRoot at apply time, long before a
      // click can land here. The fallback only covers a missing registration
      // (e.g. a host that predates the overlay slot) instead of failing silently.
      sshDialogFallbackTimer = setTimeout(() => {
        sshDialogFallbackTimer = 0
        mountFallbackSshDialogRoot()
      }, 250)
    }

    function mountFallbackSshDialogRoot() {
      if (sshDialogFallbackRoot || sshDialogRootInstances > 0) return
      if (typeof document === 'undefined') return
      let client = null
      try {
        client = require('react-dom/client')
      } catch (error) {
        client = null
      }
      if (!client || typeof client.createRoot !== 'function') {
        try {
          console.warn('[dsh-ssh] dialog root is not registered and react-dom/client is unavailable; stacked dialogs cannot open')
        } catch (ignored) {
          // Console may be gone.
        }
        return
      }
      try {
        const host = document.createElement('div')
        host.setAttribute('data-ssh-dialog-fallback', 'true')
        document.body.appendChild(host)
        const root = client.createRoot(host)
        sshDialogFallbackRoot = { host, root }
        root.render(h(DialogRoot, { fallback: true }))
        try {
          console.warn('[dsh-ssh] shell.overlay dialog root missing; mounted a local fallback')
        } catch (ignored) {
          // Console may be gone.
        }
      } catch (error) {
        sshDialogFallbackRoot = null
        try {
          console.warn('[dsh-ssh] fallback dialog root mount failed', error)
        } catch (ignored) {
          // Console may be gone.
        }
      }
    }

    function sshDialogFocusables(root) {
      if (!root) return []
      const all = Array.from(root.querySelectorAll(SSH_DIALOG_FOCUSABLE))
      return all.filter((node) => node === document.activeElement || node.offsetParent !== null)
    }

    function focusInsideSshDialog(root) {
      if (!root) return
      const marker = root.querySelector('[data-autofocus="true"]')
      let target = null
      if (marker) target = marker.matches(SSH_DIALOG_FOCUSABLE) ? marker : marker.querySelector(SSH_DIALOG_FOCUSABLE)
      if (!target) target = root.querySelector(SSH_DIALOG_FOCUSABLE)
      if (target && typeof target.focus === 'function') target.focus()
    }

    // ── self-drawn modal a11y: Tab trap, scroll lock, focus return ─────────
    // The DSH primitive <Modal> already owns focus. The wizard, the create
    // project dialog and the quick palette draw their own overlay (they must
    // survive the surface behind them), so they share this small layer:
    //   • only the top-most self-drawn overlay traps Tab;
    //   • a stacked 56 dialog always wins (it has its own trap);
    //   • the page does not scroll behind an overlay;
    //   • closing hands focus back to the trigger when it still exists.
    let sshA11ySeq = 0
    const sshModalStack = []
    let sshModalLocks = 0
    let sshModalBodyOverflow = ''

    /** Stable id for aria-labelledby / aria-describedby on a self-drawn dialog. */
    function sshA11yId(prefix) {
      sshA11ySeq += 1
      return `${prefix || 'sshR-dialog'}-${sshA11ySeq}`
    }

    /**
     * Focusable that receives a Tab / Shift+Tab press. Pure so the wrap-around
     * rule is testable without a DOM: outside the list enters at the nearest
     * edge, and the edges wrap.
     */
    function sshModalTabTarget(focusables, active, shiftKey) {
      const list = Array.isArray(focusables) ? focusables.filter(Boolean) : []
      if (!list.length) return null
      const index = list.indexOf(active)
      if (index < 0) return shiftKey ? list[list.length - 1] : list[0]
      const step = shiftKey ? -1 : 1
      return list[(index + step + list.length) % list.length]
    }

    /** Initial focus: the marked node, else the first focusable, else the card. */
    function sshModalInitialTarget(root) {
      if (!root) return null
      const marker = typeof root.querySelector === 'function' ? root.querySelector('[data-autofocus="true"]') : null
      if (marker) {
        const marked = typeof marker.matches === 'function' && marker.matches(SSH_DIALOG_FOCUSABLE)
          ? marker
          : (typeof marker.querySelector === 'function' ? marker.querySelector(SSH_DIALOG_FOCUSABLE) : null)
        if (marked) return marked
      }
      const focusables = typeof root.querySelectorAll === 'function'
        ? Array.from(root.querySelectorAll(SSH_DIALOG_FOCUSABLE))
        : []
      return focusables[0] || root
    }

    /** Reference-counted body scroll lock; restores the previous inline value. */
    function sshModalScrollLock(lock) {
      if (typeof document === 'undefined' || !document.body) return
      const body = document.body
      if (lock) {
        sshModalLocks += 1
        if (sshModalLocks === 1) {
          sshModalBodyOverflow = body.style.overflow || ''
          body.style.overflow = 'hidden'
        }
        return
      }
      if (sshModalLocks === 0) return
      sshModalLocks -= 1
      if (sshModalLocks === 0) body.style.overflow = sshModalBodyOverflow
    }

    /** True when `node` is the top-most self-drawn overlay. */
    function sshModalIsTop(node) {
      return sshModalStack.length > 0 && sshModalStack[sshModalStack.length - 1].node === node
    }

    /**
     * Attach to the dialog card (`ref` on the element, `tabIndex: -1`).
     * `active` lets a covered dialog stop owning Tab without unmounting.
     */
    function useSshModalA11y(active = true, options = {}) {
      const ref = useRef(null)
      const restoreFocus = options.restoreFocus !== false
      // The opener must be sampled during render, not in the effect below: React
      // runs a child's `autoFocus` in the commit phase, before passive effects, so
      // an effect-time sample is already the focused field inside the dialog. The
      // cleanup then handed focus to a node that unmounts with the card and the
      // browser dropped it to <body> (w7a U-03 B / W7C-04, same shape as 35's
      // ModalFallback).
      const restoreRef = useRef(null)
      const wasActiveRef = useRef(false)
      if (active && !wasActiveRef.current) {
        restoreRef.current = typeof document === 'undefined' ? null : document.activeElement
      }
      wasActiveRef.current = active
      useEffect(() => {
        if (!active || typeof document === 'undefined') return undefined
        const node = ref.current
        if (!node) return undefined
        const entry = { node }
        sshModalStack.push(entry)
        sshModalScrollLock(true)
        // Defer one tick so children can mount (and React's autoFocus win).
        const focusTimer = setTimeout(() => {
          if (sshDialogStack.length > 0 || !sshModalIsTop(node)) return
          if (node.contains(document.activeElement)) return
          const target = sshModalInitialTarget(node)
          if (target && typeof target.focus === 'function') {
            try {
              target.focus({ preventScroll: true })
            } catch (error) {
              try { target.focus() } catch (ignored) { /* inert trigger */ }
            }
          }
        }, 0)
        const onKeyDown = (event) => {
          if (!event || event.key !== 'Tab') return
          if (sshDialogStack.length > 0 || !sshModalIsTop(node)) return
          const active = typeof document !== 'undefined' ? document.activeElement : null
          // A primitive or hand-drawn child dialog (leave confirm, trust prompt)
          // owns Tab while focus is inside it; never pull focus back up.
          if (active && !node.contains(active)) {
            const owner = typeof active.closest === 'function'
              ? active.closest('[role="dialog"],[aria-modal="true"],.rem-primitive-modal')
              : null
            if (owner && owner !== node) return
          }
          const target = sshModalTabTarget(sshDialogFocusables(node), active, event.shiftKey)
          event.preventDefault()
          if (target && typeof target.focus === 'function') {
            try { target.focus() } catch (error) { /* inert trigger */ }
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          if (focusTimer) clearTimeout(focusTimer)
          document.removeEventListener('keydown', onKeyDown, true)
          const index = sshModalStack.indexOf(entry)
          if (index >= 0) sshModalStack.splice(index, 1)
          sshModalScrollLock(false)
          const previous = restoreRef.current
          restoreRef.current = null
          if (!restoreFocus) return
          // A detached opener (its trigger surface closed first) must not be
          // focused: focus() on it is a silent no-op and leaves focus on <body>.
          if (previous && previous.isConnected !== false && typeof previous.focus === 'function') {
            try { previous.focus() } catch (error) { /* trigger disappeared */ }
          }
        }
      }, [active, restoreFocus])
      return ref
    }

    function DialogRoot(props) {
      const snapshot = useSshDialogSnapshot()
      const fallbackMode = Boolean(props && props.fallback)
      useEffect(() => {
        sshDialogRootInstances += 1
        if (sshDialogFallbackTimer) {
          clearTimeout(sshDialogFallbackTimer)
          sshDialogFallbackTimer = 0
        }
        if (!fallbackMode && sshDialogFallbackRoot) {
          const fallback = sshDialogFallbackRoot
          sshDialogFallbackRoot = null
          try {
            fallback.root.unmount()
          } catch (error) {
            // Already gone.
          }
          try {
            if (fallback.host && fallback.host.parentNode) fallback.host.parentNode.removeChild(fallback.host)
          } catch (error) {
            // Already gone.
          }
        }
        return () => {
          sshDialogRootInstances = Math.max(0, sshDialogRootInstances - 1)
        }
      }, [])
      const stack = snapshot.stack
      const toasts = snapshot.toasts
      if (stack.length === 0 && toasts.length === 0) return null
      return h(React.Fragment, null,
        stack.map((entry, index) => {
          const Child = entry.render
          return h(Child, {
            key: entry.id,
            ...(entry.props || {}),
            dialogId: entry.id,
            isTop: index === stack.length - 1
          })
        }),
        // UI-A11Y-06: the live region has to exist before the text changes; a
        // freshly inserted role=status node is usually not announced. The visual
        // toast host stays aria-hidden so each message is announced exactly once.
        h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' },
          toasts.length > 0 ? toasts[toasts.length - 1].text : ''),
        toasts.length > 0 ? h('div', {
          className: 'sshR-dialog-toast-host',
          'aria-hidden': 'true'
        }, toasts.map((toast) => h('div', {
          key: toast.id,
          className: 'sshR-dialog-toast',
          'data-tone': toast.tone
        },
        h('span', { className: 'sshR-dialog-toast-icon' },
          h(Icon, { name: toast.tone === 'warn' || toast.tone === 'error' ? 'alert' : 'check', size: 14 })),
        h('span', { className: 'sshR-dialog-toast-text' }, toast.text)
        ))) : null
      )
    }

    function SshDialogShell(props) {
      const cardRef = useRef(null)
      const escRef = useRef(null)
      const busyRef = useRef(false)
      const titleIdRef = useRef('')
      const descIdRef = useRef('')
      const [narrow, setNarrow] = useState(false)
      const width = Number(props.width) > 0 ? Number(props.width) : 720
      const height = Number(props.height) > 0 ? Number(props.height) : 0
      if (!titleIdRef.current) titleIdRef.current = sshA11yId('sshR-dialog-title')
      if (!descIdRef.current) descIdRef.current = sshA11yId('sshR-dialog-desc')
      const titleId = titleIdRef.current
      const descId = descIdRef.current
      // Sample "the opener" during render, before React commits the card: a
      // child's `autoFocus` runs in the commit phase, so an effect-time sample
      // would be the field inside this dialog. The cleanup then focused a node
      // that unmounts with the card and the browser dropped focus to <body>
      // (W7C-04; 35's ModalFallback was fixed the same way for w7a U-03 B).
      const restoreRef = useRef(null)
      const openedRef = useRef(false)
      if (!openedRef.current) {
        restoreRef.current = typeof document === 'undefined' ? null : document.activeElement
        openedRef.current = true
      }
      useEffect(() => {
        escRef.current = typeof props.onEsc === 'function' ? props.onEsc : props.onClose
      }, [props.onEsc, props.onClose])
      useEffect(() => {
        busyRef.current = Boolean(props.busy)
      }, [props.busy])
      useEffect(() => {
        const node = cardRef.current
        if (!node || typeof ResizeObserver !== 'function') return undefined
        const observer = new ResizeObserver((entries) => {
          const entry = entries && entries[0]
          const nextWidth = entry && entry.contentRect ? entry.contentRect.width : 0
          setNarrow(nextWidth > 0 && nextWidth < 760)
        })
        observer.observe(node)
        return () => observer.disconnect()
      }, [])
      useEffect(() => {
        sshModalScrollLock(true)
        return () => sshModalScrollLock(false)
      }, [])
      useEffect(() => {
        focusInsideSshDialog(cardRef.current)
        return () => {
          const previous = restoreRef.current
          restoreRef.current = null
          // A detached opener (its trigger surface went away first) must not be
          // focused: focus() on it is a silent no-op and the browser drops focus
          // to <body>, so skip it explicitly instead of pretending to restore.
          if (previous && previous.isConnected !== false && typeof previous.focus === 'function') {
            try {
              previous.focus()
            } catch (error) {
              // The trigger disappeared with its surface.
            }
          }
        }
      }, [])
      useEffect(() => {
        if (!props.isTop) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (busyRef.current) return
            const handler = escRef.current
            if (typeof handler === 'function') handler()
            return
          }
          if (event.key !== 'Tab') return
          const node = cardRef.current
          if (!node) return
          const target = sshModalTabTarget(sshDialogFocusables(node), document.activeElement, event.shiftKey)
          event.preventDefault()
          if (target && typeof target.focus === 'function') target.focus()
        }
        window.addEventListener('keydown', onKeyDown, true)
        // A stacked child dialog takes focus while it is open; when it closes,
        // hand focus back to this (now top) card instead of leaving it on body.
        const card = cardRef.current
        if (card && !card.contains(document.activeElement)) focusInsideSshDialog(card)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [props.isTop])
      const onOverlayMouseDown = (event) => {
        if (event.button !== undefined && event.button !== 0) return
        if (event.target !== event.currentTarget) return
        if (!props.isTop || busyRef.current) return
        if (typeof props.onClose === 'function') props.onClose()
      }
      const cardStyle = { width: `min(${width}px, 92vw, calc(100vw - 32px))` }
      if (height) cardStyle.height = `min(${height}px, 84vh)`
      return h('div', { className: 'sshR-dialog-overlay', onMouseDown: onOverlayMouseDown },
        h('div', {
          ref: cardRef,
          className: joinClasses(['sshR-dialog-card', props.className]),
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': titleId,
          'aria-describedby': props.subtitle ? descId : undefined,
          'aria-busy': props.busy ? 'true' : undefined,
          tabIndex: -1,
          'data-narrow': narrow ? 'true' : 'false',
          'data-busy': props.busy ? 'true' : 'false',
          style: cardStyle
        },
        h('div', { className: 'sshR-dialog-head' },
          h('div', { className: 'sshR-dialog-head-main' },
            h('h2', { className: 'sshR-dialog-title', id: titleId }, props.title),
            props.subtitle ? h('p', { className: 'sshR-dialog-subtitle', id: descId }, props.subtitle) : null
          ),
          h('div', { className: 'sshR-dialog-head-actions' },
            props.actions || null,
            h(IconBtn, {
              name: 'x',
              title: t('common.close'),
              disabled: Boolean(props.busy),
              onClick: () => props.onClose()
            })
          )
        ),
        h('div', { className: 'sshR-dialog-body' }, props.children),
        props.footer ? h('div', { className: 'sshR-dialog-foot' }, props.footer) : null
        )
      )
    }

    /** Small two-step confirmation dialog; resolves true after a successful action. */
    function SshConfirmDialog(props) {
      const [busy, setBusy] = useState(false)
      const [failure, setFailure] = useState(null)
      const cancel = () => {
        if (busy) return
        if (typeof props.onCancel === 'function') props.onCancel()
        closeSshDialog(props.dialogId, false)
      }
      const confirm = async () => {
        if (busy) return
        setBusy(true)
        setFailure(null)
        try {
          const outcome = typeof props.onConfirm === 'function' ? await props.onConfirm() : { ok: true }
          if (outcome && outcome.ok === false) {
            setBusy(false)
            setFailure(outcome)
            return
          }
          closeSshDialog(props.dialogId, true)
        } catch (error) {
          setBusy(false)
          setFailure({ ok: false, message: errorMessage(error), code: error && error.code ? error.code : '' })
        }
      }
      return h(SshDialogShell, {
        title: props.title,
        width: 420,
        isTop: props.isTop,
        busy,
        onClose: cancel,
        onEsc: cancel,
        footer: h('div', { className: 'sshR-dialog-foot-actions' },
          h('span', { className: 'sshR-dialog-focuswrap', 'data-autofocus': 'true' },
            h(Btn, { kind: 'outline', disabled: busy, onClick: cancel }, props.cancelLabel || t('common.cancel'))),
          h(Btn, {
            kind: props.danger ? 'danger' : 'default',
            loading: busy,
            onClick: () => void confirm()
          }, props.confirmLabel || t('common.ok'))
        )
      },
      h('div', { className: 'sshR-dialog-confirm' },
        props.body,
        failure ? h(ErrorRow, { message: failure.message, code: failure.code || undefined }) : null
      ))
    }

    // ── SSH config import helpers ─────────────────────────────────────────
    const SSH_IMPORT_STATUS = {
      importable: { labelKey: 'import.status.importable', tone: 'success' },
      imported: { labelKey: 'import.status.imported', tone: 'neutral' },
      'address-changed': { labelKey: 'import.status.address-changed', tone: 'warn' },
      duplicate: { labelKey: 'import.status.duplicate', tone: 'warn' },
      unsupported: { labelKey: 'import.status.unsupported', tone: 'error' }
    }

    function sshImportStatus(row) {
      return SSH_IMPORT_STATUS[row && row.status] || SSH_IMPORT_STATUS.importable
    }

    /** C.3 selection table: which row can be checked in each mode. */
    function sshImportSelectable(row, mode) {
      if (!row || row.supported === false) return false
      if (row.status === 'importable' || row.status === 'duplicate') return true
      if (row.status === 'address-changed') return mode === 'sync'
      return false
    }

    function sshImportAction(row, mode) {
      if (!row || !sshImportSelectable(row, mode)) return { labelKey: 'import.action.skip', tone: 'neutral' }
      if (row.status === 'address-changed') return { labelKey: 'import.action.update', tone: 'warn' }
      return { labelKey: 'import.action.add', tone: 'brand' }
    }

    /** Human reason for a skipped apply row; server codes are mapped, prose passes through. */
    function sshImportSkipReason(reason) {
      const value = String(reason || '')
      if (value === 'unchanged') return t('import.reason.unchanged')
      if (value === 'imported') return t('import.status.imported')
      if (value === 'unsupported') return t('import.status.unsupported')
      if (value === 'address-changed') return t('import.status.address-changed')
      if (value === 'duplicate') return t('import.status.duplicate')
      return value
    }

    // Double-tolerant panel refresh: the panel store is the real contract, the
    // row-decoration helpers are optional (they exist in this build but the
    // import dialog must not hard-depend on their part numbers).
    function refreshAfterSshConfigImport() {
      try {
        if (typeof panelStore !== 'undefined' && panelStore && typeof panelStore.refresh === 'function') {
          const refreshing = panelStore.refresh({ force: true })
          if (refreshing && typeof refreshing.catch === 'function') refreshing.catch(() => {})
        }
      } catch (error) {
        // Panel surface not mounted yet.
      }
      try {
        if (typeof loadRowMeta === 'function') void Promise.resolve(loadRowMeta(true)).catch(() => {})
      } catch (error) {
        // Row projection is optional outside the sidebar.
      }
      try {
        if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate(true)
      } catch (error) {
        // Row decoration is optional outside the sidebar.
      }
    }

    function ImportDialog(props) {
      const [tab, setTab] = useState(props.mode === 'sync' ? 'sync' : 'add')
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState(null)
      const [aliases, setAliases] = useState([])
      const [files, setFiles] = useState([])
      const [parseErrors, setParseErrors] = useState([])
      const [query, setQuery] = useState('')
      const [selected, setSelected] = useState(() => new Set())
      const [activeAlias, setActiveAlias] = useState('')
      const [showParseErrors, setShowParseErrors] = useState(false)
      const [applying, setApplying] = useState(false)
      const [applyError, setApplyError] = useState(null)
      const [result, setResult] = useState(null)
      const listRef = useRef(null)

      const load = useCallback(async () => {
        setLoading(true)
        setLoadError(null)
        setResult(null)
        setApplyError(null)
        setSelected(new Set())
        try {
          const data = await api('GET', '/ssh-remote/ssh-config')
          const rows = Array.isArray(data && data.aliases) ? data.aliases : []
          setAliases(rows)
          setFiles(Array.isArray(data && data.files) ? data.files.filter(Boolean) : [])
          setParseErrors(Array.isArray(data && data.errors) ? data.errors : [])
          setActiveAlias((old) => (rows.some((row) => row.alias === old) ? old : (rows[0] ? rows[0].alias : '')))
        } catch (error) {
          setAliases([])
          setFiles([])
          setParseErrors([])
          const message = errorMessage(error)
          // The route answers one code for both lanes; split them by the
          // underlying read error text so 「读不到文件」 and 「解析失败」 stay
          // distinguishable in the dialog title.
          const readLike = /EACCES|EPERM|ENOENT|EISDIR|ENOTDIR|读取|读不到|无法打开|权限/u.test(message)
          setLoadError({
            parse: Boolean(error && error.code === 'config-parse-failed') && !readLike,
            message,
            hint: error && error.hint ? error.hint : '',
            code: error && error.code ? error.code : ''
          })
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      const visibleRows = useMemo(() => {
        const needle = query.trim().toLowerCase()
        if (!needle) return aliases
        return aliases.filter((row) => [row.alias, row.host, row.user]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle))
      }, [aliases, query])
      const visibleAliasKey = visibleRows.map((row) => row.alias).join('\u0000')

      useEffect(() => {
        if (visibleRows.length === 0) {
          if (activeAlias) setActiveAlias('')
          return
        }
        if (visibleRows.some((row) => row.alias === activeAlias)) return
        setActiveAlias(visibleRows[0].alias)
      }, [visibleAliasKey, activeAlias])

      const activeRow = aliases.find((row) => row.alias === activeAlias) || null
      const selectedCount = selected.size
      const selectableVisible = visibleRows.filter((row) => sshImportSelectable(row, tab))
      const canApply = !loading && !applying && !loadError && !result && selectedCount > 0

      const toggleSelected = (row) => {
        if (!row || !sshImportSelectable(row, tab)) return
        setSelected((old) => {
          const next = new Set(old)
          if (next.has(row.alias)) next.delete(row.alias)
          else next.add(row.alias)
          return next
        })
      }

      const selectAll = () => {
        setSelected((old) => {
          const next = new Set(old)
          for (const row of visibleRows) {
            if (sshImportSelectable(row, tab)) next.add(row.alias)
          }
          return next
        })
      }

      const clearSelection = () => setSelected(new Set())

      const changeTab = (next) => {
        if (next !== 'add' && next !== 'sync') return
        setTab(next)
        setSelected(new Set())
        setResult(null)
        setApplyError(null)
      }

      const scrollRowIntoView = (index) => {
        setTimeout(() => {
          const node = document.getElementById(`sshR-import-opt-${index}`)
          if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' })
        }, 0)
      }

      const focusRowAt = (index) => {
        if (visibleRows.length === 0) return
        const next = Math.min(Math.max(index, 0), visibleRows.length - 1)
        setActiveAlias(visibleRows[next].alias)
        scrollRowIntoView(next)
      }

      const onListKeyDown = (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const activeIndex = visibleRows.findIndex((row) => row.alias === activeAlias)
          const delta = event.key === 'ArrowDown' ? 1 : -1
          const base = activeIndex < 0 ? (delta > 0 ? -1 : visibleRows.length) : activeIndex
          focusRowAt(base + delta)
          return
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          focusRowAt(event.key === 'Home' ? 0 : visibleRows.length - 1)
          return
        }
        if (event.key === ' ' || event.key === 'Spacebar') {
          event.preventDefault()
          toggleSelected(activeRow)
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          if (canApply) void applySelected()
        }
      }

      const onSearchKeyDown = (event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          if (visibleRows.length === 0) return
          const activeIndex = visibleRows.findIndex((row) => row.alias === activeAlias)
          focusRowAt(activeIndex < 0 ? 0 : activeIndex)
          if (listRef.current && typeof listRef.current.focus === 'function') {
            listRef.current.focus({ preventScroll: true })
          }
          return
        }
        if (event.key === 'Enter' && canApply) {
          event.preventDefault()
          void applySelected()
        }
      }

      const applyNames = async (names) => {
        const list = (Array.isArray(names) ? names : []).filter(Boolean)
        if (applying || list.length === 0) return
        setApplying(true)
        setApplyError(null)
        let payload = null
        try {
          const data = await api('POST', '/ssh-remote/ssh-config/apply', { mode: tab, aliases: list })
          payload = {
            added: Array.isArray(data && data.added) ? data.added : [],
            updated: Array.isArray(data && data.updated) ? data.updated : [],
            skipped: Array.isArray(data && data.skipped) ? data.skipped : [],
            errors: Array.isArray(data && data.errors) ? data.errors : []
          }
        } catch (error) {
          setApplying(false)
          setApplyError({
            message: errorMessage(error),
            hint: error && error.hint ? error.hint : '',
            code: error && error.code ? error.code : ''
          })
          return
        }
        setApplying(false)
        refreshAfterSshConfigImport()
        if (payload.errors.length > 0) {
          setResult(payload)
          return
        }
        const summary = {
          added: payload.added.length,
          updated: payload.updated.length,
          skipped: payload.skipped.length
        }
        sshDialogToast(t(tab === 'sync' ? 'import.toast.synced' : 'import.toast.done', summary))
        closeSshDialog(props.dialogId, { mode: tab, result: payload })
      }

      const applySelected = async () => {
        if (!canApply) return
        await applyNames(Array.from(selected))
      }

      const closeDialog = () => closeSshDialog(props.dialogId, null)
      const closeWithResult = () => closeSshDialog(props.dialogId, { mode: tab, result })

      const statusTag = (row) => {
        const meta = sshImportStatus(row)
        return h(Tag, { tone: meta.tone }, t(meta.labelKey))
      }

      const parseErrorNode = parseErrors.length > 0
        ? h('div', { className: 'sshR-import-errors' },
          h('button', {
            type: 'button',
            className: 'sshR-import-errors-head',
            'aria-expanded': showParseErrors ? 'true' : 'false',
            onClick: () => setShowParseErrors((old) => !old)
          },
          h(Icon, { name: showParseErrors ? 'chevronDown' : 'chevronRight', size: 12 }),
          h('span', null, t('import.errors.head', { count: parseErrors.length }))
          ),
          showParseErrors ? h('ul', { className: 'sshR-import-errors-list' },
            parseErrors.slice(0, 3).map((item, index) => h('li', {
              className: 'sshR-import-error-item',
              key: `parse-error-${index}`
            }, `${item && item.file ? item.file : ''}${item && item.line ? `:${item.line}` : ''} ${item && item.message ? item.message : ''}`.trim())),
            parseErrors.length > 3 ? h('li', { className: 'sshR-import-error-item' },
              t('import.errors.more', { count: parseErrors.length - 3 })) : null
          ) : null
        )
        : null

      const detailRow = (labelKey, value, mono) => h('div', { className: 'sshR-import-detail-row' },
        h('span', { className: 'sshR-import-detail-key' }, t(labelKey)),
        h('span', { className: 'sshR-import-detail-value', 'data-mono': mono ? 'true' : 'false' }, value || t('common.none'))
      )

      const detailNode = activeRow
        ? h(React.Fragment, null,
          h('div', { className: 'sshR-import-detail-head' },
            h('span', { className: 'sshR-import-detail-name' }, activeRow.alias),
            statusTag(activeRow)
          ),
          h('div', { className: 'sshR-import-detail-grid' },
            detailRow('import.detail.address', `${activeRow.user ? `${activeRow.user}@` : ''}${activeRow.host || activeRow.alias}:${activeRow.port || 22}`, true),
            detailRow('import.detail.user', activeRow.user || '', true),
            detailRow('import.detail.identity', activeRow.identityFile || t('import.detail.identityMissing'), true),
            detailRow('import.detail.source', `${activeRow.sourceFile || ''}${activeRow.sourceLine ? `:${activeRow.sourceLine}` : ''}`, true)
          ),
          h('div', { className: 'sshR-import-detail-row' },
            h('span', { className: 'sshR-import-detail-key' }, t('import.detail.status')),
            h('span', { className: 'sshR-import-detail-value' },
              sshImportSkipReason(activeRow.reason) || t('import.status.importable'))
          ),
          h('div', { className: 'sshR-import-detail-action' },
            h('span', { className: 'sshR-import-detail-key' }, t('import.detail.action')),
            h(Tag, { tone: sshImportAction(activeRow, tab).tone }, t(sshImportAction(activeRow, tab).labelKey))
          ),
          activeRow.status === 'address-changed' && tab === 'add'
            ? h('p', { className: 'sshR-dialog-confirm-note' }, t('import.detail.addressChangedSyncOnly'))
            : null
        )
        : h(EmptyState, {
          title: t('import.detail.placeholder'),
          icon: h(Icon, { name: 'server', size: 18 })
        })

      const rowNodes = visibleRows.map((row, index) => {
        const selectable = sshImportSelectable(row, tab)
        const disabled = !selectable
        const disabledReason = disabled
          ? (row.reason || (row.status === 'address-changed'
            ? t('import.detail.addressChangedSyncOnly')
            : (row.status === 'imported' ? t('import.row.alreadyImported') : t('import.row.disabled'))))
          : ''
        return h('div', {
          id: `sshR-import-opt-${index}`,
          key: row.alias,
          className: 'sshR-import-row',
          role: 'option',
          'aria-selected': selected.has(row.alias) ? 'true' : 'false',
          'aria-disabled': disabled ? 'true' : undefined,
          'data-active': row.alias === activeAlias ? 'true' : 'false',
          'data-selected': selected.has(row.alias) ? 'true' : 'false',
          'data-disabled': disabled ? 'true' : 'false',
          // UI-A11Y-11: a reason that only lives in title is invisible to
          // keyboard and screen-reader users. The row is a listbox option, so the
          // reason is a real node linked with aria-describedby.
          'aria-describedby': disabled ? `sshR-import-opt-${index}-reason` : undefined,
          onClick: (event) => {
            setActiveAlias(row.alias)
            const target = event && event.target
            if (target && typeof target.closest === 'function' && target.closest('.sshR-import-check')) return
            if (listRef.current && typeof listRef.current.focus === 'function') {
              listRef.current.focus({ preventScroll: true })
            }
          },
          onDoubleClick: (event) => {
            const target = event && event.target
            if (target && typeof target.closest === 'function' && target.closest('.sshR-import-check')) return
            if (selectable) toggleSelected(row)
          }
        },
        h('span', { className: 'sshR-import-check' },
          h(Check, {
            checked: selected.has(row.alias),
            disabled,
            onChange: () => toggleSelected(row)
          })
        ),
        h('span', { className: 'sshR-import-row-main' },
          h('span', { className: 'sshR-import-row-title' }, row.alias),
          h('span', { className: 'sshR-import-row-sub' },
            `${row.user ? `${row.user}@` : ''}${row.host || row.alias}:${row.port || 22}`)
        ),
        h('span', { className: 'sshR-import-row-tags' }, statusTag(row)),
        disabled
          ? h('span', { id: `sshR-import-opt-${index}-reason`, className: 'sshR-sr-only' }, disabledReason)
          : null
        )
      })

      const activeVisibleIndex = visibleRows.findIndex((row) => row.alias === activeAlias)
      const listNode = h('div', {
        ref: listRef,
        className: 'sshR-import-listwrap',
        role: 'listbox',
        'aria-label': t('import.listLabel'),
        'aria-multiselectable': 'true',
        'aria-activedescendant': activeVisibleIndex >= 0
          ? `sshR-import-opt-${activeVisibleIndex}`
          : undefined,
        tabIndex: 0,
        onKeyDown: onListKeyDown
      },
      visibleRows.length > 0
        ? h(ScrollArea, { className: 'sshR-import-list' }, rowNodes)
        : h(EmptyState, {
          title: t('import.empty.search.title'),
          hint: t('import.empty.search.hint'),
          action: h(Btn, { kind: 'outline', size: 'sm', onClick: () => setQuery('') }, t('import.empty.search.clear'))
        })
      )

      const noSelectableInMode = aliases.length > 0 && !aliases.some((row) => sshImportSelectable(row, tab))

      const normalNode = h(React.Fragment, null,
        h(SegmentedTabs, {
          label: t('import.tabsLabel'),
          value: tab,
          onChange: changeTab,
          items: [
            { value: 'add', label: t('import.tab.add') },
            { value: 'sync', label: t('import.tab.sync') }
          ],
          className: 'sshR-import-tabs'
        }),
        h('div', { className: 'sshR-import' },
          h('div', { className: 'sshR-import-toolbar' },
            h('span', { className: 'sshR-import-searchwrap', 'data-autofocus': 'true' },
              h(Input, {
                value: query,
                onChange: setQuery,
                placeholder: t('import.search'),
                'aria-label': t('import.search'),
                onKeyDown: onSearchKeyDown,
                autoFocus: true,
                className: 'sshR-import-search'
              })
            ),
            h('span', { className: 'sshR-import-tools' },
              h(Btn, { kind: 'ghost', size: 'sm', disabled: selectableVisible.length === 0, onClick: selectAll }, t('import.selectAll')),
              h(Btn, { kind: 'ghost', size: 'sm', disabled: selectedCount === 0, onClick: clearSelection }, t('import.clear'))
            )
          ),
          noSelectableInMode
            ? h('p', { className: 'sshR-import-modehint' }, t(tab === 'add' ? 'import.modehint.add' : 'import.modehint.sync'))
            : null,
          h('div', { className: 'sshR-import-main' },
            h('div', { className: 'sshR-import-listcol' },
              listNode,
              files.length > 0
                ? h('p', { className: 'sshR-import-files', title: files.join('\n') },
                  t('import.files', { files: files.join(' · ') }))
                : null
            ),
            h('div', { className: 'sshR-import-detail' },
              detailNode,
              parseErrorNode
            )
          )
        )
      )

      const loadingNode = h('div', { className: 'sshR-dialog-state' },
        h(Spinner, { size: 16 }),
        h('span', { className: 'sshR-dialog-state-text' }, t('import.loading')),
        h('div', { className: 'sshR-import-skeleton' },
          [0, 1, 2].map((index) => h('div', { className: 'sshR-import-skeleton-row', key: `skel-${index}` },
            h('span', { className: 'sshR-import-skeleton-check' }),
            h('span', { className: 'sshR-import-skeleton-bar' })
          ))
        )
      )

      const errorNode = h('div', { className: 'sshR-dialog-state' },
        h(ErrorRow, {
          message: loadError && loadError.parse ? t('import.error.parse') : t('import.error.read'),
          detail: loadError
            ? [loadError.message, loadError.hint ? t('import.error.hint', { hint: loadError.hint }) : '']
              .filter(Boolean)
              .join(' — ')
            : undefined,
          code: loadError && loadError.code ? loadError.code : undefined
        }),
        h('div', { className: 'sshR-dialog-state-actions' },
          h(Btn, { kind: 'default', onClick: () => void load() }, t('common.retry')),
          h(Btn, { kind: 'outline', onClick: closeDialog }, t('import.cancel'))
        )
      )

      const emptyNode = h('div', { className: 'sshR-dialog-state' },
        h(EmptyState, {
          icon: h(Icon, { name: 'server', size: 20 }),
          title: files.length === 0 && aliases.length === 0
            ? t('import.empty.noConfig.title')
            : t('import.empty.none.title'),
          hint: files.length === 0 && aliases.length === 0
            ? t('import.empty.noConfig.hint')
            : t('import.empty.none.hint'),
          action: h(React.Fragment, null,
            h(Btn, { kind: 'default', onClick: () => void load() }, t('import.reload')),
            h(Btn, { kind: 'outline', onClick: closeDialog }, t('import.cancel'))
          )
        })
      )

      const resultGroup = (labelKey, rows, kind) => h('section', { className: 'sshR-import-result-group', key: kind },
        h('h3', { className: 'sshR-import-result-head' }, `${t(labelKey)} (${rows.length})`),
        rows.length > 0
          ? h('ul', { className: 'sshR-import-result-list' },
            rows.map((row, index) => h('li', {
              className: 'sshR-import-result-row',
              key: `${kind}-${row && row.alias ? row.alias : index}`
            },
            h('span', { className: 'sshR-import-result-alias' }, row && row.alias ? row.alias : ''),
            row && row.reason ? h('span', { className: 'sshR-import-result-reason' }, sshImportSkipReason(row.reason)) : null
            )))
          : h('p', { className: 'sshR-import-result-empty' }, t('import.result.none'))
      )

      const resultNode = result
        ? h('div', { className: 'sshR-import-result' },
          h('p', { className: 'sshR-import-result-summary' }, t('import.result.summary', {
            added: result.added.length,
            updated: result.updated.length,
            skipped: result.skipped.length,
            errors: result.errors.length
          })),
          resultGroup('import.result.added', result.added, 'added'),
          resultGroup('import.result.updated', result.updated, 'updated'),
          resultGroup('import.result.skipped', result.skipped, 'skipped'),
          resultGroup('import.result.errors', result.errors, 'errors')
        )
        : null

      let bodyNode = normalNode
      if (result) bodyNode = resultNode
      else if (loading) bodyNode = loadingNode
      else if (loadError) bodyNode = errorNode
      else if (aliases.length === 0) bodyNode = emptyNode

      const footer = result
        ? h(React.Fragment, null,
          h('div', { className: 'sshR-dialog-foot-left' },
            h('span', { className: 'sshR-dialog-count' }, t('import.result.summary', {
              added: result.added.length,
              updated: result.updated.length,
              skipped: result.skipped.length,
              errors: result.errors.length
            }))
          ),
          h('div', { className: 'sshR-dialog-foot-actions' },
            result.errors.length > 0
              ? h(Btn, {
                kind: 'outline',
                disabled: applying,
                onClick: () => void applyNames(result.errors.map((row) => row.alias).filter(Boolean))
              }, t('import.result.retryFailed'))
              : null,
            h(Btn, { kind: 'default', onClick: closeWithResult }, t('import.result.close'))
          )
        )
        : h(React.Fragment, null,
          h('div', { className: 'sshR-dialog-foot-left' },
            h('span', { className: 'sshR-dialog-count' }, t('import.selected', { count: selectedCount })),
            applying
              ? h('span', { className: 'sshR-dialog-busy' }, h(Spinner, { size: 12 }), t('import.applying'))
              : h('span', { className: 'sshR-dialog-hint' }, t('import.shortcut.hint'))
          ),
          h('div', { className: 'sshR-dialog-foot-actions' },
            h(Btn, { kind: 'outline', disabled: applying, onClick: closeDialog }, t('import.cancel')),
            h(Btn, {
              kind: 'default',
              loading: applying,
              disabled: !canApply,
              onClick: () => void applySelected()
            }, t(tab === 'sync' ? 'import.apply.sync' : 'import.apply.add', { count: selectedCount }))
          )
        )

      return h(SshDialogShell, {
        title: t(tab === 'sync' ? 'import.title.sync' : 'import.title.add'),
        subtitle: t('import.subtitle'),
        width: 920,
        height: 640,
        isTop: props.isTop,
        busy: applying,
        onClose: result ? closeWithResult : closeDialog,
        onEsc: result ? closeWithResult : closeDialog,
        actions: loading || result
          ? null
          : h(Btn, {
            kind: 'outline',
            size: 'sm',
            icon: h(Icon, { name: 'rotate', size: 14 }),
            disabled: applying,
            onClick: () => void load()
          }, t('import.reload')),
        footer
      },
      h('div', { className: 'sshR-import-stack' },
        applyError
          ? h(ErrorRow, {
            message: applyError.message,
            detail: applyError.hint || undefined,
            code: applyError.code || undefined,
            onDismiss: () => setApplyError(null)
          })
          : null,
        bodyNode
      ))
    }

    /** Public entry for C.3; resolves with the apply payload when rows were applied. */
    function openImportDialog(options = {}) {
      const mode = options.mode === 'sync' ? 'sync' : 'add'
      return pushSshDialog({ render: ImportDialog, props: { mode } }).result
    }

    Object.assign(DICT.zh, {
      'import.title.add': '导入 SSH config',
      'import.title.sync': '从 SSH config 同步',
      'import.subtitle': '只更新地址、端口、用户名和私钥路径，不覆盖名称与密码。',
      'import.tabsLabel': '导入方式',
      'import.tab.add': '添加设备',
      'import.tab.sync': '同步已有设备',
      'import.reload': '重新读取',
      'import.search': '搜索别名或地址',
      'import.listLabel': 'SSH config 别名',
      'import.selectAll': '全选',
      'import.clear': '清空',
      'import.selected': '已选 {count} 个',
      'import.shortcut.hint': '空格 选择 · Enter 导入 · Esc 关闭',
      'import.apply.add': '导入选中（{count}）',
      'import.apply.sync': '同步选中（{count}）',
      'import.cancel': '取消',
      'import.loading': '正在读取 SSH config…',
      'import.applying': '正在写入…',
      'import.error.read': '读取 SSH config 失败',
      'import.error.parse': 'SSH config 解析失败',
      'import.error.hint': '下一步：{hint}',
      'import.empty.noConfig.title': '没有找到 ~/.ssh/config',
      'import.empty.noConfig.hint': '在当前机器创建 ~/.ssh/config 后重新读取。',
      'import.empty.none.title': '没有可用的别名',
      'import.empty.none.hint': 'config 里还没有可导入的 Host 条目。',
      'import.empty.search.title': '没有匹配的别名',
      'import.empty.search.hint': '换个关键字，或清空搜索再看全部别名。',
      'import.empty.search.clear': '清空搜索',
      'import.modehint.add': '没有可添加的别名；地址变化请切到「同步已有设备」。',
      'import.modehint.sync': '没有可同步的变更；新别名请切到「添加设备」。',
      'import.status.importable': '可导入',
      'import.status.imported': '已导入',
      'import.status.address-changed': '地址已变化',
      'import.status.duplicate': '可能重复',
      'import.status.unsupported': '不支持跳板机',
      'import.action.add': '新建',
      'import.action.update': '更新地址',
      'import.action.skip': '跳过',
      'import.detail.address': '地址',
      'import.detail.user': '用户',
      'import.detail.identity': '私钥路径',
      'import.detail.identityMissing': '未配置，导入后补密码',
      'import.detail.source': '来源',
      'import.detail.status': '状态',
      'import.detail.action': '将执行',
      'import.detail.placeholder': '选择左侧别名查看详情。',
      'import.detail.addressChangedSyncOnly': '地址已变化，请在「同步已有设备」里处理。',
      'import.errors.head': '解析错误（{count}）',
      'import.errors.more': '还有 {count} 条',
      'import.files': '读取文件：{files}',
      'import.row.disabled': '当前模式下不可选。',
      'import.row.alreadyImported': '已导入，重复操作会被跳过。',
      'import.result.summary': '新增 {added}、更新 {updated}、跳过 {skipped}、失败 {errors}',
      'import.result.added': '新增',
      'import.result.updated': '更新',
      'import.result.skipped': '跳过',
      'import.result.errors': '失败',
      'import.result.none': '无',
      'import.result.retryFailed': '重试失败项',
      'import.result.close': '关闭',
      'import.toast.done': '导入完成：新增 {added}、更新 {updated}、跳过 {skipped}',
      'import.toast.synced': '同步完成：新增 {added}、更新 {updated}、跳过 {skipped}',
      'import.reason.unchanged': '地址未变化',
      'z.copyFailed': '复制失败：请手动选中文本复制。'
    })
    Object.assign(DICT.en, {
      'import.title.add': 'Import SSH config',
      'import.title.sync': 'Sync from SSH config',
      'import.subtitle': 'Updates address, port, username and key path only; names and passwords are never overwritten.',
      'import.tabsLabel': 'Import mode',
      'import.tab.add': 'Add devices',
      'import.tab.sync': 'Sync existing',
      'import.reload': 'Read again',
      'import.search': 'Search alias or address',
      'import.listLabel': 'SSH config aliases',
      'import.selectAll': 'Select all',
      'import.clear': 'Clear',
      'import.selected': '{count} selected',
      'import.shortcut.hint': 'Space select · Enter import · Esc close',
      'import.apply.add': 'Import selected ({count})',
      'import.apply.sync': 'Sync selected ({count})',
      'import.cancel': 'Cancel',
      'import.loading': 'Reading SSH config…',
      'import.applying': 'Writing…',
      'import.error.read': 'Could not read SSH config',
      'import.error.parse': 'Could not parse SSH config',
      'import.error.hint': 'Next: {hint}',
      'import.empty.noConfig.title': 'No ~/.ssh/config found',
      'import.empty.noConfig.hint': 'Create ~/.ssh/config on this machine, then read again.',
      'import.empty.none.title': 'No aliases to import',
      'import.empty.none.hint': 'The config has no Host entries yet.',
      'import.empty.search.title': 'No matching aliases',
      'import.empty.search.hint': 'Try another keyword, or clear the search to see every alias.',
      'import.empty.search.clear': 'Clear search',
      'import.modehint.add': 'Nothing can be added; switch to “Sync existing” for address changes.',
      'import.modehint.sync': 'No changes to sync; switch to “Add devices” for new aliases.',
      'import.status.importable': 'Importable',
      'import.status.imported': 'Imported',
      'import.status.address-changed': 'Address changed',
      'import.status.duplicate': 'Possible duplicate',
      'import.status.unsupported': 'Jump host unsupported',
      'import.action.add': 'Create',
      'import.action.update': 'Update address',
      'import.action.skip': 'Skip',
      'import.detail.address': 'Address',
      'import.detail.user': 'User',
      'import.detail.identity': 'Private key',
      'import.detail.identityMissing': 'Not configured; add a password after import',
      'import.detail.source': 'Source',
      'import.detail.status': 'Status',
      'import.detail.action': 'Will do',
      'import.detail.placeholder': 'Select an alias on the left to see details.',
      'import.detail.addressChangedSyncOnly': 'The address changed; handle it in “Sync existing”.',
      'import.errors.head': 'Parse errors ({count})',
      'import.errors.more': '{count} more',
      'import.files': 'Files read: {files}',
      'import.row.disabled': 'Not selectable in this mode.',
      'import.row.alreadyImported': 'Already imported; repeating it would be skipped.',
      'import.result.summary': 'Added {added}, updated {updated}, skipped {skipped}, failed {errors}',
      'import.result.added': 'Added',
      'import.result.updated': 'Updated',
      'import.result.skipped': 'Skipped',
      'import.result.errors': 'Failed',
      'import.result.none': 'None',
      'import.result.retryFailed': 'Retry failed',
      'import.result.close': 'Close',
      'import.toast.done': 'Import finished: added {added}, updated {updated}, skipped {skipped}',
      'import.toast.synced': 'Sync finished: added {added}, updated {updated}, skipped {skipped}',
      'import.reason.unchanged': 'Address unchanged',
      'z.copyFailed': 'Could not copy; select the text and copy it manually.'
    })

    exports.DialogRoot = DialogRoot
    exports.SshDialogShell = SshDialogShell
    exports.pushSshDialog = pushSshDialog
    exports.closeSshDialog = closeSshDialog
    exports.sshDialogToast = sshDialogToast
    exports.openImportDialog = openImportDialog
    exports.refreshAfterSshConfigImport = refreshAfterSshConfigImport