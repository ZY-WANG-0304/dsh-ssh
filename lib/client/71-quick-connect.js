// part: 71-quick-connect -- quick connect search over devices, projects, forwards and commands
    // ── Quick connect palette (0.5.0 H) ────────────────────────────────────
    // The host shortcut registry owns keyboard dispatch, with no default binding.
    //
    // H.2 内容：设备（名称 + user@host:port + 在线点）、项目（项目名 · 设备名 +
    // 远端路径）、运行中的端口转发（-L 39400 → 5432，复制/打开）、命令（新建连接/
    // 从 SSH config 导入/刷新设备/全部重连/已知主机/设置/打开面板）。快照来自
    // 50-panel-store；转发走 GET /ssh-remote/forwards?hostId=，失败静默。
    //
    // H.3 搜索：纯客户端即时过滤（名称/地址/路径/端口/命令关键字），空输入时
    // 显示「最近 + 命令」；有输入时保留分组标题，没有设备时命令组仍在。
    //
    // H.4 键盘：↑↓ 跳过组标题、Enter 执行、Esc 关闭、Tab/Shift+Tab 在搜索框与
    // 列表之间切换；打开时自动聚焦并全选搜索框，关闭时把焦点还给打开者；执行后
    // 关闭面板；打开对话框类动作先关面板再打开（不让两个浮层抢焦点）。
    const QUICK_RECENT_KEY = 'dsh-ssh-remote.quickRecent'
    const QUICK_RECENT_LIMIT = 8
    const QUICK_GROUP_ORDER = ['recent', 'devices', 'projects', 'forwards', 'commands']
    const QUICK_COMMAND_ORDER = ['create', 'import', 'refresh', 'reconnect', 'knownHosts', 'settings', 'panel']
    const QUICK_COMMAND_KEYWORDS = {
      create: 'new create connection add device 新建 连接 添加 设备',
      import: 'import sync ssh config 导入 同步 配置',
      refresh: 'refresh reload polling devices 刷新 重载 设备',
      reconnect: 'reconnect retry all devices 全部 重连 重新连接',
      knownHosts: 'known hosts fingerprint trust 已知 主机 指纹',
      settings: 'settings preferences options 设置 偏好',
      panel: 'panel open sidebar 面板 打开 侧栏'
    }
    // C9: 转发是唯一按设备拆请求的数据，而空查询只渲染「最近 + 命令」，端口组不会
    // 出现。因此面板首开不发任何 /forwards；第一次输入查询才按设备拉，30s 内复用，
    // host 集合变化立即失效。
    const QUICK_FORWARDS_TTL_MS = 30000

    // ── pure helpers (kept declaration-form so tests can slice them) ───────
    // H.1 输入态让路：INPUT/TEXTAREA/SELECT、isContentEditable 或最近的
    // [contenteditable] 祖先。`closest` 缺失时退回 tag 判断，绝不抛错。
    function quickIsEditableTarget(target) {
      if (!target || typeof target !== 'object') return false
      const tag = String(target.tagName || target.nodeName || '').toUpperCase()
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
      if (target.isContentEditable === true) return true
      if (typeof target.closest === 'function') {
        try {
          return Boolean(target.closest('input, textarea, select, [contenteditable]'))
        } catch (error) {
          return false
        }
      }
      return false
    }

    // LRU：新 id 放最前，重复只保留一份，上限 8（H.3）。纯函数，便于测试。
    function quickRecentPush(entries, id, limit) {
      const max = Number.isInteger(limit) && limit > 0 ? limit : QUICK_RECENT_LIMIT
      const value = id == null ? '' : String(id)
      const list = Array.isArray(entries) ? entries : []
      const next = []
      if (value) next.push(value)
      for (const entry of list) {
        const text = entry == null ? '' : String(entry)
        if (!text || text === value || next.includes(text)) continue
        next.push(text)
        if (next.length >= max) break
      }
      return next.slice(0, max)
    }

    // 搜索：不区分大小写，多个关键字（空格分隔）全部命中才算命中；只搜标题、
    // 副标题和 keywords（keywords 已包含名称/地址/路径/端口/命令别名）。
    function quickMatchesQuery(item, query) {
      const needle = String(query == null ? '' : query).trim().toLowerCase()
      if (!needle) return true
      if (!item || typeof item !== 'object') return false
      const haystack = [item.title, item.subtitle, item.keywords]
        .filter((value) => value !== undefined && value !== null && value !== '')
        .map((value) => String(value).toLowerCase())
        .join(' ')
      if (!haystack) return false
      const words = needle.split(/\s+/u).filter(Boolean)
      return words.every((word) => haystack.includes(word))
    }

    // ── palette open/close store (module scope, survives the overlay slot) ─
    const quickPalette = (() => {
      const listeners = new Set()
      const state = { open: false, returnFocus: null }
      const emit = () => {
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch (error) {
            // A broken subscriber must not block the shortcut.
          }
        }
      }
      return {
        get snapshot() {
          return state
        },
        subscribe(listener) {
          if (typeof listener !== 'function') return () => {}
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        open() {
          if (state.open) return
          state.open = true
          try {
            state.returnFocus = document.activeElement || null
          } catch (error) {
            state.returnFocus = null
          }
          emit()
        },
        close() {
          if (!state.open) return
          state.open = false
          emit()
        }
      }
    })()

    function openQuickConnect() {
      quickPalette.open()
    }

    function closeQuickConnect() {
      quickPalette.close()
    }

    // ── recent list persistence (localStorage, best effort) ────────────────
    function quickReadRecent() {
      try {
        const storage = typeof window !== 'undefined' ? window.localStorage : null
        if (!storage) return []
        const raw = storage.getItem(QUICK_RECENT_KEY)
        if (!raw) return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed
          .filter((id) => typeof id === 'string' && Boolean(id))
          .slice(0, QUICK_RECENT_LIMIT)
      } catch (error) {
        return []
      }
    }

    function quickWriteRecent(list) {
      try {
        const storage = typeof window !== 'undefined' ? window.localStorage : null
        if (!storage) return false
        storage.setItem(QUICK_RECENT_KEY, JSON.stringify(Array.isArray(list) ? list.slice(0, QUICK_RECENT_LIMIT) : []))
        return true
      } catch (error) {
        return false
      }
    }

    function quickRemember(id) {
      const next = quickRecentPush(quickReadRecent(), id, QUICK_RECENT_LIMIT)
      quickWriteRecent(next)
      return next
    }

    // ── panel store / snapshot access (50 is earlier, but stay defensive) ──
    function quickPanelStore() {
      try {
        if (typeof panelStore === 'undefined' || !panelStore) return null
        return panelStore
      } catch (error) {
        return null
      }
    }

    function quickCurrentSnapshot() {
      const store = quickPanelStore()
      if (!store || typeof store.getSnapshot !== 'function') return null
      try {
        return store.getSnapshot()
      } catch (error) {
        return null
      }
    }

    function quickSnapshotData(snapshot) {
      const data = snapshot && snapshot.data
      if (!data || typeof data !== 'object') return { hosts: [], workspaces: [], settings: null }
      return {
        hosts: Array.isArray(data.hosts) ? data.hosts : [],
        workspaces: Array.isArray(data.workspaces) ? data.workspaces : [],
        settings: data.settings || null
      }
    }

    function quickHostNameOf(host) {
      if (!host) return ''
      return String(host.name || host.host || host.id || '')
    }

    function quickTargetLabel(host) {
      if (!host) return ''
      if (typeof targetLabelFor === 'function') {
        try {
          return targetLabelFor(host)
        } catch (error) {
          // fall through to the local formatter
        }
      }
      if (host.kind === 'wsl') return ['WSL', host.distro, host.user].filter(Boolean).join(' · ')
      if (host.kind === 'docker') return `Docker · ${host.container || 'container'}`
      const user = String(host.username || '')
      const address = String(host.host || '')
      const port = Number(host.port) || 22
      return `${user ? `${user}@` : ''}${address}:${port}`
    }

    function quickPresenceOf(host, workspaces) {
      if (typeof panelPresence === 'function') {
        try {
          const presence = panelPresence(host, workspaces)
          if (presence && typeof presence === 'object') return presence
        } catch (error) {
          // fall through
        }
      }
      return { tone: 'idle', label: '', online: false }
    }

    // ── forwards data (best effort, silent failures per H.2) ───────────────
    function quickForwardBoundPort(row) {
      if (typeof forwardBoundPort === 'function') {
        try {
          const port = forwardBoundPort(row)
          if (Number.isFinite(port) && port > 0) return port
        } catch (error) {
          // fall through
        }
      }
      const port = Number(row && row.boundPort)
      return Number.isFinite(port) && port > 0 ? port : 0
    }

    function quickForwardLocalPort(row) {
      const port = Number(row && row.localPort)
      return Number.isFinite(port) && port > 0 ? port : 0
    }

    function quickForwardRemotePort(row) {
      const port = Number(row && row.remotePort)
      return Number.isFinite(port) && port > 0 ? port : 0
    }

    function quickForwardAddress(row) {
      if (!row) return ''
      const port = quickForwardBoundPort(row)
        || (row.direction === 'remote' ? quickForwardRemotePort(row) : quickForwardLocalPort(row))
      return port > 0 ? `127.0.0.1:${port}` : ''
    }

    function quickForwardTitle(row) {
      if (!row) return ''
      if (row.direction === 'remote') {
        const listen = quickForwardBoundPort(row) || quickForwardRemotePort(row)
        const local = quickForwardLocalPort(row)
        return `-R ${listen || '?'} → ${local || '?'}`
      }
      const local = quickForwardBoundPort(row) || quickForwardLocalPort(row)
      return `-L ${local || '?'} → ${quickForwardRemotePort(row) || '?'}`
    }

    function quickForwardCanOpen(row) {
      return Boolean(row && row.direction !== 'remote' && quickForwardBoundPort(row) > 0)
    }

    // C9: a host set is identified by its ids; any add/remove/rename of ids makes
    // the cached forward rows stale.
    function quickForwardsHostKey(hosts) {
      const ids = []
      for (const host of Array.isArray(hosts) ? hosts : []) {
        if (host && host.id) ids.push(String(host.id))
      }
      return ids.sort().join('|')
    }

    // C9: 空查询不会渲染端口组，所以"用到转发"= 用户已经开始搜索。无设备时永远
    // 不需要（面板里也没有可查的转发）。
    function quickForwardsNeeded(query, hostCount) {
      if (!(Number(hostCount) > 0)) return false
      return String(query == null ? '' : query).trim().length > 0
    }

    // C9: TTL 判据独立成纯函数，行为测试不需要假时钟也能覆盖新鲜/过期/换设备。
    function quickForwardsCacheHit(cache, hostKey, now, ttl) {
      if (!cache || !cache.key || cache.key !== hostKey) return false
      const age = Number(now) - Number(cache.at)
      const maxAge = Number.isFinite(Number(ttl)) ? Number(ttl) : QUICK_FORWARDS_TTL_MS
      return Number.isFinite(age) && age >= 0 && age < maxAge
    }

    // 模块级缓存：面板反复打开/关闭、查询反复变化都复用同一份结果，只有 host 集合
    // 变化、TTL 过期才重新按设备取。进行中的同一批请求也共享，不重复发。
    let quickForwardsCache = { key: '', at: 0, rows: [], pending: null }

    function quickLoadForwards(hosts) {
      const list = Array.isArray(hosts) ? hosts.filter((host) => host && host.id) : []
      if (!list.length || typeof api !== 'function') return Promise.resolve([])
      const key = quickForwardsHostKey(list)
      if (quickForwardsCache.key === key && quickForwardsCache.pending) return quickForwardsCache.pending
      if (quickForwardsCacheHit(quickForwardsCache, key, Date.now(), QUICK_FORWARDS_TTL_MS)) {
        return Promise.resolve(quickForwardsCache.rows)
      }
      const pending = Promise.all(list.map((host) => api('GET', `/ssh-remote/forwards?hostId=${encodeURIComponent(host.id)}`)
        .then((data) => {
          const rows = Array.isArray(data && data.forwards) ? data.forwards : []
          return rows
            .filter((row) => row && String(row.state || '') === 'listening')
            .map((row) => Object.assign({}, row, { quickHostName: quickHostNameOf(host) }))
        })
        .catch(() => [])))
        .then((groups) => groups.reduce((all, rows) => all.concat(rows), []))
        .then((rows) => {
          quickForwardsCache = { key, at: Date.now(), rows, pending: null }
          return rows
        })
        .catch(() => {
          quickForwardsCache = { key, at: Date.now(), rows: [], pending: null }
          return []
        })
      quickForwardsCache = { key, at: Date.now(), rows: quickForwardsCache.rows, pending }
      return pending
    }

    // ── small action helpers ───────────────────────────────────────────────
    function quickWarn(error) {
      try {
        console.warn('[dsh-ssh-remote] quick connect action failed', error && error.message ? error.message : error)
      } catch (warnError) {
        // console can be missing in exotic hosts; actions must not crash on it.
      }
    }

    function quickToast(key, vars) {
      const text = typeof t === 'function' ? t(key, vars) : key
      try {
        if (typeof sshDialogToast === 'function') {
          sshDialogToast(text)
          return
        }
      } catch (error) {
        // fall through to the console lane
      }
      try {
        console.info(`[dsh-ssh-remote] ${text}`)
      } catch (error) {
        // ignore
      }
    }

    function quickOpenDevice(deviceId) {
      if (typeof openPanel === 'function') {
        openPanel({ deviceId })
        return
      }
      quickWarn(new Error('openPanel is unavailable'))
    }

    function quickOpenProject(workspace) {
      if (!workspace) return
      const store = quickPanelStore()
      if (store && typeof store.openFiles === 'function') {
        try {
          const result = store.openFiles(workspace)
          if (result && typeof result.catch === 'function') result.catch(quickWarn)
          closeQuickConnect()
          return
        } catch (error) {
          quickWarn(error)
          return
        }
      }
      quickWarn(new Error('openFiles is unavailable'))
    }

    function quickCopyForward(row) {
      const address = quickForwardAddress(row)
      if (!address || typeof copyText !== 'function') {
        quickWarn(new Error('forward address is unavailable'))
        return
      }
      Promise.resolve(copyText(address))
        .then((copied) => quickToast(copied ? 'quick.addressCopied' : 'quick.copyFailed', { address }))
        .catch(() => quickToast('quick.copyFailed', { address }))
    }

    function quickOpenForward(row) {
      const address = quickForwardAddress(row)
      if (!address) return
      try {
        window.open(`http://${address}`, '_blank', 'noopener,noreferrer')
      } catch (error) {
        quickWarn(error)
      }
    }

    function quickOpenCreate() {
      if (typeof openCreateHostDialog === 'function') {
        openCreateHostDialog()
        return
      }
      if (typeof requestRemoteDialog === 'function') {
        requestRemoteDialog(typeof openPanel === 'function' ? (options) => openPanel(options) : null)
        return
      }
      if (typeof openPanel === 'function') {
        openPanel()
        return
      }
      quickWarn(new Error('create dialog opener is unavailable'))
    }

    // DSH's settings shell owns the open action. 90-apply owns the real opener
    // (B.4 #8: the `sidebar.settings` store handle, then the account menu) and
    // registers it here, so the palette and the panel footer share one path
    // instead of each guessing at the DOM. The old
    // `[data-slot="settings.trigger"]` probe never matched: that seat has no
    // occupant because `settings.launcher` is taken by the account menu, and
    // its button is only the suppressed fallback.
    let settingsSurfaceProvider = null

    // The settings two-step defers one lookup to the next frame. A bare timer
    // would outlive the palette and fire against a dead tree (AGENTS §11), so
    // track the handle and clear whatever is still armed on uninstall.
    const quickSettingsTimers = new Set()
    function quickSettingsDefer(callback, delay) {
      const timer = setTimeout(() => {
        quickSettingsTimers.delete(timer)
        callback()
      }, delay)
      quickSettingsTimers.add(timer)
      return timer
    }
    function disposeQuickSettingsTimers() {
      for (const timer of quickSettingsTimers) clearTimeout(timer)
      quickSettingsTimers.clear()
    }

    // Provider contract: called per invocation, returns a zero-arg opener or
    // null. Per-click so a settings plugin reload cannot leave a stale handle.
    function registerSettingsSurfaceProvider(provider) {
      settingsSurfaceProvider = typeof provider === 'function' ? provider : null
      const registered = provider
      return () => {
        if (settingsSurfaceProvider === registered) settingsSurfaceProvider = null
      }
    }

    function quickSettingsAvailable() {
      if (typeof settingsSurfaceProvider === 'function') {
        try {
          if (settingsSurfaceProvider()) return true
        } catch (error) {
          quickWarn(error)
        }
      }
      return false
    }

    function quickOpenSettings() {
      if (typeof settingsSurfaceProvider === 'function') {
        try {
          const opener = settingsSurfaceProvider()
          if (typeof opener === 'function') {
            opener()
            return
          }
        } catch (error) {
          quickWarn(error)
        }
      }
      quickWarn(new Error('settings surface is unavailable'))
    }

    async function quickReconnectAll() {
      const hosts = quickSnapshotData(quickCurrentSnapshot()).hosts.filter((host) => host && host.id)
      if (!hosts.length || typeof api !== 'function') return
      const results = await Promise.all(hosts.map((host) => api('POST', '/ssh-remote/hosts/action', { id: host.id, op: 'reconnect' })
        .then(() => ({ ok: true, host }))
        .catch((error) => ({ ok: false, host, error }))))
      const failed = results.filter((result) => !result.ok)
      const store = quickPanelStore()
      if (store && typeof store.refresh === 'function') {
        try {
          void Promise.resolve(store.refresh({ force: true })).catch(quickWarn)
        } catch (error) {
          quickWarn(error)
        }
      }
      if (failed.length) {
        quickToast('quick.reconnectFailed', { count: failed.length })
      } else {
        quickToast('quick.reconnectStarted', { count: results.length })
      }
    }

    function quickRunCommand(id) {
      switch (id) {
        case 'create':
          quickOpenCreate()
          return
        case 'import':
          if (typeof openImportDialog === 'function') {
            Promise.resolve(openImportDialog({ mode: 'add' })).catch(quickWarn)
            return
          }
          quickWarn(new Error('openImportDialog is unavailable'))
          return
        case 'refresh': {
          const store = quickPanelStore()
          if (store && typeof store.refresh === 'function') {
            void Promise.resolve(store.refresh({ force: true })).catch(quickWarn)
            return
          }
          quickWarn(new Error('panelStore.refresh is unavailable'))
          return
        }
        case 'reconnect':
          void quickReconnectAll().catch(quickWarn)
          return
        case 'knownHosts':
          if (typeof openKnownHostsDialog === 'function') {
            Promise.resolve(openKnownHostsDialog()).catch(quickWarn)
            return
          }
          quickWarn(new Error('openKnownHostsDialog is unavailable'))
          return
        case 'settings':
          quickOpenSettings()
          return
        case 'panel':
          if (typeof openPanel === 'function') {
            openPanel()
            return
          }
          quickWarn(new Error('openPanel is unavailable'))
          return
        default:
          quickWarn(new Error(`unknown quick command: ${id}`))
      }
    }

    function quickCommandAvailable(id, hostCount) {
      switch (id) {
        case 'create':
          return typeof openCreateHostDialog === 'function'
            || typeof requestRemoteDialog === 'function'
            || typeof openPanel === 'function'
        case 'import':
          return typeof openImportDialog === 'function'
        case 'refresh': {
          const store = quickPanelStore()
          return Boolean(store && typeof store.refresh === 'function')
        }
        case 'reconnect':
          return hostCount > 0 && typeof api === 'function'
        case 'knownHosts':
          return typeof openKnownHostsDialog === 'function'
        case 'settings':
          return quickSettingsAvailable()
        case 'panel':
          return typeof openPanel === 'function'
        default:
          return false
      }
    }

    // ── item builders (pure-ish; labels resolved at render time) ───────────
    // C9: 快照每 5s 换一个新对象，但内容常常没变。索引只在「内容签名」变化时重建，
    // 这样面板挂着轮询时不会每 5s 重建全部 item（及其 run 回调）。
    function quickSignatureOf(values) {
      return values
        .map((value) => quickSignatureValue(value))
        .join('\u0001')
    }

    function quickHostSignature(host) {
      const item = host || {}
      return quickSignatureOf([
        item.id, item.name, item.host, item.username, item.port, item.kind, item.distro,
        item.user, item.container, item.connState, item.connError, item.serviceState,
        item.updating ? 1 : 0, item.disconnectedAt
      ])
    }

    function quickWorkspaceSignature(workspace) {
      const item = workspace || {}
      return quickSignatureOf([
        item.id, item.name, item.remotePath, item.hostId, item.hostName,
        item.nativeWorkspaceId, item.status, item.dshVersion
      ])
    }
    function quickDeviceItems(hosts, workspaces) {
      const rows = []
      for (const host of hosts) {
        if (!host || !host.id) continue
        const address = quickTargetLabel(host)
        const presence = quickPresenceOf(host, workspaces)
        rows.push({
          id: `device:${host.id}`,
          group: 'devices',
          title: quickHostNameOf(host),
          subtitle: address,
          keywords: [
            host.name, host.host, host.username, host.port, host.distro, host.user, host.container, address
          ].filter(Boolean).join(' '),
          presence,
          disabled: false,
          canOpen: false,
          run: () => quickOpenDevice(host.id)
        })
      }
      return rows
    }

    function quickProjectItems(workspaces, hosts) {
      const hostNames = new Map()
      for (const host of hosts) {
        if (host && host.id) hostNames.set(host.id, quickHostNameOf(host))
      }
      const rows = []
      for (const workspace of workspaces) {
        if (!workspace || !workspace.id) continue
        const hostName = String(workspace.hostName || hostNames.get(workspace.hostId) || '')
        const name = String(workspace.name || workspace.remotePath || workspace.id)
        rows.push({
          id: `project:${workspace.id}`,
          group: 'projects',
          title: hostName ? `${name} · ${hostName}` : name,
          subtitle: String(workspace.remotePath || ''),
          keywords: [workspace.name, workspace.remotePath, workspace.hostName, hostName, workspace.dshVersion].filter(Boolean).join(' '),
          presence: null,
          disabled: false,
          canOpen: false,
          run: () => quickOpenProject(workspace)
        })
      }
      return rows
    }

    function quickForwardItems(forwardRows) {
      const rows = []
      for (const row of forwardRows) {
        if (!row) continue
        const hostName = String(row.quickHostName || '')
        const address = quickForwardAddress(row)
        rows.push({
          id: `forward:${row.hostId || ''}:${row.id || `${row.localPort}-${row.remotePort}`}`,
          group: 'forwards',
          title: `${t('quick.copyAddress')} ${quickForwardTitle(row)}`,
          subtitle: [hostName, address].filter(Boolean).join(' · '),
          keywords: [
            hostName,
            row.direction === 'remote' ? '-R' : '-L',
            row.localPort,
            row.boundPort,
            row.remotePort,
            row.remoteHost,
            address
          ].filter(Boolean).join(' '),
          presence: null,
          disabled: false,
          canOpen: false,
          run: () => quickCopyForward(row)
        })
        if (quickForwardCanOpen(row)) {
          rows.push({
            id: `forward-open:${row.hostId || ''}:${row.id || `${row.localPort}-${row.remotePort}`}`,
            group: 'forwards',
            title: `${t('quick.openAddress')} ${quickForwardTitle(row)}`,
            subtitle: [hostName, address].filter(Boolean).join(' · '),
            keywords: [hostName, address, row.localPort, row.remotePort].filter(Boolean).join(' '),
            presence: null,
            disabled: false,
            canOpen: false,
            run: () => quickOpenForward(row)
          })
        }
      }
      return rows
    }

    function quickCommandItems(ready, hostCount) {
      const rows = []
      for (const id of QUICK_COMMAND_ORDER) {
        const available = quickCommandAvailable(id, hostCount)
        rows.push({
          id: `command:${id}`,
          group: 'commands',
          title: t(`quick.command.${id}`),
          subtitle: '',
          keywords: QUICK_COMMAND_KEYWORDS[id] || '',
          presence: null,
          disabled: !ready || !available,
          canOpen: false,
          run: () => quickRunCommand(id)
        })
      }
      return rows
    }

    // ── overlay component ──────────────────────────────────────────────────
    function QuickConnectOverlay() {
      const [open, setOpen] = useState(quickPalette.snapshot.open)
      useEffect(() => quickPalette.subscribe(() => setOpen(quickPalette.snapshot.open)), [])
      if (!open) return null
      return h(QuickConnectPanel)
    }

    function QuickConnectPanel() {
      const panelRef = useRef(null)
      const listRef = useRef(null)
      const [snapshot, setSnapshot] = useState(quickCurrentSnapshot)
      const [query, setQuery] = useState('')
      const [activeId, setActiveId] = useState('')
      const [forwardRows, setForwardRows] = useState(quickInitialForwardRows)
      const [recentIds, setRecentIds] = useState(quickReadRecent)
      const [retrying, setRetrying] = useState(false)
      // C9: the memoized inventory must read the current snapshot data while its
      // dependencies only change when the *content* changes.
      const dataRef = useRef({ hosts: [], workspaces: [] })

      const data = quickSnapshotData(snapshot)
      const hosts = data.hosts
      const workspaces = data.workspaces
      const ready = Boolean(snapshot && snapshot.data)
      const failed = !ready && snapshot && snapshot.status === 'error'
      const showRetry = failed || retrying
      // Content signatures: a new snapshot object with the same hosts/workspaces
      // keeps the same key, so the palette does not rebuild its index every 5 s.
      const hostKey = hosts.map(quickHostSignature).join('|')
      const workspaceKey = workspaces.map(quickWorkspaceSignature).join('|')
      // C9 lazy load: an empty query renders recents + commands only, so the
      // forwards group is not needed until the user actually searches.
      const needsForwards = quickForwardsNeeded(query, hosts.length)
      dataRef.current = { hosts, workspaces }

      // Snapshot changes (e.g. the panel poller is mounted in the background)
      // must refresh the palette list without stealing focus.
      useEffect(() => {
        const store = quickPanelStore()
        if (!store || typeof store.subscribe !== 'function') return undefined
        return store.subscribe(() => {
          try {
            setSnapshot(store.getSnapshot())
          } catch (error) {
            setSnapshot(null)
          }
        })
      }, [])

      // First open on a cold store: the store publishes success or failure.
      useEffect(() => {
        if (ready || failed || retrying) return
        const store = quickPanelStore()
        if (store && typeof store.refresh === 'function') {
          try {
            void Promise.resolve(store.refresh({ force: true })).catch(() => {})
          } catch (error) {
            // silent by design
          }
        }
      }, [ready, failed, retrying])

      // C9 lazy load: no /forwards request on open. The first non-empty query
      // needs the ports group; from then on the module cache (30 s, keyed by the
      // host set) answers reopens and re-queries without another round trip.
      // One GET per host, every failure collapses to an empty group.
      useEffect(() => {
        let cancelled = false
        if (!needsForwards) return () => { cancelled = true }
        quickLoadForwards(hosts)
          .then((rows) => {
            if (!cancelled) setForwardRows(rows)
          })
          .catch(() => {
            if (!cancelled) setForwardRows([])
          })
        return () => { cancelled = true }
      }, [needsForwards, hostKey])

      // Autofocus + select the search box on open (H.4.3). The Input primitive
      // does not expose a ref, so query the single input from the panel root.
      useEffect(() => {
        const input = panelRef.current && panelRef.current.querySelector('input')
        if (!input) return
        try {
          input.focus({ preventScroll: true })
          if (typeof input.select === 'function') input.select()
        } catch (error) {
          // focus is best effort
        }
      }, [])

      // Restore focus to the opener when the palette unmounts (close or execute).
      useEffect(() => () => {
        const target = quickPalette.snapshot.returnFocus
        quickPalette.snapshot.returnFocus = null
        if (!target || typeof target.focus !== 'function' || target.isConnected === false) return
        window.setTimeout(() => {
          try {
            target.focus({ preventScroll: true })
          } catch (error) {
            // the opener may have unmounted meanwhile
          }
        }, 0)
      }, [])

      // Modal surface: the page behind the palette must not scroll, and Tab from
      // outside (e.g. focus left on the body by the shell) enters the search box.
      // The palette's own Tab handling cycles search ⇄ list while focus is inside.
      useEffect(() => {
        sshModalScrollLock(true)
        const onKeyDown = (event) => {
          if (!event || event.key !== 'Tab') return
          if (sshDialogStack.length > 0) return
          const node = panelRef.current
          if (!node || node.contains(document.activeElement)) return
          event.preventDefault()
          const input = node.querySelector('input')
          if (input && typeof input.focus === 'function') {
            try { input.focus({ preventScroll: true }) } catch (error) { /* inert opener */ }
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          sshModalScrollLock(false)
        }
      }, [])

      // Escape works even when focus sits outside the palette (shell dialogs etc.).
      useEffect(() => {
        const onKeyDown = (event) => {
          if (!event || event.key !== 'Escape') return
          // A stacked dialog (import / known hosts / confirm) is above the
          // palette and owns Escape.
          if (sshDialogStack.length > 0) return
          event.preventDefault()
          event.stopPropagation()
          closeQuickConnect()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [])

      const inventory = useMemo(() => {
        const current = dataRef.current
        return quickDeviceItems(current.hosts, current.workspaces)
          .concat(quickProjectItems(current.workspaces, current.hosts))
          .concat(quickForwardItems(forwardRows))
          .concat(quickCommandItems(ready || failed, current.hosts.length))
        // C9: dependencies are the content signatures, not the snapshot object.
      }, [hostKey, workspaceKey, forwardRows, ready, failed])

      const groups = useMemo(() => {
        const needle = String(query || '').trim()
        if (!needle) {
          const byId = new Map(inventory.map((item) => [item.id, item]))
          const recent = recentIds.map((id) => byId.get(id)).filter(Boolean)
          const commands = inventory.filter((item) => item.group === 'commands')
          return [
            { id: 'recent', items: recent },
            { id: 'commands', items: commands }
          ].filter((group) => group.items.length > 0)
        }
        const matched = inventory.filter((item) => quickMatchesQuery(item, needle))
        return QUICK_GROUP_ORDER
          .filter((id) => id !== 'recent')
          .map((id) => ({ id, items: matched.filter((item) => item.group === id) }))
          .filter((group) => group.items.length > 0)
      }, [inventory, query, recentIds])

      const flatItems = useMemo(() => groups.reduce((all, group) => all.concat(group.items), []), [groups])
      const flatKey = flatItems.map((item) => item.id).join('\u0000')

      // Keep a valid active row: default to the first enabled row and repair the
      // selection when the result set changes (query or snapshot update).
      useEffect(() => {
        if (!flatItems.length) {
          if (activeId) setActiveId('')
          return
        }
        const current = flatItems.find((item) => item.id === activeId && !item.disabled)
        if (current) return
        const first = flatItems.find((item) => !item.disabled) || flatItems[0]
        setActiveId(first ? first.id : '')
      }, [flatKey, ready, failed])

      const activeIndex = flatItems.findIndex((item) => item.id === activeId)
      const activeItem = activeIndex >= 0 ? flatItems[activeIndex] : null

      // Scroll the active row into view without moving focus off the search box.
      useEffect(() => {
        if (activeIndex < 0) return
        const timer = window.setTimeout(() => {
          try {
            const node = document.getElementById(`sshR-quick-opt-${activeIndex}`)
            if (node && typeof node.scrollIntoView === 'function') {
              node.scrollIntoView({ block: 'nearest' })
            }
          } catch (error) {
            // scrolling is cosmetic
          }
        }, 0)
        return () => window.clearTimeout(timer)
      }, [activeIndex, flatKey])

      const execute = (item) => {
        if (!item || item.disabled) return
        const nextRecent = quickRemember(item.id)
        setRecentIds(nextRecent)
        closeQuickConnect()
        // Let the overlay unmount first: dialogs opened from here must not
        // compete with the palette for focus (H.4.5).
        window.setTimeout(() => {
          try {
            if (typeof item.run === 'function') item.run()
          } catch (error) {
            quickWarn(error)
          }
        }, 0)
      }

      const focusSearch = () => {
        const input = panelRef.current && panelRef.current.querySelector('input')
        if (input && typeof input.focus === 'function') {
          try {
            input.focus({ preventScroll: true })
          } catch (error) {
            // ignore
          }
        }
      }

      const focusList = () => {
        const node = listRef.current
        if (node && typeof node.focus === 'function') {
          try {
            node.focus({ preventScroll: true })
          } catch (error) {
            // ignore
          }
        }
      }

      const moveActive = (delta) => {
        if (!flatItems.length) return
        const enabled = flatItems.filter((item) => !item.disabled)
        if (!enabled.length) return
        const index = enabled.findIndex((item) => item.id === activeId)
        const base = index < 0 ? (delta > 0 ? -1 : 0) : index
        const next = enabled[(base + delta + enabled.length) % enabled.length]
        if (next) setActiveId(next.id)
      }

      const retryLoad = () => {
        if (retrying) return
        const store = quickPanelStore()
        if (!store || typeof store.refresh !== 'function') {
          quickWarn(new Error('panelStore.refresh is unavailable'))
          return
        }
        setRetrying(true)
        try {
          void Promise.resolve(store.refresh({ force: true }))
            .catch(quickWarn)
            .finally(() => setRetrying(false))
        } catch (error) {
          quickWarn(error)
          setRetrying(false)
        }
      }

      const onKeyDown = (event) => {
        if (!event) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          moveActive(event.key === 'ArrowDown' ? 1 : -1)
          return
        }
        if (event.key === 'Home' || event.key === 'End') {
          const list = listRef.current
          const panel = panelRef.current
          if (event.target !== list && event.target !== panel) return
          event.preventDefault()
          const enabled = flatItems.filter((item) => !item.disabled)
          if (!enabled.length) return
          const next = event.key === 'Home' ? enabled[0] : enabled[enabled.length - 1]
          if (next) setActiveId(next.id)
          return
        }
        if (event.key === 'Tab') {
          event.preventDefault()
          const input = panelRef.current && panelRef.current.querySelector('input')
          const inSearch = input && (event.target === input || document.activeElement === input)
          if (inSearch) focusList()
          else focusSearch()
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          if (activeItem) execute(activeItem)
          return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          closeQuickConnect()
        }
      }

      const renderRow = (item, index) => {
        const side = []
        if (item.presence) {
          side.push(h(StateDot, { key: 'dot', tone: item.presence.tone, size: 8 }))
          if (item.presence.label) {
            side.push(h('span', { key: 'label', className: 'sshR-quick-item-side-text' }, String(item.presence.label)))
          }
        }
        return h('button', {
          id: `sshR-quick-opt-${index}`,
          key: item.id,
          type: 'button',
          role: 'option',
          className: 'sshR-quick-item',
          'aria-selected': item.id === activeId ? 'true' : 'false',
          'aria-disabled': item.disabled ? 'true' : undefined,
          'data-active': item.id === activeId ? 'true' : 'false',
          'data-disabled': item.disabled ? 'true' : 'false',
          tabIndex: -1,
          title: item.disabled ? t('quick.unavailable') : (item.group === 'projects' ? t('quick.openFiles') : (item.subtitle || undefined)),
          'aria-label': item.group === 'projects' ? `${item.title}, ${t('quick.openFiles')}` : undefined,
          onMouseEnter: () => {
            if (!item.disabled) setActiveId(item.id)
          },
          onClick: () => {
            if (item.disabled) return
            setActiveId(item.id)
            execute(item)
          }
        },
        h('span', { className: 'sshR-quick-item-main' },
          h('span', { className: 'sshR-quick-item-title' }, String(item.title || '')),
          item.subtitle ? h('span', { className: 'sshR-quick-item-sub' }, String(item.subtitle)) : null
        ),
        side.length ? h('span', { className: 'sshR-quick-item-side' }, side) : null
        )
      }

      let cursor = 0
      const groupNodes = groups.map((group) => {
        const rows = group.items.map((item) => renderRow(item, cursor++))
        return h('div', {
          key: group.id,
          className: 'sshR-quick-group',
          role: 'group',
          'aria-label': t(`quick.group.${group.id}`)
        },
        h('div', { className: 'sshR-quick-group-head' }, t(`quick.group.${group.id}`)),
        rows
        )
      })

      const emptyNode = (ready || failed) && flatItems.length === 0
        ? h(EmptyState, {
          icon: h(Icon, { name: 'search', size: 18 }),
          title: String(query || '').trim() ? t('quick.noMatch') : t('quick.empty.title'),
          hint: String(query || '').trim() ? t('quick.noMatchHint') : t('quick.empty.hint'),
          action: String(query || '').trim()
            ? h(Btn, { kind: 'outline', size: 'sm', onClick: () => { setQuery(''); focusSearch() } }, t('quick.clearSearch'))
            : null
        })
        : null

      return h('div', {
        className: 'sshR-quick-overlay',
        onMouseDown: (event) => {
          if (event && event.target === event.currentTarget) closeQuickConnect()
        },
        onKeyDown
      },
      h('div', {
        ref: panelRef,
        className: 'sshR-quick',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('quick.title')
      },
      h('div', { className: 'sshR-quick-head' },
        h(Icon, { name: 'search', size: 14 }),
        h('span', { className: 'sshR-quick-searchwrap' },
          h(Input, {
            className: 'sshR-quick-search',
            value: query,
            onChange: setQuery,
            placeholder: t('quick.searchPlaceholder'),
            'aria-label': t('quick.searchPlaceholder'),
            autoFocus: true,
            onKeyDown: undefined
          })
        )
      ),
      !ready && !failed && !retrying ? h('div', { className: 'sshR-quick-loading', role: 'status' }, h(Spinner, { size: 12 }), h('span', null, t('quick.loading'))) : null,
      showRetry ? h('div', { className: 'sshR-quick-loading' },
        h('span', { role: 'status' }, retrying ? t('quick.retrying') : t('quick.loadFailed')),
        h(Btn, {
          kind: 'outline',
          size: 'sm',
          loading: retrying,
          disabled: retrying,
          onClick: retryLoad
        }, t(retrying ? 'quick.retrying' : 'quick.retry'))
      ) : null,
      h('div', {
        ref: listRef,
        className: 'sshR-quick-body',
        role: 'listbox',
        'aria-label': t('quick.listLabel'),
        'aria-activedescendant': activeIndex >= 0 ? `sshR-quick-opt-${activeIndex}` : undefined,
        'aria-busy': !ready && !failed ? 'true' : undefined,
        tabIndex: -1
      },
      groupNodes,
      emptyNode
      ),
      h('div', { className: 'sshR-quick-foot' },
        h('span', { className: 'sshR-quick-hint' }, t('quick.hint'))
      )
      )
      )
    }

    // ── W4B F-01: stable content-signature serialization ───────────────────
    // The signature used `String(value)`, so every object collapsed to
    // "[object Object]": a workspace going running → stopped kept the same
    // workspaceKey, the memoized inventory never rebuilt, and the palette's
    // presence label stayed on the old value until it was reopened. Serialize
    // objects with sorted keys instead, so the signature tracks what the rows
    // actually render. Plain API payloads are expected; the cycle guard only
    // keeps a hostile snapshot from hanging the palette.
    function quickSignatureValue(value, stack) {
      if (value === undefined || value === null) return ''
      if (typeof value === 'string') return JSON.stringify(value)
      if (typeof value !== 'object') return String(value)
      const seen = Array.isArray(stack) ? stack : []
      if (seen.includes(value)) return '[circular]'
      seen.push(value)
      let text
      if (Array.isArray(value)) {
        text = '[' + value.map((entry) => quickSignatureValue(entry, seen)).join(',') + ']'
      } else {
        const pairs = Object.keys(value).sort()
          .map((key) => JSON.stringify(key) + ':' + quickSignatureValue(value[key], seen))
        text = '{' + pairs.join(',') + '}'
      }
      seen.pop()
      return text
    }

    // ── W4B F-02: the Recent group remembers port entries ──────────────────
    // C9 skips /forwards on an empty query, so a fresh palette mount starts
    // with `forwardRows = []` and a `forward:` id in the recent list maps to
    // nothing. Seed that state from the module's last successful rows (same
    // host set, still inside the 30 s TTL): close → reopen needs no request and
    // a recently used port stays visible. Cold starts and expired rows are not
    // invented; search still reaches the live ports.
    function quickCachedForwards(hosts) {
      const list = Array.isArray(hosts) ? hosts.filter((host) => host && host.id) : []
      const key = quickForwardsHostKey(list)
      if (!key) return []
      const cache = quickForwardsCache
      if (!cache || cache.pending || cache.key !== key) return []
      if (!Array.isArray(cache.rows) || !cache.rows.length) return []
      return quickForwardsCacheHit(cache, key, Date.now(), QUICK_FORWARDS_TTL_MS) ? cache.rows : []
    }

    function quickInitialForwardRows() {
      return quickCachedForwards(quickSnapshotData(quickCurrentSnapshot()).hosts)
    }

    // ── global shortcut installer ──────────────────────────────────────────
    function installQuickConnectShortcut(ctx) {
      try {
        const shortcuts = ctx?.get?.('shortcuts')
        if (!shortcuts || typeof shortcuts.register !== 'function') return () => {}
        return shortcuts.register({
          id: 'sshRemote.quickConnect',
          label: () => t('quick.title'),
          aliases: [],
          defaults: {},
          regions: ['page'],
          modals: [],
          resolve: (context) => {
            if (!context || context.region !== 'page' || context.modal != null || quickIsEditableTarget(context.target)) return { status: 'pass' }
            return { status: 'handled', run: openQuickConnect }
          }
        })
      } catch (error) {
        return () => {}
      }
    }

    // ── i18n (zh + en pairs; quick.* namespace) ────────────────────────────
    Object.assign(DICT.zh, {
      'quick.title': '快速连接',
      'quick.searchPlaceholder': '搜索设备、工作区、端口或命令…',
      'quick.listLabel': '快速连接结果',
      'quick.loading': '正在读取设备…',
      'quick.loadFailed': '无法读取设备，请重试。',
      'quick.retry': '重试',
      'quick.retrying': '正在重试…',
      'quick.openFiles': '打开远程文件',
      'quick.noMatch': '没有匹配项',
      'quick.noMatchHint': '换个关键字，或清空搜索。',
      'quick.clearSearch': '清除搜索',
      'quick.empty.title': '还没有可用的快捷项',
      'quick.empty.hint': '先添加设备，或打开 SSH 远程面板。',
      'quick.group.recent': '最近',
      'quick.group.devices': '设备',
      'quick.group.projects': '工作区',
      'quick.group.forwards': '端口',
      'quick.group.commands': '命令',
      'quick.command.create': '新建连接',
      'quick.command.import': '从 SSH config 导入',
      'quick.command.refresh': '刷新设备',
      'quick.command.reconnect': '全部重连',
      'quick.command.knownHosts': '已知主机',
      'quick.command.settings': '设置',
      'quick.command.panel': '打开面板',
      'quick.hint': '↑↓ 选择 · Enter 打开 · Esc 关闭',
      'quick.unavailable': '暂时不可用',
      'quick.copyAddress': '复制地址',
      'quick.openAddress': '打开地址',
      'quick.addressCopied': '已复制 {address}',
      'quick.copyFailed': '复制地址失败：{address}',
      'quick.reconnectStarted': '已开始重连 {count} 台设备',
      'quick.reconnectFailed': '{count} 台设备重连失败'
    })
    Object.assign(DICT.en, {
      'quick.title': 'Quick connect',
      'quick.searchPlaceholder': 'Search devices, workspaces, ports or commands…',
      'quick.listLabel': 'Quick connect results',
      'quick.loading': 'Reading devices…',
      'quick.loadFailed': 'Could not read devices. Please retry.',
      'quick.retry': 'Retry',
      'quick.retrying': 'Retrying…',
      'quick.openFiles': 'Open remote files',
      'quick.noMatch': 'No matches',
      'quick.noMatchHint': 'Try another keyword, or clear the search.',
      'quick.clearSearch': 'Clear search',
      'quick.empty.title': 'Nothing quick to open yet',
      'quick.empty.hint': 'Add a device first, or open the SSH Remote panel.',
      'quick.group.recent': 'Recent',
      'quick.group.devices': 'Devices',
      'quick.group.projects': 'Workspaces',
      'quick.group.forwards': 'Ports',
      'quick.group.commands': 'Commands',
      'quick.command.create': 'New connection',
      'quick.command.import': 'Import from SSH config',
      'quick.command.refresh': 'Refresh devices',
      'quick.command.reconnect': 'Reconnect all',
      'quick.command.knownHosts': 'Known hosts',
      'quick.command.settings': 'Settings',
      'quick.command.panel': 'Open panel',
      'quick.hint': '↑↓ Select · Enter Open · Esc Close',
      'quick.unavailable': 'Not available yet',
      'quick.copyAddress': 'Copy address',
      'quick.openAddress': 'Open address',
      'quick.addressCopied': 'Copied {address}',
      'quick.copyFailed': 'Could not copy {address}',
      'quick.reconnectStarted': 'Reconnecting devices: {count}',
      'quick.reconnectFailed': 'Devices that failed to reconnect: {count}'
    })

    // ── exports (O.2) ──────────────────────────────────────────────────────
    exports.QuickConnectOverlay = QuickConnectOverlay
    exports.openQuickConnect = openQuickConnect
    exports.closeQuickConnect = closeQuickConnect
    exports.installQuickConnectShortcut = installQuickConnectShortcut
    exports.registerSettingsSurfaceProvider = registerSettingsSurfaceProvider
    exports.disposeQuickSettingsTimers = disposeQuickSettingsTimers
