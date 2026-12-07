// part: 50-settings-section -- settings section helpers (host form, log clock, labels)

    // 0.6.0 B-33: ssh-agent auth labels live with the connection form so the
    // zh/en halves stay paired inside one feature part. i18n-11: `z.authKey` /
    // `z.authPassword` are the short meta labels 35's `hostAuthLabel()` reads
    // next to `z.authAgent`; they were used but never declared, so the picker
    // showed the raw key.
    Object.assign(DICT.zh, {
      'z.authAgent': '使用 ssh-agent',
      'z.authAgentHint': '使用本机 ssh-agent 里已加载的私钥认证，插件不保存任何私钥或口令。请先启动 ssh-agent 并 ssh-add 加载私钥。',
      'z.authKey': '私钥',
      'z.authPassword': '密码'
    })
    Object.assign(DICT.en, {
      'z.authAgent': 'Use ssh-agent',
      'z.authAgentHint': 'Authenticate with a key already loaded in the local ssh-agent; the plugin stores no key or passphrase. Start ssh-agent and add your key with ssh-add first.',
      'z.authKey': 'Key',
      'z.authPassword': 'Password'
    })

    // ── Settings section ───────────────────────────────────────────────────
    function emptyHostForm() {
      return {
        id: '',
        kind: 'ssh',
        name: '',
        host: '',
        port: 22,
        username: 'root',
        authKind: 'password',
        password: '',
        privateKeyPath: '',
        passphrase: '',
        distro: '',
        wslUser: '',
        container: '',
        manualContainer: '',
        dockerMode: 'manual',
        image: '',
        defaultPath: '~',
        hostKeyMode: 'accept-new',
        assetInstallMode: 'local-download-upload'
      }
    }
    function hostToForm(host) {
      return {
        id: host.id,
        kind: host.kind === 'wsl' || host.kind === 'docker' ? host.kind : 'ssh',
        name: host.name || '',
        host: host.host || '',
        port: host.port || 22,
        username: host.username || 'root',
        authKind: host.auth?.kind === 'agent' ? 'agent' : host.auth?.kind === 'key' ? 'key' : 'password',
        password: '',
        privateKeyPath: host.auth?.privateKeyPath || '',
        passphrase: '',
        distro: host.distro || '',
        wslUser: host.user || '',
        container: host.container || '',
        manualContainer: host.container || '',
        dockerMode: host.container ? 'select' : 'manual',
        image: host.image || '',
        defaultPath: host.defaultPath || '~',
        hostKeyMode: host.hostKeyMode || 'accept-new',
        assetInstallMode: host.assetInstallMode || 'local-download-upload'
      }
    }
    function formatLogClock(iso) {
      const date = new Date(iso)
      if (!iso || Number.isNaN(date.getTime())) return ''
      return date.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }

    // 偏好设置开关：用 button 承载 role="switch"，选中态写在 aria-checked 上。
    // F-05: kept on purpose -- `.rem-switch` is still in the style sheet, and the
    // bidirectional class gate would report it as dead CSS if this node lost its
    // last consumer. Removing it means deleting the rules in 30-styles.js too
    // (design-system owner), so that belongs to a styles task, not this one.
    function DeviceSwitch({ checked, disabled, label, onChange }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        className: 'rem-switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        disabled: Boolean(disabled),
        onClick: () => onChange?.(!checked)
      }, h('span', { 'aria-hidden': 'true' }))
    }

