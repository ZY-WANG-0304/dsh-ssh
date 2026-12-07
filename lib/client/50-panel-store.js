// part: 50-panel-store -- panel snapshot store: polling, UI state, action wrappers
    // ── Panel snapshot store ───────────────────────────────────────────────
    // One module-level store serves every panel surface (settings page and the
    // sidebar panel). The snapshot is the `/ssh-remote/overview` payload; the UI
    // state (selection, search, sort) lives next to it so a list and a detail
    // page rendered in different shells still agree on what is selected.
    //
    // Polling is reference counted: the first listening surface starts it, the
    // last one stops it, and a hidden page suspends the timer (spec B.7/B.10).
    Object.assign(DICT.zh, {
      'panel.presence.online': '在线',
      'panel.presence.offline': '离线',
      'panel.presence.connecting': '连接中',
      'panel.presence.connected': '已连接',
      'panel.presence.deploying': '部署中',
      'panel.presence.running': '运行中',
      'panel.presence.reconnecting': '重连中',
      'panel.presence.disconnected': '已断开',
      'panel.presence.unconnected': '未连接',
      'panel.presence.unknown': '未知',
      'panel.summary': '{devices} 台设备 · {projects} 个工作区',
      'panel.summaryAttention': '{count} 个需要处理',
      'panel.summaryEmpty': '还没有设备',
      'panel.searchPlaceholder': '搜索设备名、地址或工作区',
      'panel.searchLabel': '搜索设备',
      'panel.searchClear': '清除搜索',
      'panel.noMatch': '没有匹配「{query}」的设备',
      'panel.sortLabel': '排序方式',
      'panel.sort.attention': '需要处理优先',
      'panel.sort.name': '名称',
      'panel.sort.recent': '最近在线',
      'panel.sort.projects': '工作区数',
      'panel.defaultTag': '默认',
      'panel.routesCount': '{count} 条线路',
      'panel.neverOnline': '从未在线',
      'panel.attentionTitle': '需要处理',
      'panel.attentionMore': '还有 {count} 个',
      'panel.attentionLess': '收起',
      'panel.attention.reason.connectFailed': '连接失败',
      'panel.attention.reason.serviceError': '服务异常',
      'panel.attention.reason.installing': '正在安装远端服务',
      'panel.attention.reason.connecting': '正在连接',
      'panel.attention.reason.stopped': '远端服务已停止',
      'panel.attention.reason.outdated': '远端服务版本落后',
      'panel.attention.action.retry': '重试连接',
      'panel.attention.action.logs': '查看日志',
      'panel.attention.action.update': '更新服务',
      'panel.attention.action.reconnect': '重新连接',
      'panel.attention.action.view': '查看详情',
      'panel.fields.projects': '工作区',
      'panel.fields.service': '服务',
      'panel.fields.version': '版本',
      'panel.service.running': '运行中',
      'panel.service.stopped': '已停止',
      'panel.service.error': '异常',
      'panel.service.installing': '安装中',
      'panel.service.unknown': '未知',
      'panel.version.update': '需更新 {from}→{to}',
      'panel.emptyTitle': '还没有远程设备',
      'panel.emptyHint': '可以先添加一台机器，或者从 ~/.ssh/config 导入已有配置。',
      'panel.emptyCreate': '新建连接',
      'panel.emptyImport': '从 SSH config 导入',
      'panel.knownHosts': '已知主机',
      'panel.knownHostsCount': '已知主机 ({count})',
      'panel.knownHostsUnavailable': '已知主机列表尚未就绪，稍后再试',
      'panel.settings': '设置',
      'panel.settingsUnavailable': '设置入口尚未就绪',
      'panel.refreshTitle': '刷新设备列表',
      'panel.refreshing': '正在刷新',
      'panel.loading': '正在连接本机服务…',
      'panel.loadFailed': '无法连接本机服务',
      'panel.retry': '重试',
      'panel.viewLogs': '查看日志',
      'panel.errorCode': '错误码',
      'panel.prefsTitle': '设备页偏好',
      'panel.detail.back': '返回设备列表',
      'panel.detail.notFound': '设备已不存在',
      'panel.detail.notFoundHint': '它可能已在本机被删除，返回列表刷新即可。',
      'panel.detail.openTerminal': '打开终端',
      'panel.section.health': '健康',
      'panel.section.projects': '工作区',
      'panel.section.forwards': '端口转发',
      'panel.section.service': '服务',
      'panel.section.routes': '线路',
      'panel.section.danger': '危险操作',
      'panel.section.unavailable': '{name}区块尚未就绪',
      'panel.projects.empty': '还没有工作区',
      'panel.projects.emptyHint': '在设备上打开一个目录后，它会作为工作区出现在这里。',
      'panel.projects.new': '新建工作区',
      'panel.projects.open': '打开',
      'panel.projects.terminal': '终端',
      'panel.projects.files': '文件',
      'panel.projects.more': '工作区操作',
      'panel.projects.rename': '重命名',
      'panel.projects.renameTitle': '重命名工作区',
      'panel.projects.renameLabel': '工作区名称',
      'panel.projects.pin': '置顶',
      'panel.projects.unpin': '取消置顶',
      'panel.projects.hide': '从侧栏隐藏',
      'panel.projects.reveal': '在侧栏显示',
      'panel.projects.remove': '删除本地记录',
      'panel.projects.removeTitle': '删除工作区？',
      'panel.projects.removeBody': '只删除本机记录，不删除 {device} 上的工作区文件。',
      'panel.projects.never': '未打开过',
      'panel.projects.lastOpened': '最近打开 {time}',
      'panel.danger.title': '危险操作',
      'panel.danger.description': '删除只清除本机记录与信任的主机密钥指纹，不会删除远端服务、工作区和文件；下次连接需要重新确认主机密钥指纹。',
      'panel.danger.delete': '删除设备',
      'panel.terminalUnavailable': '终端功能尚未就绪',
      'panel.filesUnavailable': '文件浏览功能尚未就绪',
      'panel.importUnavailable': '导入功能尚未就绪',
      'panel.copyDone': '已复制',
      'panel.job.running': '正在处理',
      'panel.list.label': '设备列表',
      'panel.footer.knownHosts': '已知主机',
      'panel.footer.settings': '设置',
      // Spec T: a failure names the stage it happened in and the next action.
      // Both lines are optional; older Hosts send neither.
      'error.stage.label': '阶段：{stage}',
      'error.stage.ssh.network': '网络连接',
      'error.stage.ssh.auth': '身份验证',
      'error.stage.ssh.hostkey': '主机密钥校验',
      'error.stage.remote.deploy': '部署远端服务',
      'error.stage.remote.runtime': '远端运行时',
      'error.stage.bridge.protocol': '桥接协议',
      'error.stage.bridge.disconnected': '桥接连接',
      'error.stage.workspace.anchor-missing': '工作区目录',
      'error.stage.file': '文件操作',
      'error.stage.forward': '端口转发',
      'error.action.label': '下一步：{action}',
      'error.action.retry': '重试',
      'error.action.editCredentials': '修改连接凭据',
      // 0.6.0 B-02: the jump-host failure's next step (token `edit-jump`).
      'error.action.editJump': '修改跳板设置',
      'error.action.reviewHostKey': '核对主机密钥'
    })
    Object.assign(DICT.en, {
      'panel.presence.online': 'Online',
      'panel.presence.offline': 'Offline',
      'panel.presence.connecting': 'Connecting',
      'panel.presence.connected': 'Connected',
      'panel.presence.deploying': 'Deploying',
      'panel.presence.running': 'Running',
      'panel.presence.reconnecting': 'Reconnecting',
      'panel.presence.disconnected': 'Disconnected',
      'panel.presence.unconnected': 'Not connected',
      'panel.presence.unknown': 'Unknown',
      'panel.summary': '{devices} devices · {projects} workspaces',
      'panel.summaryAttention': '{count} need attention',
      'panel.summaryEmpty': 'No devices yet',
      'panel.searchPlaceholder': 'Search devices, addresses or workspaces',
      'panel.searchLabel': 'Search devices',
      'panel.searchClear': 'Clear search',
      'panel.noMatch': 'No device matches “{query}”',
      'panel.sortLabel': 'Sort by',
      'panel.sort.attention': 'Needs attention first',
      'panel.sort.name': 'Name',
      'panel.sort.recent': 'Last online',
      'panel.sort.projects': 'Workspace count',
      'panel.defaultTag': 'Default',
      'panel.routesCount': '{count} routes',
      'panel.neverOnline': 'Never online',
      'panel.attentionTitle': 'Needs attention',
      'panel.attentionMore': '{count} more',
      'panel.attentionLess': 'Show less',
      'panel.attention.reason.connectFailed': 'Connection failed',
      'panel.attention.reason.serviceError': 'Service error',
      'panel.attention.reason.installing': 'Installing remote service',
      'panel.attention.reason.connecting': 'Connecting',
      'panel.attention.reason.stopped': 'Remote service stopped',
      'panel.attention.reason.outdated': 'Remote service is outdated',
      'panel.attention.action.retry': 'Retry connection',
      'panel.attention.action.logs': 'View logs',
      'panel.attention.action.update': 'Update service',
      'panel.attention.action.reconnect': 'Reconnect',
      'panel.attention.action.view': 'View details',
      'panel.fields.projects': 'Workspaces',
      'panel.fields.service': 'Service',
      'panel.fields.version': 'Version',
      'panel.service.running': 'Running',
      'panel.service.stopped': 'Stopped',
      'panel.service.error': 'Error',
      'panel.service.installing': 'Installing',
      'panel.service.unknown': 'Unknown',
      'panel.version.update': 'Update {from}→{to}',
      'panel.emptyTitle': 'No remote devices yet',
      'panel.emptyHint': 'Add a machine, or import existing entries from ~/.ssh/config.',
      'panel.emptyCreate': 'New connection',
      'panel.emptyImport': 'Import from SSH config',
      'panel.knownHosts': 'Known hosts',
      'panel.knownHostsCount': 'Known hosts ({count})',
      'panel.knownHostsUnavailable': 'The known hosts list is not ready yet; try again later.',
      'panel.settings': 'Settings',
      'panel.settingsUnavailable': 'The settings entry is not ready yet',
      'panel.refreshTitle': 'Refresh the device list',
      'panel.refreshing': 'Refreshing',
      'panel.loading': 'Connecting to the local plugin service…',
      'panel.loadFailed': 'Cannot reach the local plugin service',
      'panel.retry': 'Retry',
      'panel.viewLogs': 'View logs',
      'panel.errorCode': 'Error code',
      'panel.prefsTitle': 'Device page preferences',
      'panel.detail.back': 'Back to device list',
      'panel.detail.notFound': 'This device is gone',
      'panel.detail.notFoundHint': 'It may have been deleted on this machine — go back to the list and refresh.',
      'panel.detail.openTerminal': 'Open terminal',
      'panel.section.health': 'Health',
      'panel.section.projects': 'Workspaces',
      'panel.section.forwards': 'Port forwards',
      'panel.section.service': 'Service',
      'panel.section.routes': 'Routes',
      'panel.section.danger': 'Danger zone',
      'panel.section.unavailable': 'The {name} section is not ready yet',
      'panel.projects.empty': 'No workspaces yet',
      'panel.projects.emptyHint': 'Open a folder on this device and it shows up here as a workspace.',
      'panel.projects.new': 'New workspace',
      'panel.projects.open': 'Open',
      'panel.projects.terminal': 'Terminal',
      'panel.projects.files': 'Files',
      'panel.projects.more': 'Workspace actions',
      'panel.projects.rename': 'Rename',
      'panel.projects.renameTitle': 'Rename workspace',
      'panel.projects.renameLabel': 'Workspace name',
      'panel.projects.pin': 'Pin',
      'panel.projects.unpin': 'Unpin',
      'panel.projects.hide': 'Hide from sidebar',
      'panel.projects.reveal': 'Show in sidebar',
      'panel.projects.remove': 'Delete local record',
      'panel.projects.removeTitle': 'Delete workspace?',
      'panel.projects.removeBody': 'Only the local record is removed; files on {device} stay untouched.',
      'panel.projects.never': 'Never opened',
      'panel.projects.lastOpened': 'Opened {time}',
      'panel.danger.title': 'Danger zone',
      'panel.danger.description': 'Deleting removes the local record and the trusted host key fingerprint only; the remote service, workspaces and files stay untouched. The host key is confirmed again on the next connection.',
      'panel.danger.delete': 'Delete device',
      'panel.terminalUnavailable': 'The terminal is not ready yet',
      'panel.filesUnavailable': 'The file browser is not ready yet',
      'panel.importUnavailable': 'Import is not ready yet',
      'panel.copyDone': 'Copied',
      'panel.job.running': 'Working',
      'panel.list.label': 'Device list',
      'panel.footer.knownHosts': 'Known hosts',
      'panel.footer.settings': 'Settings',
      // Spec T: a failure names the stage it happened in and the next action.
      // Both lines are optional; older Hosts send neither.
      'error.stage.label': 'Stage: {stage}',
      'error.stage.ssh.network': 'network',
      'error.stage.ssh.auth': 'authentication',
      'error.stage.ssh.hostkey': 'host key check',
      'error.stage.remote.deploy': 'remote deploy',
      'error.stage.remote.runtime': 'remote runtime',
      'error.stage.bridge.protocol': 'bridge protocol',
      'error.stage.bridge.disconnected': 'bridge connection',
      'error.stage.workspace.anchor-missing': 'workspace folder',
      'error.stage.file': 'file',
      'error.stage.forward': 'port forwarding',
      'error.action.label': 'Next: {action}',
      'error.action.retry': 'retry',
      'error.action.editCredentials': 'edit credentials',
      // 0.6.0 B-02: the jump-host failure's next step (token `edit-jump`).
      'error.action.editJump': 'edit jump settings',
      'error.action.reviewHostKey': 'review the host key'
    })

    const PANEL_POLL_FALLBACK_MS = 5000
    const PANEL_REFRESH_THROTTLE_MS = 800
    // P1（0.6.0 Wave 3）：宿主按 clientId 记录可见性报告，60 s 没有新报告就按
    // TTL 清掉并停止后台轮询（lib/bridge/runtime-poll.js 的
    // VISIBILITY_CLIENT_TTL_MS）。窗口一直可见时客户端只在挂载时上报一次，
    // 60 s 后轮询就停了；所以可见期间每 30 s 重发一次同样的 payload 刷新宿主的
    // 时间戳（setVisibility 本来就会刷新 at，不需要新协议）。必须小于 TTL。
    const PANEL_VISIBILITY_HEARTBEAT_MS = 30000
    const PANEL_SORT_KEYS = ['attention', 'name', 'recent', 'projects']
    const PANEL_ATTENTION_LIMIT = 4

    // Every failure that reaches the panel becomes this plain record (spec B.7):
    // a host error code, a human message, an optional hint and a retryable flag.
    // Spec T adds a `stage` (which part of the chain failed) and an `action`
    // token; both stay optional so an older Host still renders.
    function panelErrorOf(error) {
      const source = error && typeof error === 'object' ? error : { message: String(error ?? '') }
      const message = String(source.message || '').trim() || t('common.unknownError')
      return {
        code: String(source.code || ''),
        message,
        hint: String(source.hint || ''),
        retryable: source.retryable !== false,
        stage: errorStageOf(source),
        action: errorActionOf(source)
      }
    }

    // ── spec T error evidence ───────────────────────────────────────────────
    // One stage vocabulary for every surface. The Host names a stage when it has
    // evidence and stays silent otherwise; validation here keeps a producer typo
    // from becoming a UI label. `file/<subtype>` and `forward/<subtype>` collapse
    // to one family label so a new subtype needs no copy change.
    const SSH_ERROR_STAGE_RE = /^(?:ssh\/(?:network|auth|hostkey)|remote\/(?:deploy|runtime)|bridge\/(?:protocol|disconnected)|workspace\/anchor-missing|(?:file|forward)\/[a-z][a-z0-9-]*)$/u
    const SSH_ERROR_ACTION_RE = /^[a-z][a-z0-9-]{0,39}$/u
    const SSH_ERROR_ACTION_KEYS = {
      retry: 'error.action.retry',
      'edit-credentials': 'error.action.editCredentials',
      // 0.6.0 B-02: a jump-host failure asks the user to edit the jump settings.
      'edit-jump': 'error.action.editJump',
      'review-host-key': 'error.action.reviewHostKey'
    }

    function errorStageOf(error) {
      const value = error && typeof error === 'object' ? String(error.stage || '').trim() : ''
      return SSH_ERROR_STAGE_RE.test(value) ? value : ''
    }

    function errorActionOf(error) {
      const value = error && typeof error === 'object' ? String(error.action || '').trim() : ''
      return SSH_ERROR_ACTION_RE.test(value) ? value : ''
    }

    /** Human label for a validated stage; '' when the stage is unknown. */
    function errorStageLabel(stage) {
      const text = String(stage || '')
      if (!SSH_ERROR_STAGE_RE.test(text)) return ''
      const family = text.startsWith('file/') ? 'file' : text.startsWith('forward/') ? 'forward' : ''
      const key = family ? `error.stage.${family}` : `error.stage.${text.replace(/\//gu, '.')}`
      const label = t(key)
      return label === key ? '' : t('error.stage.label', { stage: label })
    }

    /** Human label for a validated action token; '' when the token is unknown. */
    function errorActionLabel(action) {
      const text = String(action || '')
      const key = SSH_ERROR_ACTION_KEYS[text]
      if (!key) return ''
      return t(key)
    }

    /**
     * ErrorRow's second line: the stage it failed in plus the action the Host
     * suggests. Both halves are optional; an empty string renders no detail.
     */
    function errorDetailOf(source) {
      const record = source && typeof source === 'object' ? source : {}
      const stage = errorStageLabel(record.stage)
      const action = record.action === 'retry' && record.retryable === false
        ? ''
        : errorActionLabel(record.action)
      if (stage && action) return `${stage} · ${t('error.action.label', { action })}`
      return stage || (action ? t('error.action.label', { action }) : '')
    }

    // Action wrappers throw this shape so a caller can render the same error row
    // as the snapshot error state.
    function panelFailure(error) {
      const info = panelErrorOf(error)
      const wrapped = new Error(info.message)
      wrapped.code = info.code
      wrapped.hint = info.hint
      wrapped.retryable = info.retryable
      wrapped.stage = info.stage
      wrapped.action = info.action
      wrapped.panelError = info
      return wrapped
    }

    function panelDataOf(snapshot) {
      const data = snapshot && snapshot.data
      if (!data || typeof data !== 'object') return { hosts: [], workspaces: [], settings: null, generatedAt: '' }
      return data
    }
    function panelHostOf(snapshot, hostId) {
      if (!hostId) return null
      return panelDataOf(snapshot).hosts.find((host) => host.id === hostId) || null
    }
    function panelWorkspacesOf(snapshot, hostId) {
      return panelDataOf(snapshot).workspaces.filter((workspace) => workspace.hostId === hostId)
    }
    // Projects of one device, most recently opened first (spec B.6 projects
    // block); the first entry is also what the list row's terminal action uses.
    function panelProjectsOf(snapshot, hostId) {
      return panelDataOf(snapshot).workspaces
        .filter((workspace) => workspace.hostId === hostId)
        .sort((left, right) => String(right.lastOpenedAt || right.updatedAt || '')
          .localeCompare(String(left.lastOpenedAt || left.updatedAt || '')))
    }
    function panelSettingsOf(snapshot) {
      return panelDataOf(snapshot).settings || null
    }
    function panelExpectedVersion(settings) {
      // Same resolution as the frozen helper (resolvedDshVersion wins), inlined
      // so the panel does not depend on that helper staying exported.
      if (typeof effectiveDshVersion === 'function') return effectiveDshVersion(settings)
      return String(settings?.resolvedDshVersion || settings?.dshVersion || '')
    }

    // T: one stage vocabulary for every surface. Each branch names the field it
    // trusted, so the UI never invents progress from a missing value. Explicit
    // stop/disconnect and a running workspace both beat a stale connState.
    function panelPresence(host, workspaces) {
      if (!host) return { stage: 'unconnected', label: t('panel.presence.unconnected'), tone: 'idle', online: false, source: 'no-host' }
      if (host.updating) return { stage: 'deploying', label: t('panel.presence.deploying'), tone: 'progress', online: false, source: 'host.updating' }
      if (host.disconnectedAt) return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'idle', online: false, source: 'host.disconnectedAt' }
      if (host.serviceState === 'stopped') return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'idle', online: false, source: 'host.serviceState' }
      const related = (workspaces || []).filter((workspace) => workspace.hostId === host.id)
      const connState = String(host.connState || '')
      if (connState === 'reconnecting') return { stage: 'reconnecting', label: t('panel.presence.reconnecting'), tone: 'progress', online: false, source: 'host.connState' }
      if (connState === 'deploying') return { stage: 'deploying', label: t('panel.presence.deploying'), tone: 'progress', online: false, source: 'host.connState' }
      if (connState === 'connecting') return { stage: 'connecting', label: t('panel.presence.connecting'), tone: 'progress', online: false, source: 'host.connState' }
      if (connState === 'connected' || connState === 'running') {
        if (connState === 'running' || related.some((workspace) => workspace.status?.state === 'running')) {
          return { stage: 'running', label: t('panel.presence.running'), tone: 'success', online: true, source: connState === 'running' ? 'host.connState' : 'workspace.status' }
        }
        return { stage: 'connected', label: t('panel.presence.connected'), tone: 'success', online: true, source: 'host.connState' }
      }
      if (connState === 'error' || connState === 'unreachable' || connState === 'disconnected') {
        return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'error', online: false, failed: true, source: 'host.connState' }
      }
      // Older payloads only carried workspace status; use it as an explicit
      // fallback rather than showing "unknown" next to a running project.
      if (related.some((workspace) => workspace.status?.state === 'running')) {
        return { stage: 'running', label: t('panel.presence.running'), tone: 'success', online: true, source: 'workspace.status' }
      }
      if (related.some((workspace) => workspace.status?.state === 'starting')) {
        return { stage: 'connecting', label: t('panel.presence.connecting'), tone: 'progress', online: false, source: 'workspace.status' }
      }
      if (host.connError || related.some((workspace) => workspace.status?.state === 'error')) {
        return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'error', online: false, failed: true, source: host.connError ? 'host.connError' : 'workspace.status' }
      }
      return { stage: 'unconnected', label: t('panel.presence.unconnected'), tone: 'idle', online: false, source: 'none' }
    }

    // T: named alias used by the lifecycle contract and future surfaces; the
    // legacy widgets keep reading panelPresence's tone/label/online directly.
    function connectionStageOf(host, workspaces) {
      return panelPresence(host, workspaces)
    }

    // V: the browser is the only source of visibility truth. `visible` is true
    // only when the panel is mounted and both the window and document say the
    // page is on screen; the host never extends polling past that evidence.
    function visibilityPayload(input) {
      const value = input || {}
      const mounted = Boolean(value.mounted)
      const documentVisible = value.documentVisible !== false
      const windowVisible = value.windowVisible !== false
      return {
        mounted,
        documentVisible,
        windowVisible,
        visible: mounted && documentVisible && windowVisible,
        surface: 'ssh-remote'
      }
    }

    function panelServiceState(host, workspaces) {
      if (!host) return { state: 'unknown', tone: 'idle', label: t('panel.service.unknown') }
      if (host.updating) return { state: 'installing', tone: 'progress', label: t('panel.service.installing') }
      if (host.serviceState === 'stopped') return { state: 'stopped', tone: 'warn', label: t('panel.service.stopped') }
      const related = (workspaces || []).filter((workspace) => workspace.hostId === host.id)
      const failed = host.serviceState === 'error'
        || host.connState === 'error'
        || related.some((workspace) => workspace.status?.state === 'error')
      if (failed) return { state: 'error', tone: 'error', label: t('panel.service.error') }
      return { state: 'running', tone: 'success', label: t('panel.service.running') }
    }

    function panelVersionState(host, workspaces, expectedVersion) {
      const related = (workspaces || []).filter((workspace) => workspace.hostId === host?.id)
      const deployed = String(host?.runtimeVersion || related.find((workspace) => workspace.dshVersion)?.dshVersion || '')
        .replace(/^v/iu, '')
      const wanted = String(expectedVersion || '').replace(/^v/iu, '')
      const needsUpdate = Boolean(deployed && wanted && deployed !== wanted)
      const label = needsUpdate
        ? t('panel.version.update', { from: `v${deployed}`, to: `v${wanted}` })
        : deployed ? `v${deployed}` : ''
      return { deployed, wanted, needsUpdate, label, tone: needsUpdate ? 'warn' : 'idle' }
    }

    // One attention entry per device, taking its most severe problem; the list
    // page shows the first four and expands the rest on demand (spec B.5).
    function panelAttentionForHost(host, workspaces, expectedVersion) {
      if (!host) return null
      const related = (workspaces || []).filter((workspace) => workspace.hostId === host.id)
      const failedWorkspace = related.find((workspace) => workspace.status?.state === 'error')
      if (host.connState === 'error' || host.connError) {
        return {
          tone: 'error',
          reason: t('panel.attention.reason.connectFailed'),
          detail: String(host.connError || ''),
          action: 'retry',
          section: 'health'
        }
      }
      if (host.serviceState === 'error' || failedWorkspace) {
        return {
          tone: 'error',
          reason: t('panel.attention.reason.serviceError'),
          detail: String(failedWorkspace?.status?.errorText || ''),
          action: 'logs',
          section: 'service'
        }
      }
      if (host.updating) {
        return {
          tone: 'progress',
          reason: t('panel.attention.reason.installing'),
          detail: host.updatingVersion ? `v${String(host.updatingVersion).replace(/^v/iu, '')}` : '',
          action: 'view',
          section: 'service'
        }
      }
      if (host.connState === 'connecting' || related.some((workspace) => workspace.status?.state === 'starting')) {
        return { tone: 'progress', reason: t('panel.attention.reason.connecting'), detail: '', action: 'view', section: 'health' }
      }
      if (host.serviceState === 'stopped') {
        return { tone: 'warn', reason: t('panel.attention.reason.stopped'), detail: '', action: 'reconnect', section: 'service' }
      }
      const version = panelVersionState(host, workspaces, expectedVersion)
      if (version.needsUpdate) {
        return { tone: 'warn', reason: t('panel.attention.reason.outdated'), detail: version.label, action: 'update', section: 'service' }
      }
      return null
    }

    const PANEL_ATTENTION_WEIGHT = { error: 0, progress: 1, warn: 2 }

    function panelAttentionItems(snapshot) {
      const data = panelDataOf(snapshot)
      const expectedVersion = panelExpectedVersion(data.settings)
      // C5: group the workspace list once by hostId instead of letting each
      // attention check filter the whole list (that was O(H×W)). The grouped
      // slice is passed to the same pure helper, so the rows are unchanged.
      const index = new Map()
      for (const workspace of data.workspaces || []) {
        const list = index.get(workspace.hostId)
        if (list) list.push(workspace)
        else index.set(workspace.hostId, [workspace])
      }
      const items = []
      for (const host of data.hosts) {
        const entry = panelAttentionForHost(host, index.get(host.id) || [], expectedVersion)
        if (entry) items.push({ hostId: host.id, hostName: host.name || '', ...entry })
      }
      return items.sort((left, right) => {
        const weight = (PANEL_ATTENTION_WEIGHT[left.tone] ?? 9) - (PANEL_ATTENTION_WEIGHT[right.tone] ?? 9)
        if (weight !== 0) return weight
        return String(left.hostName).localeCompare(String(right.hostName))
      })
    }

    // The list page sorts by "needs attention first" by default; ties always fall
    // back to the device name so the order is stable between polls.
    function panelSortHosts(snapshot, sort = 'attention') {
      const data = panelDataOf(snapshot)
      const expectedVersion = panelExpectedVersion(data.settings)
      // C5: one group-by replaced three whole-list filters per device. The
      // per-host slice feeds the same pure state helpers, so the row fields and
      // the order below are byte-identical to the old O(3×H×W) version.
      const index = new Map()
      for (const workspace of data.workspaces || []) {
        const list = index.get(workspace.hostId)
        if (list) list.push(workspace)
        else index.set(workspace.hostId, [workspace])
      }
      const rows = data.hosts.map((host) => {
        const related = index.get(host.id) || []
        return {
          host,
          presence: panelPresence(host, related),
          service: panelServiceState(host, related),
          version: panelVersionState(host, related, expectedVersion)
        }
      })
      const byName = (left, right) => String(left.host.name || '').localeCompare(String(right.host.name || ''))
      if (sort === 'recent') {
        return rows.sort((left, right) => {
          const rightAt = String(right.host.lastOnlineAt || '')
          const leftAt = String(left.host.lastOnlineAt || '')
          if (rightAt !== leftAt) return rightAt.localeCompare(leftAt)
          return byName(left, right)
        })
      }
      if (sort === 'projects') {
        return rows.sort((left, right) => {
          const count = (Number(right.host.projectCount) || 0) - (Number(left.host.projectCount) || 0)
          return count !== 0 ? count : byName(left, right)
        })
      }
      if (sort === 'name') return rows.sort(byName)
      return rows.sort((left, right) => {
        const leftWeight = left.presence.failed ? 0 : left.presence.tone === 'progress' ? 1 : left.version.needsUpdate || left.service.tone === 'warn' ? 2 : 3
        const rightWeight = right.presence.failed ? 0 : right.presence.tone === 'progress' ? 1 : right.version.needsUpdate || right.service.tone === 'warn' ? 2 : 3
        if (leftWeight !== rightWeight) return leftWeight - rightWeight
        return byName(left, right)
      })
    }

    function panelMatchesQuery(host, workspaces, query) {
      const needle = String(query || '').trim().toLocaleLowerCase()
      if (!needle) return true
      if (String(host.name || '').toLocaleLowerCase().includes(needle)) return true
      if (String(typeof targetLabelFor === 'function' ? targetLabelFor(host) : '').toLocaleLowerCase().includes(needle)) return true
      return (workspaces || []).some((workspace) => workspace.hostId === host.id
        && `${workspace.name || ''} ${workspace.remotePath || ''}`.toLocaleLowerCase().includes(needle))
    }

    // ── singleton store ────────────────────────────────────────────────────
    const panelStore = (() => {
      const listeners = new Set()
      let snapshot = { status: 'idle', data: null, error: null, fetchedAt: 0 }
      const ui = {
        selectedDeviceId: '',
        search: '',
        sort: 'attention',
        expandedAttention: false,
        view: 'list',
        section: ''
      }
      let inflight = null
      let lastStartedAt = 0
      let lastNavigationAt = 0
      let pollTimer = null
      let pollRetain = 0
      let visibilityBound = false
      // C10: `getState()` used to allocate a fresh object on every call, so
      // every store emit (including a poll that only replaced the snapshot)
      // looked like a UI change to `usePanelUiState` and re-rendered the panel.
      // Keep one object and rebuild it only when `setUi` really changes a field.
      let uiState = { ...ui }
      // 0.6.0 W1: identify this browser window in visibility reports so the
      // Host can merge several windows' mounted/visible evidence instead of the
      // last report winning. Random per window, never persisted or reused.
      const clientId = (() => {
        try {
          if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
        } catch {
          // fall through to the Math.random form
        }
        return `win-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
      })()

      const emit = () => {
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            // A broken subscriber must not starve the others.
          }
        }
      }
      const setSnapshot = (next) => {
        snapshot = typeof next === 'function' ? next(snapshot) : next
        emit()
      }
      const setUi = (patch) => {
        let changed = false
        for (const [key, value] of Object.entries(patch)) {
          if (ui[key] !== value) {
            ui[key] = value
            changed = true
          }
        }
        if (changed) {
          uiState = { ...ui }
          emit()
        }
      }

      const pollInterval = () => {
        const raw = Number(snapshot.data?.settings?.pollIntervalMs)
        const value = Number.isFinite(raw) && raw >= 1000 ? raw : PANEL_POLL_FALLBACK_MS
        return Math.min(Math.max(Math.round(value), 1000), 120000)
      }
      const clearPoll = () => {
        if (pollTimer !== null) {
          clearTimeout(pollTimer)
          pollTimer = null
        }
      }
      const schedulePoll = () => {
        clearPoll()
        if (pollRetain <= 0) return
        pollTimer = setTimeout(() => {
          pollTimer = null
          if (pollRetain <= 0) return
          if (typeof document !== 'undefined' && document.hidden) return
          void refresh({ force: true }).then(() => schedulePoll())
        }, pollInterval())
      }
      const onVisibility = () => {
        reportVisibility()
        if (pollRetain <= 0) return
        if (typeof document !== 'undefined' && document.hidden) {
          // Hidden: stop the poll *and* the visibility heartbeat, so the Host's
          // per-window entry expires by itself and background polling stops.
          clearPoll()
          clearHeartbeat()
          return
        }
        armHeartbeat()
        void refresh({ force: true }).then(() => schedulePoll())
      }
      const bindVisibility = () => {
        if (visibilityBound || typeof document === 'undefined') return
        visibilityBound = true
        document.addEventListener('visibilitychange', onVisibility)
      }
      const unbindVisibility = () => {
        if (!visibilityBound || typeof document === 'undefined') return
        visibilityBound = false
        document.removeEventListener('visibilitychange', onVisibility)
      }

      // The server cannot see the browser tab. Report only evidence it can act
      // on; a duplicate report (same mounted/visible pair) is dropped locally so
      // a burst of visibility events never becomes a request burst. `force` is
      // for the 30 s heartbeat below, which must refresh the Host's timestamp
      // even when nothing changed.
      let lastVisibilityReport = ''
      const reportVisibility = (options = {}) => {
        const documentVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden'
        const windowVisible = typeof window === 'undefined' || !window.document?.hidden
        const payload = visibilityPayload({ mounted: pollRetain > 0, documentVisible, windowVisible })
        // W1: which window this evidence came from. An older Host ignores the
        // extra field; an older client simply omits it.
        payload.clientId = clientId
        const key = `${payload.mounted}:${payload.visible}`
        if (!options.force && key === lastVisibilityReport) return
        lastVisibilityReport = key
        try {
          void api('POST', '/ssh-remote/runtime/visibility', payload).catch(() => {})
        } catch {
          // Visibility is telemetry for the poller; it must never break the UI.
        }
      }

      // P1: a visible panel has to keep refreshing its Host-side report, or the
      // 60 s per-window TTL expires and the background poller stops while the
      // window is still on screen. The heartbeat is one small request every
      // PANEL_VISIBILITY_HEARTBEAT_MS and only runs while the surface is mounted
      // and the page visible; hide and teardown clear it, so a hidden or closed
      // window stops reporting and the Host prunes it as before.
      let heartbeatTimer = null
      const clearHeartbeat = () => {
        if (heartbeatTimer !== null) {
          clearTimeout(heartbeatTimer)
          heartbeatTimer = null
        }
      }
      const armHeartbeat = () => {
        clearHeartbeat()
        if (pollRetain <= 0) return
        if (typeof document !== 'undefined' && document.hidden) return
        heartbeatTimer = setTimeout(() => {
          heartbeatTimer = null
          if (pollRetain <= 0) return
          if (typeof document !== 'undefined' && document.hidden) return
          reportVisibility({ force: true })
          armHeartbeat()
        }, PANEL_VISIBILITY_HEARTBEAT_MS)
      }

      // Release one poll retain through a closure rather than a bare sibling
      // method name: the cleanup returned by `startPolling()` may run detached
      // from the store object, and `stopPolling` is only a shorthand method name
      // (not a binding). Calling it bare used to throw `ReferenceError:
      // stopPolling is not defined` inside React's effect cleanup and crashed
      // the DSH root slot.
      const releasePoll = () => {
        pollRetain = Math.max(0, pollRetain - 1)
        if (pollRetain === 0) {
          clearPoll()
          clearHeartbeat()
          unbindVisibility()
          reportVisibility()
        }
      }

      // `force` bypasses the throttle but never the in-flight request: a burst of
      // clicks and the poller share one `/overview` round trip.
      function refresh(options = {}) {
        const force = Boolean(options && options.force)
        if (inflight) return inflight
        if (!force && Date.now() - lastStartedAt < PANEL_REFRESH_THROTTLE_MS) {
          return Promise.resolve(snapshot)
        }
        lastStartedAt = Date.now()
        if (!snapshot.data) {
          setSnapshot({ status: 'loading', data: null, error: null, fetchedAt: snapshot.fetchedAt })
        }
        inflight = api('GET', '/ssh-remote/overview')
          .then((data) => {
            const next = {
              status: 'ready',
              data: {
                hosts: Array.isArray(data?.hosts) ? data.hosts : [],
                workspaces: Array.isArray(data?.workspaces) ? data.workspaces : [],
                settings: data?.settings || null,
                generatedAt: String(data?.generatedAt || '')
              },
              error: null,
              fetchedAt: Date.now()
            }
            setSnapshot(next)
            // C3: the decorator polls the same endpoint as this store. Hand the
            // payload it just paid for to 82's rowMeta cache; the decorator's
            // next 5 s tick then reuses it (6 s window) instead of fetching the
            // same JSON again while the panel is open.
            if (typeof applyRowMeta === 'function') {
              try {
                applyRowMeta(data)
              } catch {
                // Row decoration is best-effort; the panel snapshot still stands.
              }
            }
            // Forwards autostart (F.5): 65 owns the per-device online-cycle
            // dedupe and clears the mark when a device goes offline, so handing
            // it every snapshot is safe and exactly what its trigger expects.
            if (typeof syncForwardsAutostart === 'function') {
              for (const host of next.data.hosts) {
                try {
                  syncForwardsAutostart(host)
                } catch {
                  // Forwards are a separate surface: a failure must not break the poll.
                }
              }
            }
            return next
          })
          .catch((error) => {
            const next = {
              status: snapshot.data ? 'ready' : 'error',
              data: snapshot.data,
              error: panelErrorOf(error),
              fetchedAt: snapshot.fetchedAt
            }
            setSnapshot(next)
            return next
          })
          .finally(() => {
            inflight = null
          })
        return inflight
      }

      const touchNavigation = () => {
        lastNavigationAt = Date.now()
      }

      return {
        getSnapshot() {
          return snapshot
        },
        getState() {
          // C10: stable reference; consumers compare identity instead of
          // treating every emit as a state change. `setUi` swaps this object.
          return uiState
        },
        subscribe(listener) {
          if (typeof listener !== 'function') return () => {}
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        refresh,
        startPolling() {
          pollRetain += 1
          bindVisibility()
          reportVisibility()
          armHeartbeat()
          if (pollRetain === 1) {
            schedulePoll()
          }
          if (Date.now() - snapshot.fetchedAt > PANEL_REFRESH_THROTTLE_MS) void refresh({ force: true })
          return releasePoll
        },
        stopPolling() {
          releasePoll()
        },
        setSearch(value) {
          setUi({ search: String(value ?? '') })
        },
        setSort(value) {
          setUi({ sort: PANEL_SORT_KEYS.includes(value) ? value : 'attention' })
        },
        setExpandedAttention(value) {
          setUi({ expandedAttention: Boolean(value) })
        },
        navigate(options = {}) {
          const deviceId = options.deviceId === undefined || options.deviceId === null ? '' : String(options.deviceId)
          const section = options.section === undefined || options.section === null ? '' : String(options.section)
          touchNavigation()
          setUi(deviceId
            ? { selectedDeviceId: deviceId, view: 'detail', section }
            : { selectedDeviceId: '', view: 'list', section: '' })
        },
        showList() {
          touchNavigation()
          setUi({ view: 'list', section: '', selectedDeviceId: '' })
        },
        setSection(section) {
          setUi({ section: String(section || '') })
        },
        hasRecentNavigation(maxAgeMs = 1500) {
          return Boolean(lastNavigationAt && Date.now() - lastNavigationAt < maxAgeMs)
        },
        async saveHost(host) {
          try {
            const result = await api('POST', '/ssh-remote/hosts/save', { host })
            if (host?.id && host.name) {
              // Display-only optimistic patch: the next refresh replaces it.
              setSnapshot((current) => {
                const data = panelDataOf(current)
                if (!data.hosts.some((row) => row.id === host.id)) return current
                return {
                  ...current,
                  data: {
                    ...data,
                    hosts: data.hosts.map((row) => (row.id === host.id ? { ...row, name: host.name } : row))
                  }
                }
              })
            }
            void refresh({ force: true })
            return result
          } catch (error) {
            throw panelFailure(error)
          }
        },
        async deleteHost(hostId) {
          try {
            const result = await api('POST', '/ssh-remote/hosts/delete', { id: hostId })
            void refresh({ force: true })
            return result
          } catch (error) {
            throw panelFailure(error)
          }
        },
        async hostAction(hostId, op, extra = {}) {
          try {
            const result = await api('POST', '/ssh-remote/hosts/action', { id: hostId, op, ...extra })
            void refresh({ force: true })
            if (typeof loadRowMeta === 'function') {
              Promise.resolve(loadRowMeta(true))
                .then(() => {
                  if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate()
                })
                .catch(() => {})
            }
            return result
          } catch (error) {
            throw panelFailure(error)
          }
        },
        async workspaceAction(op, workspaceId, extra = {}) {
          try {
            const result = await api('POST', '/ssh-remote/workspaces/action', { op, id: workspaceId, ...extra })
            if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate(true)
            void refresh({ force: true })
            return result
          } catch (error) {
            throw panelFailure(error)
          }
        },
        async renameWorkspace(workspaceId, name) {
          try {
            const result = await api('POST', '/ssh-remote/workspaces/rename', { id: workspaceId, name })
            void refresh({ force: true })
            return result
          } catch (error) {
            throw panelFailure(error)
          }
        },
        async pinWorkspace(workspaceId, pinned) {
          try {
            const result = await api('POST', '/ssh-remote/workspaces/pin', { id: workspaceId, pinned })
            setSnapshot((current) => {
              const data = panelDataOf(current)
              if (!data.workspaces.some((row) => row.id === workspaceId)) return current
              return {
                ...current,
                data: {
                  ...data,
                  workspaces: data.workspaces.map((row) => (row.id === workspaceId ? { ...row, pinned } : row))
                }
              }
            })
            void refresh({ force: true })
            return result
          } catch (error) {
            throw panelFailure(error)
          }
        },
        // Preferences apply optimistically and persist in the background; a
        // failed write rolls the switch back (same contract as the old settings
        // page). Returns the persisted settings.
        async updateSettings(patch) {
          const previous = panelDataOf(snapshot).settings
          const optimistic = { ...(previous || {}), ...(patch || {}) }
          setSnapshot((current) => ({
            ...current,
            data: { ...panelDataOf(current), settings: optimistic }
          }))
          try {
            const result = await api('POST', '/ssh-remote/settings', { settings: patch || {} })
            if (result?.settings) {
              setSnapshot((current) => ({
                ...current,
                data: { ...panelDataOf(current), settings: result.settings }
              }))
              if (typeof loadRowMeta === 'function') {
                Promise.resolve(loadRowMeta(true))
                  .then(() => {
                    if (typeof decorateRemoteRows === 'function') decorateRemoteRows()
                  })
                  .catch(() => {})
              }
            }
            return result
          } catch (error) {
            setSnapshot((current) => ({
              ...current,
              data: { ...panelDataOf(current), settings: previous }
            }))
            throw panelFailure(error)
          }
        },
        async openWorkspace(workspace) {
          if (!workspace?.id) throw panelFailure(new Error(t('common.unknownError')))
          try {
            return await api('POST', '/ssh-remote/workspaces/open', { id: workspace.id })
          } catch (error) {
            throw panelFailure(error)
          }
        },
        openTerminal(options = {}) {
          if (typeof openRemoteTerminal === 'function') {
            const opened = openRemoteTerminal(options)
            if (opened === false) {
              throw panelFailure(Object.assign(new Error(t('panel.terminalUnavailable')), { retryable: false }))
            }
            return opened
          }
          throw panelFailure(Object.assign(new Error(t('panel.terminalUnavailable')), { retryable: false }))
        },
        openFiles(workspace) {
          if (typeof openWorkspaceFiles === 'function') {
            const opened = openWorkspaceFiles(workspace)
            if (opened === false) {
              throw panelFailure(Object.assign(new Error(t('panel.filesUnavailable')), { retryable: false }))
            }
            return opened
          }
          throw panelFailure(Object.assign(new Error(t('panel.filesUnavailable')), { retryable: false }))
        },
        warmHost(hostId) {
          return panelWarmHost(hostId)
        }
      }
    })()

    // Warm the pooled SSH connection when the pointer enters a device row: the
    // next wizard/folder-picker starts on a live socket. One warm per host per
    // minute; the probe itself is deduped server-side.
    const panelWarmAt = new Map() // hostId -> last warm timestamp (60s throttle)
    async function panelWarmHost(hostId) {
      if (!hostId) return
      // C6: a live connection needs no warm-up. The row handler already waits
      // for a dwell before calling, and this guard covers every other caller.
      const current = panelHostOf(panelStore.getSnapshot(), hostId)
      if (current && (current.connState === 'connected' || current.connState === 'running')) return
      const last = panelWarmAt.get(hostId) || 0
      if (Date.now() - last < 60000) return
      panelWarmAt.set(hostId, Date.now())
      try {
        await api('POST', '/ssh-remote/hosts/warm', { id: hostId })
      } catch {
        // Warming is an optimisation; a failure is not user-visible.
      }
    }

    function usePanelSnapshot() {
      const [snapshot, setSnapshot] = useState(() => panelStore.getSnapshot())
      useEffect(() => panelStore.subscribe(() => setSnapshot(panelStore.getSnapshot())), [])
      return snapshot
    }

    function usePanelUiState() {
      const [ui, setUi] = useState(() => panelStore.getState())
      useEffect(() => panelStore.subscribe(() => {
        // C10: snapshot emits also reach UI subscribers; the store now returns a
        // stable state object, so this comparison turns them into no-op updates.
        const next = panelStore.getState()
        setUi((current) => (current === next ? current : next))
      }), [])
      return ui
    }

    // Mount helper for a panel surface: subscribes to the snapshot and keeps the
    // shared poller alive exactly as long as at least one surface is mounted.
    function usePanelSurface() {
      const snapshot = usePanelSnapshot()
      useEffect(() => panelStore.startPolling(), [])
      return snapshot
    }

    // ── Terminology overrides (zh + en pairs) ─────────────────────────────
    // 10/11/12 are frozen, but their baseline copy still says 项目 for the
    // directory a device exposes. The surfaces this part owns (settings page,
    // create-project dialog, device page, onboarding, diagnostics) read the
    // same keys, so override the values here instead of editing those parts.
    // i18n-05: 67's connect log also reads the frozen `z.hostKeySeen`, whose
    // baseline says 主机指纹; the terminology table requires the full
    // 主机密钥指纹 / host key fingerprint wording, so override it here too.
    // See docs/terminology.md; DSH's own task-row wording stays untouched.
    Object.assign(DICT.zh, {
      'z.phase.workspace': '打开工作区目录',
      'z.hostKeySeen': '主机密钥指纹 {fingerprint}',
      'z.install.updateNote': '远端当前为 dsh {from}，将替换为本机的 dsh {to}。工作区、任务、设置和登录信息都会保留。',
      'z.project.create': '创建工作区',
      'z.project.name': '工作区名称',
      'z.project.new': '新工作区',
      'z.project.existingHint': '这台设备上已有工作区？',
      'z.project.switchDeviceDescription': '将清除已选文件夹，工作区名称保留。',
      'z.project.noExisting': '此设备上没有已有工作区',
      'z.project.createFailed': '创建工作区失败',
      'settings.editConnectionDescription': '连接信息将在下次连接时生效，不会改变已有工作区和任务。',
      'device.removeDeviceDescription': '将删除本机上的全部连接、凭据和工作区记录，不影响远端服务与数据。',
      'device.reinstallRemoteServiceHint': '用本机版本重新安装，保留工作区和任务',
      'device.reinstallRemoteServiceDescription': '将在 {source} 上重新安装 DSH {version}。损坏的程序文件会被替换，工作区、任务、设置和登录信息都会保留。',
      'diag.noWorkspace': '这台设备还没有工作区',
      'onboarding.lead': '远程工作区就是让 dsh 跑在另一台机器上，工作区、会话、终端都在本机 dsh 里用。',
      'onboarding.step3': '在侧栏点开工作区就能用',
      'onboarding.step3Hint': '聊天、终端、文件都在 dsh 里；远程工作区和本地工作区一样出现在侧栏。'
    })
    Object.assign(DICT.en, {
      'z.phase.workspace': 'Open workspace folder',
      'z.hostKeySeen': 'Host key fingerprint {fingerprint}',
      'z.install.updateNote': 'The remote runs dsh {from}; it will be replaced with dsh {to} from this computer. Workspaces, tasks, settings and sign-in data are kept.',
      'z.project.create': 'Create workspace',
      'z.project.name': 'Workspace name',
      'z.project.new': 'New workspace',
      'z.project.existingHint': 'Workspace already on this device?',
      'z.project.switchDeviceDescription': 'Selected folders will be cleared; the workspace name is kept.',
      'z.project.noExisting': 'No existing workspace on this device',
      'z.project.createFailed': 'Could not create the workspace',
      'settings.editConnectionDescription': 'Connection changes apply the next time you connect; existing workspaces and tasks are not affected.',
      'device.removeDeviceDescription': 'This removes all local connections, credentials, and workspace records. Remote services and data are not affected.',
      'device.reinstallRemoteServiceHint': 'Uses this computer\'s version. Workspaces and tasks are kept.',
      'device.reinstallRemoteServiceDescription': 'DSH {version} will be reinstalled on {source}. Damaged program files are replaced. Workspaces, tasks, settings, and sign-in information are kept.',
      'diag.noWorkspace': 'No workspace on this device yet',
      'onboarding.lead': 'A remote workspace runs dsh on another machine — workspaces, sessions and terminals all stay inside your local dsh.',
      'onboarding.step3': 'Open the workspace from the sidebar',
      'onboarding.step3Hint': 'Chat, terminal and files all live in dsh; the remote workspace appears in the sidebar like a local one.'
    })