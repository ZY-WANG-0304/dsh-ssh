// part: 52-hosts-pane -- PanelRoot: panel state owner, list/detail routing, host form and confirms

    // 0.6.0 W2 / B-27: the host-key checking mode is a first-class control on the
    // connection form (previously it was only shown in diagnostics). The three
    // option labels reuse `settings.hostKey*`; this hint spells out the default
    // and the risk without ever recommending "off".
    //
    // The dictionary labels carry the ssh token in parentheses (`首次信任
    // （accept-new）`), which is 146px wide at 13px and pushed the segmented
    // track to ~550px inside a 332px column -- the horizontal scrollbar the
    // user reported. 10/11-i18n-*.js are not writable, so the three labels are
    // overridden here to the bare mode name and the tokens move into the hint,
    // which still maps every button to its ssh config value.
    Object.assign(DICT.zh, {
      'settings.hostKeyAcceptNew': '首次信任',
      'settings.hostKeyVerify': '严格校验',
      'settings.hostKeyOff': '关闭',
      'settings.hostKeyHint': '默认「首次信任」（accept-new）：首次连接会记住主机密钥，之后若发现密钥变化就拒绝连接。「严格校验」（verify）只接受已记住的密钥。只有在你完全了解风险时，才选择「关闭」（off）来关闭校验。'
    })
    Object.assign(DICT.en, {
      'settings.hostKeyAcceptNew': 'Trust on first use',
      'settings.hostKeyVerify': 'Strict',
      'settings.hostKeyOff': 'Off',
      'settings.hostKeyHint': 'Default "Trust on first use" (accept-new): the host key is remembered on first connect, and any later change is rejected. "Strict" (verify) accepts only an already known key. Only choose "Off" (off) if you fully understand the risk.'
    })

    // U-05 (Wave 7B): the connection card reused the old wizard's `z.validation.*`
    // copy for the rules the wizard already had. The ssh user-name character set
    // was only checked by the Host until now (it rejects it with a Chinese
    // sentence, so the English UI showed the raw Chinese text); the card checks
    // it up front and needs its own pair here. 10/11-i18n-*.js stay frozen.
    Object.assign(DICT.zh, {
      'panel.hostForm.usernameInvalid': '用户名不能包含空白字符、冒号、斜杠或 @，且长度不能超过 64 个字符。'
    })
    Object.assign(DICT.en, {
      'panel.hostForm.usernameInvalid': 'The username cannot contain whitespace, colons, slashes or the @ sign, and must be at most 64 characters.'
    })

    // ── create/edit connection form ────────────────────────────────────────
    // Preserves the legacy connection form (kind, host/port, WSL distro/user,
    // Docker container, username, password/private-key auth) but drawn with the
    // frozen primitives. Saving goes through the same `/hosts/save` payload as
    // before, including hostKeyMode.
    let hostFormUid = 0

    // U-05 (Wave 7B): the 新建连接 card used to submit whatever was typed, so an
    // empty form reached POST /ssh-remote/hosts/save and the Host answered 400
    // `host is required`. The card rendered that raw English sentence at the top
    // and marked no field, so nothing told the user which control to fix.
    //
    // The rules below are the old wizard's (67-dialog-flow) rules, so both
    // connection forms validate alike, plus the shapes this card already had:
    // an empty port means "use the default 22" (that is what the payload does),
    // and a username that is present must be a legal ssh user name (the Host
    // rejects an illegal one with a Chinese sentence). The wizard's frozen
    // `z.validation.*` copy is reused wherever it exists.
    //
    // `code` is a form-local label for the field's code chip only. It never
    // crosses the wire and is not a wire error code, so it deliberately does not
    // appear in lib/errors.js ERROR_CATALOG (that catalog is for thrown errors).
    function panelHostFormValidation(form, { isCreate = false } = {}) {
      const errors = {}
      const value = (key) => String(form?.[key] ?? '')
      const kind = form?.kind === 'wsl' || form?.kind === 'docker' ? form.kind : 'ssh'
      // Editing an existing device keeps its name; a new one may fall back to the
      // address exactly like the payload below.
      if (form?.id && !value('name').trim()) {
        errors.name = { code: 'device-name-required', message: t('settings.deviceNameRequired') }
      }
      if (kind === 'wsl') {
        if (value('wslUser').trim() && typeof isValidWslUserClient === 'function' && !isValidWslUserClient(form.wslUser)) {
          errors.wslUser = { code: 'wsl-user-invalid', message: t('z.wslInvalidUser') }
        }
        return errors
      }
      if (kind === 'docker') {
        if (!value('container').trim()) errors.container = { code: 'container-required', message: t('z.dockerRequired') }
        return errors
      }
      if (!value('host').trim()) errors.host = { code: 'host-required', message: t('z.validation.host') }
      // An empty port takes the default 22 (the payload below does the same); a
      // typed port has to be a real TCP port, the wizard's 1..65535 rule.
      const rawPort = value('port').trim()
      if (rawPort) {
        const port = Number(rawPort)
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          errors.port = { code: 'port-invalid', message: t('z.validation.port') }
        }
      }
      const username = value('username').trim()
      if (!username) {
        errors.username = { code: 'username-required', message: t('z.validation.username') }
      } else if (username.length > 64 || /[\s@:/\\]/u.test(username)) {
        errors.username = { code: 'username-invalid', message: t('panel.hostForm.usernameInvalid') }
      }
      const authKind = form?.authKind === 'key' || form?.authKind === 'agent' ? form.authKind : 'password'
      if (authKind === 'key' && !value('privateKeyPath').trim()) {
        errors.privateKey = { code: 'private-key-required', message: t('z.validation.key') }
      }
      // Blank means "keep the saved password" on edit, so only a new device needs
      // the credential up front (same rule as the old wizard).
      if (authKind === 'password' && isCreate && !value('password')) {
        errors.password = { code: 'password-required', message: t('z.validation.password') }
      }
      return errors
    }

    /**
     * Move focus to the first invalid control, in the order the card renders
     * them. Returns the field key or '' so the caller can check the outcome in
     * tests; the browser focus itself is not observable there otherwise.
     *
     * B1/W7d: the list below is keyed by the validation key (the form key), but
     * two controls render a kebab-case DOM id (`wslUser` → `wsl-user`,
     * `privateKey` → `private-key`). Passing the validation key straight to
     * `fieldId()` makes `getElementById` return null, so focus() silently did
     * nothing for those two fields. Each entry carries the actual id suffix.
     */
    function focusPanelHostFormError(errors, fieldId) {
      if (!errors || typeof fieldId !== 'function') return ''
      // [validation key, rendered input id suffix] in card order.
      const order = [
        ['name', 'name'],
        ['host', 'host'],
        ['port', 'port'],
        ['username', 'username'],
        ['password', 'password'],
        ['privateKey', 'private-key'],
        ['wslUser', 'wsl-user'],
        ['container', 'container']
      ]
      const entry = order.find(([key]) => errors[key])
      if (!entry) return ''
      const key = entry[0]
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return ''
      const target = document.getElementById(fieldId(entry[1]))
      if (target && typeof target.focus === 'function') {
        target.focus()
        return key
      }
      return ''
    }

    // Compact per-field error line under a control: the old wizard's
    // `.rem-field-err` look, the localized message and the form-local code chip.
    // 62's FieldError renders the same class but has no code slot, so the small
    // wrapper lives here (the class/shape are still the shared ones).
    function PanelFieldError({ id, message, code }) {
      if (!message) return null
      return h('p', { id, className: 'rem-field-err', role: 'alert' },
        h(Icon, { name: 'alert', size: 14 }),
        h('span', null, message),
        code
          ? h('span', {
              className: 'rem-pillchip',
              title: code,
              style: { height: '18px', padding: '0 6px', fontSize: '11px', marginLeft: 'auto', cursor: 'default' }
            }, code)
          : null
      )
    }

    // A code-less 400 can still carry one of the Host's raw English request
    // validations (lib/targets.js). The local checks above normally catch both,
    // but an older or newer Host must not put an English sentence on a Chinese
    // card: map the known message back to the same localized copy and remember
    // which field it names, so the error row and the field agree.
    function panelHostServerFailure(failure) {
      const info = panelErrorOf(failure)
      const known = {
        'host is required': { field: 'host', code: 'host-required', key: 'z.validation.host' },
        'private key path is required': { field: 'privateKey', code: 'private-key-required', key: 'z.validation.key' }
      }[info.message]
      if (!known) return { ...info, field: '' }
      return { ...info, field: known.field, code: known.code, message: t(known.key) }
    }

    function PanelHostForm({ mode = 'edit', host = null, onClose, onSaved } = {}) {
      const initial = host && typeof hostToForm === 'function'
        ? hostToForm(host)
        : (typeof emptyHostForm === 'function' ? emptyHostForm() : {})
      const [form, setForm] = useState(initial)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      // U-05: field-keyed validation errors ({code, message}), rendered under the
      // matching control. The shape is also what the old wizard's `errors` state
      // holds, so the two forms behave the same.
      const [fieldErrors, setFieldErrors] = useState({})
      const update = (patch) => {
        // Editing a field or switching the kind/auth branch clears the errors
        // that no longer apply; the next submit re-runs the whole table.
        setFieldErrors((old) => {
          if (patch.kind || patch.authKind) return {}
          const formKeys = {
            name: 'name',
            host: 'host',
            port: 'port',
            username: 'username',
            password: 'password',
            privateKeyPath: 'privateKey',
            wslUser: 'wslUser',
            container: 'container'
          }
          let next = old
          for (const [key, errorKey] of Object.entries(formKeys)) {
            if (!(key in patch) || !old[errorKey]) continue
            if (next === old) next = { ...old }
            delete next[errorKey]
          }
          return next
        })
        setForm((old) => ({ ...old, ...patch }))
      }
      const isCreate = mode === 'create'
      // UI-A11Y-01: every Field label points at its own control. The per-mount
      // suffix keeps ids unique when the settings page and the sidebar panel both
      // keep a form mounted.
      const uidRef = useRef(0)
      if (!uidRef.current) {
        hostFormUid += 1
        uidRef.current = hostFormUid
      }
      const fieldId = (name) => `sshR-host-form-${uidRef.current}-${name}`
      const fieldInvalid = (key) => Boolean(fieldErrors[key])
      const fieldErrorId = (key) => fieldId(`${key}-error`)
      const fieldErrorNode = (key) => {
        const failure = fieldErrors[key]
        if (!failure) return null
        return h(PanelFieldError, { id: fieldErrorId(key), message: failure.message, code: failure.code })
      }
      const fieldValidationProps = (key) => ({
        invalid: fieldInvalid(key),
        // Explicit on purpose: the shell Input atom and the fallback <input>
        // both map `invalid` to aria-invalid, but keeping the attribute in the
        // tree also proves the two lanes agree.
        'aria-invalid': fieldInvalid(key) ? 'true' : 'false',
        'aria-describedby': fieldInvalid(key) ? fieldErrorId(key) : undefined
      })
      const kinds = [{ value: 'ssh', label: t('z.ssh') }]
      if (typeof supportsWsl === 'function' && supportsWsl()) kinds.push({ value: 'wsl', label: t('z.wsl') })
      kinds.push({ value: 'docker', label: t('z.docker') })
      const save = async () => {
        if (busy) return
        const invalid = panelHostFormValidation(form, { isCreate })
        setFieldErrors(invalid)
        if (Object.keys(invalid).length > 0) {
          // Client-side block: nothing is sent, the first invalid control takes
          // the focus and the message sits next to its field.
          setError(null)
          focusPanelHostFormError(invalid, fieldId)
          return
        }
        setBusy(true)
        setError(null)
        try {
          const kind = form.kind
          const payload = {
            id: form.id || undefined,
            kind,
            name: form.name || form.host || form.distro || form.container,
            host: kind === 'wsl' ? form.distro : kind === 'docker' ? form.container : form.host,
            port: Number(form.port) || 22,
            username: kind === 'wsl' ? form.wslUser : form.username,
            user: kind === 'docker' ? form.username : form.wslUser,
            distro: form.distro,
            container: form.container,
            image: form.image,
            auth: form.authKind === 'agent'
              ? { kind: 'agent' }
              : form.authKind === 'key'
                ? { kind: 'key', privateKeyPath: form.privateKeyPath, passphrase: form.passphrase || undefined }
                : { kind: 'password', password: form.password || undefined },
            defaultPath: form.defaultPath || '~',
            hostKeyMode: form.hostKeyMode || 'accept-new'
          }
          await panelStore.saveHost(payload)
          onSaved?.()
          onClose?.()
        } catch (failure) {
          // The client check above only covers what the card knows; every Host
          // answer still reaches the user through the shared error row.
          const mapped = panelHostServerFailure(failure)
          setError(mapped)
          if (mapped.field) {
            const next = { [mapped.field]: { code: mapped.code, message: mapped.message } }
            setFieldErrors(next)
            focusPanelHostFormError(next, fieldId)
          }
        } finally {
          setBusy(false)
        }
      }
      return h(Modal, {
        open: true,
        // The default card is 380px, i.e. a 332px content column once the 24px
        // gutters are taken off -- too narrow for the two-column host/port row
        // and the three-way host-key control (402px at the widest English
        // label). 560 selects the existing `rem-primitive-modal-medium`
        // bucket, which is the one width that renders the same (560px) on both
        // the primitives and the fallback path; 640 would fall into the
        // `-wide` bucket and render 760px there instead.
        width: 560,
        title: isCreate ? t('panel.new') : t('settings.editConnectionTitle'),
        subtitle: isCreate ? undefined : t('settings.editConnectionDescription'),
        onClose: () => { if (!busy) onClose?.() },
        footer: [
          h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, onClick: () => onClose?.() }, t('settings.cancel')),
          h(Btn, { key: 'save', kind: 'primary', loading: busy, onClick: () => void save() }, busy ? t('settings.saving') : t('settings.saveChanges'))
        ]
      },
        h('div', { className: 'sshR-panel-form' },
          error ? h(ErrorRow, { message: error.message, detail: error.hint, code: error.code }) : null,
          isCreate
            ? h(Field, { label: t('z.type') }, h(SegmentedControl, {
                options: kinds,
                value: form.kind,
                label: t('z.type'),
                onChange: (kind) => update({ kind })
              }))
            : null,
          h('div', { className: 'sshR-panel-form-stack' },
            h(Field, { label: t('settings.deviceName'), htmlFor: fieldId('name') },
              h(Input, {
                id: fieldId('name'),
                value: form.name || '',
                autoFocus: isCreate,
                onChange: (value) => update({ name: value }),
                ...fieldValidationProps('name')
              }),
              fieldErrorNode('name')
            ),
            form.kind === 'ssh'
              ? h('div', { className: 'sshR-panel-form-grid sshR-panel-form-grid-port' },
                  h(Field, { label: t('settings.host'), htmlFor: fieldId('host') },
                    h(Input, {
                      id: fieldId('host'),
                      value: form.host || '',
                      placeholder: t('z.hostPlaceholder'),
                      onChange: (value) => update({ host: value }),
                      ...fieldValidationProps('host')
                    }),
                    fieldErrorNode('host')
                  ),
                  h(Field, { label: t('settings.port'), htmlFor: fieldId('port') },
                    h(Input, {
                      id: fieldId('port'),
                      value: form.port || '',
                      inputMode: 'numeric',
                      placeholder: '22',
                      onChange: (value) => update({ port: value }),
                      ...fieldValidationProps('port')
                    }),
                    fieldErrorNode('port')
                  )
                )
              : null
          ),
          form.kind === 'wsl' && (typeof supportsWsl !== 'function' || supportsWsl())
            ? h('div', { className: 'sshR-panel-form-grid' },
                h(Field, { label: t('z.wslDistro'), htmlFor: fieldId('wsl-distro') },
                  h(Input, {
                    id: fieldId('wsl-distro'),
                    value: form.distro || '',
                    placeholder: t('z.wslDefaultDistro'),
                    onChange: (value) => update({ distro: value })
                  })
                ),
                h(Field, { label: t('z.wslUser'), htmlFor: fieldId('wsl-user') },
                  h(Input, {
                    id: fieldId('wsl-user'),
                    value: form.wslUser || '',
                    placeholder: t('z.wslDefaultUser'),
                    onChange: (value) => update({ wslUser: value }),
                    ...fieldValidationProps('wslUser')
                  }),
                  fieldErrorNode('wslUser')
                )
              )
            : null,
          form.kind === 'docker'
            ? h(Field, { label: t('z.dockerContainer'), htmlFor: fieldId('container') },
                h(Input, {
                  id: fieldId('container'),
                  value: form.container || '',
                  placeholder: t('z.dockerContainerPlaceholder'),
                  onChange: (value) => update({ container: value }),
                  ...fieldValidationProps('container')
                }),
                fieldErrorNode('container')
              )
            : null,
          form.kind === 'ssh'
            ? h(Field, { label: t('settings.username'), htmlFor: fieldId('username') },
                h(Input, {
                  id: fieldId('username'),
                  value: form.username || '',
                  placeholder: t('z.usernamePlaceholder'),
                  onChange: (value) => update({ username: value }),
                  ...fieldValidationProps('username')
                }),
                fieldErrorNode('username')
              )
            : null,
          form.kind === 'ssh'
            ? h(Field, { label: t('z.auth') }, h(SegmentedControl, {
                options: [
                  { value: 'password', label: t('z.password') },
                  { value: 'key', label: t('z.privateKey') },
                  { value: 'agent', label: t('z.authAgent') }
                ],
                value: form.authKind,
                label: t('z.auth'),
                onChange: (authKind) => update({ authKind })
              }))
            : null,
          form.kind === 'ssh' && form.authKind === 'agent'
            ? h('p', { className: 'rem-hint' }, t('z.authAgentHint'))
            : null,
          form.kind === 'ssh' && form.authKind === 'password'
            ? h(Field, { label: t('z.password'), htmlFor: fieldId('password') },
                h(PasswordInput, {
                  id: fieldId('password'),
                  value: form.password || '',
                  placeholder: form.id ? t('settings.keepSavedSecret') : t('z.passwordPlaceholder'),
                  onChange: (value) => update({ password: value }),
                  ...fieldValidationProps('password')
                }),
                fieldErrorNode('password')
              )
            : null,
          form.kind === 'ssh' && form.authKind === 'key'
            ? h('div', { className: 'sshR-panel-form-grid' },
                h(Field, { label: t('z.privateKey'), htmlFor: fieldId('private-key') },
                  h(Input, {
                    id: fieldId('private-key'),
                    value: form.privateKeyPath || '',
                    placeholder: t('z.keyPlaceholder'),
                    onChange: (value) => update({ privateKeyPath: value }),
                    ...fieldValidationProps('privateKey')
                  }),
                  fieldErrorNode('privateKey')
                ),
                h(Field, { label: t('z.passphrase'), htmlFor: fieldId('passphrase') },
                  h(PasswordInput, {
                    id: fieldId('passphrase'),
                    value: form.passphrase || '',
                    placeholder: t('z.passphrasePlaceholder'),
                    onChange: (value) => update({ passphrase: value })
                  })
                )
              )
            : null,
          form.kind === 'ssh'
            ? h(Field, { label: t('settings.hostKey') }, h(SegmentedControl, {
                options: [
                  { value: 'accept-new', label: t('settings.hostKeyAcceptNew') },
                  { value: 'verify', label: t('settings.hostKeyVerify') },
                  { value: 'off', label: t('settings.hostKeyOff') }
                ],
                value: form.hostKeyMode || 'accept-new',
                label: t('settings.hostKey'),
                onChange: (hostKeyMode) => update({ hostKeyMode })
              }))
            : null,
          form.kind === 'ssh'
            ? h('p', { className: 'rem-hint' }, t('settings.hostKeyHint'))
            : null
        )
      )
    }

    // ── panel root ─────────────────────────────────────────────────────────
    // UI-A11Y-06: an error/notice toast disappears by itself, but a screen
    // reader only announces a live region that already existed when its text
    // changes. Keep one permanent off-screen status node; errors stay longer
    // (8 s) than routine confirmations (3.2 s) so they can be re-read.
    const PANEL_FLASH_MS = 3200
    const PANEL_FLASH_ERROR_MS = 8000

    function PanelRoot({
      surface = 'settings',
      openPanel,
      openNativeWorkspace,
      openSettings,
      refreshToken = 0,
      onChanged
    } = {}) {
      const snapshot = usePanelSurface()
      const ui = usePanelUiState()
      const platform = useBackendPlatform()
      const [form, setForm] = useState(null)
      const [removeHost, setRemoveHost] = useState(null)
      const [confirmAction, setConfirmAction] = useState(null)
      const [job, setJob] = useState(null)
      const [diagHost, setDiagHost] = useState(null)
      const [flash, setFlash] = useState('')
      // Routine confirmations vanish quickly; an error keeps its toast longer.
      const [flashSticky, setFlashSticky] = useState(false)
      const [busy, setBusy] = useState(false)
      const [modalError, setModalError] = useState(null)

      // The backend platform decides whether WSL devices are visible; refresh it
      // once per mount like the old page did.
      useEffect(() => {
        let alive = true
        api('GET', '/ssh-remote/discover?kind=none')
          .then((data) => {
            if (alive && data?.platform) setBackendPlatform(data.platform)
          })
          .catch(() => {})
        return () => { alive = false }
      }, [refreshToken])

      // Clicking the sidebar icon or opening the panel from the shell is a fresh
      // entry: land on the list page unless a caller just navigated to a device
      // (openPanel with a deviceId sets the navigation timestamp). The settings
      // section is not a panel page, so it never resets the route.
      useEffect(() => {
        if (surface !== 'main' && surface !== 'sidebar') return
        if (panelStore.hasRecentNavigation(2000)) return
        if (panelStore.getState().view === 'detail') panelStore.showList()
      }, [surface])

      useEffect(() => {
        if (!flash) return undefined
        const timer = setTimeout(() => setFlash(''), flashSticky ? PANEL_FLASH_ERROR_MS : PANEL_FLASH_MS)
        return () => clearTimeout(timer)
      }, [flash, flashSticky])

      const flashError = (failure) => {
        const info = panelErrorOf(failure)
        setFlashSticky(true)
        setFlash(info.hint ? `${info.message} · ${info.hint}` : info.message)
      }
      // Non-error feedback from child surfaces: resets the longer error linger.
      const showFlash = (message) => {
        setFlashSticky(false)
        setFlash(String(message || ''))
      }
      const refreshRows = () => {
        if (typeof loadRowMeta === 'function') {
          Promise.resolve(loadRowMeta(true))
            .then(() => {
              if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate(true)
            })
            .catch(() => {})
        }
        onChanged?.()
      }

      const settings = panelSettingsOf(snapshot)
      const selectedHost = panelHostOf(snapshot, ui.selectedDeviceId)
      const openCreate = () => { setModalError(null); setForm({ mode: 'create', host: null }) }
      const openEdit = (host) => { setModalError(null); setForm({ mode: 'edit', host }) }
      const openRemove = (host) => { setModalError(null); setRemoveHost(host) }
      const openAction = (host, op) => { setModalError(null); setConfirmAction({ host, op }) }

      const actionTitle = (op) => op === 'stop'
        ? t('device.stopRemoteService')
        : op === 'restart'
          ? t('device.restartRemoteService')
          : op === 'reinstall'
            ? t('device.reinstallRemoteService')
            : op === 'connect'
              ? t('device.connect')
              : t('device.disconnect')

      const runHostAction = async (host, op) => {
        setBusy(true)
        setModalError(null)
        try {
          const result = await panelStore.hostAction(host.id, op, {
            version: panelExpectedVersion(settings) || undefined
          })
          if (result?.jobId && typeof JobModal === 'function') {
            setJob({ jobId: result.jobId, title: actionTitle(op), hostId: host.id })
          } else {
            refreshRows()
          }
          // F.5: a user-driven connect/reconnect starts the saved forwards for
          // that device; 65 dedupes against the automatic online transition.
          if ((op === 'connect' || op === 'reconnect') && typeof requestForwardsAutostart === 'function') {
            requestForwardsAutostart(host.id)
          }
        } catch (failure) {
          setModalError(panelErrorOf(failure))
          flashError(failure)
        } finally {
          setBusy(false)
        }
      }

      const remove = async () => {
        if (!removeHost || busy) return
        setBusy(true)
        setModalError(null)
        try {
          const hostId = removeHost.id
          await panelStore.deleteHost(hostId)
          setRemoveHost(null)
          if (panelStore.getState().selectedDeviceId === hostId) panelStore.showList()
          refreshRows()
        } catch (failure) {
          setModalError(panelErrorOf(failure))
        } finally {
          setBusy(false)
        }
      }

      const setDefault = async (host) => {
        if (!host || busy) return
        setBusy(true)
        try {
          await api('POST', '/ssh-remote/hosts/default', { id: host.id })
          await panelStore.refresh({ force: true })
          refreshRows()
        } catch (failure) {
          flashError(failure)
        } finally {
          setBusy(false)
        }
      }

      const openTerminal = (host) => {
        const workspace = panelProjectsOf(snapshot, host.id)[0]
        try {
          panelStore.openTerminal({
            hostId: host.id,
            cwd: workspace?.remotePath || host.defaultPath || '~'
          })
        } catch (failure) {
          flashError(failure)
        }
      }

      const openImport = async () => {
        if (typeof openImportDialog === 'function') {
          try {
            await openImportDialog({ mode: 'add' })
            await panelStore.refresh({ force: true })
            refreshRows()
          } catch (failure) {
            flashError(failure)
          }
          return
        }
        // Until the import dialog part lands the entry stays usable through the
        // connection form, and says why the import itself is not available yet.
        showFlash(t('panel.importUnavailable'))
        openCreate()
      }

      const onAttentionAction = async (item) => {
        const host = panelHostOf(snapshot, item.hostId)
        if (!host) return
        if (item.action === 'retry' || item.action === 'reconnect') {
          await runHostAction(host, 'connect')
          return
        }
        if (item.action === 'update') {
          openAction(host, 'reinstall')
          return
        }
        panelStore.navigate({ deviceId: host.id, section: item.section || 'service' })
      }

      const updatePreference = async (key, value) => {
        try {
          await panelStore.updateSettings({ [key]: value })
        } catch (failure) {
          flashError(failure)
        }
      }

      const confirmConfig = confirmAction
        ? confirmAction.op === 'stop'
          ? {
              title: t('device.stopRemoteServiceTitle'),
              description: t('device.stopRemoteServiceDescription'),
              confirm: t('device.stopRemoteService'),
              danger: true
            }
          : confirmAction.op === 'restart'
            ? {
                title: t('device.restartRemoteServiceTitle'),
                description: t('device.restartRemoteServiceDescription'),
                confirm: t('device.restartRemoteService'),
                danger: false
              }
            : {
                title: t('device.reinstallRemoteServiceTitle'),
                description: t('device.reinstallRemoteServiceDescription', {
                  source: typeof targetLabelFor === 'function' ? targetLabelFor(confirmAction.host) : '',
                  version: panelExpectedVersion(settings)
                }),
                confirm: t('device.reinstallRemoteServiceConfirm'),
                danger: false
              }
        : null

      const page = ui.view === 'detail' && ui.selectedDeviceId
        ? h(DeviceDetail, {
            hostId: ui.selectedDeviceId,
            section: ui.section,
            onBack: () => panelStore.showList(),
            onEdit: openEdit,
            onDelete: openRemove,
            onSetDefault: setDefault,
            onDiagnostics: (host) => setDiagHost(host),
            onHostAction: (host, op) => void runHostAction(host, op),
            onConfirmAction: (host, op) => openAction(host, op),
            onFlash: (message) => showFlash(message),
            openNativeWorkspace,
            afterHideProject: refreshRows
          })
        : h(PanelList, {
            surface,
            snapshot,
            onCreate: openCreate,
            onEdit: openEdit,
            onDelete: openRemove,
            onImport: openImport,
            onOpenDevice: (deviceId, section) => panelStore.navigate({ deviceId, section: section || '' }),
            onAttentionAction,
            onOpenTerminal: openTerminal,
            onDismissOnboarding: () => void updatePreference('onboarded', true),
            onPreferenceChange: updatePreference,
            onFlash: (message) => showFlash(message),
            openSettings
          })

      const formModal = form
        ? h(PanelHostForm, {
            mode: form.mode,
            host: form.host,
            onClose: () => setForm(null),
            onSaved: () => { setForm(null); refreshRows() }
          })
        : null

      const removeModal = removeHost
        ? h(Modal, {
            open: true,
            title: t('device.removeDeviceTitle'),
            onClose: () => { if (!busy) setRemoveHost(null) },
            footer: [
              h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, autoFocus: true, onClick: () => setRemoveHost(null) }, t('settings.cancel')),
              h(Btn, { key: 'remove', kind: 'danger', loading: busy, onClick: () => void remove() }, t('device.removeDevice'))
            ]
          },
            h('p', { className: 'sshR-panel-modal-desc' }, t('device.removeDeviceDescription')),
            modalError ? h(ErrorRow, { message: modalError.message, detail: modalError.hint, code: modalError.code }) : null
          )
        : null

      const actionModal = confirmAction && confirmConfig
        ? h(Modal, {
            open: true,
            title: confirmConfig.title,
            onClose: () => { if (!busy) setConfirmAction(null) },
            footer: [
              h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, autoFocus: true, onClick: () => setConfirmAction(null) }, t('settings.cancel')),
              h(Btn, {
                key: 'run',
                kind: confirmConfig.danger ? 'danger' : 'primary',
                loading: busy,
                onClick: () => {
                  const pending = confirmAction
                  setConfirmAction(null)
                  void runHostAction(pending.host, pending.op)
                }
              }, confirmConfig.confirm)
            ]
          },
            h('p', { className: 'sshR-panel-modal-desc' }, confirmConfig.description),
            modalError ? h(ErrorRow, { message: modalError.message, detail: modalError.hint, code: modalError.code }) : null
          )
        : null

      const diagModal = diagHost && typeof DiagnosticsDialog === 'function'
        ? h(DiagnosticsDialog, {
            host: diagHost,
            onClose: () => setDiagHost(null)
          })
        : null

      return h('div', {
        className: 'sshR-panel-root',
        'data-surface': surface,
        'data-platform': platform || undefined
      },
        // Permanent live region: it exists from the first render, so updating
        // its text is announced (a node inserted with text is usually missed).
        h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' }, flash),
        // Visual twin: identical copy, hidden from AT so nothing is read twice.
        flash ? h('div', { className: 'sshR-panel-flash', 'aria-hidden': 'true' }, flash) : null,
        h('div', { className: 'sshR-panel-main' },
          page,
          job && typeof JobModal === 'function'
            ? h(JobModal, {
                jobId: job.jobId,
                title: job.title,
                onClose: () => { setJob(null); void panelStore.refresh({ force: true }); refreshRows() },
                onDone: async () => {
                  await panelStore.refresh({ force: true })
                  const finished = panelHostOf(panelStore.getSnapshot(), job.hostId)
                  if (finished && typeof syncForwardsAutostart === 'function') {
                    try {
                      syncForwardsAutostart(finished)
                    } catch {
                      // Forwards are a separate surface; the job result still stands.
                    }
                  }
                  refreshRows()
                }
              })
            : null
        ),
        formModal,
        removeModal,
        actionModal,
        diagModal
      )
    }

    // Compatibility for the pre-0.5.0 registrations: 90-apply used to render
    // `MainPanel`/`SettingsSection` over a `HostsPane`. Keeping this thin alias
    // means an old registration still opens the new panel until the integrator
    // switches the slots to PanelRoot (see the report).
    function HostsPane(props = {}) {
      return h(PanelRoot, { ...props, surface: props.surface || 'settings' })
    }