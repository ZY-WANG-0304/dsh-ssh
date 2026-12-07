// part: 15-atoms -- files UI atoms lifted verbatim from the aggregate 35/62 parts
//
// 这些组件是从聚合客户端的 lib/client/35-ui-primitives.js（35）与
// lib/client/62-remote-browser.js（62）逐字抠出来的，不是重写：每块文本与源文件
// 完全相同，构建时由 stripCodeIndent 统一去缩进。改任何一行都要回聚合源同步，
// test/files-client-static.test.mjs 会逐块做 includes 校验，手改直接变红。
//
// 抽取清单（定义名 — 来源 — 本地依赖）：
//   joinClasses          35-ui-primitives.js:L57-59       无本地依赖
//   BTN_VARIANTS         35-ui-primitives.js:L190-197     无本地依赖
//   Btn                  35-ui-primitives.js:L199-247     用 joinClasses / BTN_VARIANTS / Spinner / DshUI
//   IconBtn              35-ui-primitives.js:L249-282     用 Icon / joinClasses / DshUI（ErrorRow 连带需要）
//   Field                35-ui-primitives.js:L285-291     用 joinClasses
//   Input                35-ui-primitives.js:L293-353     用 joinClasses / DshUI
//   Check                35-ui-primitives.js:L543-565     用 joinClasses / DshUI
//   ModalFallback        35-ui-primitives.js:L614-660     用 joinClasses / Icon / t（Modal 连带需要）
//   Modal                35-ui-primitives.js:L662-686     用 joinClasses / ModalFallback / DshUI / t
//   Tag                  35-ui-primitives.js:L693-700     用 joinClasses / DshUI
//   STATE_BY_TONE        35-ui-primitives.js:L702-713     无本地依赖
//   StateDot             35-ui-primitives.js:L715-729     用 STATE_BY_TONE / joinClasses / DshUI
//   PathLabel            35-ui-primitives.js:L731-757     用 joinClasses / copyText / Icon / DshUI / t
//   segmentedUid         35-ui-primitives.js:L796         无本地依赖
//   SegmentedControl     35-ui-primitives.js:L798-850     用 segmentedUid / joinClasses / DshUI
//   EmptyState           35-ui-primitives.js:L1045-1052   用 joinClasses
//   ErrorRow             35-ui-primitives.js:L1054-1074   用 joinClasses / Icon / Btn / IconBtn / t
//   copyText             35-ui-primitives.js:L1134-1167   用 DshUI / navigator / document（PathLabel 连带需要）
//   ICONS                62-remote-browser.js:L182-220     图标数据表（Icon 连带需要）
//   Icon                 62-remote-browser.js:L221-235     62 的手绘线稿实现，用 ICONS
//   Spinner              62-remote-browser.js:L237-239     62 的手绘实现，用 Icon
//
// 35 的图标桥接（按行原样带上，不是独立定义，是两段运行时赋值）：
//   drawIcon             35-ui-primitives.js:L66          先捕获 62 的手绘 Icon（function 声明会提升）
//   DSH_ICON_NAMES       35-ui-primitives.js:L67-94       宿主图标名映射表
//   Icon                 35-ui-primitives.js:L124-130     运行时把 Icon 换成「宿主图标优先、手绘兜底」的包装器
//   legacySpinner        35-ui-primitives.js:L177         先捕获 62 的手绘 Spinner
//   Spinner              35-ui-primitives.js:L178-184     运行时把 Spinner 换成「宿主 StateDot 优先、手绘兜底」的包装器
//
// 关于「35 与 62 都有 Icon/Spinner，谁生效」——聚合里最终生效的是 **35 的包装器**，
// 不是 62 的手绘版。原因：
//   1. 62 用 function Icon / function Spinner 声明（会被提升到整个 factory 顶部），
//      但 62 分片执行时函数声明语句不会重新赋值；
//   2. 35 在 L124/L178 做的是**运行时赋值** Icon = … / Spinner = …，而 35 分片
//      在 62 之前执行，所以赋值发生在 62 分片执行之前，最终绑定是 35 的包装器；
//   3. 35 自己在 L64-65 的注释就写着「Icon is hoisted from 62, so capture it before
//      replacing the binding with the mapping wrapper below」。
// 证据（构建产物 lib/client.js）：35 的桥接在 L2612/L2663，62 的声明在 L11213/L11229。
// 因此这里把 62 的手绘函数（唯一的声明）与 35 的包装赋值一起原样带上：优先用宿主
// DshUI 图标集（与宿主界面一致），DshUI 缺失时才回落到 62 的手绘线稿 —— 与聚合一致。
// 若只想保留手绘版，删掉上面 5 段桥接即可（图标会与聚合不一致，不建议）。

    function joinClasses(names) {
      return names.filter(Boolean).join(' ') || undefined
    }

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
      if (DshUI && typeof DshUI.Button === 'function') {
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
      if (DshUI && typeof DshUI.Button === 'function') {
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

    function Field(props) {
      return h('div', { className: 'sshR-field', style: props.style },
        props.label ? h('label', { htmlFor: props.htmlFor || undefined }, props.label) : null,
        props.children,
        props.hint ? h('p', { className: joinClasses(['sshR-hint', props.hintClassName]) }, props.hint) : null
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
      if (DshUI && typeof DshUI.Input === 'function') {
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

    function ModalFallback(props) {
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape' && props.onClose) props.onClose()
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
          className: joinClasses(['rem-dialog', 'rem-modal', props.wide ? 'wide' : null]),
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': title,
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
      return h('div', {
        className: joinClasses(['rem-seg-tabs', props.className]),
        role: 'tablist',
        'aria-label': props.label
      }, options.map((option) => h('button', {
        key: option.value,
        type: 'button',
        role: 'tab',
        className: 'rem-seg-tab',
        title: option.title || undefined,
        'aria-selected': option.value === props.value ? 'true' : 'false',
        disabled: Boolean(option.disabled) || Boolean(props.disabled),
        onClick: () => { if (props.onChange) props.onChange(option.value) }
      }, option.label)))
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

    async function copyText(text) {
      const value = text == null ? '' : String(text)
      if (!value) return false
      if (DshUI && typeof DshUI.writeClipboard === 'function') {
        try {
          return await DshUI.writeClipboard(value)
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
        return ok
      } catch (error) {
        return false
      }
    }

    const ICONS = {
      search: [['circle', { cx: 11, cy: 11, r: 8 }], ['path', { d: 'm21 21-4.3-4.3' }]],
      terminal: [['path', { d: 'm4 17 6-6-6-6' }], ['path', { d: 'M12 19h8' }]],
      plus: [['path', { d: 'M5 12h14' }], ['path', { d: 'M12 5v14' }]],
      folder: [['path', { d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' }]],
      folderPlus: [['path', { d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' }], ['path', { d: 'M12 10v6' }], ['path', { d: 'M9 13h6' }]],
      monitor: [['rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }], ['path', { d: 'M8 21h8' }], ['path', { d: 'M12 17v4' }]],
      desktop: [['rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }], ['path', { d: 'M8 21h8' }], ['path', { d: 'M12 17v4' }]],
      check: [['path', { d: 'M20 6 9 17l-5-5' }]],
      x: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
      minus: [['path', { d: 'M5 12h14' }]],
      loader: [['path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' }]],
      alert: [['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }], ['path', { d: 'M12 9v4' }], ['path', { d: 'M12 17h.01' }]],
      info: [['circle', { cx: 12, cy: 12, r: 10 }], ['path', { d: 'M12 16v-4' }], ['path', { d: 'M12 8h.01' }]],
      externalLink: [['path', { d: 'M15 3h6v6' }], ['path', { d: 'M10 14 21 3' }], ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }]],
      eye: [['path', { d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
      gitBranch: [['line', { x1: 6, y1: 3, x2: 6, y2: 15 }], ['circle', { cx: 18, cy: 6, r: 3 }], ['circle', { cx: 6, cy: 18, r: 3 }], ['path', { d: 'M18 9a9 9 0 0 1-9 9' }]],
      eyeOff: [['path', { d: 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49' }], ['path', { d: 'M14.084 14.158a3 3 0 0 1-4.242-4.242' }], ['path', { d: 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143' }], ['path', { d: 'm2 2 20 20' }]],
      chevronDown: [['path', { d: 'm6 9 6 6 6-6' }]],
      chevronUp: [['path', { d: 'm18 15-6-6-6 6' }]],
      chevronRight: [['path', { d: 'm9 18 6-6-6-6' }]],
      chevronLeft: [['path', { d: 'm15 18-6-6 6-6' }]],
      server: [['rect', { x: 2, y: 2, width: 20, height: 8, rx: 2, ry: 2 }], ['rect', { x: 2, y: 14, width: 20, height: 8, rx: 2, ry: 2 }], ['path', { d: 'M6 6h.01' }], ['path', { d: 'M6 18h.01' }]],
      cloud: [['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }]],
      cloudOff: [['path', { d: 'M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057' }], ['path', { d: 'M18.796 18.796A4.5 4.5 0 0 1 17.5 19H9a7 7 0 0 1-5.66-11.06' }], ['path', { d: 'm2 2 20 20' }]],
      cloudAlert: [['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }], ['path', { d: 'M12 12v4' }], ['path', { d: 'M12 19h.01' }]],
      cloudX: [['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }], ['path', { d: 'm15 11-4 4' }], ['path', { d: 'm11 11 4 4' }]],
      more: [['path', { d: 'M5 12h.01' }], ['path', { d: 'M12 12h.01' }], ['path', { d: 'M19 12h.01' }]],
      squareTerminal: [['path', { d: 'm7 11 2-2-2-2' }], ['path', { d: 'M11 13h4' }], ['rect', { width: 18, height: 18, x: 3, y: 3, rx: 2 }]],
      box: [['path', { d: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z' }], ['path', { d: 'm3.3 7 8.7 5 8.7-5' }], ['path', { d: 'M12 22V12' }]],
      file: [['path', { d: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z' }], ['path', { d: 'M14 2v4a2 2 0 0 0 2 2h4' }]],
      edit: [['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }], ['path', { d: 'm15 5 4 4' }]],
      pin: [['path', { d: 'M12 17v5' }], ['path', { d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' }]],
      trash: [['path', { d: 'M3 6h18' }], ['path', { d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }], ['path', { d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }]],
      copy: [['rect', { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }], ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }]],
      power: [['path', { d: 'M12 2v10' }], ['path', { d: 'M18.4 6.6a9 9 0 1 1-12.77.04' }]],
      rotate: [['path', { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }], ['path', { d: 'M3 3v5h5' }]],
      scrollText: [['path', { d: 'M15 12h-5' }], ['path', { d: 'M15 8h-5' }], ['path', { d: 'M19 17V5a2 2 0 0 0-2-2H4' }], ['path', { d: 'M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3' }]]
    }

    function Icon({ name, size = 14, className }) {
      const children = (ICONS[name] || []).map(([tag, attrs], index) => h(tag, { key: index, ...attrs }))
      return h('svg', {
        className,
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true'
      }, children)
    }

    function Spinner({ className = 'rem-spin' }) {
      return h(Icon, { name: 'loader', size: 14, className })
    }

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

    Icon = function Icon(props) {
      const exported = DSH_ICON_NAMES[props.name]
      if (exported && DshUI && typeof DshUI[exported] === 'function') {
        return h(DshUI[exported], { size: props.size || 14, className: props.className })
      }
      return drawIcon ? drawIcon(props) : null
    }

    const legacySpinner = typeof Spinner === 'function' ? Spinner : null

    Spinner = function Spinner(props) {
      if (DshUI && typeof DshUI.StateDot === 'function') {
        return h(DshUI.StateDot, { state: 'ongoing', size: props.size || 14, className: props.className })
      }
      if (legacySpinner) return legacySpinner(props)
      return null
    }
