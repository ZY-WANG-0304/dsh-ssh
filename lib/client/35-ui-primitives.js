// part: 35-ui-primitives -- frozen control wrappers: DSH primitives first, token fallbacks second

    // ── shared labels for the wrapper-only affordances ─────────────────────
    // Design-system owned labels are added here as the A.8 pair so the i18n
    // parity gate sees both halves in one place.
    Object.assign(DICT.zh, {
      'common.copy': '复制',
      'common.copied': '已复制',
      'common.retry': '重试',
      'common.justNow': '刚刚',
      'common.minutesAgo': '{count} 分钟前',
      'common.hoursAgo': '{count} 小时前',
      'common.daysAgo': '{count} 天前',
      'common.monthsAgo': '{count} 个月前',
      'common.yearsAgo': '{count} 年前',
      'common.copyFailed': '复制失败，请手动选中文本复制',
      'common.uptimeDays': '{count}天',
      'common.uptimeHours': '{count}小时',
      'common.uptimeMinutes': '{count}分',
      'common.uptimeSeconds': '{count}秒'
    })
    Object.assign(DICT.en, {
      'common.copy': 'Copy',
      'common.copied': 'Copied',
      'common.retry': 'Retry',
      'common.justNow': 'Just now',
      'common.minutesAgo': '{count} min ago',
      'common.hoursAgo': '{count} hr ago',
      'common.daysAgo': '{count} d ago',
      'common.monthsAgo': '{count} mo ago',
      'common.yearsAgo': '{count} yr ago',
      'common.copyFailed': 'Copy failed — select the text and copy it manually',
      'common.uptimeDays': '{count}d',
      'common.uptimeHours': '{count}h',
      'common.uptimeMinutes': '{count}m',
      'common.uptimeSeconds': '{count}s'
    })

    // ── shell primitives ───────────────────────────────────────────────────
    // The host loads this package as a frozen baseline module, so a plain
    // synchronous require is enough. Never destructure at module top level and
    // never import component CSS: the shell already ships both, and a hard
    // failure here must only cost atoms, not the whole plugin.
    //
    // "Available" means the three atoms exist and can be rendered, NOT that they
    // are plain functions: DSH 0.2.2-rc.5 exports Button/Input as forwardRef
    // objects and DisclosureRow as a memo object, and React.createElement renders
    // both. Requiring typeof === 'function' was the bug that forced every surface
    // onto the hand-built fallback controls even though the module was there.
    function loadDshPrimitives(load) {
      try {
        const ui = load('@deepseek-ai/dsh-client-ui-primitives')
        if (!ui || ui.Button == null || ui.Input == null || ui.Modal == null) return null
        return ui
      } catch (error) {
        return null
      }
    }

    const DshUI = loadDshPrimitives(require)
    const hasDshPrimitives = DshUI !== null
    exports.hasDshPrimitives = hasDshPrimitives
    if (!hasDshPrimitives) {
      try {
        console.warn('[dsh-ssh] DSH UI primitives unavailable; using token-styled fallback controls')
      } catch (error) {
        // console may be unavailable in exotic hosts
      }
    }

    function joinClasses(names) {
      return names.filter(Boolean).join(' ') || undefined
    }

    // ── icon bridge ────────────────────────────────────────────────────────
    // A.5 keeps the four semantic gaps (server / terminal / generic file /
    // external link) on the hand-drawn art and pushes every other name through
    // the host icon set. The hand-drawn `Icon` is hoisted from 62, so capture
    // it before replacing the binding with the mapping wrapper below.
    const drawIcon = typeof Icon === 'function' ? Icon : null
    const DSH_ICON_NAMES = {
      alert: 'IconWarningOutlineRegular',
      box: 'IconArchiveOutlineRegular',
      check: 'IconCheckOutlineRegular',
      chevronDown: 'IconChevronDownOutlineRegular',
      chevronLeft: 'IconChevronLeftOutlineRegular',
      chevronRight: 'IconChevronRightOutlineRegular',
      chevronUp: 'IconChevronUpOutlineRegular',
      cloud: 'IconGlobeOutlineRegular',
      copy: 'IconCopyOutlineRegular',
      edit: 'IconEditOutlineRegular',
      eye: 'IconEyeOutlineRegular',
      eyeOff: 'IconEyeOffOutlineRegular',
      files: 'IconFolderOpenOutlineRegular',
      folder: 'IconFolderCloseRegular',
      folderPlus: 'IconProjectAddOutlineRegular',
      gitBranch: 'IconBranchOutlineRegular',
      info: 'IconInfoOutlineRegular',
      loader: 'IconLoadingOutlineRegular',
      more: 'IconEllipsisOutlineRegular',
      new: 'IconNewChatOutlineRegular',
      pin: 'IconPinOutlineRegular',
      plus: 'IconPlusOutlineRegular',
      rotate: 'IconRefreshOutlineRegular',
      search: 'IconSearchOutlineRegular',
      trash: 'IconTrashOutlineRegular',
      x: 'IconCloseOutlineRegular'
    }
    // The sidebar row's three quick actions are the only place this client calls
    // for a native terminal-ish glyph: A.5 deliberately keeps `terminal` itself
    // on the hand-drawn art everywhere else, so the row table is separate.
    const ROW_ACTION_GLYPHS = {
      terminal: 'IconCodeOutlineRegular',
      files: 'IconFolderOpenOutlineRegular',
      new: 'IconNewChatOutlineRegular'
    }
    // The row's three quick actions match the host's trailing action area glyph
    // for glyph. This is the single source for the local copy of each glyph's
    // artwork, used when the theme sprite is not in the document yet; the glyph
    // itself is resolved through ROW_ACTION_GLYPHS above, so no id is repeated.
    const ROW_ACTION_ICON_PATHS = {
      terminal: [
        'M6.27612 1.5L4.52612 14.5',
        'M11.4739 1.5L9.72388 14.5',
        'M2.39868 5.5H14.0681',
        'M1.93188 10.5H13.6013'
      ],
      files: [
        'M12.3994 13.5986H2.04956C1.49728 13.5986 1.04956 13.1509 1.04956 12.5986V3.40137C1.04956 2.84908 1.49728 2.40137 2.04956 2.40137H4.76632C5.01016 2.40137 5.24561 2.49046 5.42836 2.6519L6.94088 3.98799C7.12364 4.14943 7.35908 4.23852 7.60293 4.23852H12.3994C12.9517 4.23852 13.3994 4.68624 13.3994 5.23852V7.16991',
        'M2.55911 7.93683C2.67584 7.49906 3.07229 7.19446 3.52536 7.19446H13.6491C14.3061 7.19446 14.7846 7.81725 14.6153 8.45209L13.4411 12.856C13.3244 13.2938 12.9279 13.5984 12.4748 13.5984H2.35113C1.69411 13.5984 1.21562 12.9756 1.38489 12.3407L2.55911 7.93683Z'
      ],
      new: [
        'M2.37091 11.2501C1.58745 9.89288 1.32067 8.29835 1.61969 6.76006C1.91872 5.22177 2.76342 3.8433 3.99826 2.87846C5.2331 1.91362 6.77494 1.42737 8.33988 1.50925C9.90482 1.59113 11.3875 2.23562 12.5149 3.32406C13.6425 4.41269 14.3387 5.87206 14.4754 7.4334C14.612 8.99474 14.18 10.5529 13.2587 11.8209C12.3375 13.0888 10.9891 13.9813 9.46194 14.3337C8.18691 14.628 6.85895 14.5294 5.64989 14.0605C5.1712 13.8748 4.76962 13.4932 4.26534 13.3967C3.67413 13.2835 2.95257 13.5598 2.03794 14.3337',
        'M8 5V11',
        'M5 8H11'
      ]
    }
    Icon = function Icon(props) {
      const exported = DSH_ICON_NAMES[props.name]
      if (exported && DshUI && typeof DshUI[exported] === 'function') {
        return h(DshUI[exported], { size: props.size || 14, className: props.className })
      }
      return drawIcon ? drawIcon(props) : null
    }

    function iconSymbolFromName(exported) {
      const base = exported.replace(/^Icon/u, '').replace(/(?:Regular|Medium)$/u, '')
        .replace(/([a-z0-9])([A-Z])/gu, '$1-$2').replace(/([A-Z])([A-Z][a-z])/gu, '$1-$2')
        .toLowerCase()
      return `dsw-icon-${base}-regular`
    }

    // One native glyph per row quick action, addressed by the `<symbol>` id the
    // theme publishes. A row node belongs to the host (React), so its icon
    // component cannot be mounted inside it; this resolves the id that
    // component would have rendered, and the artwork to draw when the sprite is
    // not in the document yet -- so a button is never blank.
    // The id never changes for a given name, so it is resolved once and cached:
    // decorating a long sidebar must not re-enter the host component per row.
    const rowActionSymbolCache = new Map()
    function rowActionSymbol(exported) {
      if (rowActionSymbolCache.has(exported)) return rowActionSymbolCache.get(exported)
      let symbol = null
      if (DshUI && typeof DshUI[exported] === 'function') {
        try {
          // productIcon() is a plain function that *builds* an element; calling
          // it here mounts nothing -- no DOM, no lifecycle, no hooks -- it only
          // hands back the props the host would render, including `data-icon`.
          const element = DshUI[exported]({ size: 14 })
          const id = element && element.props && element.props['data-icon']
          if (typeof id === 'string' && id) symbol = id
        } catch (error) {
          // fall back to the name-derived id
        }
      }
      const resolved = symbol || iconSymbolFromName(exported)
      rowActionSymbolCache.set(exported, resolved)
      return resolved
    }

    function rowActionIcon(name) {
      const exported = ROW_ACTION_GLYPHS[name]
      const paths = ROW_ACTION_ICON_PATHS[name]
      if (!exported || !paths) return null
      return { symbol: rowActionSymbol(exported), paths }
    }

    // Loading indicator: the host's ongoing StateDot is its one spinner -- an
    // eslint-free ring plus a breathing arc -- so reuse it instead of drawing a
    // second animation. 62 keeps the old loader for the no-primitives path.
    const legacySpinner = typeof Spinner === 'function' ? Spinner : null
    Spinner = function Spinner(props) {
      if (DshUI && typeof DshUI.StateDot === 'function') {
        return h(DshUI.StateDot, { state: 'ongoing', size: props.size || 14, className: props.className })
      }
      if (legacySpinner) return legacySpinner(props)
      return null
    }

    // ── buttons ────────────────────────────────────────────────────────────
    // O.3 freezes kind/size/loading. Shell convention: primary fill confirms,
    // outline cancels, ghost is a bare action; the shell Button has no danger
    // variant, so a primary fill is repainted by rem-primitive-danger.
    const BTN_VARIANTS = {
      default: 'primary',
      primary: 'primary',
      danger: 'primary',
      outline: 'outline',
      ghost: 'ghost',
      toolbar: 'toolbar'
    }

    function Btn(props) {
      const kind = props.kind || 'default'
      const size = props.size || 'md'
      const visualSize = size === 'icon' ? 'sm' : (size === 'sm' ? 'sm' : 'md')
      const className = joinClasses([
        kind === 'danger' ? 'rem-primitive-danger' : null,
        size === 'icon' ? 'rem-primitive-icon-btn' : null,
        props.className
      ])
      const common = {
        type: props.type || 'button',
        disabled: Boolean(props.disabled) || Boolean(props.loading),
        title: props.title || undefined,
        'aria-label': props['aria-label'] || undefined,
        'aria-busy': props.loading ? 'true' : undefined,
        autoFocus: props.autoFocus ? true : undefined,
        onClick: props.onClick
      }
      // Same contract as Input: a caller may hand a button the standard test and
      // a11y vocabulary, and it must survive on both lanes instead of being
      // dropped by the shell atom wrapper. Feature lanes relied on data-testid
      // reaching the DOM, which silently regressed when the shell lane is live.
      const passthrough = {
        'data-testid': props['data-testid'],
        'aria-pressed': props['aria-pressed'],
        'aria-expanded': props['aria-expanded'],
        'aria-controls': props['aria-controls'],
        'aria-describedby': props['aria-describedby'],
        'aria-haspopup': props['aria-haspopup'],
        name: props.name,
        value: props.value
      }
      if (DshUI && DshUI.Button != null) {
        return h(DshUI.Button, {
          ...common,
          ...passthrough,
          variant: BTN_VARIANTS[kind] || 'outline',
          size: visualSize,
          className,
          icon: props.loading ? h(Spinner, { size: 14 }) : props.icon
        }, props.children)
      }
      const fallbackKind = kind === 'default' || kind === 'primary' ? 'primary' : (kind === 'danger' ? 'danger' : (kind === 'toolbar' ? 'ghost' : kind))
      return h('button', {
        ...common,
        ...passthrough,
        className: joinClasses(['sshR-btn', fallbackKind, props.className])
      }, props.children)
    }

    function IconBtn(props) {
      const label = props['aria-label'] || props.title || ''
      const icon = props.icon || (props.name ? h(Icon, { name: props.name, size: props.size || 14 }) : null)
      const passthrough = {
        'data-testid': props['data-testid'],
        'aria-pressed': props['aria-pressed'],
        'aria-expanded': props['aria-expanded'],
        'aria-controls': props['aria-controls'],
        'aria-haspopup': props['aria-haspopup']
      }
      if (DshUI && DshUI.Button != null) {
        return h(DshUI.Button, {
          type: 'button',
          variant: props.kind === 'danger' ? 'primary' : 'toolbar',
          size: 'sm',
          className: joinClasses([props.kind === 'danger' ? 'rem-primitive-danger' : null, 'rem-primitive-icon-btn', props.className]),
          icon,
          disabled: Boolean(props.disabled),
          title: props.title || label || undefined,
          'aria-label': label || undefined,
          ...passthrough,
          onClick: props.onClick
        })
      }
      return h('button', {
        type: 'button',
        className: joinClasses(['sshR-btn', 'ghost', 'rem-primitive-icon-btn', props.className]),
        disabled: Boolean(props.disabled),
        title: props.title || label || undefined,
        'aria-label': label || undefined,
        ...passthrough,
        onClick: props.onClick
      }, icon)
    }

    // ── form controls ──────────────────────────────────────────────────────
    // UI-A11Y-01: a label and its control must be one programmatic unit. The
    // control keeps an explicit id when the caller passed one; otherwise the
    // first control child gets a stable generated id, the <label> points at it
    // with htmlFor, and a hint id is handed over through aria-describedby. Both
    // lanes (host Input atom and the fallback <input>) already forward id/aria.
    function Field(props) {
      const generatedRef = useRef(null)
      const labelRef = useRef(null)
      if (generatedRef.current === null) generatedRef.current = `sshR-field-${Math.random().toString(36).slice(2, 10)}`
      if (labelRef.current === null) labelRef.current = `${generatedRef.current}-label`
      const rawChildren = Array.isArray(props.children) ? props.children : [props.children]
      const firstIndex = rawChildren.findIndex((child) => child && typeof child === 'object' && child.props)
      const first = firstIndex >= 0 ? rawChildren[firstIndex] : null
      const fieldId = props.htmlFor || (first && first.props.id) || generatedRef.current
      const labelId = labelRef.current
      const hintId = props.hint ? `${fieldId}-hint` : null
      const enhance = (child, isFirst) => {
        if (!isFirst || !child || typeof child !== 'object' || !child.props) return child
        const type = child.type
        // Fragments and portals are not labelable nodes: leave them untouched.
        if (typeof type === 'symbol') return child
        const plain = type === 'input' || type === 'select' || type === 'textarea'
        const next = { ...child.props }
        if (!next.id) next.id = fieldId
        if (hintId && !next['aria-describedby']) next['aria-describedby'] = hintId
        if (!plain && props.label && !next['aria-labelledby']) next['aria-labelledby'] = labelId
        const invalid = props.invalid == null ? next.invalid : props.invalid
        if (invalid != null && next['aria-invalid'] == null) next['aria-invalid'] = invalid ? 'true' : 'false'
        return h(type, next)
      }
      const enhanced = rawChildren.map((child, index) => enhance(child, index === firstIndex))
      return h('div', { className: 'sshR-field', style: props.style },
        props.label ? h('label', { htmlFor: fieldId, id: labelId }, props.label) : null,
        Array.isArray(props.children) ? enhanced : enhanced[0],
        props.hint ? h('p', { id: hintId, className: joinClasses(['sshR-hint', props.hintClassName]) }, props.hint) : null
      )
    }

    function Input(props) {
      const invalid = Boolean(props.invalid)
      const onChange = props.onChange
        ? (event) => props.onChange(event.target.value)
        : undefined
      const className = joinClasses([invalid ? 'rem-primitive-invalid' : null, props.className])
      // Feature lanes hand aria/title/data-testid straight to Input; the shell
      // atom spreads unknown props onto the real <input>, the fallback mirrors
      // the same vocabulary so a11y does not depend on which lane runs.
      const passthrough = {
        title: props.title,
        'aria-label': props['aria-label'] || props.label,
        'aria-labelledby': props['aria-labelledby'],
        'aria-describedby': props['aria-describedby'],
        'aria-invalid': invalid ? 'true' : props['aria-invalid'],
        'data-testid': props['data-testid'],
        onBlur: props.onBlur,
        onFocus: props.onFocus,
        onKeyUp: props.onKeyUp
      }
      if (DshUI && DshUI.Input != null) {
        return h(DshUI.Input, {
          ...passthrough,
          type: props.type || 'text',
          value: props.value ?? '',
          placeholder: props.placeholder || undefined,
          disabled: Boolean(props.disabled),
          readOnly: Boolean(props.readOnly),
          autoFocus: Boolean(props.autoFocus),
          autoComplete: props.autoComplete || 'off',
          spellCheck: false,
          autoCapitalize: props.autoCapitalize || 'off',
          inputMode: props.inputMode,
          maxLength: props.maxLength,
          name: props.name,
          id: props.id,
          className: joinClasses(['sshR-fieldInput', className]),
          onKeyDown: props.onKeyDown,
          onChange
        })
      }
      return h('input', {
        ...passthrough,
        type: props.type || 'text',
        className: joinClasses(['sshR-input', invalid ? 'rem-primitive-invalid' : null, props.className]),
        value: props.value ?? '',
        placeholder: props.placeholder || undefined,
        disabled: Boolean(props.disabled),
        readOnly: Boolean(props.readOnly),
        autoFocus: Boolean(props.autoFocus),
        autoComplete: props.autoComplete || 'off',
        spellCheck: false,
        autoCapitalize: props.autoCapitalize || 'off',
        inputMode: props.inputMode,
        maxLength: props.maxLength,
        name: props.name,
        id: props.id,
        onKeyDown: props.onKeyDown,
        onChange
      })
    }

    function PasswordInput(props) {
      const [shown, setShown] = useState(false)
      const toggle = () => setShown((value) => !value)
      const field = h(Input, {
        type: shown ? 'text' : 'password',
        value: props.value,
        placeholder: props.placeholder,
        invalid: props.invalid,
        disabled: props.disabled,
        autoFocus: props.autoFocus,
        autoComplete: props.autoComplete || 'current-password',
        name: props.name,
        id: props.id,
        onKeyDown: props.onKeyDown,
        onChange: props.onChange
      })
      return h('div', { className: 'rem-pwd' },
        field,
        h('button', {
          type: 'button',
          className: 'rem-eye',
          title: shown ? t('z.hidePassword') : t('z.showPassword'),
          'aria-label': shown ? t('z.hidePassword') : t('z.showPassword'),
          'aria-pressed': shown ? 'true' : 'false',
          disabled: Boolean(props.disabled),
          onClick: toggle
        }, h(Icon, { name: shown ? 'eyeOff' : 'eye', size: 14 }))
      )
    }

    function Textarea(props) {
      return h('textarea', {
        className: joinClasses(['sshR-textarea', props.invalid ? 'rem-primitive-invalid' : null, props.className]),
        value: props.value ?? '',
        placeholder: props.placeholder || undefined,
        rows: props.rows || 3,
        disabled: Boolean(props.disabled),
        readOnly: Boolean(props.readOnly),
        autoFocus: Boolean(props.autoFocus),
        spellCheck: false,
        maxLength: props.maxLength,
        name: props.name,
        id: props.id,
        onKeyDown: props.onKeyDown,
        onChange: props.onChange ? (event) => props.onChange(event.target.value) : undefined
      })
    }

    // The fallback listbox is absolutely positioned inside the trigger wrapper,
    // but `.sshR-menu` keeps a 168px min-width: with a 108px sort trigger at the
    // viewport's right edge the measured box ended 57px outside the window
    // (w7a U-02). Clamp the measured popup into the viewport with an 8px margin:
    // shift it left when the right edge overflows, flip it above the trigger when
    // the bottom edge would overflow, and pin it inside the viewport when
    // neither side has room (its own max-height/scroll keeps the list usable).
    // The result is inline styles relative to the wrapper (the popup's
    // containing block); everything is pure numbers, so the rule is testable
    // without a browser.
    function clampFallbackPopup(anchorRect, popupRect, viewport) {
      const margin = 8
      const style = {}
      if (!anchorRect || !popupRect || !viewport) return style
      const viewWidth = Number(viewport.width) || 0
      const viewHeight = Number(viewport.height) || 0
      const popupLeft = Number(popupRect.left) || 0
      const popupRight = Number(popupRect.right) || 0
      const popupBottom = Number(popupRect.bottom) || 0
      const popupHeight = Number(popupRect.height) || 0
      let shift = 0
      if (viewWidth > 0 && popupRight > viewWidth - margin) shift = viewWidth - margin - popupRight
      if (shift < 0 && popupLeft + shift < margin) shift = margin - popupLeft
      if (shift !== 0) {
        style.left = `${Math.round(shift)}px`
        // CSS sets both left and right; drop the right constraint so the
        // measured width survives instead of stretching to the wrapper.
        style.right = 'auto'
      }
      if (viewHeight > 0 && popupHeight > 0 && popupBottom > viewHeight - margin) {
        const aboveTop = (Number(anchorRect.top) || 0) - popupHeight - 6
        if (aboveTop >= margin) {
          style.top = 'auto'
          style.bottom = 'calc(100% + 6px)'
        } else {
          // Neither side fits: pin the list's top so its bottom stays inside
          // the viewport; the popup's own max-height keeps it scrollable.
          style.top = `${Math.round(viewHeight - margin - popupHeight - (Number(anchorRect.top) || 0))}px`
        }
      }
      return style
    }

    // O.3 freezes Select on {value, options, placeholder, onChange(value)}: the
    // shell has no Select atom, so use its Menu for the popup. The fallback is
    // the same trigger plus an inline listbox with arrow/Enter/Escape walking.
    function Select(props) {
      const options = Array.isArray(props.options) ? props.options : []
      const [open, setOpen] = useState(false)
      const [activeIndex, setActiveIndex] = useState(-1)
      const [popupStyle, setPopupStyle] = useState(null)
      const wrapRef = useRef(null)
      const popupRef = useRef(null)
      const selectedIndex = options.findIndex((option) => option.value === props.value)
      const current = selectedIndex >= 0 ? options[selectedIndex] : null
      const disabled = Boolean(props.disabled)
      const menuAvailable = DshUI && typeof DshUI.Menu === 'function'

      useEffect(() => {
        if (!open || menuAvailable) return undefined
        const onOutside = (event) => {
          if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
        }
        document.addEventListener('mousedown', onOutside, true)
        return () => document.removeEventListener('mousedown', onOutside, true)
      }, [open, menuAvailable])

      // U-02 fallback lane only: the shell Menu portals itself and owns its
      // positioning, but this hand-built listbox is absolutely positioned inside
      // the trigger wrapper, so measure it once it is on screen and pull it back
      // inside the viewport. Re-rendering with the clamped inline styles keeps
      // the keyboard/select logic below untouched.
      useEffect(() => {
        if (menuAvailable) return undefined
        if (!open) {
          setPopupStyle((previous) => (previous ? null : previous))
          return undefined
        }
        const wrap = wrapRef.current
        const popup = popupRef.current
        if (!wrap || !popup || typeof window === 'undefined') return undefined
        if (typeof wrap.getBoundingClientRect !== 'function' || typeof popup.getBoundingClientRect !== 'function') return undefined
        setPopupStyle(clampFallbackPopup(wrap.getBoundingClientRect(), popup.getBoundingClientRect(), {
          width: window.innerWidth,
          height: window.innerHeight
        }))
        return undefined
      }, [open, menuAvailable])

      const choose = (value) => {
        setOpen(false)
        if (value !== props.value && props.onChange) props.onChange(value)
      }
      const move = (step) => {
        if (options.length === 0) return
        let next = activeIndex
        for (let count = 0; count < options.length; count += 1) {
          next = (next + step + options.length) % options.length
          if (!options[next].disabled) break
        }
        setActiveIndex(next)
      }
      const onTriggerKeyDown = (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (!open) {
            setOpen(true)
            setActiveIndex(selectedIndex >= 0 ? selectedIndex : -1)
            move(event.key === 'ArrowDown' ? 1 : -1)
            return
          }
          move(event.key === 'ArrowDown' ? 1 : -1)
          return
        }
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          setOpen(false)
          return
        }
        if (event.key === 'Enter' && open) {
          event.preventDefault()
          const option = options[activeIndex]
          if (option && !option.disabled) choose(option.value)
          return
        }
        if (event.key === 'Tab') setOpen(false)
      }
      const trigger = h('button', {
        type: 'button',
        className: 'sshR-select-trigger',
        disabled,
        title: props.title || undefined,
        'aria-label': props.label || props['aria-label'] || undefined,
        'aria-haspopup': menuAvailable ? 'menu' : 'listbox',
        'aria-expanded': open ? 'true' : 'false',
        onClick: () => { if (!disabled) setOpen((value) => !value) },
        onKeyDown: menuAvailable ? undefined : onTriggerKeyDown
      },
        h('span', { className: joinClasses(['sshR-select-value', current ? null : 'sshR-select-placeholder']) },
          current ? current.label : (props.placeholder || '')),
        h(Icon, { name: 'chevronDown', size: 14 })
      )

      if (menuAvailable) {
        // The shell Menu owns the whole widget: it renders the trigger as its
        // anchor, portals the list to <body> and runs keyboard navigation plus
        // Escape/outside dismissal itself, so no local active-index bookkeeping
        // is needed on this path.
        return h(DshUI.Menu, {
          className: joinClasses(['sshR-select', props.className]),
          open,
          anchor: trigger,
          items: options.map((option) => ({
            id: String(option.value),
            label: option.label,
            disabled: option.disabled,
            icon: option.icon
          })),
          selectedId: current ? String(current.value) : undefined,
          selection: 'check',
          autoFocus: true,
          portal: true,
          minWidthFromAnchor: true,
          align: 'start',
          side: 'bottom',
          onSelect: (id) => {
            const option = options.find((entry) => String(entry.value) === id)
            if (option) choose(option.value)
            else setOpen(false)
          },
          onClose: () => setOpen(false)
        })
      }

      // Legacy child-option shape from the old raw <select> wrapper.
      if (props.children && options.length === 0) {
        return h('select', {
          className: joinClasses(['sshR-select', props.className]),
          value: props.value,
          disabled,
          style: props.style,
          onChange: props.onChange ? (event) => props.onChange(event.target.value) : undefined
        }, props.children)
      }

      return h('div', { ref: wrapRef, className: joinClasses(['sshR-select', props.className]) },
        trigger,
        open ? h('div', { ref: popupRef, className: 'sshR-select-popup sshR-menu', style: popupStyle || undefined, role: 'listbox', 'aria-label': props.label || props['aria-label'] },
          options.map((option, index) => h('button', {
            key: String(option.value),
            type: 'button',
            role: 'option',
            className: joinClasses(['sshR-menu-item', index === activeIndex ? 'active' : null]),
            'aria-selected': option.value === props.value ? 'true' : 'false',
            disabled: Boolean(option.disabled),
            onMouseDown: (event) => event.preventDefault(),
            onClick: () => choose(option.value),
            onMouseEnter: () => setActiveIndex(index)
          },
            option.icon || null,
            h('span', { className: 'sshR-truncate' }, option.label),
            option.value === props.value ? h(Icon, { name: 'check', size: 14 }) : null
          ))
        ) : null
      )
    }

    function Check(props) {
      const label = props.label ?? props.children
      const onChange = props.onChange || (() => {})
      if (DshUI && typeof DshUI.Checkbox === 'function' && typeof label === 'string') {
        return h(DshUI.Checkbox, {
          checked: Boolean(props.checked),
          disabled: Boolean(props.disabled),
          title: props.title || undefined,
          className: props.className,
          label,
          onChange: (next) => onChange(next)
        })
      }
      return h('label', { className: joinClasses(['sshR-check', props.className]) },
        h('input', {
          type: 'checkbox',
          checked: Boolean(props.checked),
          disabled: Boolean(props.disabled),
          onChange: (event) => onChange(event.target.checked)
        }),
        label ? h('span', null, label) : null
      )
    }

    function Switch(props) {
      const label = props.label ?? props.children
      const onChange = props.onChange || (() => {})
      if (DshUI && typeof DshUI.Switch === 'function' && typeof label === 'string') {
        return h(DshUI.Switch, {
          checked: Boolean(props.checked),
          disabled: Boolean(props.disabled),
          title: props.title || undefined,
          className: props.className,
          label,
          onChange: (next) => onChange(next)
        })
      }
      return Check({ ...props, checked: props.checked, label, onChange })
    }

    function Radio(props) {
      return h('label', { className: joinClasses(['sshR-radio', props.className]) },
        h('input', {
          type: 'radio',
          name: props.name,
          value: props.value,
          checked: Boolean(props.checked),
          disabled: Boolean(props.disabled),
          onChange: (event) => { if (props.onChange) props.onChange(event.target.checked) }
        }),
        props.label ?? props.children
      )
    }

    function HostPicker(props) {
      const selected = (host) => host.id === props.value || host.name === props.value
      return h('div', {
        className: 'sshR-hostPick',
        role: 'group',
        'aria-label': props.label || props['aria-label'] || undefined
      }, (props.hosts || []).map((host) => h('button', {
        key: host.id || host.name,
        type: 'button',
        className: joinClasses(['sshR-hostOption', selected(host) ? 'active' : null]),
        'aria-pressed': selected(host) ? 'true' : 'false',
        onClick: () => props.onChange ? props.onChange(host.id || host.name) : undefined
      },
        h('span', { className: 'sshR-hostName' }, host.name),
        h('span', { className: 'sshR-hostAddr' }, `${host.username || host.user || ''}@${host.host}:${host.port || 22}`),
        h('span', { className: 'sshR-hostMeta' }, hostAuthLabel(host))
      )))
    }

    // ── modal ──────────────────────────────────────────────────────────────
    // The shell Modal is the service-terminal card itself: masked overlay, panel
    // radius, 24px gutters, 36px action row. The fallback rebuilds that card from
    // the legacy chrome classes so a host without primitives keeps the geometry.
    function ModalFallback(props) {
      const cardRef = useRef(null)
      const restoreRef = useRef(null)
      const wasOpenRef = useRef(false)
      const open = props.open !== false
      // The opener has to be sampled during render, not in the effect: React runs
      // a child's `autoFocus` in the commit phase, so by the time passive effects
      // fire the focused element is already inside the dialog. An effect recorded
      // that field as "previous focus" and afterwards handed focus back to a node
      // that unmounts with the card, which is why the browser dropped it to
      // <body> (w7a U-03 B). Render still sees the trigger button.
      if (open && !wasOpenRef.current) {
        restoreRef.current = typeof document === 'undefined' ? null : document.activeElement
      }
      wasOpenRef.current = open
      // UI-A11Y-12 + U-03 (fallback lane only): move focus to the dialog's
      // intended first stop, keep Tab inside it, and hand focus back to the
      // opener when the dialog closes. Priority: explicit `[autofocus]` /
      // `[data-autofocus]` marker, then a field React already auto-focused during
      // commit (leave it alone — focusing the close button here also overrode the
      // danger-confirm "取消" autoFocus), then the first focusable control, then
      // the card itself.
      useEffect(() => {
        if (!open) return undefined
        const card = cardRef.current
        if (card && typeof card.querySelector === 'function') {
          const marked = card.querySelector('[autofocus]') || card.querySelector('[data-autofocus="true"]')
          const active = typeof document === 'undefined' ? null : document.activeElement
          const inside = Boolean(active && typeof card.contains === 'function' && card.contains(active))
          if (marked && typeof marked.focus === 'function') {
            marked.focus()
          } else if (!inside) {
            const fallbackTarget = card.querySelector('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[href],[tabindex]')
            const target = fallbackTarget || card
            if (target && typeof target.focus === 'function') target.focus()
          }
        }
        return () => {
          const previous = restoreRef.current
          restoreRef.current = null
          // A detached opener (e.g. the row that opened a delete confirm can be
          // removed by the action) must not swallow the restore; focus() on it is
          // a no-op anyway, but skip it explicitly so the state stays honest.
          if (previous && typeof previous.focus === 'function' && previous.isConnected !== false) previous.focus()
        }
      }, [open])
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape' && props.onClose) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            props.onClose()
            return
          }
          if (event.key !== 'Tab') return
          const card = cardRef.current
          if (!card || typeof card.querySelectorAll !== 'function') return
          const focusables = [...card.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
          if (focusables.length === 0) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            if (typeof card.focus === 'function') card.focus()
            return
          }
          const first = focusables[0]
          const last = focusables[focusables.length - 1]
          const active = typeof document === 'undefined' ? null : document.activeElement
          const inside = Boolean(active && typeof card.contains === 'function' && card.contains(active))
          if (!inside) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            ;(event.shiftKey ? last : first).focus()
            return
          }
          if (!event.shiftKey && active === last) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            first.focus()
          } else if (event.shiftKey && active === first) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            last.focus()
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [props.onClose])
      if (props.open === false) return null
      const title = props.title == null ? '' : String(props.title)
      return h('div', {
        className: 'rem-ui rem-overlay',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && props.onClose) props.onClose()
        }
      },
        h('div', {
          ref: cardRef,
          className: joinClasses(['rem-dialog', 'rem-modal', props.wide ? 'wide' : null]),
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': title,
          tabIndex: -1,
          style: props.width ? { width: `min(${props.width}px, calc(100vw - 2rem))`, maxWidth: `min(${props.width}px, calc(100vw - 2rem))` } : undefined
        },
          h('div', { className: 'rem-body' },
            h('div', { className: 'rem-head' },
              h('div', { className: 'rem-head-top' },
                h('div', { className: 'rem-head-titles' },
                  h('h2', { className: 'rem-title' }, title),
                  props.subtitle ? h('p', { className: 'rem-modal-subtitle' }, props.subtitle) : null
                ),
                h('div', { className: 'rem-head-actions' },
                  h('button', {
                    type: 'button',
                    className: 'rem-btn rem-btn-ghost rem-btn-icon',
                    title: t('common.close'),
                    'aria-label': t('common.close'),
                    onClick: props.onClose
                  }, h(Icon, { name: 'x', size: 12 }))
                )
              )
            ),
            props.children ? h('div', { className: 'rem-modal-body' }, props.children) : null,
            props.footer ? h('div', { className: 'rem-modal-foot' }, props.footer) : null
          )
        )
      )
    }

    function Modal(props) {
      const open = props.open !== false
      const title = props.title == null ? '' : String(props.title)
      const width = Number(props.width) || 0
      const className = joinClasses([
        'rem-ui',
        'rem-primitive-modal',
        props.wide || width >= 640 ? 'rem-primitive-modal-wide' : (width >= 440 ? 'rem-primitive-modal-medium' : null),
        props.className
      ])
      const onClose = props.onClose
      if (DshUI && typeof DshUI.Modal === 'function') {
        return h(DshUI.Modal, {
          open,
          title,
          description: props.subtitle || undefined,
          closeLabel: t('common.close'),
          onClose: () => { if (onClose) onClose() },
          className,
          contentClassName: 'rem-primitive-modal-content',
          footer: props.footer || undefined
        }, props.children)
      }
      return h(ModalFallback, { ...props, open, title, wide: props.wide || width >= 640, onClose })
    }

    function Dialog(props) {
      return h(Modal, props)
    }

    // ── read-only design atoms ─────────────────────────────────────────────
    function Tag(props) {
      const specTone = props.tone || 'neutral'
      const tone = { neutral: 'neutral', success: 'success', warn: 'warning', error: 'danger', progress: 'info', brand: 'info' }[specTone] || 'neutral'
      if (DshUI && typeof DshUI.Tag === 'function') {
        return h(DshUI.Tag, { tone, className: props.className }, props.children)
      }
      return h('span', { className: joinClasses(['rem-tag', props.className]), 'data-tone': tone }, props.children)
    }

    const STATE_BY_TONE = {
      neutral: 'idle',
      idle: 'idle',
      success: 'done',
      done: 'done',
      warn: 'warning',
      warning: 'warning',
      error: 'error',
      danger: 'error',
      progress: 'ongoing',
      ongoing: 'ongoing'
    }

    function StateDot(props) {
      let state = STATE_BY_TONE[props.tone || props.state] || 'done'
      if (props.pulse && state === 'idle') state = 'ongoing'
      if (DshUI && typeof DshUI.StateDot === 'function') {
        return h(DshUI.StateDot, { state, size: props.size, appearance: props.appearance, className: props.className })
      }
      return h('span', {
        className: joinClasses(['rem-state-dot', props.className]),
        'data-state': state,
        'data-tone': props.tone || undefined,
        style: props.size ? { width: props.size, height: props.size } : undefined,
        title: props.title || undefined,
        'aria-hidden': 'true'
      })
    }

    function PathLabel(props) {
      const [copied, setCopied] = useState(false)
      const base = DshUI && typeof DshUI.PathLabel === 'function'
        ? h(DshUI.PathLabel, { path: props.path, title: props.title || props.path, className: joinClasses([props.mono ? 'sshR-mono' : null, props.className]) })
        : h('span', {
            className: joinClasses(['rem-path-label', props.mono ? 'sshR-mono' : null, props.className]),
            title: props.title || props.path
          }, props.path)
      if (!props.copy) return base
      const onCopy = () => {
        void copyText(props.path).then((ok) => {
          if (!ok) return
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }
      return h('span', { className: 'sshR-path-copy-wrap' },
        base,
        h('button', {
          type: 'button',
          className: 'sshR-path-copy',
          title: copied ? t('common.copied') : t('common.copy'),
          'aria-label': copied ? t('common.copied') : t('common.copy'),
          onClick: onCopy
        }, h(Icon, { name: copied ? 'check' : 'copy', size: 12 }))
      )
    }

    function DisclosureRow(props) {
      if (DshUI && DshUI.DisclosureRow != null) {
        return h(DshUI.DisclosureRow, { expandable: props.expandable !== false, ...props })
      }
      return h('div', { className: joinClasses(['rem-disclosure', props.className]) },
        h('button', {
          type: 'button',
          className: 'rem-disclosure-head',
          'aria-expanded': props.open ? 'true' : 'false',
          onClick: props.onToggle
        },
          h(Icon, { name: props.open ? 'chevronDown' : 'chevronRight', size: 12 }),
          props.icon || null,
          h('span', { className: 'rem-disclosure-title' }, props.title)
        ),
        props.open ? h('div', { className: 'rem-disclosure-body' }, props.children) : null
      )
    }

    function SegmentedTabs(props) {
      if (DshUI && typeof DshUI.SegmentedTabs === 'function') return h(DshUI.SegmentedTabs, props)
      const items = props.items || []
      const listRef = useRef(null)
      const selectedIndex = items.findIndex((item) => item.value === props.value)
      // UI-A11Y-12: the fallback tabs are a real tablist: one roving tab stop,
      // ArrowLeft/ArrowRight/Home/End move focus and select, like the shell.
      const onKeyDown = (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
        if (items.length === 0) return
        event.preventDefault()
        const buttons = listRef.current && typeof listRef.current.querySelectorAll === 'function'
          ? [...listRef.current.querySelectorAll('button')]
          : []
        if (buttons.length === 0) return
        const current = buttons.indexOf(typeof document === 'undefined' ? null : document.activeElement)
        let next = 0
        if (event.key === 'End') next = buttons.length - 1
        else if (event.key === 'ArrowLeft') next = current <= 0 ? buttons.length - 1 : current - 1
        else if (event.key === 'ArrowRight') next = (current + 1) % buttons.length
        const target = buttons[next]
        if (!target || target.disabled) return
        if (typeof target.focus === 'function') target.focus()
        const item = items[next]
        if (item && item.value !== props.value && props.onChange) props.onChange(item.value)
      }
      return h('div', {
        ref: listRef,
        className: joinClasses(['rem-seg-tabs', props.className]),
        role: 'tablist',
        'aria-label': props.label,
        onKeyDown
      }, items.map((item, index) => h('button', {
        key: item.value,
        type: 'button',
        role: 'tab',
        className: 'rem-seg-tab',
        'aria-selected': item.value === props.value ? 'true' : 'false',
        'aria-controls': item.panelId || undefined,
        tabIndex: item.value === props.value || (selectedIndex < 0 && index === 0) ? 0 : -1,
        disabled: Boolean(item.disabled),
        onClick: () => props.onChange ? props.onChange(item.value) : undefined
      }, item.label)))
    }

    let segmentedUid = 0

    function SegmentedControl(props) {
      const idRef = useRef(null)
      if (idRef.current === null) {
        segmentedUid += 1
        idRef.current = props.id || `sshR-seg-${segmentedUid}`
      }
      const options = props.options || []
      /* `group` is the pressed-button flavor of a segmented control: the
         toolbar filter row (kind / install mode / docker input mode), not a
         tab strip that swaps a panel. It renders the shell's `.rem-seg` look on
         purpose and therefore never delegates to DshUI.SegmentedControl, whose
         outlined tab treatment is a different visual language. */
      if (props.group) {
        return h('div', {
          className: joinClasses(['rem-seg', props.className]),
          role: 'group',
          'aria-label': props.label || undefined
        }, options.map((option) => h('button', {
          key: option.value,
          type: 'button',
          title: option.title || undefined,
          'data-testid': option['data-testid'] || undefined,
          'aria-pressed': option.value === props.value ? 'true' : 'false',
          disabled: Boolean(option.disabled) || Boolean(props.disabled),
          onClick: () => { if (props.onChange) props.onChange(option.value) }
        }, option.icon || null, option.label)))
      }
      if (DshUI && typeof DshUI.SegmentedControl === 'function') {
        return h(DshUI.SegmentedControl, {
          id: idRef.current,
          value: props.value,
          options,
          onChange: (next) => { if (props.onChange) props.onChange(next) },
          label: props.label || options.map((option) => option.label).join(' / ') || idRef.current,
          disabled: Boolean(props.disabled),
          className: props.className
        })
      }
      // UI-A11Y-12: fallback tablist — one roving tab stop plus arrow/Home/End
      // navigation, matching the shell's segmented control behaviour.
      const fallbackListRef = useRef(null)
      const fallbackSelected = options.findIndex((option) => option.value === props.value)
      const onFallbackKeyDown = (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
        if (options.length === 0) return
        event.preventDefault()
        const buttons = fallbackListRef.current && typeof fallbackListRef.current.querySelectorAll === 'function'
          ? [...fallbackListRef.current.querySelectorAll('button')]
          : []
        if (buttons.length === 0) return
        const current = buttons.indexOf(typeof document === 'undefined' ? null : document.activeElement)
        let next = 0
        if (event.key === 'End') next = buttons.length - 1
        else if (event.key === 'ArrowLeft') next = current <= 0 ? buttons.length - 1 : current - 1
        else if (event.key === 'ArrowRight') next = (current + 1) % buttons.length
        const target = buttons[next]
        if (!target || target.disabled) return
        if (typeof target.focus === 'function') target.focus()
        const option = options[next]
        if (option && option.value !== props.value && props.onChange) props.onChange(option.value)
      }
      return h('div', {
        ref: fallbackListRef,
        className: joinClasses(['rem-seg-tabs', props.className]),
        role: 'tablist',
        'aria-label': props.label,
        onKeyDown: onFallbackKeyDown
      }, options.map((option, index) => h('button', {
        key: option.value,
        type: 'button',
        role: 'tab',
        className: 'rem-seg-tab',
        title: option.title || undefined,
        'aria-selected': option.value === props.value ? 'true' : 'false',
        'aria-controls': option.panelId || undefined,
        tabIndex: option.value === props.value || (fallbackSelected < 0 && index === 0) ? 0 : -1,
        disabled: Boolean(option.disabled) || Boolean(props.disabled),
        onClick: () => { if (props.onChange) props.onChange(option.value) }
      }, option.label)))
    }

    function Pill(props) {
      if (DshUI && typeof DshUI.Pill === 'function') return h(DshUI.Pill, props)
      const className = joinClasses(['rem-pillchip', props.className])
      if (!props.onClick) {
        return h('span', { className, 'data-active': props.active ? 'true' : 'false' }, props.children)
      }
      return h('button', {
        type: 'button',
        className,
        'data-active': props.active ? 'true' : 'false',
        onClick: props.onClick,
        title: props.title || undefined,
        disabled: Boolean(props.disabled)
      }, props.children)
    }

    function ShortcutKeys(props) {
      if (DshUI && typeof DshUI.ShortcutKeys === 'function') return h(DshUI.ShortcutKeys, props)
      const keys = props.keys || []
      return h('span', { className: joinClasses(['rem-kbd-keys', props.className]) },
        keys.map((key, index) => h('kbd', { key: index }, key)))
    }

    // ── menu ───────────────────────────────────────────────────────────────
    // O.3 freezes the names, not the exact prop shapes new code invents; pass
    // through to the shell Menu when present and keep a plain fallback list.
    // Feature lanes open row menus by handing over the DOM node that was
    // clicked (`menu.anchor`). The shell Menu takes a ReactNode anchor, so a
    // node is converted to a fixed cursor point under the button: align end
    // keeps the card's right edge on the button's right edge, and closing
    // hands focus back to that button.
    function Menu(props) {
      const anchorNode = props.anchor && typeof props.anchor === 'object' && props.anchor.nodeType === 1 ? props.anchor : null
      const open = props.open !== false
      const items = Array.isArray(props.items) ? props.items : []
      const hasNative = Boolean(DshUI && typeof DshUI.Menu === 'function')
      const rootRef = useRef(null)

      useEffect(() => {
        if (hasNative || !open) return undefined
        const onPointerDown = (event) => {
          const root = rootRef.current
          if (root && root.contains(event.target)) return
          if (anchorNode && typeof anchorNode.contains === 'function' && anchorNode.contains(event.target)) return
          if (props.onClose) props.onClose()
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          if (props.onClose) props.onClose()
          if (anchorNode && typeof anchorNode.focus === 'function') anchorNode.focus()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [hasNative, open, anchorNode, props.onClose])

      useEffect(() => {
        if (hasNative || !open || !rootRef.current) return undefined
        const first = rootRef.current.querySelector('button:not(:disabled)')
        if (first) first.focus()
        return undefined
      }, [hasNative, open])

      if (hasNative) {
        const common = {
          open,
          items,
          selectedId: props.selectedId,
          onSelect: props.onSelect,
          onClose: props.onClose || (() => {}),
          align: props.align === 'end' ? 'end' : 'start',
          side: props.side === 'top' ? 'top' : 'bottom',
          portal: true,
          autoFocus: props.autoFocus !== false,
          className: props.className,
          listClassName: props.listClassName,
          children: props.children,
          footer: props.footer,
          dense: props.dense,
          compact: props.compact
        }
        if (anchorNode) {
          const rect = anchorNode.getBoundingClientRect()
          const x = common.align === 'end' ? rect.right : rect.left
          const y = common.side === 'top' ? rect.top : rect.bottom
          return h(DshUI.Menu, {
            ...common,
            anchor: null,
            anchorPoint: { x, y },
            returnFocus: () => anchorNode
          })
        }
        return h(DshUI.Menu, { ...common, anchor: props.anchor || null })
      }

      if (!open) return null
      const body = props.children || items.map((item) => {
        if (item.type === 'separator') return h('div', { key: item.id, className: 'sshR-menu-sep', role: 'separator' })
        if (item.type === 'label') return h('div', { key: item.id, className: 'sshR-caption', role: 'presentation' }, item.label ?? item.text)
        return h(MenuItem, {
          key: item.id,
          disabled: item.disabled,
          danger: item.danger,
          icon: item.icon,
          onSelect: () => { if (props.onSelect) props.onSelect(item.id); if (props.onClose) props.onClose() }
        }, item.label)
      })
      const onKeyDown = (event) => {
        if (event.key === 'Tab') {
          if (props.onClose) props.onClose()
          return
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
        event.preventDefault()
        const buttons = [...rootRef.current.querySelectorAll('button:not(:disabled)')]
        if (buttons.length === 0) return
        const current = buttons.indexOf(document.activeElement)
        let next = 0
        if (event.key === 'End') next = buttons.length - 1
        else if (event.key === 'ArrowDown') next = (current + 1) % buttons.length
        else if (event.key === 'ArrowUp') next = current <= 0 ? buttons.length - 1 : current - 1
        buttons[next].focus()
      }
      const rect = anchorNode ? anchorNode.getBoundingClientRect() : null
      const anchorStyle = rect ? {
        position: 'fixed',
        zIndex: 1100,
        top: props.side === 'top' ? rect.top - 4 : rect.bottom + 4,
        left: props.align === 'end' ? rect.right : rect.left,
        transform: `translate(${props.align === 'end' ? '-100%' : '0'}, ${props.side === 'top' ? '-100%' : '0'})`
      } : { position: 'relative' }
      return h('div', {
        ref: rootRef,
        className: joinClasses(['sshR-menu', props.className]),
        role: 'menu',
        style: anchorStyle,
        onKeyDown
      }, body)
    }

    function MenuItem(props) {
      if (DshUI && typeof DshUI.MenuItemButton === 'function') {
        return h(DshUI.MenuItemButton, {
          children: props.children,
          icon: props.icon,
          shortcut: props.shortcut,
          current: props.current,
          disabled: props.disabled,
          disabledReason: props.disabledReason,
          danger: props.danger,
          separatorBefore: props.separatorBefore,
          onSelect: props.onSelect || (() => {})
        })
      }
      return h('button', {
        type: 'button',
        role: 'menuitem',
        className: joinClasses(['sshR-menu-item', props.className]),
        'data-danger': props.danger ? 'true' : undefined,
        title: props.title || undefined,
        disabled: Boolean(props.disabled),
        onClick: props.onSelect
      }, props.icon || null, h('span', { className: 'sshR-truncate' }, props.children))
    }

    // ── layout helpers ─────────────────────────────────────────────────────
    function ScrollArea(props) {
      const { className, children, ...rest } = props
      return h('div', { ...rest, className: joinClasses(['sshR-scroll', className]) }, children)
    }

    function EmptyState(props) {
      return h('div', { className: joinClasses(['sshR-empty', props.className]) },
        props.icon ? h('span', { className: 'sshR-empty-icon' }, props.icon) : null,
        props.title ? h('span', { className: 'sshR-empty-title' }, props.title) : null,
        props.hint ? h('span', { className: 'sshR-empty-hint' }, props.hint) : null,
        props.action ? h('span', { className: 'sshR-empty-actions' }, props.action) : null
      )
    }

    function ErrorRow(props) {
      const message = props.message ?? props.error ?? t('common.unknownError')
      const retryLabel = props.retryLabel || t('common.retry')
      return h('div', {
        className: joinClasses(['sshR-error-row', props.className]),
        role: 'alert'
      },
        h('span', { className: 'sshR-error-icon' }, h(Icon, { name: 'alert', size: 14 })),
        h('span', { className: 'sshR-error-text' },
          h('span', null, String(message)),
          props.detail ? h('span', { className: 'sshR-error-detail' }, String(props.detail)) : null,
          props.code ? h('span', { className: 'sshR-error-detail' }, String(props.code)) : null
        ),
        props.onRetry || props.onDismiss
          ? h('span', { className: 'sshR-error-actions' },
              props.onRetry ? h(Btn, { size: 'sm', kind: 'outline', onClick: props.onRetry }, retryLabel) : null,
              props.onDismiss ? h(IconBtn, { name: 'x', size: 12, title: t('common.close'), onClick: props.onDismiss }) : null
            )
          : null
      )
    }

    // ── formatting helpers ─────────────────────────────────────────────────
    // `settings.dshVersion` is empty when the plugin follows this desktop's
    // build; the Host reports the resolved value in the same payload.
    // 50 and 69 call this from their own parts, so it must stay a hoisted
    // function declaration in this factory scope (no exports object needed:
    // the pre-rewrite part declared it exactly the same way).
    function effectiveDshVersion(settings) {
      return String(settings?.resolvedDshVersion || settings?.dshVersion || '')
    }

    function stateLabel(state) {
      const key = `panel.state.${state || 'unknown'}`
      return t(key)
    }

    function fmtBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return '—'
      if (DshUI && typeof DshUI.fileSizeText === 'function') return DshUI.fileSizeText(bytes)
      // 1024-based steps, so the honest unit names are KiB/MiB/GiB: the transfer
      // queue already prints those (83-transfers), and one size must not read as
      // two different numbers in the health card and the transfer row.
      const units = ['B', 'KiB', 'MiB', 'GiB']
      let value = bytes
      let index = 0
      while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1 }
      return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`
    }

    // i18n-06: the uptime/ETA formatter follows the interface language. The
    // values stay seconds; only the unit words are localised (zh: 2天3小时,
    // en: 2d 3h) and the French-style spacing is not copied into Chinese.
    function fmtUptime(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return '—'
      const total = Math.floor(seconds)
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const secs = total % 60
      const unit = (key, count) => t(key, { count })
      const parts = days > 0
        ? [unit('common.uptimeDays', days), unit('common.uptimeHours', hours)]
        : hours > 0
          ? [unit('common.uptimeHours', hours), unit('common.uptimeMinutes', minutes)]
          : minutes > 0
            ? [unit('common.uptimeMinutes', minutes), unit('common.uptimeSeconds', secs)]
            : [unit('common.uptimeSeconds', secs)]
      const english = typeof isEnglishUi === 'function' ? isEnglishUi() : false
      return parts.join(english ? ' ' : '')
    }

    function fmtRelative(iso) {
      const time = typeof iso === 'number' ? iso : Date.parse(String(iso || ''))
      if (!Number.isFinite(time)) return ''
      const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000))
      if (seconds < 60) return t('common.justNow')
      if (DshUI && typeof DshUI.relativeTime === 'function') {
        const bucket = DshUI.relativeTime(time, Date.now())
        if (bucket && bucket.unit === 'minutes') return t('common.minutesAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'hours') return t('common.hoursAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'days') return t('common.daysAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'months') return t('common.monthsAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'years') return t('common.yearsAgo', { count: bucket.n })
      }
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return t('common.minutesAgo', { count: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('common.hoursAgo', { count: hours })
      return t('common.daysAgo', { count: Math.floor(hours / 24) })
    }

    // UI-A11Y-10: a failed copy must never be silent. Every lane returns false
    // instead of throwing, and `copyFailureNotice` (aggregate-only: the split
    // package copies keep the silent primitive) paints one aria-live alert.
    // Callers that show their own message pass `{ silent: true }` so the same
    // failure is not announced twice (56/57/65/69 copy their own toast).
    async function copyText(text, options = {}) {
      const silent = Boolean(options && options.silent)
      const value = text == null ? '' : String(text)
      if (!value) return false
      const fail = () => {
        if (!silent && typeof copyFailureNotice === 'function') copyFailureNotice()
        return false
      }
      if (DshUI && typeof DshUI.writeClipboard === 'function') {
        try {
          const ok = await DshUI.writeClipboard(value)
          if (ok) return true
        } catch (error) {
          // fall through to the local lanes
        }
      }
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value)
          return true
        }
      } catch (error) {
        // fall through to the execCommand lane
      }
      try {
        const area = document.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.top = '-1000px'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(area)
        return ok ? true : fail()
      } catch (error) {
        return fail()
      }
    }

    // One reviewed notice element, reused and re-announced on every failure; it
    // removes itself after a few seconds so a copy failure cannot linger.
    let copyFailureEl = null
    let copyFailureTimer = 0
    function copyFailureNotice() {
      try {
        if (typeof document === 'undefined' || !document.body) return
        if (!copyFailureEl || !copyFailureEl.parentNode) {
          copyFailureEl = document.createElement('div')
          copyFailureEl.className = 'sshR-copy-fail'
          copyFailureEl.setAttribute('role', 'alert')
          copyFailureEl.setAttribute('aria-live', 'assertive')
          document.body.appendChild(copyFailureEl)
        }
        copyFailureEl.textContent = t('common.copyFailed')
        if (copyFailureTimer) window.clearTimeout(copyFailureTimer)
        copyFailureTimer = window.setTimeout(() => {
          copyFailureTimer = 0
          if (copyFailureEl && copyFailureEl.parentNode) copyFailureEl.parentNode.removeChild(copyFailureEl)
          copyFailureEl = null
        }, 4000)
      } catch (error) {
        // The notice must never turn a copy failure into a crash.
      }
    }

    function useVisibility() {
      const [visible, setVisible] = useState(() => typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')
      useEffect(() => {
        const sync = () => setVisible(document.visibilityState !== 'hidden')
        document.addEventListener('visibilitychange', sync)
        return () => document.removeEventListener('visibilitychange', sync)
      }, [])
      return visible
    }

    function errorMessage(error) {
      return String((error && error.message) || error || t('common.unknownError'))
    }

    // 0.6.0 W7: the HostPicker meta label. An agent device has neither a password
    // nor a key file -- the local ssh-agent signs -- so the old key/password pair
    // reported it as「密码」, which was false. `z.authAgent` is declared once, in
    // 50-settings-section.js, and shared with the device form there so the two
    // surfaces cannot drift.
    function hostAuthLabel(host) {
      const kind = host && host.auth ? host.auth.kind : ''
      if (kind === 'agent') return t('z.authAgent')
      if (kind === 'key') return t('z.authKey')
      return t('z.authPassword')
    }