// part: 65-forward-pane -- port forward section: rule list, add/edit dialog, autostart hook
    // ── port forwards (spec F.4/F.5) ───────────────────────────────────────
    // The Host owns the tunnels (lib/forwards.js ForwarderPool); this part is a
    // pure view over `GET /ssh-remote/forwards` plus the action route. Runtime
    // state is never persisted, so the list is re-read on mount, after every
    // action and -- only while a rule is transitioning/ live and the page is
    // visible -- on a 5 s poll. A device that drops keeps its rules; the pool
    // flips them to `error` with 「设备连接已断开」.
    //
    // 0.5.0 evidence: the pane never writes a `starting`/`stopping` row of its
    // own. `busyOp` (the in-flight request) only changes the chip text, so
    // nothing claims a tunnel changed state before the Host answered. A row in
    // `error` shows the Host's message plus a coded hint and a real 重试 action
    // that sends `start` again; `lastActive` is the Host's autostart evidence
    // and the pane only triggers the `autostart` op, never the marker.
    //
    // F.5 autostart: the panel snapshot's connection state is the trigger, but
    // the section can be unmounted, so the helper below keeps one mark per
    // device per online cycle (`forwardsAutostartMarks`). `syncForwardsAutostart`
    // is called from this pane's render; the reconnect path (59) or the panel
    // store can call `requestForwardsAutostart(hostId)` directly on a successful
    // reconnect, which re-arms and fires immediately.
    Object.assign(DICT.zh, {
      'forwards.title': '端口转发',
      'forwards.count': '{count} 条规则',
      'forwards.add': '添加规则',
      'forwards.refresh': '刷新',
      'forwards.loadFailed': '规则加载失败',
      'forwards.empty': '还没有端口转发规则。添加后可以在这里访问远端服务。',
      'forwards.emptyAction': '添加第一条规则',
      'forwards.dirLocal': '本机 → 远端 (-L)',
      'forwards.dirRemote': '远端 → 本机 (-R)',
      'forwards.direction': '方向',
      'forwards.stateRunning': '运行中',
      'forwards.stateStopped': '已停止',
      'forwards.stateStarting': '启动中',
      'forwards.stateStopping': '停止中',
      'forwards.stateError': '异常：{message}',
      'forwards.start': '开始',
      'forwards.stop': '停止',
      'forwards.edit': '编辑',
      'forwards.more': '更多',
      'forwards.copyAddress': '复制地址',
      'forwards.open': '打开',
      'forwards.delete': '删除',
      'forwards.deleteTitle': '删除这条规则？',
      'forwards.deleteBody': '删除后这条规则会从设备上移除；正在运行的隧道会先停止。',
      'forwards.copyUnavailable': '这条规则还没有可用地址，先启动规则再复制。',
      'forwards.autoStart': '设备连接时自动启动',
      'forwards.auto': '自动',
      'forwards.autoPort': '自动端口',
      'forwards.autoHint': '自动从 39400–39800 选择空闲端口',
      'forwards.localSide': '本机 {port}',
      'forwards.portShift': '端口已被占用，已改用 {port}',
      'forwards.copied': '地址已复制',
      'forwards.copyFailed': '复制失败',
      'forwards.dialogAdd': '添加端口转发',
      'forwards.dialogEdit': '编辑端口转发',
      'forwards.localPort': '本机端口',
      'forwards.localOnly': '仅本机可访问，不会暴露到局域网。',
      'forwards.remoteHost': '远端地址',
      'forwards.remotePort': '远端端口',
      'forwards.remoteListenPort': '远端监听端口',
      'forwards.pickPort': '从远端监听端口选择',
      'forwards.pickTitle': '远端正在监听的端口',
      'forwards.pickEmpty': '没有可选的监听端口',
      'forwards.picking': '正在扫描远端端口…',
      'forwards.pickScanFailed': '端口扫描失败：{message}',
      'forwards.label': '标签',
      'forwards.labelPlaceholder': '可选，例如「数据库」',
      'forwards.invalidLocalPort': '本机端口需为 1–65535 的整数',
      'forwards.invalidRemotePort': '远端端口需为 1–65535 的整数',
      'forwards.invalidRemoteHost': '远端地址不能为空，且不能包含空格',
      'forwards.invalidLabel': '标签最多 64 个字符',
      'forwards.removeFailed': '删除失败',
      'forwards.retry': '重试',
      'forwards.hintBindFailed': '本机端口被占用；可改用「自动」端口，或换一个 39400–39800 之外的端口。',
      'forwards.hintRemoteDenied': '远端拒绝监听该端口：换一个远端端口，或确认远端 sshd 允许端口转发。',
      'forwards.hintOffline': '设备连接已断开；重新连接后再试。',
      'forwards.offline': '设备未在线，暂时无法启动转发'
    })
    Object.assign(DICT.en, {
      'forwards.title': 'Port forwards',
      'forwards.count': '{count} rules',
      'forwards.add': 'Add rule',
      'forwards.refresh': 'Refresh',
      'forwards.loadFailed': 'Could not load forwarding rules',
      'forwards.empty': 'No port forwarding rules yet. Add one to reach remote services here.',
      'forwards.emptyAction': 'Add the first rule',
      'forwards.dirLocal': 'Local → remote (-L)',
      'forwards.dirRemote': 'Remote → local (-R)',
      'forwards.direction': 'Direction',
      'forwards.stateRunning': 'Running',
      'forwards.stateStopped': 'Stopped',
      'forwards.stateStarting': 'Starting',
      'forwards.stateStopping': 'Stopping',
      'forwards.stateError': 'Error: {message}',
      'forwards.start': 'Start',
      'forwards.stop': 'Stop',
      'forwards.edit': 'Edit',
      'forwards.more': 'More',
      'forwards.copyAddress': 'Copy address',
      'forwards.open': 'Open',
      'forwards.delete': 'Delete',
      'forwards.deleteTitle': 'Delete this rule?',
      'forwards.deleteBody': 'The rule is removed from this device; a running tunnel is stopped first.',
      'forwards.copyUnavailable': 'This rule has no usable address yet; start it before copying.',
      'forwards.autoStart': 'Start when the device connects',
      'forwards.auto': 'Auto',
      'forwards.autoPort': 'auto port',
      'forwards.autoHint': 'Picks a free port from 39400–39800',
      'forwards.localSide': 'local {port}',
      'forwards.portShift': 'Port was in use, switched to {port}',
      'forwards.copied': 'Address copied',
      'forwards.copyFailed': 'Could not copy',
      'forwards.dialogAdd': 'Add port forward',
      'forwards.dialogEdit': 'Edit port forward',
      'forwards.localPort': 'Local port',
      'forwards.localOnly': 'Only reachable from this device; nothing is exposed to the LAN.',
      'forwards.remoteHost': 'Remote host',
      'forwards.remotePort': 'Remote port',
      'forwards.remoteListenPort': 'Remote listen port',
      'forwards.pickPort': 'Pick a remote listening port',
      'forwards.pickTitle': 'Ports listening on the remote host',
      'forwards.pickEmpty': 'No listening ports to pick',
      'forwards.picking': 'Scanning remote ports…',
      'forwards.pickScanFailed': 'Port scan failed: {message}',
      'forwards.label': 'Label',
      'forwards.labelPlaceholder': 'Optional, e.g. database',
      'forwards.invalidLocalPort': 'Local port must be an integer from 1 to 65535',
      'forwards.invalidRemotePort': 'Remote port must be an integer from 1 to 65535',
      'forwards.invalidRemoteHost': 'Remote host cannot be empty or contain spaces',
      'forwards.invalidLabel': 'Label is limited to 64 characters',
      'forwards.removeFailed': 'Could not delete',
      'forwards.retry': 'Retry',
      'forwards.hintBindFailed': 'That local port is in use; use an auto port or pick one outside 39400-39800.',
      'forwards.hintRemoteDenied': 'The remote side refused to listen there; pick another remote port or allow forwarding in sshd.',
      'forwards.hintOffline': 'The device connection dropped; reconnect and try again.',
      'forwards.offline': 'The device is offline, so forwards cannot start yet'
    })

    const FORWARDS_POLL_MS = 5000
    const FORWARDS_TOAST_MS = 4000

    // One autostart mark per device while it stays online. A Set keyed by host
    // id; created lazily so the helpers are safe even if another part calls them
    // before this part evaluates.
    function forwardsAutostartStore() {
      if (!forwardsAutostartStore.marks) forwardsAutostartStore.marks = new Set()
      return forwardsAutostartStore.marks
    }

    function forwardsIsOnline(host) {
      if (!host) return false
      if (typeof panelPresence === 'function') {
        try {
          const presence = panelPresence(host, [])
          if (presence && typeof presence.online === 'boolean') return presence.online
        } catch (error) {
          // fall through to connState
        }
      }
      return host.connState === 'connected'
    }

    // F.5: fire `autostart` once per device online cycle. The route starts only
    // rules with autoStart, so the call is cheap when nothing is configured.
    function requestForwardsAutostart(hostId, after) {
      const id = String(hostId || '')
      if (!id) return false
      const marks = forwardsAutostartStore()
      marks.add(id)
      void api('POST', '/ssh-remote/forwards/action', { op: 'autostart', hostId: id })
        .then((data) => { if (typeof after === 'function') after(data) })
        .catch(() => { marks.delete(id) })
      return true
    }

    function syncForwardsAutostart(host) {
      const id = String(host?.id || '')
      if (!id) return false
      const marks = forwardsAutostartStore()
      if (!forwardsIsOnline(host)) {
        marks.delete(id)
        return false
      }
      if (marks.has(id)) return false
      return requestForwardsAutostart(id)
    }

    function forwardApiPath(suffix) {
      return `/ssh-remote/forwards${suffix || ''}`
    }

    function forwardBoundPort(row) {
      const port = Number(row?.boundPort)
      return Number.isFinite(port) && port > 0 ? port : 0
    }

    function forwardAccessAddress(row) {
      if (!row) return ''
      if (row.direction === 'remote') {
        const port = forwardBoundPort(row) || Number(row.remotePort) || 0
        return port > 0 ? `127.0.0.1:${port}` : ''
      }
      const port = forwardBoundPort(row) || Number(row.localPort) || 0
      return port > 0 ? `127.0.0.1:${port}` : ''
    }

    function forwardDescription(row) {
      if (!row) return ''
      const remoteHost = String(row.remoteHost || '127.0.0.1')
      const remotePort = Number(row.remotePort) || 0
      if (row.direction === 'remote') {
        const listenPort = forwardBoundPort(row) || remotePort
        const left = listenPort > 0 ? `127.0.0.1:${listenPort}` : `127.0.0.1:${t('forwards.autoPort')}`
        const right = t('forwards.localSide', { port: Number(row.localPort) || '?' })
        return `${left} → ${right}`
      }
      const port = forwardBoundPort(row) || Number(row.localPort) || 0
      const left = port > 0 ? `127.0.0.1:${port}` : `127.0.0.1:${t('forwards.autoPort')}`
      return `${left} → ${remoteHost}:${remotePort > 0 ? remotePort : '?'}`
    }

    // The row state is the Host's evidence: the pane never invents `starting` /
    // `stopping` row data. While an action request is in flight the busy operation
    // is the evidence, so the chip can say 启动中/停止中 without pretending the
    // tunnel already changed state (F.4 / §T "不要假进度").
    function forwardStateSpec(row, busyOp) {
      const state = String(row?.state || 'stopped')
      const op = String(busyOp || '')
      if (state === 'listening') {
        if (op === 'stop') return { tone: 'warn', dot: 'warn', text: t('forwards.stateStopping') }
        return { tone: 'success', dot: 'success', text: t('forwards.stateRunning') }
      }
      if (state === 'starting') return { tone: 'progress', dot: 'progress', text: t('forwards.stateStarting') }
      if (state === 'stopping') return { tone: 'warn', dot: 'warn', text: t('forwards.stateStopping') }
      if (state === 'error') {
        const message = String(row?.error || t('common.unknownError'))
        return { tone: 'error', dot: 'error', text: t('forwards.stateError', { message }) }
      }
      if (op === 'start') return { tone: 'progress', dot: 'progress', text: t('forwards.stateStarting') }
      return { tone: 'neutral', dot: 'idle', text: t('forwards.stateStopped') }
    }

    // F.4/§5: a coded failure shows a human next step, never only a code.
    function forwardErrorHint(code) {
      const key = String(code || '')
      if (key === 'forward-bind-failed' || key === 'runtime-port-in-use') return t('forwards.hintBindFailed')
      if (key === 'forward-remote-denied') return t('forwards.hintRemoteDenied')
      if (key === 'terminal-offline' || key === 'route-none' || key === 'route-all-failed') return t('forwards.hintOffline')
      return ''
    }

    function forwardDraftOf(rule) {
      const direction = rule?.direction === 'remote' ? 'remote' : 'local'
      const localPort = Number(rule?.localPort) || 0
      const remotePort = Number(rule?.remotePort) || 0
      return {
        direction,
        auto: direction === 'local' && localPort === 0,
        localPort: localPort > 0 ? String(localPort) : '',
        remoteHost: String(rule?.remoteHost || '127.0.0.1'),
        remotePort: remotePort > 0 ? String(remotePort) : '',
        label: String(rule?.label || ''),
        autoStart: rule ? rule.autoStart === true : true
      }
    }

    function forwardPatchOf(draft) {
      const direction = draft.direction === 'remote' ? 'remote' : 'local'
      const auto = direction === 'local' && draft.auto === true
      return {
        direction,
        localPort: auto ? 0 : Number(String(draft.localPort ?? '').trim()),
        remoteHost: direction === 'local' ? String(draft.remoteHost ?? '').trim() : '127.0.0.1',
        remotePort: Number(String(draft.remotePort ?? '').trim()),
        autoStart: draft.autoStart === true,
        label: String(draft.label ?? '').trim()
      }
    }

    function forwardDraftError(draft) {
      const direction = draft.direction === 'remote' ? 'remote' : 'local'
      const auto = direction === 'local' && draft.auto === true
      if (!auto) {
        const localPort = Number(String(draft.localPort ?? '').trim())
        if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) return t('forwards.invalidLocalPort')
      }
      const remotePort = Number(String(draft.remotePort ?? '').trim())
      if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535) return t('forwards.invalidRemotePort')
      if (direction === 'local') {
        const remoteHost = String(draft.remoteHost ?? '').trim()
        if (!remoteHost || remoteHost.length > 255 || /\s/u.test(remoteHost)) return t('forwards.invalidRemoteHost')
      }
      if ([...String(draft.label ?? '').trim()].length > 64) return t('forwards.invalidLabel')
      return ''
    }

    // `update` restarts a running rule only when one of the runtime fields moved
    // (routes/forwards.js RUNTIME_FIELDS); label/autoStart edits leave the tunnel
    // untouched, so the dialog must not fake a restart for those.
    function forwardRuntimeChanged(rule, patch) {
      if (!rule || !patch) return false
      const direction = rule.direction === 'remote' ? 'remote' : 'local'
      if (direction !== patch.direction) return true
      if ((Number(rule.localPort) || 0) !== (Number(patch.localPort) || 0)) return true
      if ((Number(rule.remotePort) || 0) !== (Number(patch.remotePort) || 0)) return true
      if (direction !== 'local') return false
      return String(rule.remoteHost || '127.0.0.1') !== String(patch.remoteHost || '127.0.0.1')
    }

    // ── one rule row ───────────────────────────────────────────────────────
    // Narrow panes stack the actions under the description because the list is
    // a flex column with a wrapping row, not a hard table.
    function ForwardRule(props) {
      const row = props.row || {}
      const [menuOpen, setMenuOpen] = useState(false)
      const wrapRef = useRef(null)
      useEffect(() => {
        if (!menuOpen) return undefined
        const onDown = (event) => {
          if (wrapRef.current && !wrapRef.current.contains(event.target)) setMenuOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') setMenuOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDown)
          document.removeEventListener('keydown', onKey)
        }
      }, [menuOpen])

      const direction = row.direction === 'remote' ? 'remote' : 'local'
      const state = String(row.state || 'stopped')
      const stateSpec = forwardStateSpec(row, props.busyOp)
      const running = state === 'listening' || state === 'starting'
      const busy = Boolean(props.busy)
      const address = forwardAccessAddress(row)
      const canOpen = direction === 'local' && state === 'listening' && forwardBoundPort(row) > 0
      const rowError = String(props.error || '')
      const errorCode = String(row.errorCode || '')
      const failed = state === 'error' || Boolean(rowError)
      const errorMessage = rowError || String(row.error || t('common.unknownError'))
      const errorHint = forwardErrorHint(errorCode)
      // Retry is a real start of a failed rule; a transient action error on an
      // otherwise healthy row is only dismissible.
      const retry = state === 'error' && props.onRetry ? () => props.onRetry(row) : undefined

      const actions = h('div', { className: 'sshR-ports-actions' },
        h(Btn, {
          kind: 'outline',
          size: 'sm',
          disabled: busy || state === 'stopping',
          loading: busy && props.busyOp === (running ? 'stop' : 'start'),
          onClick: () => (props.onToggle ? props.onToggle(row) : undefined)
        }, running ? t('forwards.stop') : t('forwards.start')),
        h(Btn, {
          kind: 'ghost',
          size: 'icon',
          title: t('forwards.edit'),
          'aria-label': t('forwards.edit'),
          disabled: busy,
          icon: h(Icon, { name: 'edit', size: 14 }),
          onClick: () => (props.onEdit ? props.onEdit(row) : undefined)
        }),
        h('div', { className: 'sshR-ports-morewrap', ref: wrapRef },
          h(Btn, {
            kind: 'ghost',
            size: 'icon',
            title: t('forwards.more'),
            'aria-label': t('forwards.more'),
            'aria-haspopup': 'menu',
            'aria-expanded': menuOpen ? 'true' : 'false',
            icon: h(Icon, { name: 'more', size: 14 }),
            onClick: () => setMenuOpen((open) => !open)
          }),
          menuOpen ? h('div', { className: 'sshR-menu', role: 'menu', 'aria-label': t('forwards.more') },
            h('button', {
              type: 'button',
              role: 'menuitem',
              className: 'sshR-menu-item',
              // UI-A11Y-11: a rule without an address cannot be copied. Keep the
              // entry reachable (aria-disabled, not disabled) and say why on
              // activation, because a disabled item is neither focusable nor
              // explained to assistive tech.
              'aria-disabled': address ? undefined : 'true',
              onClick: () => {
                setMenuOpen(false)
                if (!address) {
                  if (props.onCopyUnavailable) props.onCopyUnavailable(row)
                  return
                }
                if (props.onCopy) props.onCopy(row)
              }
            }, h(Icon, { name: 'copy', size: 14 }), h('span', { className: 'sshR-truncate' }, t('forwards.copyAddress'))),
            canOpen ? h('button', {
              type: 'button',
              role: 'menuitem',
              className: 'sshR-menu-item',
              onClick: () => { setMenuOpen(false); if (props.onOpen) props.onOpen(row) }
            }, h(Icon, { name: 'box', size: 14 }), h('span', { className: 'sshR-truncate' }, t('forwards.open'))) : null,
            h('div', { className: 'sshR-menu-sep', role: 'separator' }),
            h('button', {
              type: 'button',
              role: 'menuitem',
              className: 'sshR-menu-item',
              'data-danger': 'true',
              disabled: busy,
              onClick: () => { setMenuOpen(false); if (props.onRemove) props.onRemove(row) }
            }, h(Icon, { name: 'trash', size: 14 }), h('span', { className: 'sshR-truncate' }, t('forwards.delete')))
          ) : null
        )
      )

      return h('div', {
        className: 'sshR-ports-rule',
        'data-state': state
      },
        h('div', { className: 'sshR-ports-main' },
          h('div', { className: 'sshR-ports-head' },
            h(Tag, { tone: direction === 'local' ? 'brand' : 'neutral' }, direction === 'local' ? '-L' : '-R'),
            h('span', { className: 'sshR-ports-desc sshR-truncate', title: forwardDescription(row) }, forwardDescription(row)),
            row.label ? h('span', { className: 'sshR-caption sshR-truncate' }, String(row.label)) : null
          ),
          h('div', { className: 'sshR-ports-meta' },
            h('span', {
              className: 'sshR-ports-state',
              'data-tone': stateSpec.tone,
              'aria-live': 'polite'
            },
              h(StateDot, { tone: stateSpec.dot, size: 8 }),
              h('span', { className: 'sshR-ports-state-text', title: stateSpec.text }, stateSpec.text)
            ),
            h(Check, {
              checked: row.autoStart === true,
              disabled: busy,
              label: t('forwards.autoStart'),
              onChange: (next) => { if (props.onAutoStart) props.onAutoStart(row, next) }
            })
          )
        ),
        actions,
        failed ? h(ErrorRow, {
          message: errorMessage,
          detail: errorHint,
          code: errorCode,
          className: 'sshR-ports-rule-error',
          retryLabel: t('forwards.retry'),
          onRetry: retry,
          onDismiss: props.onDismissError
        }) : null
      )
    }

    // ── add/edit dialog ────────────────────────────────────────────────────
    function ForwardEditor(props) {
      const rule = props.rule || null
      const editing = Boolean(rule?.id)
      const [draft, setDraft] = useState(() => forwardDraftOf(rule))
      const [saving, setSaving] = useState(false)
      const [error, setError] = useState('')
      const [picker, setPicker] = useState(null)
      const aliveRef = useRef(true)
      useEffect(() => () => { aliveRef.current = false }, [])
      const direction = draft.direction === 'remote' ? 'remote' : 'local'
      const auto = direction === 'local' && draft.auto === true

      const setField = (name, value) => setDraft((current) => ({ ...current, [name]: value }))

      const setDirection = (next) => setDraft((current) => ({
        ...current,
        direction: next === 'remote' ? 'remote' : 'local',
        auto: next === 'remote' ? false : current.auto
      }))

      const pickPorts = async () => {
        if (picker && picker.loading) return
        setPicker({ loading: true, rows: [], error: '', open: true })
        try {
          const query = `?hostId=${encodeURIComponent(props.hostId)}&direction=remote`
          const data = await api('GET', forwardApiPath(`/ports${query}`))
          if (!aliveRef.current) return
          const rows = Array.isArray(data?.remote) ? data.remote : []
          setPicker({ loading: false, rows, error: data?.error ? String(data.error) : '', open: true })
        } catch (failure) {
          if (!aliveRef.current) return
          setPicker({ loading: false, rows: [], error: errorMessage(failure), open: true })
        }
      }

      const submit = async () => {
        if (saving) return
        const message = forwardDraftError(draft)
        if (message) {
          setError(message)
          return
        }
        setSaving(true)
        setError('')
        try {
          const result = await props.onSave(rule, draft)
          // A runtime-field edit of a live rule closes this dialog immediately
          // (F.4: the rule bar, not the dialog, shows 启动中 until listening /
          // error); the section already handled the outcome.
          if (result && result.closed === true) return
          if (props.onClose) props.onClose()
        } catch (failure) {
          setError(errorMessage(failure))
          setSaving(false)
        }
      }

      const idPrefix = editing ? 'sshR-forward-edit-' : 'sshR-forward-add-'
      const portPicker = picker && picker.open ? h('div', { className: 'sshR-ports-portpick' },
        h('div', { className: 'sshR-ports-picktitle' },
          h('span', null, t('forwards.pickTitle')),
          h(Btn, {
            kind: 'ghost',
            size: 'sm',
            title: t('common.close'),
            'aria-label': t('common.close'),
            icon: h(Icon, { name: 'x', size: 12 }),
            onClick: () => setPicker(null)
          })
        ),
        picker.loading ? h('div', { className: 'sshR-ports-loading' }, h(Spinner, { size: 14 }), h('span', { className: 'sshR-caption' }, t('forwards.picking'))) : null,
        picker.error ? h(ErrorRow, { message: t('forwards.pickScanFailed', { message: picker.error }) }) : null,
        !picker.loading && !picker.error && picker.rows.length === 0
          ? h('div', { className: 'sshR-caption' }, t('forwards.pickEmpty'))
          : null,
        picker.rows.length > 0 ? h(ScrollArea, { className: 'sshR-ports-portlist' },
          picker.rows.map((entry) => h('button', {
            key: `${entry.address || ''}:${entry.port}`,
            type: 'button',
            className: 'sshR-ports-portrow',
            onClick: () => {
              setField('remotePort', String(entry.port))
              setPicker(null)
            }
          },
            h('span', { className: 'sshR-ports-portnum' }, String(entry.port)),
            entry.process ? h('span', { className: 'sshR-ports-portproc' }, String(entry.process)) : h('span', { className: 'sshR-ports-portproc' }),
            entry.address ? h('span', { className: 'sshR-ports-portaddr' }, String(entry.address)) : null
          ))
        ) : null
      ) : null

      return h(Modal, {
        open: true,
        title: editing ? t('forwards.dialogEdit') : t('forwards.dialogAdd'),
        width: 480,
        className: 'sshR-ports-dialog',
        onClose: props.onClose,
        footer: h('div', { className: 'sshR-row' },
          h(Btn, { kind: 'outline', disabled: saving, onClick: props.onClose }, t('common.cancel')),
          h(Btn, { kind: 'primary', loading: saving, onClick: () => void submit() }, t('common.save'))
        )
      },
        h('div', { className: 'sshR-ports-form' },
          h(Field, { label: t('forwards.direction') },
            h(SegmentedTabs, {
              className: 'sshR-ports-tabs',
              label: t('forwards.direction'),
              value: direction,
              items: [
                { value: 'local', label: t('forwards.dirLocal') },
                { value: 'remote', label: t('forwards.dirRemote') }
              ],
              onChange: setDirection
            })
          ),
          h('div', { className: 'sshR-ports-grid' },
            h(Field, {
              label: t('forwards.localPort'),
              hint: auto ? t('forwards.autoHint') : ''
            },
              h(Input, {
                id: `${idPrefix}local`,
                value: auto ? '' : draft.localPort,
                placeholder: auto ? t('forwards.autoPort') : '39400',
                disabled: auto || saving,
                inputMode: 'numeric',
                onChange: (next) => setField('localPort', next)
              }),
              direction === 'local'
                ? h(Check, {
                    checked: Boolean(draft.auto),
                    disabled: saving,
                    label: t('forwards.auto'),
                    onChange: (next) => setDraft((current) => ({ ...current, auto: Boolean(next) }))
                  })
                : null
            ),
            h(Field, { label: direction === 'local' ? t('forwards.remotePort') : t('forwards.remoteListenPort') },
              h(Input, {
                id: `${idPrefix}remote-port`,
                value: draft.remotePort,
                placeholder: '5432',
                disabled: saving,
                inputMode: 'numeric',
                onChange: (next) => setField('remotePort', next)
              }),
              h('div', { className: 'sshR-ports-pickrow' },
                h(Btn, {
                  kind: 'ghost',
                  size: 'sm',
                  disabled: saving,
                  icon: h(Icon, { name: 'search', size: 14 }),
                  onClick: () => void pickPorts()
                }, t('forwards.pickPort'))
              )
            )
          ),
          direction === 'local'
            ? h(Field, { label: t('forwards.remoteHost') },
                h(Input, {
                  id: `${idPrefix}remote-host`,
                  value: draft.remoteHost,
                  placeholder: '127.0.0.1',
                  disabled: saving,
                  onChange: (next) => setField('remoteHost', next)
                })
              )
            : null,
          portPicker,
          h(Field, { label: t('forwards.label') },
            h(Input, {
              id: `${idPrefix}label`,
              value: draft.label,
              placeholder: t('forwards.labelPlaceholder'),
              disabled: saving,
              maxLength: 64,
              onChange: (next) => setField('label', next)
            })
          ),
          h(Check, {
            checked: Boolean(draft.autoStart),
            disabled: saving,
            label: t('forwards.autoStart'),
            onChange: (next) => setDraft((current) => ({ ...current, autoStart: Boolean(next) }))
          }),
          error ? h(ErrorRow, { message: error }) : null
        )
      )
    }

    // ── section ────────────────────────────────────────────────────────────
    function ForwardsSection(props) {
      const host = props.host || null
      const hostId = String(host?.id || '')
      const online = forwardsIsOnline(host)
      const visible = useVisibility()
      const [rows, setRows] = useState([])
      const [loading, setLoading] = useState(Boolean(hostId))
      const [loadError, setLoadError] = useState('')
      const [rowErrors, setRowErrors] = useState({})
      const [busy, setBusy] = useState(null)
      const [editor, setEditor] = useState(null)
      const [toast, setToast] = useState(null)
      const seqRef = useRef(0)
      const mountedRef = useRef(true)
      const toastTimerRef = useRef(null)

      useEffect(() => {
        mountedRef.current = true
        return () => {
          mountedRef.current = false
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        }
      }, [])

      const showToast = useCallback((text, tone) => {
        if (!text) return
        setToast({ text, tone: tone || 'info' })
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => {
          toastTimerRef.current = null
          if (mountedRef.current) setToast(null)
        }, FORWARDS_TOAST_MS)
      }, [])

      const notifyPortShift = useCallback((rule) => {
        if (!rule) return
        const requested = rule.direction === 'remote' ? Number(rule.remotePort) : Number(rule.localPort)
        const bound = forwardBoundPort(rule)
        if (Number(requested) > 0 && bound > 0 && bound !== Number(requested)) {
          showToast(t('forwards.portShift', { port: bound }), 'warn')
        }
      }, [showToast])

      const applyRows = useCallback((data) => {
        if (!data || !Array.isArray(data.forwards)) return false
        setRows(data.forwards)
        return true
      }, [])

      const refresh = useCallback(async (options) => {
        const silent = options && options.silent === true
        if (!hostId) return
        const seq = seqRef.current + 1
        seqRef.current = seq
        if (!silent) setLoading(true)
        try {
          const data = await api('GET', forwardApiPath(`?hostId=${encodeURIComponent(hostId)}`))
          if (!mountedRef.current || seq !== seqRef.current) return
          applyRows(data)
          setLoadError('')
        } catch (failure) {
          if (!mountedRef.current || seq !== seqRef.current) return
          if (!silent) setLoadError(errorMessage(failure))
        } finally {
          if (mountedRef.current && seq === seqRef.current && !silent) setLoading(false)
        }
      }, [hostId, applyRows])

      useEffect(() => {
        setRows([])
        setRowErrors({})
        setEditor(null)
        setLoadError('')
        if (!hostId) {
          setLoading(false)
          return
        }
        void refresh()
      }, [hostId, refresh])

      useEffect(() => {
        if (!hostId) return undefined
        const fired = syncForwardsAutostart(host)
        if (!fired) return undefined
        const timer = setTimeout(() => { void refresh({ silent: true }) }, 1200)
        return () => clearTimeout(timer)
      }, [hostId, online, refresh])

      const hasActive = rows.some((row) => {
        const state = String(row?.state || '')
        return state === 'starting' || state === 'listening'
      })

      useEffect(() => {
        if (!hostId || !hasActive || !visible) return undefined
        const timer = setInterval(() => {
          // 后台轮询失败只降级不外报：保留上一份转发状态，下一 tick 自愈，不弹通知。
          void refresh({ silent: true }).catch((error) => pollFailure(error, 'forwards'))
        }, FORWARDS_POLL_MS)
        return () => clearInterval(timer)
      }, [hostId, hasActive, visible, refresh])

      const setRowError = useCallback((id, message) => {
        setRowErrors((current) => {
          const next = { ...current }
          if (message) next[id] = message
          else delete next[id]
          return next
        })
      }, [])

      const runAction = useCallback(async (op, rule, extra) => {
        if (!hostId || !rule?.id) return null
        const id = String(rule.id)
        // The in-flight request is the only local evidence; the row itself keeps
        // the state the Host reported until the response replaces it.
        setBusy({ id, op })
        try {
          const body = { op, hostId, id, ...(extra || {}) }
          const data = await api('POST', forwardApiPath('/action'), body)
          if (!mountedRef.current) return null
          setRowError(id, '')
          if (!applyRows(data)) void refresh({ silent: true })
          if (data?.forward) notifyPortShift(data.forward)
          return data
        } catch (failure) {
          if (!mountedRef.current) return null
          setRowError(id, errorMessage(failure))
          void refresh({ silent: true })
          return null
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }, [hostId, applyRows, notifyPortShift, refresh, setRowError])

      const toggleRule = useCallback((rule) => {
        const running = rule?.state === 'listening' || rule?.state === 'starting'
        void runAction(running ? 'stop' : 'start', rule)
      }, [runAction])

      // A row in `error` retries the same start path; the failure code/hint is
      // still in the row, so the retry is a real action, not a fake reset.
      const retryRule = useCallback((rule) => {
        void runAction('start', rule)
      }, [runAction])

      const removeRule = useCallback(async (rule) => {
        const data = await runAction('remove', rule)
        if (!data) return { ok: false, message: t('forwards.removeFailed') }
        // `remove` answers with the stopped row; the list came back merged.
        return { ok: true }
      }, [runAction])

      // UI-A11Y-08: deleting a rule is destructive, so the menu entry only opens
      // a confirmation. Cancelling (button, Esc, overlay click) closes the dialog
      // without sending any request; `removeRule` runs only from onConfirm.
      const requestRemoveRule = useCallback((rule) => {
        if (!rule?.id) return
        pushSshDialog({
          render: SshConfirmDialog,
          props: {
            title: t('forwards.deleteTitle'),
            body: h('p', { className: 'sshR-dialog-confirm-text' },
              t('forwards.deleteBody'),
              ' ',
              h('span', { className: 'sshR-caption' }, forwardDescription(rule))),
            danger: true,
            confirmLabel: t('forwards.delete'),
            cancelLabel: t('common.cancel'),
            onConfirm: () => removeRule(rule)
          }
        })
      }, [removeRule])

      // A rule that never bound a port has no address to copy; the menu item is
      // reachable and explains itself instead of being a silent disabled entry.
      const explainCopyUnavailable = useCallback(() => {
        showToast(t('forwards.copyUnavailable'), 'warn')
      }, [showToast])

      const updateAutoStart = useCallback((rule, next) => {
        void runAction('update', rule, { patch: { autoStart: Boolean(next) } })
      }, [runAction])

      const copyRuleAddress = useCallback(async (rule) => {
        const address = forwardAccessAddress(rule)
        if (!address) return
        // The pane owns the one visible/announced result, so `silent` keeps the
        // copy primitive from firing a second, generic failure notice.
        const ok = await copyText(address, { silent: true })
        showToast(ok ? t('forwards.copied') : t('forwards.copyFailed'), ok ? 'success' : 'error')
      }, [showToast])

      const openRule = useCallback((rule) => {
        const port = forwardBoundPort(rule)
        if (rule?.direction !== 'local' || !port) return
        try {
          window.open(`http://127.0.0.1:${port}`, '_blank', 'noopener')
        } catch (failure) {
          // The browser may block the popup; opening is a convenience only.
        }
      }, [])

      const saveRule = useCallback(async (rule, draft) => {
        const patch = forwardPatchOf(draft)
        const editing = Boolean(rule?.id)
        const patchBody = editing
          ? { op: 'update', hostId, id: rule.id, patch }
          : { op: 'add', hostId, ...patch }
        const live = editing && (rule.state === 'listening' || rule.state === 'starting')
        const bounce = live && forwardRuntimeChanged(rule, patch)
        // F.4: a saved edit that rebuilds a live tunnel closes the dialog and
        // lets the response/poll carry the new state; the pane does not invent a
        // 启动中 row (the busy action is the only local evidence).
        if (bounce) setEditor(null)
        try {
          const data = await api('POST', forwardApiPath('/action'), patchBody)
          if (mountedRef.current) {
            if (!applyRows(data)) void refresh({ silent: true })
            if (data?.forward) notifyPortShift(data.forward)
          }
          // `add` deliberately never starts the rule; the row's 开始 button (or
          // the autoStart hook after a reconnect) starts it. That matches F.3.
          return { closed: bounce }
        } catch (failure) {
          if (!bounce) throw failure
          if (mountedRef.current) {
            setRowError(rule.id, errorMessage(failure))
            void refresh({ silent: true })
          }
          return { closed: true, error: errorMessage(failure) }
        }
      }, [hostId, applyRows, notifyPortShift, refresh, setRowError])

      const startEditor = (mode, rule) => setEditor({ mode, rule: rule || null })
      const closeEditor = () => setEditor(null)

      const header = h('div', { className: 'sshR-section-head' },
        h('h3', null, t('forwards.title')),
        h('span', { className: 'sshR-caption' }, t('forwards.count', { count: rows.length })),
        h('div', { className: 'sshR-row' },
          h(Btn, {
            kind: 'ghost',
            size: 'sm',
            icon: h(Icon, { name: 'rotate', size: 14 }),
            title: t('forwards.refresh'),
            'aria-label': t('forwards.refresh'),
            disabled: loading,
            onClick: () => void refresh()
          }),
          h(Btn, {
            kind: 'primary',
            size: 'sm',
            icon: h(Icon, { name: 'plus', size: 14 }),
            disabled: Boolean(editor),
            onClick: () => startEditor('add', null)
          }, t('forwards.add'))
        )
      )

      const body = !hostId
        ? null
        : loading && rows.length === 0 && !loadError
          ? h('div', { className: 'sshR-ports-loading' }, h(Spinner, { size: 14 }), h('span', { className: 'sshR-caption' }, t('common.loading')))
          : loadError
            ? h(ErrorRow, {
                message: t('forwards.loadFailed'),
                detail: loadError,
                onRetry: () => void refresh()
              })
            : rows.length === 0
              ? h(EmptyState, {
                  title: t('forwards.empty'),
                  hint: online ? undefined : t('forwards.offline'),
                  action: h(Btn, { kind: 'primary', size: 'sm', onClick: () => startEditor('add', null) }, t('forwards.emptyAction'))
                })
              : h('div', { className: 'sshR-ports-list' },
                  rows.map((row, index) => h(ForwardRule, {
                    key: row.id || `row-${index}`,
                    row,
                    busy: Boolean(busy && busy.id === row.id),
                    busyOp: busy && busy.id === row.id ? busy.op : '',
                    error: rowErrors[row.id] || '',
                    onToggle: toggleRule,
                    onRetry: retryRule,
                    onEdit: (rule) => startEditor('edit', rule),
                    onRemove: requestRemoveRule,
                    onAutoStart: updateAutoStart,
                    onCopy: copyRuleAddress,
                    onCopyUnavailable: explainCopyUnavailable,
                    onOpen: openRule,
                    onDismissError: () => setRowError(row.id, '')
                  }))
                )

      return h('div', { className: 'sshR-stack sshR-ports' },
        header,
        rows.length > 0 ? h('p', { className: 'sshR-ports-note' }, t('forwards.localOnly')) : null,
        // UI-A11Y-06: a role=status node inserted together with its text is often
        // not announced. The live region lives for the whole pane and only its
        // text changes; the visual toast stays aria-hidden to avoid a double read.
        h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' }, toast ? toast.text : ''),
        toast ? h('div', { className: 'sshR-ports-toast', 'data-tone': toast.tone, 'aria-hidden': 'true' },
          h(Icon, { name: toast.tone === 'error' ? 'alert' : (toast.tone === 'success' ? 'check' : 'info'), size: 14 }),
          h('span', { className: 'sshR-truncate' }, toast.text)
        ) : null,
        body,
        editor ? h(ForwardEditor, {
          key: editor.mode === 'edit' && editor.rule ? `edit-${editor.rule.id}` : 'add',
          hostId,
          rule: editor.rule,
          online,
          onClose: closeEditor,
          onSave: saveRule
        }) : null
      )
    }