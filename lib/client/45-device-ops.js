// part: 45-device-ops -- device detail blocks: health cards, service controls, multi-line routes
    // B.6 / G.4: the three operational blocks of the device detail page. The page
    // shell (53-device-detail) only lays them out; every block owns its loading,
    // error and empty state and reads through an existing route:
    //
    //   HealthSection({host})                          运行状态 4 卡 + 内存 sparkline
    //   ServiceSection({host, workspaces, onChanged})  服务状态、版本与动作
    //   RoutesSection({host, onChanged})               多线路 CRUD（G.3）
    //
    // No block invents a route: metrics come from GET /ssh-remote/hosts/metrics,
    // lines from GET/POST /ssh-remote/hosts/routes, service actions from the
    // existing POST /ssh-remote/hosts/action (restart|stop|reinstall|reconnect).

    Object.assign(DICT.zh, {
      'health.title': '运行状态',
      'health.uptime': '运行时长',
      'health.load': '负载',
      'health.loadCores': '{count} 核',
      'health.memory': '内存',
      'health.disk': '磁盘',
      'health.usedOf': '已用 {used} / {total}',
      'health.percent': '{value}%',
      'health.sampledAt': '采样于 {time}',
      'health.latency': '往返 {ms} ms',
      'health.stale': '数据可能已过期',
      'health.justNow': '刚刚',
      'health.secondsAgo': '{count} 秒前',
      'health.durationDay': '{count}天',
      'health.durationHour': '{count}小时',
      'health.durationMinute': '{count}分',
      'health.durationSecond': '{count}秒',
      'health.diskMount': '根分区 {mount}',
      'service.stateLabel': '服务状态',
      'service.targetVersion': '目标版本',
      'service.checked': '最近检查',
      'service.jobRunning': '正在进行：{title}',
      'service.updateAvailable': '可更新到 {version}',
      'service.logsNoProject': '还没有项目，暂不能查看日志',
      'routes.title': '线路',
      'routes.add': '添加线路',
      'routes.emptyTitle': '还没有配置线路',
      'routes.emptyHint': '添加一条备用线路后，连接失败时会按顺序自动切换。',
      'routes.current': '当前',
      'routes.setCurrent': '设为当前',
      'routes.lastOk': '最近成功 {time}',
      'routes.lastError': '最近失败 {time}',
      'routes.never': '从未成功',
      'routes.failCount': '失败 {count} 次',
      'routes.sourceSshConfig': 'SSH config',
      'routes.name': '名称',
      'routes.address': '地址',
      'routes.port': '端口',
      'routes.username': '用户名',
      'routes.priority': '优先级',
      'routes.priorityHint': '数字越小越先尝试；未填写按 0 处理。',
      'routes.namePlaceholder': '例如：备用专线',
      'routes.addressPlaceholder': '10.0.0.5 或 host.example.com',
      'routes.dialogHint': '线路只覆盖地址、端口和用户名；密码与密钥沿用设备凭据。',
      'routes.addTitle': '添加线路',
      'routes.editTitle': '编辑线路',
      'routes.activateTitle': '设为当前线路？',
      'routes.activateBody': '「{name}」（{target}）将在下次连接时使用；当前连接不会断开。',
      'routes.activateConfirm': '设为当前',
      'routes.activated': '已切换为当前线路，下次连接生效。',
      'routes.reconnectNow': '立即重连',
      'routes.reconnectFailed': '重连失败',
      'routes.removeTitle': '删除线路？',
      'routes.removeBody': '将删除「{name}」（{target}）的本机配置，不影响设备上的服务与项目；下次重连生效。',
      'routes.removeConfirm': '删除线路',
      'routes.removeLast': '最后一条线路不能删除',
      'routes.removeLastHint': '至少要保留一条线路；可以先添加新线路再删除。',
      'routes.switchNote': '线路按顺序自动切换；只有超时、拒绝连接、DNS 失败会换线，密码或主机密钥错误会立即停止。',
      'routes.loadFailed': '线路加载失败',
      'routes.hostRequired': '请填写线路地址',
      'routes.hostInvalid': '线路地址不能包含空格或控制字符',
      'routes.hostTooLong': '线路地址不能超过 255 个字符',
      'routes.usernameRequired': '请填写用户名',
      'routes.usernameInvalid': '用户名不能包含空格、冒号或控制字符',
      'routes.usernameTooLong': '用户名不能超过 64 个字符',
      'routes.portInvalid': '端口必须是 1-65535 的整数',
      'routes.priorityInvalid': '优先级必须是 0-999 的整数',
      'routes.nameTooLong': '线路名称不能超过 64 个字符',
      'routes.viaThrough': '经由 {name}',
      'routes.viaMissing': '跳板已删除',
      'routes.viaMissingHint': '这条线路的跳板设备已经不在了；把它改成直连，或重新选一个跳板。',
      'routes.via': '跳板',
      'routes.viaDirect': '直连',
      'routes.viaHint': '选「直连」直接连接目标；或选一台设备，先连上它再转发到这条线路。',
      'routes.jumpErrorTitle': '跳板「{name}」的问题',
      'routes.jumpErrorNoName': '跳板的问题'
    })

    Object.assign(DICT.en, {
      'health.title': 'Health',
      'health.uptime': 'Uptime',
      'health.load': 'Load',
      'health.loadCores': '{count} cores',
      'health.memory': 'Memory',
      'health.disk': 'Disk',
      'health.usedOf': '{used} of {total} used',
      'health.percent': '{value}%',
      'health.sampledAt': 'Sampled {time}',
      'health.latency': 'Round trip {ms} ms',
      'health.stale': 'Data may be stale',
      'health.justNow': 'just now',
      'health.secondsAgo': '{count}s ago',
      'health.durationDay': '{count}d',
      'health.durationHour': '{count}h',
      'health.durationMinute': '{count}m',
      'health.durationSecond': '{count}s',
      'health.diskMount': 'Root {mount}',
      'service.stateLabel': 'Service state',
      'service.targetVersion': 'Target version',
      'service.checked': 'Last checked',
      'service.jobRunning': 'Running: {title}',
      'service.updateAvailable': 'Update to {version}',
      'service.logsNoProject': 'No project yet — logs are unavailable',
      'routes.title': 'Routes',
      'routes.add': 'Add route',
      'routes.emptyTitle': 'No route configured',
      'routes.emptyHint': 'Add a fallback route and a failed connection switches to it automatically, in order.',
      'routes.current': 'Current',
      'routes.setCurrent': 'Use this',
      'routes.lastOk': 'Last success {time}',
      'routes.lastError': 'Last error {time}',
      'routes.never': 'Never succeeded',
      'routes.failCount': '{count} failures',
      'routes.sourceSshConfig': 'SSH config',
      'routes.name': 'Name',
      'routes.address': 'Host',
      'routes.port': 'Port',
      'routes.username': 'Username',
      'routes.priority': 'Priority',
      'routes.priorityHint': 'Lower numbers try first; empty means 0.',
      'routes.namePlaceholder': 'e.g. backup line',
      'routes.addressPlaceholder': '10.0.0.5 or host.example.com',
      'routes.dialogHint': 'A route only overrides host, port and user; the device credentials are reused.',
      'routes.addTitle': 'Add route',
      'routes.editTitle': 'Edit route',
      'routes.activateTitle': 'Use this route?',
      'routes.activateBody': '"{name}" ({target}) is used by the next connection; the current connection stays open.',
      'routes.activateConfirm': 'Use this route',
      'routes.activated': 'Current route changed; it applies to the next connection.',
      'routes.reconnectNow': 'Reconnect now',
      'routes.reconnectFailed': 'Reconnect failed',
      'routes.removeTitle': 'Delete this route?',
      'routes.removeBody': 'Removes "{name}" ({target}) from this machine; the service and projects on the device stay untouched. Applies after the next reconnect.',
      'routes.removeConfirm': 'Delete route',
      'routes.removeLast': 'The last route cannot be deleted',
      'routes.removeLastHint': 'Keep at least one route; add a new one before deleting this.',
      'routes.switchNote': 'Routes switch automatically in order. Only timeouts, connection refusals and DNS failures switch; a wrong password or host key stops immediately.',
      'routes.loadFailed': 'Could not load routes',
      'routes.hostRequired': 'Enter the route host',
      'routes.hostInvalid': 'The host must not contain spaces or control characters',
      'routes.hostTooLong': 'The host must be 255 characters or less',
      'routes.usernameRequired': 'Enter the username',
      'routes.usernameInvalid': 'The username must not contain spaces, colons or control characters',
      'routes.usernameTooLong': 'The username must be 64 characters or less',
      'routes.portInvalid': 'The port must be an integer between 1 and 65535',
      'routes.priorityInvalid': 'The priority must be an integer between 0 and 999',
      'routes.nameTooLong': 'The route name must be 64 characters or less',
      'routes.viaThrough': 'Via {name}',
      'routes.viaMissing': 'Jump device deleted',
      'routes.viaMissingHint': 'The jump device for this route is gone; make the route direct or pick another jump device.',
      'routes.via': 'Jump device',
      'routes.viaDirect': 'Direct',
      'routes.viaHint': 'Direct connects straight to the target; a jump device connects first and forwards to this line.',
      'routes.jumpErrorTitle': 'Problem with jump device "{name}"',
      'routes.jumpErrorNoName': 'Problem with the jump device'
    })

    const HEALTH_REFRESH_MS = 10000
    // metrics-fresh-amplify: automatic polls pass this share window so the Host
    // can hand every window the same recent sample instead of one SSH sample per
    // window. A manual refresh sends `fresh=1` alone and always samples now.
    const HEALTH_SHARE_MS = 8000
    const HEALTH_SPARK_POINTS = 60

    // ── shared helpers ─────────────────────────────────────────────────────
    // Errors become the same plain record the panel uses (code + message + hint)
    // so every block can render ErrorRow without knowing the API helper's shape.
    // 0.6.0 B-02: a jump failure is observed on the target connection but belongs
    // to the jump device, so the hop attribution has to survive this normalisation
    // too — otherwise the block could only say "the target failed".
    function deviceOpsFailure(error) {
      const source = error && typeof error === 'object' ? error : { message: String(error ?? '') }
      const failure = {
        code: String(source.code || ''),
        message: String(source.message || '').trim() || t('common.unknownError'),
        hint: String(source.hint || '')
      }
      if (String(source.hop || '') === 'jump') {
        failure.hop = 'jump'
        const hopDevice = source.hopDevice && typeof source.hopDevice === 'object' ? source.hopDevice : null
        if (hopDevice) {
          failure.hopDevice = {
            id: String(hopDevice.id || ''),
            name: String(hopDevice.name || ''),
            address: String(hopDevice.address || '')
          }
        }
        // The code the hop itself reported (design §3.3: wrap, never replace).
        const causeCode = String(source.causeCode || source.cause?.code || '')
        if (causeCode) failure.causeCode = causeCode
      }
      return failure
    }

    /**
     * Title and code chip for a failure that happened on the jump side.
     * `''` means the failure is not hop-attributed and is rendered the usual way.
     * The name comes from the error's own `hopDevice` first (that is what the
     * transport actually tried to reach) and only then from the route being
     * handled, because a line whose jump device was just deleted has no
     * `hopDevice` in the error.
     */
    function deviceJumpFailureTitle(failure, route, hosts) {
      if (String(failure?.hop || '') !== 'jump') return ''
      const name = deviceJumpLabel(failure?.hopDevice)
        || deviceJumpLabel(deviceRouteJumpDevice(hosts, route))
      return name
        ? t('routes.jumpErrorTitle', { name })
        : t('routes.jumpErrorNoName')
    }

    /** The code chip for a hop failure: the hop's own cause when known. */
    function deviceJumpFailureCode(failure) {
      if (String(failure?.hop || '') !== 'jump') return String(failure?.code || '')
      return String(failure?.causeCode || failure?.code || '')
    }

    /**
     * One ErrorRow for a failure, with the hop attribution read as a title.
     * A jump failure says「跳板「名」的问题」and keeps the target-side message as
     * the detail line plus the hop's own cause code in the existing code chip, so
     * "the jump is down" and "the target address is wrong" never read alike.
     * Everything else renders exactly as before.
     */
    function deviceFailureRow(failure, { route = null, hosts = [], fallbackMessage = '', onRetry } = {}) {
      if (!failure) return null
      const title = deviceJumpFailureTitle(failure, route, hosts)
      const message = title || failure.message || fallbackMessage
      const detail = [title ? failure.message : '', failure.hint].filter(Boolean).join(' · ')
      return h(ErrorRow, {
        message,
        detail: detail || undefined,
        code: deviceJumpFailureCode(failure),
        onRetry
      })
    }

    // `settings.dshVersion` is empty when the plugin follows this desktop build;
    // the Host reports the resolved value in the same payload. 50-panel-store has
    // `panelExpectedVersion`, but it silently degrades when 35 lost the helper, so
    // the service block reads the snapshot itself.
    function deviceOpsTargetVersion() {
      try {
        if (typeof panelStore === 'undefined' || typeof panelStore?.getSnapshot !== 'function') return ''
        const data = panelStore.getSnapshot()?.data
        const settings = data && typeof data === 'object' ? data.settings : null
        return String(settings?.resolvedDshVersion || settings?.dshVersion || '')
      } catch {
        return ''
      }
    }

    function deviceOpsVersionLabel(value) {
      const text = String(value || '').trim().replace(/^v/iu, '')
      return text ? `v${text}` : ''
    }

    function deviceOpsServiceState(host, workspaces) {
      if (typeof panelServiceState === 'function') return panelServiceState(host, workspaces)
      if (!host) return { state: 'unknown', tone: 'idle', label: t('panel.state.unknown') }
      if (host.updating) return { state: 'installing', tone: 'progress', label: t('device.status.updating') }
      if (host.serviceState === 'stopped') return { state: 'stopped', tone: 'warn', label: t('panel.state.stopped') }
      if (host.serviceState === 'error' || host.connState === 'error') {
        return { state: 'error', tone: 'error', label: t('panel.state.error') }
      }
      return { state: 'running', tone: 'success', label: t('panel.state.running') }
    }

    // ── health ─────────────────────────────────────────────────────────────
    function deviceHealthUsage(part) {
      const total = Number(part?.totalBytes)
      const available = Number(part?.availableBytes)
      const hasTotal = Number.isFinite(total) && total > 0
      const hasAvailable = Number.isFinite(available) && available >= 0
      if (!hasTotal) return { total: null, used: null, percent: null }
      if (!hasAvailable) return { total, used: null, percent: null }
      const used = Math.max(0, total - available)
      const percent = Math.max(0, Math.min(100, Math.round((used / total) * 100)))
      return { total, used, percent }
    }

    // G.4: >90% is an error, >75% a warning, everything else normal.
    function deviceHealthTone(percent) {
      if (!Number.isFinite(percent)) return ''
      if (percent > 90) return 'error'
      if (percent > 75) return 'warn'
      return ''
    }

    function deviceHealthLoad(value) {
      if (value === null || value === undefined || value === '') return '—'
      const number = Number(value)
      return Number.isFinite(number) ? number.toFixed(2) : '—'
    }

    // i18n-06: the uptime label follows the interface language. The global
    // fmtUptime() hard-codes `2d 3h`, which a Chinese UI read as English; the
    // wire value is still seconds and only the unit labels change. English keeps
    // the compact spacing, Chinese joins the units directly (`2天3小时`).
    function deviceHealthUptime(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return '—'
      const total = Math.floor(seconds)
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const secs = total % 60
      const unit = (key, count) => t(key, { count: String(count) })
      const parts = days > 0
        ? [unit('health.durationDay', days), unit('health.durationHour', hours)]
        : hours > 0
          ? [unit('health.durationHour', hours), unit('health.durationMinute', minutes)]
          : minutes > 0
            ? [unit('health.durationMinute', minutes), unit('health.durationSecond', secs)]
            : [unit('health.durationSecond', secs)]
      const english = typeof isEnglishUi === 'function' ? isEnglishUi() : false
      return parts.join(english ? ' ' : '')
    }

    // G.2 metrics URL. Automatic polls pass a share window; a manual refresh
    // passes `fresh=1` alone so the Host samples the device immediately.
    function deviceHealthMetricsUrl(hostId, { fresh = false, minAgeMs = 0 } = {}) {
      const id = encodeURIComponent(String(hostId || ''))
      const share = Number(minAgeMs) > 0 ? `&minAgeMs=${Math.floor(Number(minAgeMs))}` : ''
      return `/ssh-remote/hosts/metrics?id=${id}${fresh ? '&fresh=1' : ''}${share}`
    }

    // Sparkline history is module state, not React state: it survives a section
    // remount (anchor scroll) and is keyed per device. Missing values stay empty
    // gaps instead of being filled with zeroes.
    const deviceHealthSpark = new Map()
    const deviceHealthSampleAt = new Map()

    function deviceHealthValues(hostId) {
      if (!hostId) return []
      const rows = deviceHealthSpark.get(hostId)
      return Array.isArray(rows) ? rows.slice(-HEALTH_SPARK_POINTS) : []
    }

    function deviceHealthPush(hostId, sample) {
      if (!hostId || !sample) return deviceHealthValues(hostId)
      const at = String(sample.at || '')
      if (at && deviceHealthSampleAt.get(hostId) === at) return deviceHealthValues(hostId)
      if (at) deviceHealthSampleAt.set(hostId, at)
      const usage = deviceHealthUsage(sample.memory)
      const rows = deviceHealthValues(hostId)
      rows.push(Number.isFinite(usage.percent) ? usage.percent : null)
      while (rows.length > HEALTH_SPARK_POINTS) rows.shift()
      deviceHealthSpark.set(hostId, rows)
      return rows.slice()
    }

    // One polyline run per uninterrupted stretch, so a missing sample leaves a
    // visible gap. The newest sample always sits at the right edge.
    function deviceHealthSegments(values) {
      const rows = Array.isArray(values) ? values.slice(-HEALTH_SPARK_POINTS) : []
      const total = rows.length
      const lines = []
      let run = []
      rows.forEach((value, index) => {
        if (Number.isFinite(value)) {
          const x = 60 - (total - index)
          const y = 20 - (Math.max(0, Math.min(100, value)) / 100) * 18
          run.push(`${x.toFixed(0)},${y.toFixed(2)}`)
          return
        }
        if (run.length) lines.push(run)
        run = []
      })
      if (run.length) lines.push(run)
      return lines.filter((points) => points.length >= 2).map((points) => points.join(' '))
    }

    function deviceHealthAgo(iso) {
      const time = Date.parse(String(iso || ''))
      if (!Number.isFinite(time)) return ''
      const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000))
      if (seconds < 5) return t('health.justNow')
      if (seconds < 60) return t('health.secondsAgo', { count: String(seconds) })
      return fmtRelative(iso) || t('health.justNow')
    }

    function deviceHealthSparkline(hostId, values, tone) {
      return h('svg', {
        className: 'sshR-health-spark',
        viewBox: '0 0 60 20',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
        focusable: 'false'
      },
        deviceHealthSegments(values).map((points, index) => h('polyline', {
          key: `${hostId}-${index}`,
          className: 'sshR-health-spark-line',
          'data-tone': tone || undefined,
          points
        }))
      )
    }

    // G.4 运行状态: four cards, sampled every 10s while the page is visible. A
    // failed refresh keeps the older sample (stale) instead of blanking the cards.
    function HealthSection({ host } = {}) {
      const hostId = host?.id || ''
      const visible = useVisibility()
      const [state, setState] = useState({ phase: 'loading', sample: null, error: null })
      const [spark, setSpark] = useState(() => deviceHealthValues(hostId))
      const ticket = useRef(0)

      const applySample = useCallback((sample) => {
        if (!sample) return
        setSpark(deviceHealthPush(hostId, sample))
      }, [hostId])

      const load = useCallback(async ({ fresh = false, minAgeMs = 0 } = {}) => {
        if (!hostId) return
        const current = ticket.current + 1
        ticket.current = current
        try {
          const data = await api('GET', deviceHealthMetricsUrl(hostId, { fresh, minAgeMs }))
          if (ticket.current !== current) return
          setState({ phase: 'ready', sample: data, error: null })
          applySample(data)
        } catch (failure) {
          if (ticket.current !== current) return
          setState((old) => ({
            phase: old.sample ? 'ready' : 'failed',
            sample: old.sample,
            error: deviceOpsFailure(failure)
          }))
        }
      }, [hostId, applySample])

      useEffect(() => {
        ticket.current += 1
        setState({ phase: 'loading', sample: null, error: null })
        setSpark(deviceHealthValues(hostId))
        // The mount load is automatic: share a recent sample with other windows.
        if (hostId) void load({ fresh: true, minAgeMs: HEALTH_SHARE_MS })
      }, [hostId, load])

      // The detail page is hidden while the panel lists other devices; no point
      // sampling a device the user cannot see.
      useEffect(() => {
        if (!hostId || !visible) return undefined
        const timer = window.setInterval(() => {
          // 后台轮询失败只降级不外报：保留上一份样本，下一 tick 自愈，不弹通知。
          // 多窗口共享 8 秒内的同一份样本，避免每个窗口各开一次 SSH 采样。
          void load({ fresh: true, minAgeMs: HEALTH_SHARE_MS }).catch((error) => pollFailure(error, 'health'))
        }, HEALTH_REFRESH_MS)
        return () => window.clearInterval(timer)
      }, [hostId, visible, load])

      const sample = state.sample
      // A stale marker covers both the Host's degraded sample and our own failed
      // refresh while an older sample is still on screen (G.4: never blank).
      const stale = Boolean(sample?.stale || (sample && state.error))
      const memory = deviceHealthUsage(sample?.memory)
      const disk = deviceHealthUsage(sample?.disk?.[0])
      const diskMount = String(sample?.disk?.[0]?.mount || '')
      const cpu = sample?.cpu || {}
      const cpuCount = cpu.count !== null && cpu.count !== undefined && Number.isFinite(Number(cpu.count))
        ? Number(cpu.count)
        : null
      const loads = [cpu.load1, cpu.load5, cpu.load15]
      const loadValue = loads.some((value) => value !== null && value !== undefined && Number.isFinite(Number(value)))
        ? loads.map((value) => deviceHealthLoad(value)).join(' / ')
        : '—'
      const usageText = (usage) => {
        if (usage.total == null) return '—'
        return t('health.usedOf', {
          used: usage.used == null ? '—' : fmtBytes(usage.used),
          total: fmtBytes(usage.total)
        })
      }
      const memoryValue = usageText(memory)
      const diskValue = usageText(disk)
      const card = (key, label, value, caption, tone, extra) => h('div', {
        key,
        className: 'sshR-health-card',
        'data-tone': tone || undefined
      },
        h('span', { className: 'sshR-health-label' }, label),
        h('span', { className: 'sshR-health-value', title: value }, value),
        caption ? h('span', { className: 'sshR-health-caption' }, caption) : null,
        extra || null
      )

      return h('section', { className: 'sshR-section', 'aria-label': t('health.title') },
        h('div', { className: 'sshR-section-head' },
          h('h3', null, t('health.title')),
          h('div', { className: 'sshR-row' },
            stale ? h('span', { className: 'sshR-health-stale' },
              h(StateDot, { tone: 'warn', size: 8 }),
              t('health.stale')
            ) : null,
            sample?.at ? h('span', { className: 'sshR-caption sshR-muted' },
              t('health.sampledAt', { time: deviceHealthAgo(sample.at) })) : null,
            sample && Number.isFinite(Number(sample.latencyMs))
              ? h('span', { className: 'sshR-caption sshR-muted' }, t('health.latency', { ms: String(Math.round(Number(sample.latencyMs))) }))
              : null,
            h(Btn, {
              size: 'sm',
              kind: 'outline',
              loading: state.phase === 'loading',
              title: t('common.refresh'),
              icon: h(Icon, { name: 'rotate', size: 12 }),
              // Manual refresh: user asked for a new sample, so no share window.
              onClick: () => { void load({ fresh: true }) }
            }, t('common.refresh'))
          )
        ),
        h('div', { className: 'sshR-health-grid' },
          card('uptime', t('health.uptime'),
            sample && sample.uptimeSec !== null && sample.uptimeSec !== undefined && Number.isFinite(Number(sample.uptimeSec))
              ? deviceHealthUptime(Number(sample.uptimeSec))
              : '—',
            ''),
          card('load', t('health.load'), loadValue,
            Number.isFinite(cpuCount) && cpuCount > 0 ? t('health.loadCores', { count: String(cpuCount) }) : ''),
          card('memory', t('health.memory'), memoryValue,
            memory.percent != null ? t('health.percent', { value: String(memory.percent) }) : '',
            deviceHealthTone(memory.percent),
            memory.percent != null ? deviceHealthSparkline(hostId, spark, deviceHealthTone(memory.percent)) : null),
          card('disk', t('health.disk'), diskValue,
            disk.percent != null
              ? [t('health.percent', { value: String(disk.percent) }), diskMount ? t('health.diskMount', { mount: diskMount }) : ''].filter(Boolean).join(' · ')
              : '',
            deviceHealthTone(disk.percent))
        ),
        state.error
          ? h(ErrorRow, {
              message: state.error.message,
              detail: state.error.hint,
              code: state.error.code,
              onRetry: () => { void load({ fresh: true }) }
            })
          : null,
        stale && sample?.error
          ? h('p', { className: 'sshR-health-stale-note' }, String(sample.error))
          : null
      )
    }

    // ── service ────────────────────────────────────────────────────────────
    // B.6 service block: state + versions + three actions. Each action starts a
    // Host job; progress is the last job line polled through /ssh-remote/jobs,
    // and a finished job refreshes the panel snapshot through `onChanged`.
    const DEVICE_SERVICE_CONFIRM = {
      restart: {
        title: 'device.restartRemoteServiceTitle',
        description: 'device.restartRemoteServiceDescription',
        confirm: 'device.restartRemoteService'
      },
      stop: {
        title: 'device.stopRemoteServiceTitle',
        description: 'device.stopRemoteServiceDescription',
        confirm: 'device.stopRemoteService'
      },
      reinstall: {
        title: 'device.reinstallRemoteServiceTitle',
        description: 'device.reinstallRemoteServiceDescription',
        confirm: 'device.reinstallRemoteServiceConfirm'
      }
    }

    function ServiceSection({ host, workspaces = [], onChanged } = {}) {
      const hostId = host?.id || ''
      const projects = Array.isArray(workspaces) ? workspaces : []
      const [confirm, setConfirm] = useState('')
      const [busy, setBusy] = useState(false)
      const [jobId, setJobId] = useState('')
      const [error, setError] = useState(null)
      const [logsOpen, setLogsOpen] = useState(false)
      const target = deviceOpsTargetVersion()
      const state = deviceOpsServiceState(host, projects)

      const job = useJob(jobId, (finished) => {
        setJobId('')
        if (finished?.state === 'failed' || finished?.state === 'cancelled') {
          setError({
            code: String(finished?.errorCode || ''),
            message: String(finished?.error || t('common.unknownError')),
            hint: String(finished?.errorHint || '')
          })
        } else {
          setError(null)
        }
        if (typeof onChanged === 'function') onChanged()
      })
      const running = Boolean(jobId)
      const progressLine = job.job?.lines?.length ? String(job.job.lines[job.job.lines.length - 1]) : ''
      const runningTitle = String(job.job?.title || '')

      const run = async (op) => {
        if (!hostId || busy || running) return
        setConfirm('')
        setBusy(true)
        setError(null)
        try {
          const body = { id: hostId, op }
          if (op === 'reinstall' && target) body.version = target
          const result = await api('POST', '/ssh-remote/hosts/action', body)
          if (result?.jobId) setJobId(String(result.jobId))
          else if (typeof onChanged === 'function') onChanged()
        } catch (failure) {
          setError(deviceOpsFailure(failure))
        } finally {
          setBusy(false)
        }
      }

      const confirmSpec = confirm ? DEVICE_SERVICE_CONFIRM[confirm] : null
      const confirmModal = confirmSpec
        ? h(Modal, {
            title: t(confirmSpec.title),
            onClose: () => setConfirm(''),
            footer: [
              h(Btn, { key: 'cancel', kind: 'outline', onClick: () => setConfirm('') }, t('common.cancel')),
              h(Btn, { key: 'ok', kind: 'primary', onClick: () => { void run(confirm) } }, t(confirmSpec.confirm))
            ]
          },
            h('p', { className: 'sshR-device-dialog-text' },
              t(confirmSpec.description, {
                source: String(host?.name || host?.host || ''),
                version: target ? deviceOpsVersionLabel(target) : t('device.infoUnavailable')
              })
            )
          )
        : null

      const versionValue = host?.runtimeVersion ? deviceOpsVersionLabel(host.runtimeVersion) : '—'
      const targetValue = target ? deviceOpsVersionLabel(target) : '—'
      const updateAvailable = Boolean(target && host?.runtimeVersion && String(target) !== String(host.runtimeVersion))
      const versionTag = updateAvailable
        ? h(Tag, { tone: 'warn' }, t('service.updateAvailable', { version: targetValue }))
        : null
      const hostError = host?.connError && (host.connState === 'error' || host.serviceState === 'error')
        ? { code: '', message: String(host.connError), hint: '' }
        : null
      const shownError = error || hostError

      return h('section', { className: 'sshR-section', 'aria-label': t('panel.service') },
        h('div', { className: 'sshR-section-head' },
          h('h3', null, t('panel.service')),
          h('div', { className: 'sshR-row' },
            h(Btn, {
              size: 'sm',
              kind: 'outline',
              loading: busy || running,
              disabled: !hostId,
              onClick: () => setConfirm('restart')
            }, t('device.restartRemoteService')),
            h(Btn, {
              size: 'sm',
              kind: 'outline',
              loading: busy || running,
              disabled: !hostId,
              onClick: () => setConfirm('stop')
            }, t('device.stopRemoteService')),
            h(Btn, {
              size: 'sm',
              kind: 'outline',
              loading: busy || running,
              disabled: !hostId,
              onClick: () => setConfirm('reinstall')
            }, target ? t('device.updateNow', { version: targetValue }) : t('device.reinstallRemoteService')),
            h(Btn, {
              size: 'sm',
              kind: 'outline',
              disabled: !projects.length,
              title: projects.length ? '' : t('service.logsNoProject'),
              onClick: () => setLogsOpen(true)
            }, t('panel.viewLogs'))
          )
        ),
        h('div', { className: 'sshR-device-grid' },
          h('div', { className: 'sshR-device-field' },
            h('span', { className: 'sshR-device-label' }, t('service.stateLabel')),
            h('span', { className: 'sshR-device-value sshR-row' },
              h(StateDot, { tone: state.tone, size: 8 }),
              h('span', null, state.label)
            )
          ),
          h('div', { className: 'sshR-device-field' },
            h('span', { className: 'sshR-device-label' }, t('device.version')),
            h('span', { className: 'sshR-device-value sshR-row' },
              h('span', { className: 'sshR-mono' }, versionValue),
              versionTag
            )
          ),
          h('div', { className: 'sshR-device-field' },
            h('span', { className: 'sshR-device-label' }, t('service.targetVersion')),
            h('span', { className: 'sshR-device-value sshR-mono' }, targetValue)
          ),
          h('div', { className: 'sshR-device-field' },
            h('span', { className: 'sshR-device-label' }, t('service.checked')),
            h('span', { className: 'sshR-device-value' },
              host?.connCheckedAt ? fmtRelative(host.connCheckedAt) : '—')
          )
        ),
        running
          ? h('div', { className: 'sshR-device-progress', role: 'status', 'aria-live': 'polite' },
              h(Spinner, { size: 14 }),
              h('span', { className: 'sshR-device-progress-text' },
                t('service.jobRunning', { title: runningTitle || t('panel.loading') })),
              progressLine ? h('span', { className: 'sshR-device-progress-line sshR-truncate', title: progressLine }, progressLine) : null
            )
          : null,
        shownError
          ? h(ErrorRow, {
              message: shownError.message,
              detail: shownError.hint,
              code: shownError.code
            })
          : null,
        confirmModal,
        logsOpen && typeof DiagnosticsDialog === 'function'
          ? h(DiagnosticsDialog, { host, onClose: () => setLogsOpen(false) })
          : null
      )
    }

    // ── routes ─────────────────────────────────────────────────────────────
    function deviceRouteTarget(route) {
      if (!route) return ''
      const host = String(route.host || '')
      if (!host) return ''
      const username = String(route.username || '')
      const port = Number(route.port) || 22
      return `${username ? `${username}@` : ''}${host}:${port}`
    }

    // ── jump devices (0.6.0 B-02) ──────────────────────────────────────────
    // A route may jump through another saved SSH device: `route.via.deviceId`
    // is the only reference that travels (no address, no credential), so the
    // renderer resolves the readable name from the device list it already has.
    // A reference whose device is gone is shown as such instead of silently
    // reading like a direct line.
    function deviceJumpLabel(target) {
      if (!target || typeof target !== 'object') return ''
      const name = String(target.name || '').trim()
      if (name) return name
      const address = String(target.address || target.host || '').trim()
      if (address) return address
      return String(target.id || '').trim()
    }

    /** The saved device a route jumps through, or null when it dials directly. */
    function deviceRouteJumpDevice(hosts, route) {
      const deviceId = String(route?.via?.deviceId || '').trim()
      if (!deviceId) return null
      const list = Array.isArray(hosts) ? hosts : []
      return list.find((entry) => String(entry?.id || '') === deviceId) || null
    }

    /**
     * Jump devices a route may be pointed at: saved SSH devices only (a wsl or
     * docker record cannot forward TCP), never the route's own device.
     */
    function deviceJumpCandidates(hosts, ownHostId) {
      const list = Array.isArray(hosts) ? hosts : []
      const own = String(ownHostId || '')
      return list.filter((entry) => {
        if (!entry || typeof entry !== 'object') return false
        if (entry.kind !== 'ssh') return false
        return !own || String(entry.id || '') !== own
      })
    }

    /**
     * Options for the jump picker: 「直连」first (value '' = no hop), then every
     * candidate device. A `via` whose device is gone stays selectable as itself,
     * so opening the dialog cannot look like the line already went direct.
     */
    function deviceJumpSelectOptions(hosts, ownHostId, currentVia) {
      const options = [{ value: '', label: t('routes.viaDirect') }]
      for (const entry of deviceJumpCandidates(hosts, ownHostId)) {
        options.push({ value: String(entry.id || ''), label: deviceJumpLabel(entry) })
      }
      const current = String(currentVia || '')
      if (current && !options.some((option) => option.value === current)) {
        options.push({ value: current, label: t('routes.viaMissing') })
      }
      return options
    }

    // Mirrors lib/ssh-routes.js validation so the dialog explains the problem
    // inline; the Host stays the authority and its message wins on failure.
    function deviceRouteFormError(form) {
      const host = String(form.host || '').trim()
      if (!host) return t('routes.hostRequired')
      if (host.length > 255) return t('routes.hostTooLong')
      if (/[\s\u0000-\u001f\u007f]/u.test(host)) return t('routes.hostInvalid')
      const username = String(form.username || '').trim()
      if (!username) return t('routes.usernameRequired')
      if (username.length > 64) return t('routes.usernameTooLong')
      if (/[\s\u0000-\u001f\u007f:]/u.test(username)) return t('routes.usernameInvalid')
      const port = Number(form.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) return t('routes.portInvalid')
      const priority = Number(form.priority === '' ? 0 : form.priority)
      if (!Number.isInteger(priority) || priority < 0 || priority > 999) return t('routes.priorityInvalid')
      if (String(form.name || '').trim().length > 64) return t('routes.nameTooLong')
      return ''
    }

    function RouteFormDialog({ host, route = null, onClose, onSave } = {}) {
      const editing = Boolean(route?.id)
      // The jump picker needs the same device list the rows resolve against.
      // '' means "direct" and is the default for a new line, so the dialog never
      // guesses a hop the user did not choose.
      const snapshot = usePanelSnapshot()
      const allHosts = panelDataOf(snapshot).hosts
      const [form, setForm] = useState(() => ({
        name: String(route?.name || ''),
        host: String(route?.host || ''),
        port: String(route?.port || host?.port || 22),
        username: String(route?.username || host?.username || ''),
        priority: String(route?.priority != null ? route.priority : 10),
        via: String(route?.via?.deviceId || '')
      }))
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const update = (key) => (value) => setForm((old) => ({ ...old, [key]: value }))
      const jumpOptions = useMemo(
        () => deviceJumpSelectOptions(allHosts, host?.id, form.via),
        [allHosts, host?.id, form.via]
      )

      const submit = async () => {
        const message = deviceRouteFormError(form)
        if (message) {
          setError({ code: '', message, hint: '' })
          return
        }
        setBusy(true)
        setError(null)
        try {
          const result = await onSave({
            id: route?.id,
            name: String(form.name || '').trim(),
            host: String(form.host || '').trim(),
            port: Number(form.port),
            username: String(form.username || '').trim(),
            priority: form.priority === '' ? 0 : Number(form.priority),
            // Always sent: `null` is the explicit "connect directly" answer, so
            // switching an existing line off a jump is not read as "unchanged".
            via: form.via ? { deviceId: form.via } : null
          })
          if (result !== false) onClose?.()
        } catch (failure) {
          setError(deviceOpsFailure(failure))
        } finally {
          setBusy(false)
        }
      }

      return h(Modal, {
        title: editing ? t('routes.editTitle') : t('routes.addTitle'),
        onClose,
        footer: [
          h(Btn, { key: 'cancel', kind: 'outline', onClick: onClose }, t('common.cancel')),
          h(Btn, { key: 'save', kind: 'primary', loading: busy, onClick: () => { void submit() } }, t('common.save'))
        ]
      },
        h('div', { className: 'sshR-device-form' },
          h(Field, { label: t('routes.name') },
            h(Input, {
              value: form.name,
              placeholder: t('routes.namePlaceholder'),
              onChange: update('name')
            })),
          h(Field, { label: t('routes.address') },
            h(Input, {
              value: form.host,
              placeholder: t('routes.addressPlaceholder'),
              onChange: update('host')
            })),
          h(Field, { label: t('routes.port') },
            h(Input, { value: form.port, inputMode: 'numeric', onChange: update('port') })),
          h(Field, { label: t('routes.username') },
            h(Input, { value: form.username, onChange: update('username') })),
          h(Field, { label: t('routes.priority'), hint: t('routes.priorityHint') },
            h(Input, { value: form.priority, inputMode: 'numeric', onChange: update('priority') })),
          h(Field, { label: t('routes.via'), hint: t('routes.viaHint') },
            h(Select, {
              value: form.via,
              options: jumpOptions,
              onChange: update('via')
            }))
        ),
        h('p', { className: 'sshR-device-dialog-text' }, t('routes.dialogHint')),
        deviceFailureRow(error, { route, hosts: allHosts })
      )
    }

    // G.3 multi-line block. Rows are the wire `routes[]` shape; every mutation is
    // answered with the new list, so the section never guesses the result.
    function RoutesSection({ host, onChanged } = {}) {
      const hostId = host?.id || ''
      // The device list is what resolves `route.via.deviceId` to a readable name
      // (and tells us when that jump device is gone). 50-panel-store shares this
      // factory scope, so the snapshot is read directly instead of being passed
      // down from the device page.
      const snapshot = usePanelSnapshot()
      const allHosts = panelDataOf(snapshot).hosts
      const [state, setState] = useState({ phase: 'loading', routes: [], activeRouteId: '', error: null })
      const [dialog, setDialog] = useState(null)
      const [busy, setBusy] = useState(false)
      const [actionError, setActionError] = useState(null)
      const [notice, setNotice] = useState(null)
      const [reconnecting, setReconnecting] = useState(false)
      const ticket = useRef(0)
      const lastStamp = useRef('')

      const load = useCallback(async () => {
        if (!hostId) {
          setState({ phase: 'ready', routes: [], activeRouteId: '', error: null })
          return
        }
        const current = ticket.current + 1
        ticket.current = current
        try {
          const data = await api('GET', `/ssh-remote/hosts/routes?hostId=${encodeURIComponent(hostId)}`)
          if (ticket.current !== current) return
          setState({
            phase: 'ready',
            routes: Array.isArray(data.routes) ? data.routes : [],
            activeRouteId: String(data.activeRouteId || ''),
            error: null
          })
        } catch (failure) {
          if (ticket.current !== current) return
          setState((old) => ({
            phase: old.routes.length ? 'ready' : 'failed',
            routes: old.routes,
            activeRouteId: old.activeRouteId,
            error: deviceOpsFailure(failure)
          }))
        }
      }, [hostId])

      useEffect(() => {
        ticket.current += 1
        lastStamp.current = String(host?.updatedAt || '')
        setState({ phase: 'loading', routes: [], activeRouteId: '', error: null })
        setDialog(null)
        setActionError(null)
        setNotice(null)
        if (hostId) void load()
      }, [hostId, load])

      // A write bumps host.updatedAt; reload the wire shape then (ids, counters,
      // a settled activeRouteId) instead of trusting a local echo.
      const stamp = String(host?.updatedAt || '')
      useEffect(() => {
        if (!hostId || !stamp || lastStamp.current === stamp) return
        lastStamp.current = stamp
        void load()
      }, [hostId, stamp, load])

      const reloadBrand = () => { void load() }

      const applyRoutes = (result) => {
        setState({
          phase: 'ready',
          routes: Array.isArray(result?.routes) ? result.routes : [],
          activeRouteId: String(result?.activeRouteId || ''),
          error: null
        })
      }

      const postRoute = async (op, route) => {
        const result = await api('POST', '/ssh-remote/hosts/routes', { hostId, op, route })
        applyRoutes(result)
        if (typeof onChanged === 'function') onChanged()
        return result
      }

      const saveRoute = async (payload) => {
        if (!hostId) return false
        try {
          await postRoute(dialog?.mode === 'edit' && payload.id ? 'update' : 'add', payload)
          return true
        } catch (failure) {
          const info = deviceOpsFailure(failure)
          // Carry the hop attribution through the rethrow: the dialog renders the
          // same「跳板「名」的问题」title as the list does.
          const carries = info.hop === 'jump'
          throw Object.assign(new Error(info.message), {
            code: info.code,
            hint: info.hint,
            ...(carries ? { hop: info.hop, hopDevice: info.hopDevice, causeCode: info.causeCode } : {})
          })
        }
      }

      const runRoute = async (op, route) => {
        if (!hostId || busy) return false
        setBusy(true)
        setActionError(null)
        try {
          await postRoute(op, route)
          return true
        } catch (failure) {
          // Keep which line failed: a hop failure is titled with the jump device
          // that line references when the error itself carries no `hopDevice`.
          setActionError({ ...deviceOpsFailure(failure), routeId: String(route?.id || '') })
          return false
        } finally {
          setBusy(false)
        }
      }

      const reconnect = async () => {
        if (!hostId || reconnecting) return
        setReconnecting(true)
        setActionError(null)
        try {
          await api('POST', '/ssh-remote/hosts/action', { id: hostId, op: 'reconnect' })
          setNotice(null)
          if (typeof onChanged === 'function') onChanged()
        } catch (failure) {
          setActionError(deviceOpsFailure(failure))
        } finally {
          setReconnecting(false)
        }
      }

      const routes = state.routes
      const activeId = state.activeRouteId
      const lastRoute = routes.length <= 1

      const row = (route) => {
        const active = route.id === activeId
        const failCount = Math.max(0, Number(route.failCount) || 0)
        const target = deviceRouteTarget(route)
        const jumpDevice = deviceRouteJumpDevice(allHosts, route)
        // A direct line renders no hop at all; a line whose jump device is gone
        // says so, because otherwise it would read like a plain direct route.
        const jumpNode = route.via?.deviceId
          ? h('span', {
              className: jumpDevice ? undefined : 'sshR-device-route-fail',
              title: jumpDevice
                ? deviceJumpLabel(jumpDevice)
                : t('routes.viaMissingHint')
            }, jumpDevice
              ? t('routes.viaThrough', { name: deviceJumpLabel(jumpDevice) })
              : t('routes.viaMissing'))
          : null
        return h('li', {
          key: route.id,
          className: 'sshR-device-route',
          'data-current': active ? 'true' : undefined
        },
          h('div', { className: 'sshR-device-route-main' },
            h('div', { className: 'sshR-row' },
              h('span', { className: 'sshR-device-route-name sshR-truncate', title: String(route.name || route.id) },
                String(route.name || route.id)),
              active ? h(Tag, { tone: 'brand' }, t('routes.current')) : null,
              route.source === 'ssh-config' ? h(Tag, { tone: 'neutral' }, t('routes.sourceSshConfig')) : null
            ),
            h('span', { className: 'sshR-device-route-addr sshR-mono sshR-truncate', title: target }, target || '—'),
            h('span', { className: 'sshR-device-route-meta sshR-caption' },
              h('span', null, route.lastOkAt
                ? t('routes.lastOk', { time: fmtRelative(route.lastOkAt) || t('routes.never') })
                : t('routes.never')),
              failCount > 0
                ? h('span', { className: 'sshR-device-route-fail' }, t('routes.failCount', { count: String(failCount) }))
                : null,
              route.lastErrorAt
                ? h('span', { className: 'sshR-device-route-fail' },
                    t('routes.lastError', { time: fmtRelative(route.lastErrorAt) || t('routes.never') }))
                : null,
              jumpNode
            )
          ),
          h('div', { className: 'sshR-device-route-actions' },
            h(Btn, {
              size: 'sm',
              kind: 'outline',
              disabled: active || busy || !hostId,
              onClick: () => setDialog({ mode: 'activate', route })
            }, active ? t('routes.current') : t('routes.setCurrent')),
            h(IconBtn, {
              name: 'edit',
              size: 12,
              title: t('common.edit'),
              disabled: busy || !hostId,
              onClick: () => setDialog({ mode: 'edit', route })
            }),
            h(IconBtn, {
              name: 'trash',
              size: 12,
              title: lastRoute ? t('routes.removeLastHint') : t('common.delete'),
              disabled: busy || lastRoute || !hostId,
              onClick: () => setDialog({ mode: 'remove', route })
            })
          )
        )
      }

      const formDialog = dialog && (dialog.mode === 'add' || dialog.mode === 'edit')
        ? h(RouteFormDialog, {
            key: `route-form-${dialog.mode}-${dialog.route?.id || 'new'}`,
            host,
            route: dialog.route || null,
            onClose: () => setDialog(null),
            onSave: saveRoute
          })
        : null

      const activateDialog = dialog?.mode === 'activate'
        ? h(Modal, {
            title: t('routes.activateTitle'),
            onClose: () => setDialog(null),
            footer: [
              h(Btn, { key: 'cancel', kind: 'outline', onClick: () => setDialog(null) }, t('common.cancel')),
              h(Btn, {
                key: 'ok',
                kind: 'primary',
                loading: busy,
                onClick: async () => {
                  const done = await runRoute('activate', { id: dialog.route?.id })
                  if (!done) return
                  setDialog(null)
                  setNotice({ text: t('routes.activated') })
                }
              }, t('routes.activateConfirm'))
            ]
          },
            h('p', { className: 'sshR-device-dialog-text' },
              t('routes.activateBody', {
                name: String(dialog.route?.name || dialog.route?.id || ''),
                target: deviceRouteTarget(dialog.route)
              })),
            deviceFailureRow(actionError, { route: dialog.route || null, hosts: allHosts })
          )
        : null

      const removeDialog = dialog?.mode === 'remove'
        ? h(Modal, {
            title: t('routes.removeTitle'),
            onClose: () => setDialog(null),
            footer: [
              h(Btn, { key: 'cancel', kind: 'outline', onClick: () => setDialog(null) }, t('common.cancel')),
              h(Btn, {
                key: 'ok',
                kind: 'danger',
                loading: busy,
                onClick: async () => {
                  const done = await runRoute('remove', { id: dialog.route?.id })
                  if (done) setDialog(null)
                }
              }, t('routes.removeConfirm'))
            ]
          },
            h('p', { className: 'sshR-device-dialog-text' },
              t('routes.removeBody', {
                name: String(dialog.route?.name || dialog.route?.id || ''),
                target: deviceRouteTarget(dialog.route)
              })),
            deviceFailureRow(actionError, { route: dialog.route || null, hosts: allHosts })
          )
        : null

      const head = h('div', { className: 'sshR-section-head' },
        h('h3', null, t('routes.title')),
        h('div', { className: 'sshR-row' },
          h(Btn, {
            size: 'sm',
            kind: 'primary',
            disabled: !hostId || busy,
            icon: h(Icon, { name: 'plus', size: 12 }),
            onClick: () => setDialog({ mode: 'add', route: null })
          }, t('routes.add'))
        )
      )

      const note = h('p', { className: 'sshR-device-note' }, t('routes.switchNote'))

      if (state.phase === 'loading') {
        return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
          head,
          h('div', { className: 'sshR-panel-loading' }, h(Spinner, { size: 16 }), h('span', null, t('panel.loading')))
        )
      }

      if (state.phase === 'failed') {
        return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
          head,
          deviceFailureRow(state.error, {
            hosts: allHosts,
            fallbackMessage: t('routes.loadFailed'),
            onRetry: reloadBrand
          })
        )
      }

      if (!routes.length) {
        return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
          head,
          h(EmptyState, {
            title: t('routes.emptyTitle'),
            hint: t('routes.emptyHint'),
            action: h(Btn, {
              size: 'sm',
              kind: 'primary',
              disabled: !hostId || busy,
              onClick: () => setDialog({ mode: 'add', route: null })
            }, t('routes.add'))
          }),
          note
        )
      }

      return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
        head,
        h('ul', { className: 'sshR-device-route-list', role: 'list' }, routes.map(row)),
        notice
          ? h('div', { className: 'sshR-device-notice', role: 'status', 'aria-live': 'polite' },
              h(StateDot, { tone: 'success', size: 8 }),
              h('span', { className: 'sshR-device-notice-text' }, notice.text),
              h(Btn, {
                size: 'sm',
                kind: 'outline',
                loading: reconnecting,
                onClick: () => { void reconnect() }
              }, t('routes.reconnectNow'))
            )
          : null,
        actionError && !dialog
          ? deviceFailureRow(actionError, {
              route: routes.find((entry) => entry.id === actionError.routeId) || null,
              hosts: allHosts
            })
          : null,
        note,
        formDialog,
        activateDialog,
        removeDialog
      )
    }
