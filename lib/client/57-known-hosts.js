// part: 57-known-hosts -- known-hosts dialog: fingerprints, copy, forget (C.4)
    // Opens from the settings pane. Reuses the 56 dialog stack so Esc/Tab/focus
    // behave exactly like the import dialog and the two can coexist.
    function knownHostsTime(value) {
      const relative = fmtRelative(value)
      return relative || t('common.none')
    }

    // B-27: a fingerprint is one long unbroken token (`SHA256:<base64>`), so
    // two of them side by side cannot be compared by eye. Group the value part
    // in fours; anything that is not a `SHA*:`/`MD5:` fingerprint is left as is
    // instead of being chopped into noise.
    function groupFingerprint(value) {
      const text = String(value == null ? '' : value).trim()
      const match = /^(SHA256|SHA1|SHA512|MD5):(.+)$/iu.exec(text)
      if (!match) return text
      const chunks = match[2].replace(/\s+/gu, '').match(/.{1,4}/gu)
      return chunks ? `${match[1].toUpperCase()}:${chunks.join(' ')}` : text
    }

    function KnownHostsDialog(props) {
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState(null)
      const [entries, setEntries] = useState([])
      const [pending, setPending] = useState([])
      const [query, setQuery] = useState('')
      const [copiedKey, setCopiedKey] = useState('')
      const copyTimer = useRef(0)

      const load = useCallback(async (silent = false) => {
        if (!silent) {
          setLoading(true)
          setLoadError(null)
        }
        try {
          const data = await api('GET', '/ssh-remote/known-hosts')
          setEntries(Array.isArray(data && data.entries) ? data.entries : [])
          setLoading(false)
        } catch (error) {
          setLoading(false)
          if (silent) return
          setLoadError({
            message: errorMessage(error),
            hint: error && error.hint ? error.hint : '',
            code: error && error.code ? error.code : ''
          })
          return
        }
        // B-27: refused fingerprints are supplementary evidence. A transport
        // that cannot report them (older build, restarted pool) must not turn
        // the recorded-keys list into an error, so this fetch degrades to
        // "nothing pending" and leaves the load state alone.
        try {
          const pendingData = await api('GET', '/ssh-remote/known-hosts/pending')
          setPending(Array.isArray(pendingData && pendingData.entries) ? pendingData.entries : [])
        } catch (error) {
          setPending([])
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      useEffect(() => () => {
        if (copyTimer.current) clearTimeout(copyTimer.current)
      }, [])

      const copyEntry = async (entry) => {
        if (!entry.fingerprint) return
        let ok = false
        try {
          // `silent` suppresses the primitive's own notice: this dialog shows
          // exactly one message in its own toast host (UI-A11Y-10).
          ok = await copyText(entry.fingerprint, { silent: true })
        } catch (error) {
          ok = false
        }
        if (!ok) {
          // A failed copy used to look like an ignored click; say so instead.
          sshDialogToast(t('knownHosts.copyFailed'), { tone: 'error' })
          return
        }
        setCopiedKey(entry.hostKey)
        if (copyTimer.current) clearTimeout(copyTimer.current)
        copyTimer.current = setTimeout(() => setCopiedKey(''), 1500)
      }

      const forgetEntry = async (entry) => {
        try {
          const data = await api('POST', '/ssh-remote/known-hosts/forget', { hostKey: entry.hostKey })
          const affected = Array.isArray(data && data.affectedHosts) ? data.affectedHosts : []
          const names = (entry.hosts || [])
            .filter((host) => affected.includes(host.id))
            .map((host) => host.name || host.id)
            .filter(Boolean)
          setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
          sshDialogToast(names.length > 0
            ? t('knownHosts.forgottenDevices', { devices: names.join('、') })
            : t('knownHosts.forgotten'))
          void load(true)
          return { ok: true }
        } catch (error) {
          if (error && error.code === 'known-host-not-found') {
            setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
            sshDialogToast(t('knownHosts.notFoundRefreshed'), { tone: 'warn' })
            void load(true)
            return { ok: true }
          }
          return {
            ok: false,
            message: errorMessage(error),
            code: error && error.code ? error.code : ''
          }
        }
      }

      const openForgetConfirm = (entry) => {
        pushSshDialog({
          render: SshConfirmDialog,
          props: {
            title: t('knownHosts.forgetConfirm.title'),
            body: h(React.Fragment, null,
              h('p', { className: 'sshR-dialog-confirm-text' }, t('knownHosts.forgetConfirm.body')),
              h('p', { className: 'sshR-dialog-confirm-note' },
                entry.hosts && entry.hosts.length > 0
                  ? t('knownHosts.forgetConfirm.affected', { devices: entry.hosts.map((host) => host.name || host.id).join('、') })
                  : t('knownHosts.forgetConfirm.anyHost'))
            ),
            confirmLabel: t('knownHosts.forgetConfirm.confirm'),
            cancelLabel: t('knownHosts.forgetConfirm.cancel'),
            danger: true,
            onConfirm: () => forgetEntry(entry)
          }
        })
      }

      // ── fingerprint confirmation (0.6.0 B-27) ──────────────────────────
      // Confirming a host key is its own step: no input, no credential. The
      // route only reads the device's hostKeyMode, so this dialog never shows
      // a password field and never sends one.
      const confirmEntry = async (entry) => {
        try {
          const data = await api('POST', '/ssh-remote/known-hosts/confirm', { hostKey: entry.hostKey })
          const mode = String(data && data.mode ? data.mode : '')
          if (mode === 'verify') {
            // Strict checking never learns a new key on its own; the record stays.
            sshDialogToast(t('knownHosts.confirmModeVerify'), { tone: 'warn' })
            void load(true)
            return { ok: true }
          }
          if (mode === 'off') {
            // The device does not check host keys, so there is nothing to record.
            sshDialogToast(t('knownHosts.confirmModeOff'), { tone: 'warn' })
            void load(true)
            return { ok: true }
          }
          setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
          sshDialogToast(t('knownHosts.confirmed'))
          void load(true)
          return { ok: true }
        } catch (error) {
          if (error && error.code === 'known-host-not-found') {
            setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
            sshDialogToast(t('knownHosts.notFoundRefreshed'), { tone: 'warn' })
            void load(true)
            return { ok: true }
          }
          return {
            ok: false,
            message: errorMessage(error),
            code: error && error.code ? error.code : ''
          }
        }
      }

      const openFingerprintConfirm = (entry) => {
        pushSshDialog({
          render: SshConfirmDialog,
          props: {
            title: t('knownHosts.confirm.title'),
            body: h(React.Fragment, null,
              h('p', { className: 'sshR-dialog-confirm-text' },
                t('knownHosts.confirm.address', { address: entry.address || entry.hostKey })),
              h('p', { className: 'sshR-dialog-confirm-text' },
                t('knownHosts.confirm.fingerprint', { fingerprint: entry.fingerprint || t('common.none') })),
              h('p', { className: 'sshR-dialog-confirm-note', 'data-testid': 'known-hosts-confirm-not-password' },
                t('knownHosts.confirm.notPassword')),
              h('p', { className: 'sshR-dialog-confirm-note' }, t('knownHosts.confirm.modes'))
            ),
            confirmLabel: t('knownHosts.confirm.confirm'),
            cancelLabel: t('knownHosts.confirm.cancel'),
            onConfirm: () => confirmEntry(entry)
          }
        })
      }

      const close = () => closeSshDialog(props.dialogId, null)
      const needle = query.trim().toLowerCase()
      const filtered = entries.filter((entry) => {
        if (!needle) return true
        const haystack = [
          entry.address,
          entry.host,
          entry.fingerprint,
          entry.algorithm,
          ...(Array.isArray(entry.hosts) ? entry.hosts.map((host) => host.name) : [])
        ].filter(Boolean).join(' ').toLowerCase()
        return haystack.includes(needle)
      })
      const visibleEntries = filtered.slice(0, 200)

      const rowNodes = visibleEntries.map((entry) => h('div', { className: 'sshR-known-row', key: entry.hostKey },
        h('div', { className: 'sshR-known-cell' },
          h('span', { className: 'sshR-known-addr', title: entry.address || entry.hostKey }, entry.address || entry.hostKey),
          h('span', { className: 'sshR-known-addrsub' },
            `${entry.algorithm || t('common.none')} · ${t('knownHosts.lastSeenShort')} ${knownHostsTime(entry.lastSeen)}`)
        ),
        h('div', { className: 'sshR-known-fp' },
          h('span', { className: 'sshR-known-fp-text', title: entry.fingerprint || '' }, entry.fingerprint || t('common.none')),
          // UI-A11Y-11: a record without a fingerprint has nothing to copy, so
          // do not render an unexplained disabled button (disabled controls are
          // not focusable and their title cannot explain itself).
          entry.fingerprint
            ? h(IconBtn, {
                name: copiedKey === entry.hostKey ? 'check' : 'copy',
                title: copiedKey === entry.hostKey ? t('knownHosts.copied') : t('knownHosts.copy'),
                'aria-label': copiedKey === entry.hostKey ? t('knownHosts.copied') : t('knownHosts.copy'),
                size: 14,
                onClick: () => void copyEntry(entry)
              })
            : null,
          copiedKey === entry.hostKey ? h('span', { className: 'sshR-known-copied' }, t('knownHosts.copied')) : null
        ),
        h('span', { className: 'sshR-known-algo', title: entry.algorithm || '' }, entry.algorithm || t('common.none')),
        h('span', { className: 'sshR-known-time', title: entry.firstSeen || '' }, knownHostsTime(entry.firstSeen)),
        h('span', { className: 'sshR-known-time', title: entry.lastSeen || '' }, knownHostsTime(entry.lastSeen)),
        h('div', { className: 'sshR-known-hosts' },
          Array.isArray(entry.hosts) && entry.hosts.length > 0
            ? entry.hosts.map((host) => h(Tag, { tone: 'neutral', key: host.id || host.name }, host.name || host.id))
            : h('span', { className: 'sshR-known-nohost' }, t('common.none'))
        ),
        h('div', { className: 'sshR-known-actions' },
          h(Btn, {
            kind: 'outline',
            size: 'sm',
            title: t('knownHosts.confirm'),
            'aria-label': t('knownHosts.confirmAria'),
            onClick: () => openFingerprintConfirm(entry)
          }, t('knownHosts.confirm')),
          h(IconBtn, {
            name: 'trash',
            title: t('knownHosts.forget'),
            'aria-label': t('knownHosts.forget'),
            onClick: () => openForgetConfirm(entry)
          })
        )
      ))

      const toolbar = h('div', { className: 'sshR-known-toolbar' },
        h('span', { className: 'sshR-known-searchwrap', 'data-autofocus': 'true' },
          h(Input, {
            value: query,
            onChange: setQuery,
            placeholder: t('knownHosts.search'),
            'aria-label': t('knownHosts.search'),
            autoFocus: true,
            className: 'sshR-known-search'
          })
        ),
        h('span', { className: 'sshR-known-count' }, t('knownHosts.count', { count: filtered.length }))
      )

      const listNode = h('div', { className: 'sshR-known-listwrap', tabIndex: 0, role: 'region', 'aria-label': t('knownHosts.title') },
        visibleEntries.length > 0
          ? h(ScrollArea, { className: 'sshR-known-list' },
            h('div', { className: 'sshR-known-head' },
              h('span', null, t('knownHosts.columns.address')),
              h('span', null, t('knownHosts.columns.fingerprint')),
              h('span', null, t('knownHosts.columns.algorithm')),
              h('span', null, t('knownHosts.columns.firstSeen')),
              h('span', null, t('knownHosts.columns.lastSeen')),
              h('span', null, t('knownHosts.columns.hosts')),
              h('span', null, '')
            ),
            rowNodes
          )
          : h(EmptyState, {
            icon: h(Icon, { name: 'server', size: 20 }),
            title: t('knownHosts.empty.title'),
            hint: t('knownHosts.empty.hint')
          })
      )

      const limitNote = filtered.length > 200
        ? h('p', { className: 'sshR-known-limit' }, t('knownHosts.limit', { count: 200 }))
        : null

      // ── pending refusals (0.6.0 B-27) ────────────────────────────────────
      // A refused host key is evidence, not a trust decision: each row shows
      // the recorded and the presented fingerprint, and the action delegates to
      // the device's `hostKeyMode` through the existing confirm route. With no
      // pending rows there is no block at all (no empty box).
      const pendingRows = pending.map((entry) => h('div', {
        className: 'sshR-stack',
        key: entry.hostKey,
        'data-testid': 'known-hosts-pending-row'
      },
      h('div', { className: 'sshR-row' },
        h('span', { className: 'sshR-known-addr', title: entry.address || entry.hostKey },
          entry.address || entry.hostKey),
        h('span', { className: 'sshR-caption' }, knownHostsTime(entry.at))
      ),
      h('div', { className: 'sshR-panel-field' },
        h('span', { className: 'sshR-panel-field-label' }, t('knownHosts.pending.expected')),
        h('span', { className: 'sshR-known-fp-text', title: entry.expected || t('common.none') },
          groupFingerprint(entry.expected) || t('common.none'))
      ),
      h('div', { className: 'sshR-panel-field' },
        h('span', { className: 'sshR-panel-field-label' }, t('knownHosts.pending.presented')),
        h('span', { className: 'sshR-known-fp-text', title: entry.presented || t('common.none') },
          groupFingerprint(entry.presented) || t('common.none'))
      ),
      h('div', { className: 'sshR-known-actions' },
        h(Btn, {
          kind: 'outline',
          size: 'sm',
          title: t('knownHosts.pending.apply'),
          'aria-label': t('knownHosts.pending.apply'),
          onClick: () => void confirmEntry(entry)
        }, t('knownHosts.pending.apply'))
      )
      ))

      const pendingNodes = pending.length > 0
        ? h('div', {
          className: 'sshR-section sshR-stack',
          'data-testid': 'known-hosts-pending',
          'aria-label': t('knownHosts.pending.title')
        },
        h('div', { className: 'sshR-section-head' },
          h(Icon, { name: 'alert', size: 14 }),
          h('strong', null, t('knownHosts.pending.title'))
        ),
        h('p', {
          className: 'sshR-dialog-confirm-note',
          'data-testid': 'known-hosts-pending-not-password'
        }, t('knownHosts.pending.note')),
        // The transport keeps at most 20 refusals; the list scrolls inside the
        // block so a burst of mismatches cannot push the recorded keys out of
        // the card (the shell has no height of its own).
        h('div', { className: 'sshR-stack', style: { maxHeight: '40vh', overflowY: 'auto' } }, pendingRows)
        )
        : null

      const bodyNode = loading
        ? h('div', { className: 'sshR-dialog-state' },
          h(Spinner, { size: 16 }),
          h('span', { className: 'sshR-dialog-state-text' }, t('knownHosts.loading')))
        : loadError
          ? h('div', { className: 'sshR-dialog-state' },
            h(ErrorRow, {
              message: t('knownHosts.error.read'),
              detail: loadError.hint || loadError.message || undefined,
              code: loadError.code || undefined
            }),
            h('div', { className: 'sshR-dialog-state-actions' },
              h(Btn, { kind: 'default', onClick: () => void load() }, t('common.retry')),
              h(Btn, { kind: 'outline', onClick: close }, t('knownHosts.close'))
            ))
          : h('div', { className: 'sshR-known' },
            toolbar,
            // B-27: the fingerprint layer states up front that it is not a
            // login step, so nobody looks for a password box here.
            h('p', { className: 'sshR-dialog-confirm-note', 'data-testid': 'known-hosts-not-password' },
              t('knownHosts.note.notPassword')),
            pendingNodes,
            limitNote,
            listNode
          )

      return h(SshDialogShell, {
        title: t('knownHosts.title'),
        subtitle: t('knownHosts.subtitle'),
        width: 720,
        isTop: props.isTop,
        onClose: close,
        actions: h(IconBtn, {
          name: 'rotate',
          title: t('knownHosts.refresh'),
          'aria-label': t('knownHosts.refresh'),
          onClick: () => void load(true)
        }),
        footer: h('div', { className: 'sshR-dialog-foot-actions' },
          h(Btn, { kind: 'outline', onClick: close }, t('knownHosts.close'))
        )
      }, bodyNode)
    }

    /** Public entry for C.4; resolves null when the dialog closes. */
    function openKnownHostsDialog() {
      return pushSshDialog({ render: KnownHostsDialog }).result
    }

    Object.assign(DICT.zh, {
      'knownHosts.title': '已知主机',
      'knownHosts.subtitle': '第一次连接某台设备时记录的主机密钥指纹。',
      'knownHosts.search': '筛选地址、指纹或设备名',
      'knownHosts.refresh': '刷新',
      'knownHosts.close': '关闭',
      'knownHosts.count': '共 {count} 条',
      'knownHosts.limit': '记录较多，这里只显示最近 {count} 条。',
      'knownHosts.columns.address': '地址',
      'knownHosts.columns.fingerprint': '指纹',
      'knownHosts.columns.algorithm': '算法',
      'knownHosts.columns.firstSeen': '首次记录',
      'knownHosts.columns.lastSeen': '最近记录',
      'knownHosts.columns.hosts': '相关设备',
      'knownHosts.lastSeenShort': '最近',
      'knownHosts.copy': '复制指纹',
      'knownHosts.copied': '已复制',
      'knownHosts.copyFailed': '复制指纹失败：请手动选中指纹文本复制。',
      'knownHosts.confirm': '确认指纹',
      'knownHosts.confirmAria': '确认这台设备的主机密钥指纹',
      'knownHosts.confirm.title': '确认主机密钥指纹？',
      'knownHosts.confirm.address': '地址：{address}',
      'knownHosts.confirm.fingerprint': '已记录的指纹：{fingerprint}',
      'knownHosts.confirm.notPassword': '这一步不是密码：确认指纹不需要、也不接受任何密码或口令，设备的登录凭据不会被改动。',
      'knownHosts.confirm.modes': '确认后按下一次连接时该设备的主机密钥校验方式处理：首次信任会记住新指纹；严格校验不会自动信任；关闭校验不记录指纹。',
      'knownHosts.confirm.confirm': '确认指纹',
      'knownHosts.confirm.cancel': '取消',
      'knownHosts.confirmed': '已确认指纹；下次连接会按设备的校验方式重新记住它。',
      'knownHosts.confirmModeVerify': '这台设备是严格校验（verify）：确认指纹不会自动信任新密钥。先把该设备改成「首次信任」连一次，再改回严格校验。',
      'knownHosts.confirmModeOff': '这台设备关闭了主机密钥校验：不记录指纹，也不需要确认。',
      'knownHosts.note.notPassword': '这一步不是密码：确认指纹和登录是两个步骤，确认指纹不需要、也不接受密码或口令。',
      'knownHosts.pending.title': '待确认的主机密钥',
      'knownHosts.pending.note': '确认指纹不是密码：这一步不需要、也不接受任何密码或口令，设备的登录凭据不会被改动。严格校验（verify）的设备不会静默信任新密钥——确认只会按设备的校验方式处理，只有「首次信任」会在下一次连接时记住它。',
      'knownHosts.pending.expected': '已记录',
      'knownHosts.pending.presented': '对方出示',
      'knownHosts.pending.apply': '按当前校验方式处理',
      'knownHosts.forget': '删除',
      'knownHosts.forgetConfirm.title': '删除主机密钥指纹？',
      'knownHosts.forgetConfirm.body': '删除后，下次连接这台设备会重新确认主机密钥指纹；已连接的会话不受影响。',
      'knownHosts.forgetConfirm.affected': '涉及设备：{devices}',
      'knownHosts.forgetConfirm.anyHost': '没有匹配的已保存设备。',
      'knownHosts.forgetConfirm.confirm': '删除',
      'knownHosts.forgetConfirm.cancel': '取消',
      'knownHosts.forgotten': '已删除主机密钥指纹，下次连接会重新确认。',
      'knownHosts.forgottenDevices': '已删除主机密钥指纹；{devices} 下次连接会重新确认。',
      'knownHosts.notFoundRefreshed': '这条记录已经不存在，列表已刷新。',
      'knownHosts.loading': '正在读取已知主机…',
      'knownHosts.error.read': '读取已知主机失败',
      'knownHosts.empty.title': '还没有记录过主机密钥指纹；第一次连接时会按设备的校验方式处理。',
      'knownHosts.empty.hint': '连接过的设备会自动出现在这里。',
      'knownHosts.confirm.wizardNoPending': '没找到这台设备待确认的指纹。请先重试连接以刷新待确认列表，或到「已知主机」里手动核对。',
      'knownHosts.confirm.wizardReconnecting': '新的指纹已接受，正在重新连接…'
    })
    Object.assign(DICT.en, {
      'knownHosts.title': 'Known hosts',
      'knownHosts.subtitle': 'Host key fingerprints recorded the first time a device was trusted.',
      'knownHosts.search': 'Filter by address, fingerprint or device',
      'knownHosts.refresh': 'Refresh',
      'knownHosts.close': 'Close',
      'knownHosts.count': '{count} entries',
      'knownHosts.limit': 'Too many records; showing the latest {count}.',
      'knownHosts.columns.address': 'Address',
      'knownHosts.columns.fingerprint': 'Fingerprint',
      'knownHosts.columns.algorithm': 'Algorithm',
      'knownHosts.columns.firstSeen': 'First seen',
      'knownHosts.columns.lastSeen': 'Last seen',
      'knownHosts.columns.hosts': 'Devices',
      'knownHosts.lastSeenShort': 'Last seen',
      'knownHosts.copy': 'Copy fingerprint',
      'knownHosts.copied': 'Copied',
      'knownHosts.copyFailed': 'Could not copy the fingerprint; select the text and copy it manually.',
      'knownHosts.confirm': 'Confirm fingerprint',
      'knownHosts.confirmAria': 'Confirm the host key fingerprint of this device',
      'knownHosts.confirm.title': 'Confirm this host key fingerprint?',
      'knownHosts.confirm.address': 'Address: {address}',
      'knownHosts.confirm.fingerprint': 'Recorded fingerprint: {fingerprint}',
      'knownHosts.confirm.notPassword': 'This step is not a password: confirming a fingerprint needs no password or passphrase and never changes the device credentials.',
      'knownHosts.confirm.modes': 'After confirming, the next connection follows this device host key check mode: trust on first use remembers the new key, strict never trusts it automatically, and off records no fingerprint.',
      'knownHosts.confirm.confirm': 'Confirm fingerprint',
      'knownHosts.confirm.cancel': 'Cancel',
      'knownHosts.confirmed': 'Fingerprint confirmed; the next connection remembers it again according to the device mode.',
      'knownHosts.confirmModeVerify': 'This device uses strict host key checking (verify), which never trusts a new key automatically. Switch it to trust on first use for one connection, then back to strict.',
      'knownHosts.confirmModeOff': 'Host key checking is off for this device: no fingerprint is recorded and nothing needs confirming.',
      'knownHosts.note.notPassword': 'This step is not a password: confirming a fingerprint and signing in are separate, and confirming needs no password or passphrase.',
      'knownHosts.pending.title': 'Host keys waiting to be confirmed',
      'knownHosts.pending.note': 'Confirming a fingerprint is not a password: this step needs no password or passphrase and accepts none, and the device credentials are never changed. A device on strict checking (verify) never silently trusts a new key — confirming only follows the device check mode, and only trust on first use remembers the key on the next connection.',
      'knownHosts.pending.expected': 'Recorded',
      'knownHosts.pending.presented': 'Presented',
      'knownHosts.pending.apply': 'Handle with the current check mode',
      'knownHosts.forget': 'Delete',
      'knownHosts.forgetConfirm.title': 'Delete this host key fingerprint?',
      'knownHosts.forgetConfirm.body': 'After deletion, the next connection to this device will re-confirm its host key fingerprint; sessions that are already connected are unaffected.',
      'knownHosts.forgetConfirm.affected': 'Affected devices: {devices}',
      'knownHosts.forgetConfirm.anyHost': 'No saved device matches this address.',
      'knownHosts.forgetConfirm.confirm': 'Delete',
      'knownHosts.forgetConfirm.cancel': 'Cancel',
      'knownHosts.forgotten': 'Host key fingerprint deleted; the next connection will re-confirm it.',
      'knownHosts.forgottenDevices': 'Host key fingerprint deleted; {devices} will re-confirm it on the next connection.',
      'knownHosts.notFoundRefreshed': 'That record no longer exists; the list was refreshed.',
      'knownHosts.loading': 'Reading known hosts…',
      'knownHosts.error.read': 'Could not read known hosts',
      'knownHosts.empty.title': 'No host key fingerprints recorded yet; the first connection follows the device host key check mode.',
      'knownHosts.empty.hint': 'Devices you connect to will appear here.',
      'knownHosts.confirm.wizardNoPending': 'No fingerprint is waiting for this device. Retry the connection to refresh the pending list, or check it by hand in Known hosts.',
      'knownHosts.confirm.wizardReconnecting': 'New fingerprint accepted; reconnecting…'
    })

    exports.openKnownHostsDialog = openKnownHostsDialog