window.__ModuleLoader__.load({
id: '@looooong/dsh-ssh-files',
factory: (require) => {
var module = { exports: {} }
var exports = module.exports
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

const React = require('react')
const h = React.createElement
const { useState, useEffect, useMemo, useRef, useCallback } = React
const PACKAGE_NAME = '@looooong/dsh-ssh-files'

function loadDshPrimitives(load) {
try {
const ui = load('@deepseek-ai/dsh-client-ui-primitives')
if (!ui || typeof ui.Button !== 'function' || typeof ui.Input !== 'function' || typeof ui.Modal !== 'function') return null
return ui
} catch (error) {
return null
}
}

const DshUI = loadDshPrimitives(require)

let runtimeCtx = null
let remoteFilesTabReady = false
const LANG_KEY = 'dsh-ssh-remote.lang'

const DICT = {
zh: {
'files.title': '文件',
'files.loading': '正在加载…',
'files.previewTitle': '文件预览',
'common.close': '关闭',
'common.copy': '复制',
'common.copied': '已复制',
'common.retry': '重试',
'common.unknownError': '未知错误',
'common.justNow': '刚刚',
'common.minutesAgo': '{count} 分钟前',
'common.hoursAgo': '{count} 小时前',
'common.daysAgo': '{count} 天前',
'common.monthsAgo': '{count} 个月前',
'common.yearsAgo': '{count} 年前'
},
en: {
'files.title': 'Files',
'files.loading': 'Loading…',
'files.previewTitle': 'File preview',
'common.close': 'Close',
'common.copy': 'Copy',
'common.copied': 'Copied',
'common.retry': 'Retry',
'common.unknownError': 'Unknown error',
'common.justNow': 'Just now',
'common.minutesAgo': '{count} min ago',
'common.hoursAgo': '{count} hr ago',
'common.daysAgo': '{count} d ago',
'common.monthsAgo': '{count} mo ago',
'common.yearsAgo': '{count} yr ago'
}
}

function readLang() {
try {
const saved = window.localStorage.getItem(LANG_KEY)
if (saved === 'zh' || saved === 'en') return saved
} catch {
}
return String(navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

let LANG = readLang()

function t(key, vars) {
const dict = DICT[LANG] || DICT.en
let text = dict[key] ?? DICT.en[key] ?? key
if (vars) {
for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value))
}
return text
}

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
}
}
try {
if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
await navigator.clipboard.writeText(value)
return true
}
} catch (error) {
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
function apiPath(path) {
return window.location && window.location.protocol === 'dsh-app:' ? `/api${path}` : path
}

const FILES_REQUEST_TIMEOUT_MS = 15000

function filesHintText(data) {
const zh = !String(document?.documentElement?.lang || '').toLowerCase().startsWith('en')
const value = zh && typeof data?.hint === 'string' ? data.hint : data?.hintEn
return typeof value === 'string' ? value : ''
}

/**
* Files requests bypass the aggregate `api()` helper: a 15 s long poll must
* not be aborted by that helper's own 15 s AbortController. Everything else
* matches its error shape (`code`/`status`/`reason`/`hint`/`retryable`) and
* it also throws when the envelope says `ok === false`.
*
* S4 seam: the copied 83-transfers.js / 84-remote-files.js parts call the
* aggregate helper as `api(method, path, body)`. `filesFetchJson` already has
* that exact call shape, so S4 only needs a one-line alias in its shard
* (`const api = filesFetchJson`) instead of editing every call site.
*/
async function filesFetchJson(method, path, body, options = {}) {
const controller = new AbortController()
const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : FILES_REQUEST_TIMEOUT_MS
const timer = setTimeout(() => { try { controller.abort() } catch { /* already aborted */ } }, timeoutMs)
const external = options.signal || null
const relayAbort = () => { try { controller.abort() } catch { /* already aborted */ } }
if (external) {
if (external.aborted) relayAbort()
else external.addEventListener('abort', relayAbort, { once: true })
}
try {
const init = { method, headers: {}, signal: controller.signal }
if (body !== undefined) {
init.headers['content-type'] = 'application/json'
init.body = JSON.stringify(body)
}
const response = await fetch(apiPath(path), init)
const data = await response.json().catch(() => ({}))
if (!response.ok || (data && data.ok === false)) {
const failure = new Error(String(data?.error || data?.message || `HTTP ${response.status}`))
failure.code = String(data?.code || '')
failure.status = response.status
failure.reason = String(data?.reason || data?.error || '')
failure.hint = filesHintText(data)
failure.retryable = data?.retryable
throw failure
}
return data || {}
} finally {
clearTimeout(timer)
if (external) external.removeEventListener('abort', relayAbort)
}
}

const api = filesFetchJson


function fmtBytes(bytes) {
if (!Number.isFinite(bytes) || bytes <= 0) return '—'
if (DshUI && typeof DshUI.fileSizeText === 'function') return DshUI.fileSizeText(bytes)
const units = ['B', 'KB', 'MB', 'GB']
let value = bytes
let index = 0
while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1 }
return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`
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
    const FILES_CSS_ID = 'dsh-ssh-files'

    const filesCssEntries = []

    function addFilesCss(text) {
      const css = String(text || '')
      if (!css) return () => {}
      const entry = { text: css, node: null }
      filesCssEntries.push(entry)
      try {
        if (typeof document !== 'undefined' && document && document.head && typeof document.createElement === 'function') {
          const existing = typeof document.querySelector === 'function'
            ? document.querySelector(`style[data-dsh-ssh-css="${FILES_CSS_ID}"]`)
            : null
          if (existing && typeof existing.remove === 'function') existing.remove()
          const node = document.createElement('style')
          node.setAttribute('data-dsh-ssh-css', FILES_CSS_ID)
          node.textContent = css
          document.head.appendChild(node)
          entry.node = node
        }
      } catch {
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        const index = filesCssEntries.indexOf(entry)
        if (index >= 0) filesCssEntries.splice(index, 1)
        const node = entry.node
        entry.node = null
        try {
          if (node && typeof node.remove === 'function') node.remove()
          else if (node && node.parentNode) node.parentNode.removeChild(node)
        } catch {
        }
      }
    }

    function installFilesStyles() {
      const css = [CSS_SYSTEM, CSS_ATOMS, CSS_FILES, CSS_TRANSFERS].join('\n')
      return addFilesCss(css)
    }
    const CSS_ATOMS = `
/* The 0.2 shell Button has no danger variant: a primary fill takes the error
   colour, including the hover state the shell would otherwise repaint blue. */
.rem-primitive-danger{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}
.rem-primitive-danger:hover:not(:disabled){background:var(--dsw-alias-state-error-primary)}
.rem-primitive-danger:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 92%,var(--dsw-alias-label-primary))}

/* Wide dialogs (job log, diagnostics) keep the shell card and only widen it;
   the capped card scrolls its content instead of growing off-screen. */
.rem-primitive-modal{max-height:calc(100vh - 48px)}
.rem-primitive-modal-wide{width:min(760px,100%)}
.rem-primitive-modal-content{min-height:0;overflow-y:auto;overflow-x:hidden}

/* Legacy hand-built buttons inside a shell-dialog footer follow the shell's own
   36px md action row; icon controls keep the 28px hit box. */
.rem-primitive-modal .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-primitive-modal .rem-btn-icon{width:28px;height:28px;padding:0;border-radius:var(--dsw-radius-sm)}
.rem-primitive-modal .rem-btn-icon svg{width:14px;height:14px}

/* Fallback dialog (shell without primitives): mirror the shell card -- panel
   radius, layered dialog fill, prominent elevation, no hairline border -- so the
   degraded path differs in atoms, not in geometry. */
.rem-dialog{border:0;border-radius:var(--dsw-radius-panel)}
.rem-dialog.rem-modal{width:min(380px,calc(100vw - 2rem));max-width:min(380px,calc(100vw - 2rem));max-height:calc(100vh - 48px);padding:0 0 24px}
.rem-dialog.rem-modal.wide{width:min(760px,calc(100vw - 2rem));max-width:min(760px,calc(100vw - 2rem))}
.rem-dialog.rem-modal .rem-body{padding:0;gap:0}
.rem-dialog.rem-modal .rem-head{margin:0;padding:22px 14px 0 24px;gap:0}
.rem-dialog.rem-modal .rem-head-top{gap:8px}
.rem-dialog.rem-modal .rem-head-actions .rem-btn-icon{width:28px;height:28px;border-radius:var(--dsw-radius-sm)}
.rem-dialog.rem-modal .rem-modal-body{margin-top:20px;padding:0 24px}
.rem-dialog.rem-modal .rem-modal-foot{margin-top:20px;border-top:0;padding:0 24px}
.rem-dialog.rem-modal .rem-modal-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}

/* A hand-built dialog rendered straight inside an overlay is the connection
   wizard: center it like the shell Modal instead of pinning it near the top.
   Create/trust dialogs sit in their own centering wrapper and are untouched. */
.rem-overlay>.rem-dialog{top:50%;transform:translate(-50%,-50%)}

/* Hand-built dialogs (connection wizard, create project, trust prompt) use the
   shell header rhythm: 22/14/12/24 title row, 24px body gutters, footer without
   a divider. The negative margin lets the header reach the card edge while the
   body keeps its 24px column. */
.rem-dialog .rem-body{padding:0 24px 20px}
.rem-dialog .rem-head{margin:0 -24px 20px;padding:22px 14px 12px 24px;gap:4px}
.rem-dialog .rem-head-top{gap:8px}
.rem-dialog .rem-title-row{gap:8px}
.rem-form-foot,.rem-connect-foot{margin-top:20px;border-top:0;padding-top:0}
.rem-form-foot .rem-btn,.rem-connect-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}

/* The diagnostics check column is a plain 11px caption; uppercase tracking is
   the one piece of decorative typography the host has no equivalent for. */
.rem-diag-check-state{text-transform:none;letter-spacing:normal}

/* One visible focus ring for every control the plugin still draws by hand. The
   :where() keeps the specificity at one class so the shell primitives keep the
   offsets they own (tabs -2px, close buttons 3px); A.6 asks self-drawn controls
   for this exact 2px ring. The shell Input atom draws its own ring on the
   .sshR-fieldInput element, so only that one opts out to avoid a double ring;
   the raw fallback inputs .rem-input/.sshR-input keep the shared ring. */
.rem-ui :where(:focus-visible){outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.rem-ui .sshR-fieldInput:focus-visible{outline:none}

/* Shell Input wrapper: the shell draws 32px md geometry; the field grid only
   needs the wrapper to take the row width (or share it inside .sshR-inline). */
.sshR-fieldInput{width:100%}
.sshR-inline>.sshR-fieldInput{flex:1 1 12rem;width:auto;min-width:0}

/* Read-only atom fallbacks, matching the shell tokens behind Tag, StateDot,
   PathLabel and ShortcutKeys. */
.rem-tag{display:inline-flex;align-items:center;border-radius:999px;padding:1px 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:17px;font-weight:500;white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}
.rem-tag[data-tone=outline]{border:0.5px solid var(--dsw-alias-border-l4);background:transparent;color:var(--dsw-alias-label-tertiary)}
.rem-tag[data-tone=solid]{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.rem-tag[data-tone=quiet]{background:transparent;color:var(--dsw-alias-label-tertiary)}
.rem-tag[data-tone=success]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);color:var(--dsw-alias-state-success-primary)}
.rem-tag[data-tone=info]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-state-business-primary)}
.rem-tag[data-tone=warning]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);color:var(--dsw-alias-state-warn-primary)}
.rem-tag[data-tone=danger]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary)}
.rem-state-dot{display:inline-flex;flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.rem-state-dot[data-state=done]{background:var(--dsw-alias-state-success-primary)}
.rem-state-dot[data-state=warning]{background:var(--dsw-alias-state-warn-primary)}
.rem-state-dot[data-state=ongoing]{background:var(--dsw-alias-state-business-primary)}
.rem-state-dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}
.rem-path-label{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}
.rem-kbd-keys{display:inline-flex;align-items:center;gap:4px}
.rem-kbd-keys kbd{display:inline-flex;min-width:18px;height:18px;align-items:center;justify-content:center;border-radius:var(--dsw-radius-xs);border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);padding:0 3px;font-family:inherit;font-size:var(--dsw-font-xxxs-11-font-size);line-height:1;color:var(--dsw-alias-label-tertiary)}

/* Interactive atom fallbacks for Pill, SegmentedTabs, DisclosureRow and the
   connection indicator: same track/fill tokens the shell uses for those. */
.rem-pillchip{display:inline-flex;height:24px;align-items:center;gap:4px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l3);background:transparent;padding:0 10px;font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary);cursor:pointer}
.rem-pillchip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rem-pillchip[data-active=true]{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.rem-seg-tabs{display:flex;width:fit-content;max-width:100%;gap:2px;padding:4px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
.rem-seg-tab{display:inline-flex;min-height:28px;align-items:center;justify-content:center;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:500;white-space:nowrap;cursor:pointer}
.rem-seg-tab[aria-selected=true]{background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary)}
.rem-disclosure{display:flex;min-width:0;flex-direction:column;border-radius:var(--dsw-radius-sm)}
.rem-disclosure-head{display:flex;min-height:24px;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:0 4px;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);text-align:left;cursor:pointer}
.rem-disclosure-head:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rem-disclosure-title{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-disclosure-body{padding:4px 4px 4px 28px}
.rem-conn-indicator{display:inline-flex;height:24px;align-items:center;gap:6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:0 6px;color:var(--dsw-alias-state-warn-primary);font-family:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer}
.rem-conn-indicator:hover{background:var(--dsw-alias-interactive-bg-hover)}

/* ── A.7 shared layout vocabulary ───────────────────────────────────────
   Frozen class names the feature parts compose pages from. Values follow
   B.10 (12px panel gutters, centred 880px content cap) and A.3 tokens only;
   the later definitions win over the legacy .sshR-row in 30. */
.sshR-page{display:flex;flex-direction:column;min-width:0;gap:16px}
.sshR-stack{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-row{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-section{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);padding:12px}
.sshR-section-head{display:flex;align-items:center;gap:8px;min-width:0;margin:0 0 8px}
.sshR-section-head>h2,.sshR-section-head>h3,.sshR-section-head>h4,.sshR-section-head>strong{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-section-head>.sshR-row,.sshR-section-head>.sshR-stack{margin-left:auto}
.sshR-muted{color:var(--dsw-alias-label-secondary)}
.sshR-caption{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-mono{font-family:var(--rem-mono)}
.sshR-truncate{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-scroll{min-height:0;overflow-y:auto;overflow-x:hidden;padding-bottom:12px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent}
.sshR-scroll::-webkit-scrollbar{width:8px;height:8px}
.sshR-scroll::-webkit-scrollbar-track{background:transparent}
.sshR-scroll::-webkit-scrollbar-thumb{border-radius:999px;background:var(--dsw-alias-scrollbar-bg-l2)}
.sshR-scroll::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2)}
.sshR-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.sshR-error-row{display:flex;min-width:0;align-items:flex-start;gap:8px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);padding:8px 10px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-error-icon{flex:none;margin-top:2px;color:var(--dsw-alias-state-error-primary)}
.sshR-error-text{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.sshR-error-detail{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary);word-break:break-word}
.sshR-error-actions{display:flex;flex:none;align-items:center;gap:4px}

/* ── wrapper-only atoms ─────────────────────────────────────────────────
   Controls the host has no primitive for (Radio / Textarea / Select popup /
   Menu fallback / EmptyState / PathLabel copy) still use shell geometry and
   tokens so the degraded path reads as the same product. */
.rem-primitive-invalid{border-color:var(--dsw-alias-state-error-primary)!important}
.rem-primitive-icon-btn{width:28px;height:28px;padding:0}
.rem-spin[data-state=ongoing]{animation:none}
.sshR-radio{display:inline-flex;align-items:center;gap:8px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);cursor:pointer}
.sshR-radio input{margin:0;width:14px;height:14px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.sshR-radio input:disabled{cursor:not-allowed}
.sshR-radio:has(input:disabled){cursor:not-allowed;color:var(--dsw-alias-label-tertiary)}
.sshR-textarea{box-sizing:border-box;display:block;width:100%;min-height:72px;resize:vertical;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);padding:6px 8px;font-family:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);outline:none}
.sshR-textarea:focus{border-color:var(--dsw-alias-state-business-primary)}
.sshR-textarea::placeholder{color:var(--dsw-alias-label-dimmed)}
.sshR-textarea.rem-primitive-invalid{border-color:var(--dsw-alias-state-error-primary)}
.sshR-path-copy-wrap{display:inline-flex;min-width:0;max-width:100%;align-items:center;gap:2px}
.sshR-path-copy{display:inline-flex;flex:none;width:20px;height:20px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sshR-path-copy:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-menu{display:flex;min-width:168px;flex-direction:column;gap:2px;padding:4px;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill);box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.sshR-menu-item{display:flex;min-width:0;align-items:center;gap:8px;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);text-align:left;cursor:pointer;white-space:nowrap}
.sshR-menu-item:hover:not(:disabled),.sshR-menu-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-menu-item:disabled{cursor:not-allowed;opacity:.45}
.sshR-menu-item[data-danger=true]{color:var(--dsw-alias-state-error-primary)}
.sshR-menu-item[data-danger=true]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.sshR-menu-sep{height:0.5px;margin:4px 0;background:var(--dsw-alias-border-l2)}
.sshR-select{position:relative;display:flex;min-width:0;flex-direction:column}
.sshR-select-trigger{display:flex;box-sizing:border-box;width:100%;height:32px;min-width:0;align-items:center;gap:8px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);padding:0 8px;font-family:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer}
.sshR-select-trigger:hover:not(:disabled){border-color:var(--dsw-alias-border-l3)}
.sshR-select-trigger[aria-expanded=true]{border-color:var(--dsw-alias-state-business-primary)}
.sshR-select-trigger:disabled{cursor:not-allowed;opacity:.5}
.sshR-select-value{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-select-placeholder{color:var(--dsw-alias-label-dimmed)}
.sshR-select-trigger>svg{flex:none;width:14px;height:14px;margin-left:auto;color:var(--dsw-alias-label-tertiary)}
.sshR-select-popup{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:9;max-height:18rem;overflow-y:auto}
.sshR-select-popup[hidden]{display:none}
.sshR-empty{display:flex;min-width:0;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:24px 16px;text-align:center}
.sshR-empty-icon{display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-dimmed)}
.sshR-empty-title{font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:500;color:var(--dsw-alias-label-secondary)}
.sshR-empty-hint{max-width:22rem;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-empty-actions{display:flex;gap:8px;margin-top:4px}

/* The host Menu paints its own rows; these two classes only matter for the
   fallback listbox and the active row while arrow-walking it. */
.sshR-menu-item.active,.sshR-menu-item[aria-selected=true]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.sshR-menu-item>svg{flex:none;width:14px;height:14px;color:var(--dsw-alias-label-secondary)}

/* Password field: the reveal button floats over the shell Input wrapper, so the
   wrapper needs the same 34px right inset the legacy .rem-input had. */
.rem-pwd{position:relative;display:flex;min-width:0;align-items:center}
.rem-pwd>.sshR-fieldInput{width:100%;padding-right:34px}
.rem-pwd>.rem-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%)}

/* Modal additions: subtitle line under the title, and a middle width bucket for
   the two-pane forms that are too wide for 380px and too narrow for 760px. */
.rem-modal-subtitle{margin:4px 0 0;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-secondary)}
.rem-primitive-modal-medium{width:min(560px,100%)}
.rem-dialog.rem-modal.medium{width:min(560px,calc(100vw - 2rem));max-width:min(560px,calc(100vw - 2rem))}

/* Legacy host forms are taller than the shell's 380px card: while the list pane
   still renders its edit form through the shared Modal, widen that card instead
   of squeezing the two-column host/port grid. */
.rem-primitive-modal:has(.rem-fields),.rem-primitive-modal:has(.rem-grid-host){width:min(640px,calc(100vw - 2rem))}
.rem-dialog.rem-modal:has(.rem-fields),.rem-dialog.rem-modal:has(.rem-grid-host){width:min(640px,calc(100vw - 2rem));max-width:min(640px,calc(100vw - 2rem))}

/* B.9: a primary action is at least 32px tall; the fallback button starts at the
   shell's dense 28px, so only its primary variant grows. */
.sshR-btn.primary{height:32px;padding:0 12px}

/* A.6: plugin surfaces that live outside the shell dialog root -- native sidebar
   rows, the files tab, the file preview, the terminal tab, quick connect and the
   self-drawn dialog overlay -- get the same 2px business ring. Inside .rem-ui the
   shell primitives keep their own ring; local rules may still refine it. */
.dsh-ssh-files :where(button,a,[tabindex]):focus-visible,
.dsh-ssh-file-preview :where(button,a,input,select,textarea,[tabindex]):focus-visible,
[data-dsh-ssh-row] :where(button,a,[tabindex]):focus-visible,
.sshR-terminal :where(button,a,[tabindex]):focus-visible,
.sshR-quick-overlay :where(button,a,input,[tabindex]):focus-visible,
.sshR-dialog-overlay :where(button,a,input,select,textarea,[tabindex]):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
/* The dialog card itself only takes programmatic focus; give it a visible ring. */
.rem-dialog:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}

/* A.6: motion respects the OS preference -- every keyframe animation and hover
   slide the plugin draws stops; state stays visible through colour. The roots
   below cover every surface the plugin renders: dialogs, settings page, panel,
   quick connect, native rows, files tab and file preview. */
@media (prefers-reduced-motion:reduce){
  .rem-ui,.rem-ui *,.rem-ui *::before,.rem-ui *::after,
  .rem-overlay,.rem-overlay *,
  .rem-body,.rem-body *,
  .sshR-panel,.sshR-panel *,
  .sshR-panel-root,.sshR-panel-root *,
  .sshR-quick-overlay,.sshR-quick-overlay *,
  .sshR-dialog-overlay,.sshR-dialog-overlay *,
  .sshR-terminal,.sshR-terminal *,
  .dsh-ssh-files,.dsh-ssh-files *,
  .dsh-ssh-file-preview,.dsh-ssh-file-preview *,
  [data-dsh-ssh-row],[data-dsh-ssh-row] *,
  .sshR-import-row,.sshR-known-row,.sshR-ports-rule,.sshR-ports-portrow,
  .rem-pill,.rem-pill *,.rem-spin{animation:none!important;transition:none!important}
}
`
    const CSS_SYSTEM = `
.sshR-root,.rem-ui{--ssh-bg:var(--dsw-alias-bg-base);--ssh-layer:var(--dsw-alias-bg-layer-1);--ssh-label:var(--dsw-alias-label-primary);--ssh-muted:var(--dsw-alias-label-secondary);--ssh-tertiary:var(--dsw-alias-label-tertiary);--ssh-border:var(--dsw-alias-border-l1);--ssh-hover:var(--dsw-alias-interactive-bg-hover);--ssh-accent:var(--dsw-alias-state-business-primary);--ssh-danger:var(--dsw-alias-state-error-primary);--ssh-ok:var(--dsw-alias-state-success-primary);--ssh-warn:var(--dsw-alias-state-warn-primary);--ssh-radius:var(--dsw-radius-md);color:var(--ssh-label);font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.sshR-panel{box-sizing:border-box;height:100%;overflow:auto;padding:28px 32px 48px}

.sshR-sub{color:var(--ssh-muted);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);margin:0;max-width:760px}

.sshR-btn{appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;border:0.5px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--ssh-label);padding:0 10px;font-family:var(--dsw-font-family);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.sshR-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.sshR-btn:disabled{opacity:.4;cursor:not-allowed}
.sshR-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-btn.primary{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground)}
.sshR-btn.primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.sshR-btn.danger{color:var(--ssh-danger)}
.sshR-btn.small{height:24px;padding:0 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-btn.ghost{background:transparent;border-color:transparent}
.sshR-btn.ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-btn.outline{border-color:var(--dsw-alias-border-l3);background:transparent}
.sshR-btn.outline:hover:not(:disabled){border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover)}

.sshR-empty{border:1px dashed var(--ssh-border);border-radius:var(--ssh-radius);padding:32px;text-align:center;color:var(--ssh-muted);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-err{color:var(--ssh-danger);font-size:var(--dsw-font-xxs-12-font-size);margin-top:8px;white-space:pre-wrap;word-break:break-word}
.sshR-errorBox{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 5%,transparent);border-radius:var(--ssh-radius);padding:12px;margin-bottom:12px;font-size:var(--dsw-font-xxs-12-font-size);white-space:pre-wrap;word-break:break-word}

.sshR-field{margin-bottom:12px}
.sshR-field>label,.sshR-fieldLabel{display:block;font-size:var(--dsw-font-xs-13-font-size);color:var(--ssh-muted);margin-bottom:6px}
.sshR-input,.sshR-select{box-sizing:border-box;width:100%;height:32px;border:0.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--ssh-label);border-radius:var(--dsw-radius-md);padding:0 8px;font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);outline:none;transition:border-color .12s ease}
.sshR-input:focus,.sshR-select:focus{border-color:var(--dsw-alias-state-business-primary)}
.sshR-row{display:flex;gap:10px;align-items:flex-end}
.sshR-row>.sshR-field{flex:1;margin-bottom:0}
.sshR-check{display:flex;align-items:center;gap:6px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);margin:8px 0;color:var(--ssh-label);cursor:pointer}
.sshR-check input{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.sshR-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--ssh-muted);line-height:var(--dsw-font-xxs-12-line-height);margin:4px 0 0}

.sshR-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sshR-inline>.sshR-input,.sshR-inline>.sshR-select{flex:1 1 12rem;width:auto;min-width:0}
.sshR-hostPick{display:flex;flex-direction:column;gap:6px}
.sshR-hostOption{appearance:none;text-align:left;border:0.5px solid var(--ssh-border);background:var(--ssh-bg);color:var(--ssh-label);border-radius:var(--ssh-radius);padding:9px 11px;font:inherit;font-size:var(--dsw-font-xs-13-font-size);cursor:pointer;display:flex;align-items:center;gap:10px}
.sshR-hostOption:hover{background:var(--ssh-hover)}
.sshR-hostOption.active{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-hover)}
.sshR-hostName{font-weight:600}
.sshR-hostAddr{font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--ssh-muted);flex:1;word-break:break-all}
.sshR-hostMeta{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--ssh-muted);border:1px solid var(--ssh-border);border-radius:999px;padding:1px 6px}

@media (max-width:720px){.sshR-panel{padding:18px 14px 40px}}
/* ── SSH remote dialog surfaces ──────────────────────────────────────────────────────
   Tokens define the light palette; body[data-ds-dark-theme] swaps in the dark
   palette so the dialog follows the host app theme. */
/* The dialog palette is the DSH alias set: the theme flips alias tokens in
   dark mode, so this sheet never special-cases body[data-ds-dark-theme]. */
.rem-ui{--rem-font:var(--dsw-font-family);--rem-mono:var(--dsw-font-markdown-code-block-font-family);--rem-bg:var(--dsw-alias-bg-base);--rem-dialog:var(--dsw-alias-bg-layer-2);--rem-fg:var(--dsw-alias-label-primary);--rem-fg-subtle:var(--dsw-alias-label-secondary);--rem-fg-subtlest:var(--dsw-alias-label-tertiary);--rem-muted:var(--dsw-alias-label-tertiary);--rem-border:var(--dsw-alias-border-l2);--rem-border-hover:var(--dsw-alias-border-l4);--rem-surface:var(--dsw-alias-markdown-code-block);--rem-hover:var(--dsw-alias-interactive-bg-hover);--rem-surface-hover:var(--dsw-alias-interactive-bg-hover);--rem-selected:var(--dsw-alias-bg-module-platform);--rem-input:var(--dsw-alias-bg-layer-1);--rem-input-focused:var(--dsw-alias-bg-layer-1);--rem-input-border:var(--dsw-alias-border-l3);--rem-input-border-hover:var(--dsw-alias-border-l4);--rem-input-border-focus:var(--dsw-alias-state-business-primary);--rem-primary:var(--dsw-alias-button-primary-fill);--rem-primary-fg:var(--dsw-alias-label-primary-foreground);--rem-secondary:var(--dsw-alias-bg-module-platform);--rem-menu:var(--dsw-menu-surface-fill);--rem-menu-hover:var(--dsw-alias-interactive-bg-hover);--rem-success:var(--dsw-alias-state-success-primary);--rem-success-surface:var(--dsw-alias-state-success-tertiary);--rem-success-fg:var(--dsw-alias-state-success-primary);--rem-warning:var(--dsw-alias-state-warn-primary);--rem-warning-surface:var(--dsw-alias-state-warn-tertiary);--rem-warning-fg:var(--dsw-alias-state-warn-label);--rem-danger:var(--dsw-alias-state-error-primary);--rem-danger-surface:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);--rem-danger-fg:var(--dsw-alias-state-error-primary);--rem-progress:var(--dsw-alias-state-business-primary);--rem-progress-surface:var(--dsw-alias-state-business-tertiary);--rem-ssh-surface:var(--dsw-alias-state-business-tertiary);--rem-ssh-border:color-mix(in srgb,var(--dsw-alias-state-business-primary) 32%,transparent);--rem-ssh-fg:var(--dsw-alias-state-business-primary);--rem-wsl-surface:var(--dsw-alias-state-success-tertiary);--rem-wsl-border:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,transparent);--rem-wsl-fg:var(--dsw-alias-state-success-primary);--rem-docker-surface:color-mix(in srgb,var(--dsw-alias-state-done-primary) 12%,transparent);--rem-docker-border:color-mix(in srgb,var(--dsw-alias-state-done-primary) 32%,transparent);--rem-docker-fg:var(--dsw-alias-state-done-primary);--rem-brand:var(--dsw-alias-state-business-primary);font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg)}
.rem-ui *,.rem-ui *::before,.rem-ui *::after{box-sizing:border-box}
.rem-overlay{position:fixed;inset:0;z-index:60;background:var(--dsw-alias-bg-mask-1);-webkit-backdrop-filter:var(--dsw-mask-blur);backdrop-filter:var(--dsw-mask-blur)}
.rem-dialog{position:fixed;top:10vh;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;width:calc(100vw - 2rem);max-width:42rem;max-height:calc(90dvh - 1rem);overflow:hidden;border-radius:var(--dsw-radius-xl);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-dialog);color:var(--rem-fg);box-shadow:var(--dsw-elevation-prominent);font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-body{display:flex;min-width:0;min-height:0;flex:1;flex-direction:column;gap:12px;overflow:hidden;padding:16px}
@media (min-width:40rem){.rem-body{gap:16px;padding:24px}}
.rem-head{display:flex;flex-direction:column;gap:16px}
.rem-head-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.rem-head-titles{display:flex;min-width:0;flex-direction:column;gap:4px}
.rem-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rem-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-desc{margin:0;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg-subtle);text-wrap:pretty}
.rem-preview{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-head-actions{display:flex;flex-shrink:0;align-items:center;gap:4px}
.rem-wizard-nav{display:flex;align-items:center;gap:8px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-wizard{display:flex;align-items:center;gap:8px;list-style:none;margin:0;padding:0}
.rem-wizard li{display:flex;min-width:0;align-items:center;gap:8px;color:var(--rem-muted)}
.rem-wizard li[data-current]{font-weight:500;color:var(--rem-fg)}
.rem-wizard-sep{width:20px;height:1px;background:var(--rem-border)}
.rem-wizard-dot{display:flex;width:16px;height:16px;flex-shrink:0;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-wizard li[data-current] .rem-wizard-dot{border-color:var(--rem-primary);background:var(--rem-primary);color:var(--rem-primary-fg)}
.rem-wizard-dot svg{width:10px;height:10px}
.rem-btn{display:inline-flex;height:28px;flex-shrink:0;align-items:center;justify-content:center;gap:4px;white-space:nowrap;border-radius:var(--dsw-radius-sm);border:0.5px solid transparent;background:transparent;padding:0 10px;font-family:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-fg);cursor:pointer;transition:background-color .12s,color .12s,border-color .12s;outline:none;user-select:none}
.rem-btn:disabled{pointer-events:none;opacity:.4;cursor:not-allowed}
.rem-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.rem-btn svg{pointer-events:none;flex-shrink:0;width:14px;height:14px}
.rem-btn-default{background:var(--rem-primary);color:var(--rem-primary-fg)}
.rem-btn-default:hover{background:var(--dsw-alias-button-primary-hover)}
.rem-btn-outline{background:transparent;color:var(--rem-fg);box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l3)}
.rem-btn-outline:hover{box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover)}
.rem-btn-secondary{background:var(--dsw-alias-bg-module-platform);color:var(--rem-fg)}
.rem-btn-secondary:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rem-btn-ghost{background:transparent;color:var(--rem-fg)}
.rem-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--rem-fg)}

.rem-btn-sm{height:24px;padding:0 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-btn-icon{width:28px;height:28px;padding:0;border-radius:var(--dsw-radius-sm)}
.rem-btn-icon svg{width:14px;height:14px}

.rem-btn.h9{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-btn.muted{color:var(--rem-muted)}
.rem-btn.muted:hover{color:var(--rem-fg)}
.rem-btn.big{height:40px;min-width:0;padding:0 20px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:500}
.rem-input{box-sizing:border-box;width:100%;height:32px;min-width:0;border:0.5px solid var(--rem-input-border);border-radius:var(--dsw-radius-md);background:var(--rem-input);padding:0 8px;font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg);outline:none;transition:border-color .12s,background-color .12s;-webkit-appearance:none;appearance:none}
.rem-input::placeholder{color:var(--rem-fg-subtlest)}
.rem-input:hover{border-color:var(--rem-input-border-hover)}
.rem-input:focus{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}
.rem-input.mono{font-family:var(--rem-mono)}
.rem-input.mono::placeholder{font-family:var(--rem-font)}
.rem-input.invalid{border-color:var(--rem-danger)}
.rem-input.as-button{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;text-align:left;overflow:hidden}
.rem-input.as-button span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-input.as-button svg{width:14px;height:14px;flex-shrink:0;color:var(--rem-muted)}
.rem-input.as-button:disabled{cursor:not-allowed;opacity:.5}

.rem-input.h7{height:28px}
.rem-input.h8{height:32px}
.rem-seg{display:flex;width:fit-content;max-width:100%;gap:2px;padding:4px;overflow:hidden;border-radius:var(--dsw-radius-md);border:0;background:var(--dsw-alias-interactive-bg-hover)}
.rem-seg button{display:inline-flex;min-height:28px;min-width:0;align-items:center;justify-content:center;gap:6px;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:500;white-space:nowrap;cursor:pointer;transition:color .12s,background-color .12s}
.rem-seg button+button{border-left:0}
.rem-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--rem-fg)}
.rem-seg button:not([aria-pressed=true]):not(:disabled):hover{color:var(--rem-fg)}
.rem-seg button:disabled{cursor:not-allowed;opacity:.4}
.rem-step-device{display:flex;min-height:0;flex:1;flex-direction:column;gap:16px}
.rem-search-wrap{position:relative}
.rem-search-icon{position:absolute;left:12px;top:50%;width:16px;height:16px;transform:translateY(-50%);color:var(--rem-muted);pointer-events:none}
.rem-search-icon svg{width:16px;height:16px}
.rem-search-input{height:36px;padding-left:36px}
.rem-scroll{min-height:0;flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:16px}
.rem-section-title{margin:0 0 8px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);text-wrap:pretty}
.rem-section-mono{margin-left:8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-device-item{margin-bottom:8px}
.rem-device{display:flex;width:100%;align-items:center;gap:12px;border-radius:var(--dsw-radius-sm);padding:8px;text-align:left;background:transparent;border:0;color:var(--rem-fg);font:inherit;cursor:pointer}
.rem-device:hover{background:var(--rem-hover)}
.rem-device:focus-visible{background:var(--rem-hover);outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.rem-device:disabled{opacity:.5;pointer-events:none}
.rem-device-icon{display:flex;width:32px;height:32px;flex-shrink:0;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);background:var(--rem-surface);color:var(--rem-muted)}
.rem-device-icon-ssh{background:var(--rem-ssh-surface);color:var(--rem-ssh-fg)}
.rem-device-icon-wsl{background:var(--rem-wsl-surface);color:var(--rem-wsl-fg)}
.rem-device-icon-docker{background:var(--rem-docker-surface);color:var(--rem-docker-fg)}
.rem-device-icon svg{width:16px;height:16px}
.rem-device-main{min-width:0;flex:1}
.rem-device-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size);font-weight:500}
.rem-device-desc{display:block;word-break:break-all;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-chips{margin-left:52px;display:flex;flex-wrap:wrap;gap:4px}
.rem-chip{display:flex;max-width:100%;align-items:center;gap:4px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-surface);padding:2px 8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);cursor:pointer;line-height:var(--dsw-font-xxs-12-line-height)}
.rem-chip:hover{background:var(--rem-hover)}
.rem-chip svg{width:12px;height:12px;flex-shrink:0}
.rem-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-new-row{display:flex;flex-wrap:wrap;gap:8px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-kbd-hint{margin:0;border-top:1px solid var(--rem-border);padding-top:12px;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);text-wrap:pretty}
.rem-badge{display:inline-flex;height:20px;width:fit-content;flex-shrink:0;align-items:center;gap:4px;white-space:nowrap;border-radius:999px;border:0;padding:1px 8px;font-size:var(--dsw-font-xxxs-11-font-size);font-weight:500;line-height:17px}
.rem-badge svg{width:12px;height:12px}
.rem-badge-dot{width:6px;height:6px;border-radius:50%;flex:none}
.rem-badge-neutral{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-module-platform)}
.rem-badge-neutral .rem-badge-dot{background:var(--dsw-alias-state-idle-primary)}
.rem-badge-success{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.rem-badge-success .rem-badge-dot{background:var(--dsw-alias-state-success-primary)}
.rem-badge-progress{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
.rem-badge-progress .rem-badge-dot{background:var(--dsw-alias-state-business-primary);animation:rem-pulse 2s cubic-bezier(.4,0,.6,1) infinite}
.rem-badge-warning{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}
.rem-badge-warning .rem-badge-dot{background:var(--dsw-alias-state-warn-primary)}
.rem-badge-danger{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.rem-badge-danger .rem-badge-dot{background:var(--dsw-alias-state-error-primary)}
.rem-badge-ssh{color:var(--rem-ssh-fg);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
.rem-badge-wsl{color:var(--rem-wsl-fg);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.rem-badge-docker{color:var(--rem-docker-fg);background:var(--rem-docker-surface)}
.rem-form{display:flex;min-height:0;flex:1;flex-direction:column}
.rem-form-scroll{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:16px;padding-right:4px}
.rem-type-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.rem-fields{display:flex;flex-direction:column;gap:16px}
.rem-field{display:block;min-width:0}
.rem-grid-host{display:grid;grid-template-columns:minmax(0,1fr) 6rem;gap:12px}

.rem-auth-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.rem-field-err{margin:6px 0 0;display:flex;align-items:flex-start;gap:4px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger)}
.rem-field-err svg{width:14px;height:14px;margin-top:2px;flex-shrink:0}
.rem-hint{margin:6px 0 0;font-size:var(--dsw-font-xxs-12-font-size);display:flex;align-items:flex-start;gap:6px;color:var(--rem-muted);text-wrap:pretty}
.rem-hint-warning{color:var(--rem-warning-fg)}
.rem-hint-success{color:var(--rem-success-fg)}
.rem-truncate.muted{color:var(--rem-muted)}
.rem-adv-toggle{display:inline-flex;height:24px;align-items:center;gap:4px;margin-left:-4px;padding:0 4px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-muted);font:inherit;font-size:var(--dsw-font-s-14-font-size);cursor:pointer}
.rem-adv-toggle:hover{background:var(--rem-hover);color:var(--rem-fg)}
.rem-adv-toggle svg{width:14px;height:14px;transition:transform .15s}
.rem-adv-toggle[aria-expanded=true] svg{transform:rotate(90deg)}
.rem-adv-panel{display:flex;flex-direction:column;gap:12px;padding-top:8px}
.rem-pwd{position:relative}
.rem-pwd .rem-input{padding-right:40px}
.rem-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:inline-flex;width:24px;height:24px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-fg);cursor:pointer}
.rem-eye:hover{background:var(--rem-hover)}
.rem-eye svg{width:16px;height:16px}
.rem-form-foot{margin-top:20px;display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid var(--rem-border);padding-top:16px}
.rem-form-foot.end{justify-content:flex-end}

.rem-import-wrap{position:relative}
.rem-docker-picker{position:relative}
.rem-input.as-button.docker-trigger{width:100%;height:36px;font-weight:400}
.rem-docker-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:6;display:flex;flex-direction:column;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.rem-docker-search{height:32px;width:calc(100% - 8px);margin:2px 4px}
.rem-docker-list{display:flex;max-height:14rem;flex-direction:column;gap:1px;overflow:auto;scroll-padding-block:4px}
.rem-docker-empty{display:flex;min-height:32px;align-items:center;gap:8px;padding:16px 12px;border-radius:var(--dsw-radius-sm);font-size:var(--dsw-font-s-14-font-size);color:var(--rem-muted)}
.rem-docker-item{display:flex;min-height:32px;align-items:center;gap:8px;padding:4px 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);text-align:left;cursor:pointer}
.rem-docker-item:hover,.rem-docker-item[data-selected=true]{background:var(--rem-menu-hover)}
.rem-docker-item-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-docker-item svg{flex-shrink:0;color:var(--rem-muted)}
.rem-import-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:5;display:flex;max-height:15rem;width:20rem;max-width:calc(100vw - 2rem);flex-direction:column;gap:2px;overflow:auto;overscroll-behavior:contain;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}

.rem-connect{display:flex;min-height:0;flex:1;flex-direction:column;gap:24px}
.rem-connect-scroll{display:flex;min-height:0;flex:1;flex-direction:column;gap:16px;overflow-y:auto}
.rem-conn-head{display:flex;flex-shrink:0;flex-direction:column;gap:4px}
.rem-conn-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rem-conn-title{margin:0;font-size:var(--dsw-font-s-14-font-size);font-weight:600}
.rem-conn-target{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-phases{list-style:none;margin:0;padding:4px 0;display:flex;flex-shrink:0;flex-direction:column;gap:2px}
.rem-phase{position:relative;display:flex;min-width:0;flex-shrink:0;align-items:flex-start;gap:12px;border-radius:var(--dsw-radius-sm);padding:8px 10px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-phase[data-status=active]{background:var(--rem-surface)}
.rem-phase-line{position:absolute;left:20px;top:32px;bottom:0;border-left:1px solid var(--rem-border)}
.rem-phase-dot{position:relative;z-index:1;margin-top:2px;display:flex;width:20px;height:20px;flex-shrink:0;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--rem-border);color:var(--rem-muted)}
.rem-phase-dot svg{width:12px;height:12px}
.rem-phase[data-status=complete] .rem-phase-dot{border-color:var(--rem-success);background:var(--rem-success-surface);color:var(--rem-success-fg)}
.rem-phase[data-status=active] .rem-phase-dot{border-color:var(--rem-progress);color:var(--rem-progress)}
.rem-phase[data-status=failed] .rem-phase-dot{border-color:var(--rem-danger);color:var(--rem-danger)}
.rem-dotmark{width:6px;height:6px;border-radius:50%;background:currentColor}
.rem-phase-main{min-width:0;flex:1}
.rem-phase-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rem-phase-title{color:var(--rem-fg)}
.rem-phase[data-status=pending] .rem-phase-title{color:var(--rem-muted)}
.rem-phase[data-status=active] .rem-phase-title{font-weight:600}
.rem-phase-time{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);font-variant-numeric:tabular-nums}
.rem-phase-sub{margin:2px 0 0;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);word-break:break-word}
.rem-log{display:flex;flex-direction:column}
.rem-log-toggle{display:inline-flex;height:24px;align-self:flex-start;align-items:center;gap:4px;border:0;background:transparent;padding:0;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);cursor:pointer}
.rem-log-toggle svg{width:14px;height:14px;transition:transform .15s}
.rem-log-toggle[aria-expanded=true] svg{transform:rotate(90deg)}
.rem-log-count{color:var(--rem-muted)}
.rem-log-box{margin-top:4px;display:flex;max-height:12rem;flex-direction:column;gap:4px;overflow-y:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-log-line{display:flex;min-width:0;width:100%;color:var(--rem-fg)}

.rem-log-level{margin:0 8px}
.rem-log-empty{display:flex;align-items:center;justify-content:center;padding:8px 0;color:var(--rem-muted)}
.rem-connect-foot{display:flex;flex-shrink:0;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-status-block{display:flex;flex-direction:column;gap:8px;border-radius:var(--dsw-radius-xs);border:1px solid var(--rem-danger);background:var(--rem-danger-surface);padding:12px 14px;color:var(--rem-danger-fg)}
.rem-status-title{display:flex;align-items:center;gap:8px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);font-weight:500}
.rem-status-title svg{width:16px;height:16px;flex-shrink:0}
.rem-status-reason{margin:0;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-status-hint{display:flex;align-items:flex-start;gap:6px;margin:0;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg)}
.rem-status-hint svg{width:14px;height:14px;flex-shrink:0;margin-top:1px;opacity:.7}
.rem-error-details{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-error-details summary{cursor:pointer;font-size:var(--dsw-font-xxxs-11-font-size)}
.rem-error-details pre{margin:6px 0;max-height:8rem;overflow:auto;font-size:var(--dsw-font-xxxs-11-font-size);white-space:pre-wrap;word-break:break-word}
.rem-status-actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:2px}
.rem-install-card{margin-top:8px;display:flex;flex-direction:column;gap:8px;border-radius:var(--dsw-radius-xs);border:1px solid var(--rem-border);background:var(--rem-bg);padding:12px 14px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-install-title{display:flex;align-items:center;gap:8px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);font-weight:500}
.rem-install-title svg{width:16px;height:16px;flex-shrink:0}
.rem-install-note{margin:0;color:var(--rem-muted);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-install-grid{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:16px;row-gap:4px;margin:0;font-size:var(--dsw-font-xxxs-11-font-size)}
.rem-install-grid dt{color:var(--rem-muted)}
.rem-install-grid dd{margin:0;font-family:var(--rem-mono);word-break:break-word}
.rem-install-grid dd.break{word-break:break-all}
.rem-install-actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:2px}
.rem-progress{display:flex;flex-direction:column;gap:4px;margin-top:4px}
.rem-progress-text{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);font-variant-numeric:tabular-nums}
.rem-progress-bar{height:4px;max-width:24rem;overflow:hidden;border-radius:999px;background:var(--rem-surface)}
.rem-progress-fill{height:100%;border-radius:999px;background:var(--rem-progress)}
/* The wizard scrolls the same check rows the diagnostics panel shows; it only
   needs a rule between them and the stage list. */
.rem-connect-checks{margin-top:6px;padding-top:8px;border-top:1px solid var(--rem-border)}
.rem-log-copy{align-self:flex-end;border:0;background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-xxxs-11-font-size);cursor:pointer;padding:2px 4px}
.rem-log-copy:hover{text-decoration:underline}
.rem-dir{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px}
.rem-dir-scroll{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px;overflow-y:auto}
.rem-connected{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border-radius:var(--dsw-radius-sm);background:var(--rem-success-surface);padding:8px 12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-success-fg)}
.rem-connected-left{display:flex;min-width:0;align-items:center;gap:8px}
.rem-connected-left svg{width:16px;height:16px;flex-shrink:0}
.rem-rename{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.rem-rename-label{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-rename .rem-input{height:28px;max-width:16rem;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size)}
.rem-rename-hint{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-recent{display:flex;min-width:0;flex-direction:column;gap:6px}
.rem-recent-label{display:block;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-recent-chips{display:flex;min-width:0;flex-wrap:wrap;gap:8px}
.rem-recent-chip{display:inline-flex;max-width:100%;height:auto;align-items:center;gap:4px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:transparent;padding:4px 8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-fg);text-align:left;cursor:pointer;transition:background-color .15s,border-color .15s}
.rem-recent-chip:hover{border-color:var(--rem-border-hover);background:color-mix(in oklab,var(--rem-input) 50%,transparent)}
.rem-recent-chip[data-selected=true]{background:var(--rem-secondary);border-color:transparent}
.rem-recent-chip svg{width:14px;height:14px;flex-shrink:0;color:var(--rem-muted)}
.rem-recent-chip span{word-break:break-all;white-space:normal;text-align:left}
.rem-browser-wrap{display:flex;min-height:12rem;flex-shrink:0;overflow:hidden}
.rem-willopen{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-dir-foot{display:flex;align-items:center;justify-content:flex-end;gap:12px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-dir-foot .rem-later{margin-right:auto}
.rem-browser{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-surface);padding:12px}
.rem-browser-form{display:flex;flex-direction:column;gap:8px}
@media (min-width:40rem){.rem-browser-form{flex-direction:row}}
.rem-browser-form .rem-input{height:36px;flex:1;min-width:0}
.rem-browser-actions{display:flex;gap:8px}
.rem-browser-actions .rem-btn{height:36px;min-width:0;padding:0 12px}
.rem-browser-list{display:flex;min-height:6rem;max-height:16rem;flex:1;flex-direction:column;overflow-y:auto;border-radius:var(--dsw-radius-sm);background:var(--rem-bg)}
.rem-browser-row{display:flex;width:100%;flex-shrink:0;cursor:pointer;align-items:center;gap:8px;padding:8px 12px;border:0;background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);text-align:left;transition:background-color .15s}
.rem-browser-row:hover{background:color-mix(in oklab,var(--rem-hover) 50%,transparent)}
.rem-browser-row svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-browser-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-browser-up{height:40px;padding:0 12px}
.rem-browser-empty{padding:16px;text-align:center;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-browser-error{font-size:var(--dsw-font-s-14-font-size);color:var(--rem-danger)}
.rem-error{display:flex;align-items:flex-start;gap:12px;border-radius:var(--dsw-radius-sm);background:var(--rem-danger-surface);padding:12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger-fg)}
.rem-error svg{width:16px;height:16px;margin-top:2px;flex-shrink:0}
.rem-pill{position:fixed;left:16px;bottom:64px;z-index:55;display:flex;width:272px;flex-direction:column;gap:4px;font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg)}

.rem-scroll::-webkit-scrollbar,.rem-form-scroll::-webkit-scrollbar,.rem-connect-scroll::-webkit-scrollbar,.rem-dir-scroll::-webkit-scrollbar,.rem-browser-list::-webkit-scrollbar,.rem-log-box::-webkit-scrollbar{width:8px;height:8px}
.rem-scroll::-webkit-scrollbar-track,.rem-form-scroll::-webkit-scrollbar-track,.rem-connect-scroll::-webkit-scrollbar-track,.rem-dir-scroll::-webkit-scrollbar-track,.rem-browser-list::-webkit-scrollbar-track,.rem-log-box::-webkit-scrollbar-track{background:transparent}
.rem-scroll::-webkit-scrollbar-thumb,.rem-form-scroll::-webkit-scrollbar-thumb,.rem-connect-scroll::-webkit-scrollbar-thumb,.rem-dir-scroll::-webkit-scrollbar-thumb,.rem-browser-list::-webkit-scrollbar-thumb,.rem-log-box::-webkit-scrollbar-thumb{background:var(--rem-border);border-radius:999px}
.rem-scroll::-webkit-scrollbar-thumb:hover,.rem-form-scroll::-webkit-scrollbar-thumb:hover,.rem-connect-scroll::-webkit-scrollbar-thumb:hover,.rem-dir-scroll::-webkit-scrollbar-thumb:hover,.rem-browser-list::-webkit-scrollbar-thumb:hover,.rem-log-box::-webkit-scrollbar-thumb:hover{background:var(--rem-border-hover)}
.rem-scroll::-webkit-scrollbar-button,.rem-form-scroll::-webkit-scrollbar-button,.rem-connect-scroll::-webkit-scrollbar-button,.rem-dir-scroll::-webkit-scrollbar-button,.rem-browser-list::-webkit-scrollbar-button,.rem-log-box::-webkit-scrollbar-button{display:none}

/* The device row rules (.rem-device-icon/-name/-main/-desc) are declared once
   with the picker above (139-151). Only the onboarding inline link is local. */
.rem-device-link{border:0;background:transparent;padding:0;color:var(--rem-muted);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.rem-device-link:hover{color:var(--rem-fg)}
.rem-device-link:disabled{opacity:.5;cursor:not-allowed}

.rem-device-menu{max-height:32rem}
.rem-import-menu.rem-device-menu,.rem-floating-menu.rem-import-menu.rem-device-menu{max-height:min(32rem,calc(100vh - 2rem))}

.rem-switch{box-sizing:border-box;position:relative;display:inline-flex;width:36px;height:20px;flex:none;align-items:center;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);padding:2px;cursor:pointer;transition:background .12s ease}
.rem-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}
.rem-switch span{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb);transform:translateX(0);transition:transform .12s ease}
.rem-switch[aria-checked=true] span{transform:translateX(16px)}
.rem-switch:disabled{opacity:.5;cursor:not-allowed}
.rem-search{position:relative;display:flex;align-items:center;margin:0 0 8px}
.rem-search svg{position:absolute;left:10px;color:var(--rem-muted);pointer-events:none}
.rem-search input{width:100%;height:32px;border:1px solid var(--rem-input-border);border-radius:var(--dsw-radius-sm);background:var(--rem-input);padding:0 10px 0 32px;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-xs-13-font-size);outline:none}
.rem-search input:focus{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}

.rem-btn.danger{color:var(--rem-danger)}

.rem-dialog.rem-modal{top:50%;transform:translate(-50%,-50%)}
.rem-modal-body{min-height:0;flex:1;overflow:auto}
.rem-modal-foot{display:flex;justify-content:flex-end;gap:8px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-pre{margin:0;max-height:24rem;overflow:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg);white-space:pre-wrap;word-break:break-word}
.rem-diag-lead{margin:0 0 12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-diag-loading{display:flex;align-items:center;gap:8px;padding:24px 4px;font-size:var(--dsw-font-xs-13-font-size);color:var(--rem-muted)}
.rem-diag-verdict{display:flex;align-items:center;gap:8px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:10px 12px;font-size:var(--dsw-font-xs-13-font-size);font-weight:500}
.rem-diag-verdict.is-ok{color:var(--rem-success-fg)}
.rem-diag-verdict.is-warn{color:var(--rem-warning-fg)}
.rem-diag-verdict.is-error{color:var(--rem-danger)}
.rem-diag-section{margin-top:16px}
.rem-diag-title{margin:0 0 8px;font-size:var(--dsw-font-xxs-12-font-size);font-weight:600;color:var(--rem-muted)}
.rem-diag-checks{display:flex;margin:0;padding:0;list-style:none;flex-direction:column;gap:8px}
.rem-diag-check{display:flex;align-items:flex-start;gap:8px;font-size:var(--dsw-font-xs-13-font-size)}
.rem-diag-check>svg{flex:none;margin-top:2px;color:var(--rem-muted)}
.rem-diag-check.is-ok>svg{color:var(--rem-success-fg)}
.rem-diag-check.is-warn>svg{color:var(--rem-warning-fg)}
.rem-diag-check.is-error>svg{color:var(--rem-danger)}
.rem-diag-check-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.rem-diag-check-title{font-weight:500}
.rem-diag-check-detail{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-word}
.rem-diag-check-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-diag-check-state{flex:none;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);text-transform:uppercase;letter-spacing:.04em}
.rem-diag-grid{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0;font-size:var(--dsw-font-xs-13-font-size)}
.rem-diag-grid dt{color:var(--rem-muted)}
.rem-diag-grid dd{margin:0;min-width:0;word-break:break-word}
.rem-diag-log{margin:0;max-height:12rem;overflow:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg);white-space:pre-wrap;word-break:break-word}
.rem-diag-foot{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px}
.rem-diag-foot-right{display:flex;align-items:center;gap:8px}
.rem-onboarding{border:1px solid var(--rem-border);border-radius:var(--dsw-radius-md);background:var(--rem-dialog);padding:16px}
.rem-onboarding-head{display:flex;align-items:flex-start;gap:10px}
.rem-onboarding-icon{display:flex;height:32px;width:32px;flex:none;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);background:var(--rem-hover);color:var(--rem-fg)}
.rem-onboarding-title{margin:0;font-size:var(--dsw-font-s-14-font-size);font-weight:600}
.rem-onboarding-lead{margin:2px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-muted)}
.rem-onboarding-steps{display:flex;margin:14px 0 0;padding:0;list-style:none;flex-direction:column;gap:10px}
.rem-onboarding-step{display:flex;gap:10px}
.rem-onboarding-index{display:flex;height:20px;width:20px;flex:none;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--rem-border);font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-onboarding-step-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);font-weight:500}
.rem-onboarding-step-detail{margin:2px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-muted)}
.rem-onboarding-note{margin:14px 0 0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-onboarding-actions{display:flex;margin-top:12px;align-items:center;gap:12px}

.rem-reconnect-banner{position:fixed;left:16px;bottom:16px;z-index:60;display:flex;width:min(400px,calc(100vw - 32px));align-items:flex-start;gap:10px;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);padding:12px 14px;box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.rem-reconnect-banner>svg{flex:none;margin-top:2px;color:var(--rem-warning-fg)}
.rem-reconnect-main{min-width:0;flex:1}
.rem-reconnect-title{margin:0;font-weight:500}
.rem-reconnect-detail{margin:2px 0 0;color:var(--rem-muted);line-height:var(--dsw-font-xxs-12-line-height)}
.rem-reconnect-actions{display:flex;flex:none;flex-direction:column;align-items:flex-end;gap:4px}

@keyframes rem-spin{to{transform:rotate(360deg)}}
@keyframes rem-pulse{50%{opacity:.5}}
.rem-ui .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
/* ── device-management wizard header ───────────────────────────────────────── */
.rem-import-btn{display:inline-flex;height:32px;flex-shrink:0;align-items:center;gap:6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:0 8px;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-muted);cursor:pointer}
.rem-import-btn:hover{background:var(--rem-hover);color:var(--rem-fg)}
.rem-import-btn:disabled{cursor:not-allowed;opacity:.5}
.rem-import-btn svg{width:14px;height:14px;flex-shrink:0}
.rem-import-btn .rem-chev{width:14px;height:14px;transition:transform .15s}
.rem-import-btn[aria-expanded=true] .rem-chev{transform:rotate(180deg)}

.rem-alias-row{display:flex;flex-wrap:wrap;align-items:center;gap:1px 12px}
.rem-alias-chip{display:inline-flex;height:28px;align-items:center;gap:6px;border:1px solid var(--rem-ssh-border);border-radius:var(--dsw-radius-sm);background:var(--rem-ssh-surface);padding:0 2px 0 8px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-ssh-fg)}
.rem-alias-chip>span{max-width:16rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-alias-chip svg{width:14px;height:14px;flex-shrink:0}
.rem-alias-chip button{display:inline-flex;width:20px;height:20px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:inherit;cursor:pointer}
.rem-alias-chip button:hover{background:var(--rem-hover)}
.rem-alias-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-adv-group{display:flex;flex-direction:column;gap:6px}
.rem-adv-group .rem-seg{flex-wrap:wrap;width:auto}
.rem-adv-group .rem-seg button{white-space:normal;text-align:center;padding:4px 12px}
.rem-adv-desc{margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);text-wrap:pretty}
/* ── create-project dialog ─────────────────────────────────────────────────── */
.rem-create-center{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;pointer-events:none}
.rem-create-center .rem-dialog{pointer-events:auto}
.rem-dialog.rem-create{position:relative;top:auto;left:auto;transform:none;width:100%;max-width:32rem;max-height:calc(100vh - 4rem);gap:16px;padding:22px 24px 24px}
.rem-floating-menu{position:fixed;max-height:min(70vh,20rem);overflow-y:auto}
.rem-floating-menu.rem-import-menu{max-height:15rem}
.rem-create-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.rem-create-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-create-body{display:flex;min-height:0;flex-direction:column;gap:20px;overflow-y:auto}
.rem-create-field{display:grid;min-width:0;gap:6px}
.rem-create-field>.sshR-fieldLabel,.rem-adv-group>.sshR-fieldLabel,.rem-auth-row>.sshR-fieldLabel{margin-bottom:0}
.rem-create-input{height:32px;border-radius:var(--dsw-radius-md)}
.rem-select-wrap{position:relative;min-width:0}
.rem-select-trigger{display:flex;box-sizing:border-box;width:100%;min-width:0;height:32px;align-items:center;gap:8px;border:0.5px solid var(--rem-input-border);border-radius:var(--dsw-radius-md);background:var(--rem-input);padding:0 8px;font:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-select-trigger:hover{border-color:var(--rem-input-border-hover);background:var(--rem-input)}
.rem-select-trigger[aria-expanded=true]{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}
.rem-select-trigger:disabled{cursor:not-allowed;opacity:.5}
.rem-select-trigger>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-select-trigger>svg{width:14px;height:14px;flex-shrink:0;margin-left:auto;color:var(--rem-muted)}
.rem-select-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:9;display:flex;flex-direction:column;max-height:18rem;overflow-y:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.rem-select-item{display:flex;min-height:32px;width:100%;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:4px 8px 4px 28px;position:relative;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-select-item:hover:not([data-selected=true]){background:var(--rem-hover)}
.rem-select-item[data-selected=true]{background:var(--rem-selected);font-weight:500}
.rem-select-item[data-selected=true]:hover{background:var(--rem-selected)}
.rem-select-item[data-selected=true] .rem-select-check{color:var(--dsw-alias-state-business-primary)}
.rem-select-check{position:absolute;left:6px;display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;color:var(--rem-fg)}
.rem-select-check svg{width:14px;height:14px}
.rem-select-sep{height:1px;margin:4px -4px;background:var(--rem-border)}
.rem-select-add{gap:8px;padding-left:8px;color:var(--rem-fg)}
.rem-select-add svg{width:16px;height:16px;color:var(--rem-fg-subtle)}
.rem-device-label{display:flex;width:100%;min-width:0;align-items:center;gap:8px}
.rem-device-label>svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-device-label-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-device-status{display:flex;flex-shrink:0;align-items:center;gap:6px;margin-left:auto;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-device-status-dot{width:8px;height:8px;border-radius:999px}
.rem-device-status[data-status=online] .rem-device-status-dot{background:var(--rem-success)}
.rem-device-status[data-status=offline] .rem-device-status-dot{border:1px solid var(--rem-fg-subtlest)}
.rem-device-status[data-status=connecting] .rem-device-status-dot{background:var(--rem-progress);animation:rem-pulse 2s cubic-bezier(.4,0,.6,1) infinite}
.rem-device-status[data-status=pending] .rem-device-status-dot{background:var(--rem-warning)}
.rem-device-status[data-status=failed] .rem-device-status-dot{background:var(--rem-danger)}
.rem-existing-hint{display:flex;flex-wrap:wrap;align-items:center;gap:0 4px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-link{display:inline-flex;align-items:center;gap:2px;border:0;background:none;padding:0;font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-brand);text-decoration:underline;text-underline-offset:4px;cursor:pointer}
.rem-link:hover{text-decoration-thickness:2px}
.rem-link:disabled{opacity:.5;cursor:not-allowed}
.rem-link svg{width:14px;height:14px}
.rem-folders{display:flex;min-width:0;flex-direction:column;gap:6px}
.rem-folder-list{overflow:hidden;border:1px solid var(--rem-border);border-radius:var(--dsw-radius-sm)}
.rem-folder-row{display:flex;min-height:48px;min-width:0;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--rem-border)}
.rem-folder-row:first-child{border-top:0}
.rem-folder-row>svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-folder-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size)}
.rem-folder-name.break{white-space:normal;word-break:break-all}
.rem-primary-badge{display:inline-flex;height:28px;flex-shrink:0;align-items:center;border:1px solid var(--rem-border);border-radius:var(--dsw-radius-sm);padding:0 8px;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-folder-add{display:flex;min-height:48px;width:100%;align-items:center;gap:8px;border:0;border-top:1px solid var(--rem-border);background:transparent;padding:8px 12px;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-folder-add:hover{background:var(--rem-surface-hover)}
.rem-folder-add:disabled{cursor:not-allowed;opacity:.5;background:transparent}
.rem-folder-add:focus-visible,.rem-folder-list:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.rem-folder-add svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-folder-remove{flex:none}
.rem-folder-empty{display:flex;min-height:128px;width:100%;flex-direction:column;align-items:center;justify-content:center;gap:8px;border:1px dashed var(--rem-border);border-radius:var(--dsw-radius-sm);background:transparent;padding:20px 16px;font:inherit;color:var(--rem-fg);text-align:center;cursor:pointer}
.rem-folder-empty:hover{border-color:var(--rem-border-hover)}
.rem-folder-empty:disabled{opacity:.6;cursor:default}
.rem-folder-empty-icon{display:flex;width:36px;height:36px;align-items:center;justify-content:center;border-radius:999px;background:var(--rem-surface);color:var(--rem-fg-subtle)}
.rem-folder-empty-icon svg{width:16px;height:16px}
.rem-folder-empty-title{font-weight:500}
.rem-folder-empty-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-create-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;border-top:0;padding-top:0}
.rem-create-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-create-error{margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger)}
/* folder-trust confirmation: a second dialog over the project dialog,
   with title, device label, monospace path list, description and two actions. */
.rem-dialog.rem-trust{position:relative;top:auto;left:auto;transform:none;width:100%;max-width:28rem;gap:16px;padding:22px 24px 24px}
.rem-trust-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-trust-meta{display:grid;min-width:0;gap:8px}
.rem-trust-device{margin:0;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-trust-list{margin:0;max-height:12rem;overflow-y:auto;padding-left:20px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg)}
.rem-trust-path{word-break:break-all}
.rem-trust-desc{margin:0;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-trust-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.rem-trust-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
/* ── folder modal ──────────────────────────────────────────────────────────── */
/* the create-project dialog inlines the embedded folder browser in a
   24rem column (height 24rem, min-height 0, flex column). The bordered
   surface card is the browser itself; the listing is a borderless
   background pane capped at 16rem. Keep both picking surfaces on this
   frame. */
.rem-folder-modal{display:flex;height:24rem;min-height:0;flex-direction:column;gap:0}
.rem-folder-modal .rem-browser{flex:1;height:auto;min-height:0}
.rem-folder-modal .rem-browser-list{flex:1;min-height:6rem;max-height:16rem}
.rem-folder-foot{display:flex;flex-shrink:0;justify-content:flex-end;gap:8px;margin-top:12px}
.rem-folder-foot .rem-btn{height:40px;padding:0 20px;border-radius:var(--dsw-radius-sm)}

@media (max-width:640px){.rem-folder-modal .rem-browser-actions{width:100%}.rem-folder-modal .rem-browser-actions .rem-btn{flex:1}}
.rem-spin{animation:rem-spin 1s linear infinite}
/* ── native remote workspace row: title, device and status ─────────────────── */
[data-dsh-ssh-row]{gap:8px!important}
[data-dsh-ssh-row] .dsh-ssh-chevron{display:none!important}
[data-dsh-ssh-row] .dsh-ssh-native-actions{display:none!important}
[data-dsh-ssh-row] .dsh-ssh-project-text{display:flex!important;flex-direction:row!important;align-items:baseline!important;gap:8px!important;min-width:0;overflow:hidden}
[data-dsh-ssh-row] .dsh-ssh-row-title{min-width:0;flex:0 8 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}
[data-dsh-ssh-row] .dsh-ssh-device{max-width:96px;flex:0 1 auto;min-width:2.75em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-tertiary)}
[data-dsh-ssh-row] .dsh-ssh-status{flex:0 0 auto;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xs-13-line-height);white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
/* The quick actions mirror the host's own trailing action strip: same 13px
   shared gap between fixed-size control boxes, same 24px box with a -4px pull
   so the visual edge lines up with the row's 20px action height, same xs
   radius, and a colour-only hover. */
[data-dsh-ssh-row] .dsh-ssh-row-actions{display:inline-flex;flex:none;align-items:center;height:20px;gap:13px;opacity:0;pointer-events:none;transition:opacity .12s ease}
[data-dsh-ssh-row]:hover .dsh-ssh-row-actions,[data-dsh-ssh-row]:focus-within .dsh-ssh-row-actions{opacity:1;pointer-events:auto}
@media (hover:none){[data-dsh-ssh-row] .dsh-ssh-row-actions{opacity:1;pointer-events:auto}}
.dsh-ssh-row-btn{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px;padding:0;border:none;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
@media (hover:hover){.dsh-ssh-row-btn:hover{color:var(--dsw-alias-label-primary)}}
/* Native keeps its focus ring on the compact outline; the row-scoped ring in
   31-styles-base is more specific, so restate it scoped to this button. */
[data-dsh-ssh-row] .dsh-ssh-row-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.dsh-ssh-row-btn svg{width:14px;height:14px}

/* The pane is a column of two scrollers, not one: the folder tree scrolls, the
   transfer queue under it is pinned, so a running transfer stays visible while
   the list scrolls. Making this pane the containment context is also what the
   queue's @container rules need — without it they never matched, because the
   files tab renders outside \`.sshR-panel-page\`. */
.dsh-ssh-files{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;container-type:inline-size;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.dsh-ssh-files-tree{flex:1 1 auto;min-height:0;overflow:auto;padding:6px 6px 12px}
.dsh-ssh-files-queue{flex:0 0 auto;max-height:45%;overflow:auto;padding:6px 6px 12px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-ssh-files-row{display:flex;align-items:center;gap:6px;width:100%;height:30px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font:inherit;line-height:var(--dsw-font-xs-13-line-height);text-align:left;white-space:nowrap;overflow:hidden;cursor:pointer}
@media (hover:hover){.dsh-ssh-files-row:hover:not([aria-current]){background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-ssh-files-row[aria-current]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.dsh-ssh-files-caret{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-ssh-files-caret svg{transition:transform .12s ease}
.dsh-ssh-files-row[aria-expanded="true"] .dsh-ssh-files-caret svg{transform:rotate(90deg)}
.dsh-ssh-files-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-ssh-files-name{overflow:hidden;text-overflow:ellipsis}
.dsh-ssh-files-note{margin:0;padding:8px;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.dsh-ssh-files-failed{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:4px 0}
.dsh-ssh-files-retry{align-self:flex-start;margin:0 8px 4px;padding:2px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer}
@media (hover:hover){.dsh-ssh-files-retry:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-ssh-file-preview{display:flex;flex-direction:column;height:100%;min-width:0;min-height:0;overflow:hidden;container-type:inline-size}

.dsh-ssh-file-code{flex:1;min-height:0;margin:0;padding:10px 12px;overflow:auto;font-family:var(--rem-mono);font-size:var(--dsw-font-markdown-code-block-font-size);line-height:var(--dsw-font-markdown-code-block-line-height);white-space:pre;tab-size:2}
`
    const CSS_FILES = `
.dsh-ssh-file-preview .sshR-files-toolbar{display:flex;flex:none;align-items:center;gap:10px;height:36px;box-sizing:border-box;padding:0 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-toolbar-path{display:flex;flex:1;min-width:0;align-items:center;gap:6px}
.sshR-files-toolbar-icon{display:inline-flex;flex:none;align-items:center;color:var(--dsw-alias-label-tertiary)}
.sshR-files-toolbar-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rem-mono);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-files-toolbar-meta{display:flex;flex:none;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.sshR-files-toolbar-size{color:var(--dsw-alias-label-secondary)}
.sshR-files-toolbar-dot{opacity:.6}
.sshR-files-toolbar-time{font-variant-numeric:tabular-nums}
.sshR-files-toolbar-actions{display:flex;flex:none;align-items:center;gap:2px}
.dsh-ssh-file-preview .sshR-files-tool-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.dsh-ssh-file-preview .sshR-files-tool-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-ssh-file-preview .sshR-files-tool-btn:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.dsh-ssh-file-preview .sshR-files-tool-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-files-tool-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-editbar{display:flex;flex:none;flex-direction:column;gap:6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-editbar-main{display:flex;flex:none;align-items:center;gap:8px;min-width:0}
.sshR-files-editbar-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.sshR-files-editbar[data-state="saved"] .sshR-files-editbar-text{color:var(--dsw-alias-state-success-primary)}
.sshR-files-editbar[data-state="conflict"] .sshR-files-editbar-text{color:var(--dsw-alias-state-warn-label)}
.sshR-files-editbar[data-state="error"] .sshR-files-editbar-text{color:var(--dsw-alias-state-error-primary)}
.sshR-files-editbar-time{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.sshR-files-editbar-local{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
.sshR-files-editbar-actions{display:flex;flex:none;align-items:center;gap:6px;margin-left:auto}
.sshR-files-conflict{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent);border-radius:var(--dsw-radius-sm);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,transparent)}
.sshR-files-conflict-row{display:flex;gap:8px;min-width:0;color:var(--dsw-alias-label-secondary)}
.sshR-files-conflict-label{flex:none;color:var(--dsw-alias-label-tertiary)}
.sshR-files-conflict-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rem-mono)}
.sshR-files-conflict-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:2px}
.sshR-files-edit-error{display:flex;flex:none;align-items:flex-start;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
/* B-06 conflict diff: a line-level panel inside the conflict box. The toggle
   borrows the compact toolbar-button look (.sshR-files-tool-btn) and only
   adjusts its box; rows are a three-column flex line (before line, after line,
   text) in the markdown code-block mono face, so the numbers stay aligned with
   the text at every width. Op tones come from the same tokens the edit bar
   already uses: success for a remote addition, error for a remote deletion. */
.sshR-files-diff{display:flex;flex:none;flex-direction:column;gap:4px;margin-top:4px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.sshR-files-diff-toggle{flex:none}
.sshR-files-conflict-actions .sshR-files-diff-toggle{height:24px;padding:0 6px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-hint{color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-note{padding:4px 2px;color:var(--dsw-alias-label-secondary)}
.sshR-files-diff-hunks{max-height:16rem;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-row{display:flex;align-items:flex-start;width:max-content;min-width:100%;box-sizing:border-box}
.sshR-files-diff-no{flex:none;width:3rem;box-sizing:border-box;padding:0 6px;text-align:right;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;user-select:none}
.sshR-files-diff-text{flex:1;min-width:0;padding:0 8px 0 4px;white-space:pre;color:var(--dsw-alias-label-primary)}
.sshR-files-diff-row[data-op="add"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.sshR-files-diff-row[data-op="add"] .sshR-files-diff-text{color:var(--dsw-alias-state-success-primary)}
.sshR-files-diff-row[data-op="del"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.sshR-files-diff-row[data-op="del"] .sshR-files-diff-text{color:var(--dsw-alias-state-error-primary)}
.sshR-files-diff-row[data-op="ctx"]{background:transparent}
.sshR-files-settings-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px}
.sshR-files-notice{position:fixed;right:16px;bottom:16px;z-index:60;box-sizing:border-box;max-width:min(360px,calc(100vw - 32px));padding:10px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);pointer-events:none}
/* Narrow preview tab: the right-side panel can be 272px wide while the window
   stays wide, so key off the preview container instead of the viewport. */
@container (max-width: 560px){
  .dsh-ssh-file-preview .sshR-files-toolbar{gap:6px;padding:0 6px}
  .sshR-files-toolbar-meta{display:none}
  .dsh-ssh-file-preview .sshR-files-tool-btn{padding:0 5px}
  .sshR-files-tool-label{display:none}
  .sshR-files-editbar{padding:6px}
  .sshR-files-editbar-local{display:none}
}
`
    const CSS_TRANSFERS = `
.sshR-transfers{display:flex;flex-direction:column;gap:10px;min-width:0}
.sshR-transfers-head{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-transfers-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-transfers-count{min-width:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-transfers-actions{display:flex;align-items:center;gap:4px;margin-left:auto}
.sshR-transfers-body{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-transfers-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-transfers-loading{display:flex;align-items:center;gap:8px;padding:8px 0;color:var(--dsw-alias-label-secondary)}
.sshR-transfers-error{width:100%}

/* ── row card ──────────────────────────────────────────────────────────── */
.sshR-transfer-row{display:flex;align-items:flex-start;gap:10px;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:10px 12px;transition:border-color .12s ease}
.sshR-transfer-row:hover{border-color:var(--dsw-alias-border-l4)}
.sshR-transfer-row[data-state=failed]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent)}
.sshR-transfer-op{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.sshR-transfer-main{display:flex;flex:1;flex-direction:column;gap:6px;min-width:0}
.sshR-transfer-head{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-transfer-name{flex:1;min-width:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
/* One progress bar for the whole plugin: \`.rem-progress-bar\` (30-styles.js) is
   the design-system bar at 4px with a full pill radius, so the queue copy must
   not drift to 6px/radius-sm. */
.sshR-transfer-bar{position:relative;overflow:hidden;width:100%;height:4px;border-radius:999px;background:var(--dsw-alias-bg-layer-3)}
.sshR-transfer-bar-fill{height:100%;width:var(--sshR-progress,0%);border-radius:inherit;background:var(--dsw-alias-state-business-primary);transition:width .2s ease}
.sshR-transfer-bar[data-state=done] .sshR-transfer-bar-fill{background:var(--dsw-alias-state-success-primary)}
.sshR-transfer-bar[data-state=failed] .sshR-transfer-bar-fill{background:var(--dsw-alias-state-error-primary)}
.sshR-transfer-bar[data-indeterminate=true] .sshR-transfer-bar-fill{width:35%;background:var(--dsw-alias-label-tertiary)}
.sshR-transfer-bar[data-state=running][data-indeterminate=true] .sshR-transfer-bar-fill{animation:sshR-transfer-slide 1.2s ease-in-out infinite}
@keyframes sshR-transfer-slide{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}
.sshR-transfer-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.sshR-transfer-meta-item{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-transfer-error{width:100%}
.sshR-transfer-cancel{flex:none;align-self:center}
/* Retry of a failed/cancelled task (0.6.0 W4c-2b). The declarations mirror the
   compact button the upload row already uses, so the queue gains no second
   visual; only the box model lives here, every colour is a --dsw-* token. */
.sshR-transfer-retry{flex:none;align-self:center;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer}
.sshR-transfer-retry:hover{border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-transfer-retry:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.sshR-transfer-retry:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}

/* A narrow pane (settings side panel) stacks the cancel action under the row. */
@media (max-width:560px){
  .sshR-transfer-row{flex-wrap:wrap}
  .sshR-transfer-cancel{margin-left:34px}
  .sshR-transfer-retry{margin-left:34px}
}
@container (max-width:560px){
  .sshR-transfer-row{flex-wrap:wrap}
  .sshR-transfer-cancel{margin-left:34px}
  .sshR-transfer-retry{margin-left:34px}
}

/* ── upload entry + panel (0.6.0 W4b-2) ────────────────────────────────── */
/* The entry button sits above the remote-files tree and the panel opens under
   it. Both are declared in this sheet rather than the files sheet because this
   part owns the 0.6.0 transfer surface; every colour is still a --dsw-* token. */
.sshR-files-actions{display:flex;flex:none;align-items:center;gap:6px;padding:0 6px 6px}
.sshR-files-upload-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer}
.sshR-files-upload-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-files-upload-btn:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.sshR-files-upload-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-files-upload-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.sshR-upload-panel{display:flex;flex:none;flex-direction:column;gap:10px;min-width:0;margin:0 6px 10px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1)}
.sshR-upload-head{display:flex;align-items:flex-start;gap:8px;min-width:0}
.sshR-upload-head-main{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.sshR-upload-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-upload-target{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-upload-head-actions{display:flex;flex:none;align-items:center;gap:4px}
.sshR-upload-browse{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-upload-label{flex:none;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);font-weight:500;color:var(--dsw-alias-label-secondary)}
.sshR-upload-files{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-upload-bar{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-upload-bar> :last-child{margin-left:auto}
.sshR-upload-count{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-upload-list{display:flex;flex-direction:column;gap:2px;max-height:180px;overflow:auto;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2)}
.sshR-upload-row{display:flex;align-items:center;gap:8px;min-width:0;padding:2px 4px}
.sshR-upload-size{flex:none;margin-left:auto;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.sshR-upload-state{display:flex;align-items:center;gap:8px;padding:6px 0;color:var(--dsw-alias-label-secondary)}
.sshR-upload-error{width:100%}
.sshR-upload-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.sshR-upload-conflict{display:flex;align-items:center;gap:6px;min-width:0}
.sshR-upload-actions{display:flex;align-items:center;gap:8px;margin-left:auto}

@media (max-width:560px){
  .sshR-upload-actions{width:100%;justify-content:flex-end;margin-left:0}
}
@container (max-width:560px){
  .sshR-upload-actions{width:100%;justify-content:flex-end;margin-left:0}
}
`

/** Trimmed text of a raw path-box value; blank stays `''`. */
function pathInputTrim(raw) {
return String(raw ?? '').trim()
}

/** True when the text carries a `/` or `\` separator. */
function pathInputHasSeparator(value) {
return value.includes('/') || value.includes('\\')
}

/** `C:\` / `C:/` — a drive letter must be followed by a separator. */
function pathInputIsDriveAbsolute(value) {
return /^[A-Za-z]:[\\/]/u.test(value)
}

/** `\\server\share` — two leading backslashes and a server name. */
function pathInputIsUnc(value) {
return /^\\\\[^\\/]/u.test(value)
}

/** True when the text is already rooted (POSIX root, drive or UNC). */
function pathInputLooksAbsolute(value) {
return value.startsWith('/') || pathInputIsDriveAbsolute(value) || pathInputIsUnc(value)
}

/** `~`, `~/x`, `~\x`. `~user` is not a home path here. */
function pathInputLooksHome(value) {
return value === '~' || value.startsWith('~/') || value.startsWith('~\\')
}

/** Explicit `.`/`..`, a `./ ../ .\ ..\` prefix, or any inner separator. */
function pathInputLooksRelative(value) {
if (value === '.' || value === '..') return true
if (/^\.\.?[\\/]/u.test(value)) return true
return pathInputHasSeparator(value)
}

function classifyPathInput(raw, ctx) {
const value = pathInputTrim(raw)
if (!value) return { kind: 'search', value: '' }
if (pathInputLooksAbsolute(value)) return { kind: 'absolute', value }
if (pathInputLooksHome(value)) return { kind: 'home', value }
if (pathInputLooksRelative(value)) return { kind: 'relative', value }
return { kind: 'search', value }
}

/** True when the text is written the Windows way (drive, UNC or `\`). */
function pathInputLooksWindows(value) {
return pathInputIsDriveAbsolute(value) || pathInputIsUnc(value) || value.includes('\\')
}

/** `ctx.platform` when it names a style, otherwise inferred from the text. */
function pathInputPlatform(value, ctx) {
const declared = ctx?.platform
if (declared === 'win32' || declared === 'posix') return declared
return pathInputLooksWindows(value) ? 'win32' : 'posix'
}

/** Separator used when a resolved path is written back out. */
function pathInputStyleSeparator(value, platform) {
if (platform !== 'win32') return '/'
const back = value.indexOf('\\')
const forward = value.indexOf('/')
if (back === -1 && forward === -1) return '\\'
if (back === -1) return '/'
if (forward === -1) return '\\'
return back < forward ? '\\' : '/'
}

/**
* Splits a path on `/` and `\` alike; `.` and empty runs are dropped. Both
* separators count in both styles: a typed `\` while a posix listing is open
* means "directory" to the person typing, and no mount holds a file whose
* name contains a backslash, so joining is the only useful reading.
*/
function pathInputSegments(text) {
return text.split(/[\\/]+/u).filter((segment) => segment && segment !== '.')
}

/**
* Splits a root off the text: `{ root, rest }`. `root` is `/`, `C:` or
* `\\server\share`; it stays empty for an unrooted text. The root keeps the
* case the user typed -- only the shape is recognised, never rewritten.
*/
function pathInputSplitRoot(text, platform) {
if (platform === 'win32') {
const unc = /^\\\\([^\\/]+)(?:[\\/]+([^\\/]+))?/u.exec(text)
if (unc) {
const root = unc[2] ? `\\\\${unc[1]}\\${unc[2]}` : `\\\\${unc[1]}`
return { root, rest: text.slice(unc[0].length) }
}
const drive = /^([A-Za-z]):/u.exec(text)
if (drive) return { root: `${drive[1]}:`, rest: text.slice(2) }
return { root: '', rest: text }
}
if (text.startsWith('/')) return { root: '/', rest: text.replace(/^\/+/u, '') }
return { root: '', rest: text }
}

/**
* Applies `more` segments on top of `base`: `.` is dropped, `..` pops the
* previous segment, and a `..` with nothing left to pop is dropped, so a
* path can never climb above its root.
*/
function pathInputReduce(base, more) {
const out = base.slice()
for (const segment of more) {
if (!segment || segment === '.') continue
if (segment === '..') {
if (out.length > 0) out.pop()
continue
}
out.push(segment)
}
return out
}

/**
* Writes root + segments back out with one separator style. A drive root
* keeps its separator even when nothing follows (`C:\` is a directory); a
* UNC root does not (`\\server\share` is a directory on its own).
*/
function pathInputJoin(root, segments, sep) {
const body = segments.join(sep)
if (!root) return body
if (root === '/') return `/${body}`
if (!body) return /^[A-Za-z]:$/u.test(root) ? `${root}${sep}` : root
return `${root}${sep}${body}`
}

/** Collapses `.` / `..` in one path without touching which style it uses. */
function pathInputNormalize(text, platform) {
const trimmed = pathInputTrim(text)
if (!trimmed) return ''
const { root, rest } = pathInputSplitRoot(trimmed, platform)
return pathInputJoin(
root,
pathInputReduce([], pathInputSegments(rest)),
pathInputStyleSeparator(trimmed, platform)
)
}

/** Resolves `extra` against the absolute `base`, clamped at the root. */
function pathInputCombine(base, extra, platform) {
const baseText = pathInputTrim(base)
if (!baseText) return ''
const { root, rest } = pathInputSplitRoot(baseText, platform)
const sep = pathInputStyleSeparator(baseText, platform)
const segments = pathInputReduce(
pathInputReduce([], pathInputSegments(rest)),
pathInputSegments(pathInputTrim(extra))
)
return pathInputJoin(root, segments, sep)
}

/**
* Absolute path for a navigation input, or `''` for a query (and for a
* navigation input that cannot be rooted because `ctx` lacks `cwd`/`homeDir`).
* An absolute input carries its own style, so it is read as typed; `~` and
* relative inputs inherit the style of the `homeDir` / `cwd` they land in.
*/
function resolvePathInput(raw, ctx) {
const context = ctx || {}
const { kind, value } = classifyPathInput(raw, context)
if (kind === 'search') return ''
if (kind === 'absolute') {
return pathInputNormalize(value, pathInputLooksWindows(value) ? 'win32' : 'posix')
}
if (kind === 'home') {
const home = pathInputTrim(context.homeDir)
if (!home) return ''
const platform = pathInputPlatform(home, context)
const rest = value.slice(1).replace(/^[\\/]+/u, '')
if (!rest) return pathInputNormalize(home, platform)
return pathInputCombine(home, rest, platform)
}
const cwd = pathInputTrim(context.cwd)
if (!cwd) return ''
return pathInputCombine(cwd, value, pathInputPlatform(cwd, context))
}
function browserPathContext(listing, platform) {
const context = {
cwd: String(listing?.path || ''),
homeDir: String(listing?.home || '')
}
if (platform === 'win32' || platform === 'posix') context.platform = platform
return context
}

/** `'win32'` / `'posix'` for the Host that owns a local listing, else `''`. */
function pathPlatformOf(hostPlatform) {
const value = String(hostPlatform || '').trim()
if (!value) return ''
return value === 'win32' ? 'win32' : 'posix'
}

Object.assign(DICT.zh, {
'z.browserFilterEmpty': '没有匹配「{query}」的目录',
'z.browserFilterGo': '过滤目录',
'z.browserPathNoCwd': '还没读到当前目录，暂时无法解析相对路径；先列出一个目录再试'
})
Object.assign(DICT.en, {
'z.browserFilterEmpty': 'No folders match "{query}"',
'z.browserFilterGo': 'Filter folders',
'z.browserPathNoCwd': 'The current directory is not known yet, so a relative path cannot be resolved. List a directory first.'
})

/**
* Turns whatever is typed in a picker's path box into either a filter query
* or a directory to list. Part 39 decides which; this only supplies `ctx` and
* makes sure navigation input is never downgraded to a filter.
*
* `~` and absolute input survive even when `ctx` is still empty: both listing
* endpoints root those themselves (`resolveRemotePath` / `expandLocal`), so the
* text goes through as typed. A relative path does need `cwd`, which only the
* current listing knows.
*
* @returns {{ kind: string, query: string, target: string, message: string }}
*/
function browserPathIntent(raw, listing, platform) {
const context = browserPathContext(listing, platform)
const { kind, value } = classifyPathInput(raw, context)
if (kind === 'search') return { kind, query: value, target: '', message: '' }
const target = resolvePathInput(raw, context)
if (target) return { kind, query: '', target, message: '' }
if (kind === 'relative') return { kind, query: '', target: '', message: t('z.browserPathNoCwd') }
return { kind, query: '', target: value, message: '' }
}

let backendPlatform = ''
const platformListeners = new Set()
function setBackendPlatform(value) {
const next = String(value || '').trim()
if (!next || next === backendPlatform) return
backendPlatform = next
for (const listener of platformListeners) listener()
}
function useBackendPlatform() {
const [, force] = useState(0)
useEffect(() => {
const listener = () => force((value) => value + 1)
platformListeners.add(listener)
return () => platformListeners.delete(listener)
}, [])
return backendPlatform
}


Object.assign(DICT.zh, {
'z.browserGo': '跳转',
'z.browserShowHidden': '显示隐藏目录',
'z.browserHideHidden': '收起隐藏目录',
'z.browserNoSubdirs': '无子目录',
'z.browserLoading': '加载中...',
'z.browserParent': '..',
'z.folder.pathPlaceholder': '输入路径',
'z.folder.errorUnavailable': '无法打开此目录，请检查目录是否存在以及是否有访问权限，或选择其他目录。'
})
Object.assign(DICT.en, {
'z.browserGo': 'Go',
'z.browserShowHidden': 'Show hidden folders',
'z.browserHideHidden': 'Hide hidden folders',
'z.browserNoSubdirs': 'No subfolders',
'z.browserLoading': 'Loading...',
'z.browserParent': '..',
'z.folder.pathPlaceholder': 'Enter a path',
'z.folder.errorUnavailable': 'Could not open this folder. Check that it exists and is accessible, or choose another folder.'
})

Object.assign(DICT.zh, {
'api.timeout': '请求超时，请检查设备连接',
'common.cancel': '取消',
'common.loading': '加载中…',
'common.save': '保存',
'files.binary': '无法预览二进制文件',
'files.empty': '空目录',
'files.failed': '无法加载此目录',
'files.retry': '重试',
'files.truncated': '文件较大，仅显示开头部分'
})
Object.assign(DICT.en, {
'api.timeout': 'Request timed out; check the device connection',
'common.cancel': 'Cancel',
'common.loading': 'Loading…',
'common.save': 'Save',
'files.binary': 'Cannot preview a binary file',
'files.empty': 'Empty folder',
'files.failed': 'Could not load this folder',
'files.retry': 'Retry',
'files.truncated': 'Large file; showing the beginning only'
})
const POLL_FAILURE_GLOBAL = '__dshSshPollFailures'
const POLL_FAILURE_MIN_MS = 30000
const POLL_FAILURE_LOG_PREFIX = '[dsh-ssh-remote] 后台轮询失败: '
const pollFailureState = { health: 0, forwards: 0, transfers: 0, files: 0, decorate: 0, last: '' }
const pollFailureWarnedAt = new Map()

/**
* A background poll failed: count it, log one redacted line, stay out of the
* global unhandled path. Never throws -- it runs as a promise rejection
* handler, and a throwing handler would be the failure it exists to absorb.
*/
function pollFailure(error, label) {
try {
const key = typeof label === 'string' && label ? label : 'unknown'
pollFailureState[key] = (Number(pollFailureState[key]) || 0) + 1
const detail = describeUnhandled(error)
pollFailureState.last = detail
if (typeof window !== 'undefined' && window) window[POLL_FAILURE_GLOBAL] = pollFailureState
const now = Date.now()
const warnedAt = Number(pollFailureWarnedAt.get(key)) || 0
if (warnedAt && now - warnedAt < POLL_FAILURE_MIN_MS) return
pollFailureWarnedAt.set(key, now)
if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
console.warn(`${POLL_FAILURE_LOG_PREFIX}${key}`, detail)
}
} catch {
}
}
const UNHANDLED_TEXT_LIMIT = 200
function unhandledFallbackJson(value) {
try {
const seen = new WeakSet()
const text = JSON.stringify(value, (key, item) => {
if (item && typeof item === 'object') {
if (seen.has(item)) return '[circular]'
seen.add(item)
}
return item
})
return typeof text === 'string' ? text : ''
} catch {
return ''
}
}

/** Any thrown reason -> raw (still unredacted) text. Never throws, never '' for null. */
function unhandledReasonText(reason) {
try {
if (reason === null) return 'null'
if (reason === undefined) return 'undefined'
if (typeof reason === 'string') return reason
if (typeof reason === 'object') {
const message = typeof reason.message === 'string' ? reason.message : ''
const name = typeof reason.name === 'string' ? reason.name : ''
if (message || name) return name && name !== 'Error' ? `${name}: ${message || name}` : message || name
const json = unhandledFallbackJson(reason)
if (json) return json
}
const text = String(reason)
return typeof text === 'string' ? text : ''
} catch {
return ''
}
}

/**
* Minimal client-side redaction. `lib/util.js`'s `redactText` is a host
* module and a client part cannot import it, so this is the small subset the
* guard needs: this machine's drive/absolute paths, `Bearer <token>`,
* `token=...`-style assignments and URL userinfo.
*/
function redactClientText(value) {
let text = ''
try {
text = String(value === null || value === undefined ? '' : value)
} catch {
return ''
}
if (!text) return ''
return text
.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@]*:[^\s/@]*)@/giu, '$1[redacted]@')
.replace(/\b(bearer)\s+[A-Za-z0-9._~+/=-]+/giu, '$1 [redacted]')
.replace(/(\b(?:access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|token|password|passwd|passphrase|secret)\b[\u0022\u0027]?\s*[=:]\s*)[^\s;,)\]}]+/giu, '$1[redacted]')
.replace(/(?<![A-Za-z0-9_.+-])[A-Za-z]:[\\/][^\s\u0022\u0027;,)\]}]*/gu, '[local path]')
.replace(/(^|[\s\u0022\u0027\u0060=(,\[])\/(?!\/)[^\s\u0022\u0027\u0060;,)\]}?#]+/gu, '$1[local path]')
}

/** Any thrown reason -> one readable, redacted, truncated sentence. Never throws. */
function describeUnhandled(reason) {
let text = ''
try {
text = redactClientText(unhandledReasonText(reason)).replace(/\s+/gu, ' ').trim()
} catch {
text = ''
}
if (!text) text = 'unknown error'
if (text.length <= UNHANDLED_TEXT_LIMIT) return text
return `${text.slice(0, UNHANDLED_TEXT_LIMIT)}…`
}
function LocalBrowser({ value, onChange }) {
const hostPlatform = useBackendPlatform()
const [listing, setListing] = useState(null)
const [error, setError] = useState('')
const [loading, setLoading] = useState(false)
const [draft, setDraft] = useState(value || '')
const [query, setQuery] = useState('')
const [notice, setNotice] = useState('')
const [showHidden, setShowHidden] = useState(false)
const load = useCallback(async (path) => {
setLoading(true); setError(''); setQuery(''); setNotice('')
try {
const data = await api('GET', `/ssh-remote/local/list?path=${encodeURIComponent(path || '')}`)
setListing(data)
setDraft(data.path || '')
onChange(data.path || '')
} catch (err) {
setError(errorMessage(err))
} finally {
setLoading(false)
}
}, [])
useEffect(() => { void load(value || '') }, [])

const submit = (raw) => {
const intent = browserPathIntent(raw, listing, pathPlatformOf(hostPlatform))
if (intent.kind === 'search') {
setNotice('')
setQuery(intent.query)
return
}
if (!intent.target) { setNotice(intent.message); return }
void load(intent.target)
}

const needle = query.toLowerCase()
const entries = (listing?.entries || [])
.filter((entry) => entry.dir && (showHidden || !entry.hidden))
.filter((entry) => !needle || entry.name.toLowerCase().includes(needle))

const goLabel = browserPathIntent(draft, listing, pathPlatformOf(hostPlatform)).kind === 'search'
? t('z.browserFilterGo')
: t('z.browserGo')

return h('div', { className: 'rem-browser' },
h('div', { className: 'rem-browser-form' },
h('input', {
className: 'rem-input mono',
value: draft,
placeholder: t('z.folder.pathPlaceholder'),
'aria-label': t('z.folder.pathPlaceholder'),
spellCheck: false,
onChange: (event) => setDraft(event.target.value),
onKeyDown: (event) => {
if (event.key !== 'Enter') return
event.preventDefault()
submit(draft)
}
}),
h('div', { className: 'rem-browser-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary',
disabled: loading || !draft.trim(),
onClick: () => submit(draft)
}, goLabel),
h('button', {
type: 'button',
className: `rem-btn ${showHidden ? 'rem-btn-secondary' : 'rem-btn-ghost'}`,
'aria-pressed': showHidden ? 'true' : 'false',
onClick: () => setShowHidden((old) => !old)
}, showHidden ? t('z.browserHideHidden') : t('z.browserShowHidden'))
)
),
error ? h('div', { className: 'rem-browser-error' }, t('z.folder.errorUnavailable')) : null,
notice ? h('div', { className: 'rem-browser-error', role: 'alert' }, notice) : null,
h('div', { className: 'rem-browser-list' },
listing?.parent ? h('button', { type: 'button', className: 'rem-browser-row rem-browser-up', onClick: () => void load(listing.parent) },
h(Icon, { name: 'folder', size: 16 }),
h('span', null, t('z.browserParent'))
) : null,
loading ? h('div', { className: 'rem-browser-empty' }, t('z.browserLoading')) : null,
!loading && entries.length === 0
? h('div', { className: 'rem-browser-empty' }, query ? t('z.browserFilterEmpty', { query }) : t('z.browserNoSubdirs'))
: null,
entries.map((entry) => h('button', {
key: entry.path,
type: 'button',
className: 'rem-browser-row',
onClick: () => void load(entry.path)
},
h(Icon, { name: 'folder', size: 16 }),
h('span', null, entry.name)
))
)
)
}
Object.assign(DICT.zh, {
'transfers.title': '传输队列',
'transfers.count': '{count} 个任务',
'transfers.refresh': '刷新',
'transfers.empty': '还没有传输任务',
'transfers.emptyHint': '上传本机文件到远端，或把远端文件下载到本机，进度会显示在这里。',
'transfers.upload': '上传文件',
'transfers.loadFailed': '传输队列加载失败',
'transfers.noHost': '没有选中的设备，无法查看传输队列',
'transfers.cancel': '取消',
'transfers.cancelling': '取消中…',
'transfers.retry': '重试',
'transfers.retrying': '重试中…',
'transfers.retryFailed': '重试失败，任务可能已过期；刷新列表后再试。',
'transfers.retryBusy': '队列已满或任务还在跑，稍后再试。',
'transfers.eta': '剩余 {eta}',
'transfers.progressText': '{name}：已传 {percent}%（{done} / {total}）',
'transfers.live': '传输队列：{running} 个进行中，{failed} 个失败',
'transfers.failedFallback': '传输失败',
'transfers.taskFiles': '{done}/{total} 个文件',
'transfers.taskUnnamed': '传输任务',
'transfers.state.queued': '排队中',
'transfers.state.running': '传输中',
'transfers.state.done': '已完成',
'transfers.state.failed': '失败',
'transfers.state.cancelled': '已取消',
'transfers.state.unknown': '未知状态',
'transfers.upload.title': '上传文件',
'transfers.upload.to': '目标目录：{dir}',
'transfers.upload.noTarget': '没有远端目录，先回到文件列表再试。',
'transfers.upload.localDir': '本机目录',
'transfers.upload.files': '本机文件',
'transfers.upload.loading': '正在列出文件…',
'transfers.upload.loadFailed': '列不出这个目录的文件',
'transfers.upload.empty': '这个目录没有文件',
'transfers.upload.emptyHint': '换一个本机目录试试。',
'transfers.upload.selectAll': '全选',
'transfers.upload.clearAll': '清空',
'transfers.upload.selected': '已选 {count} 个文件',
'transfers.upload.conflict': '同名文件',
'transfers.upload.conflict.rename': '重命名',
'transfers.upload.conflict.overwrite': '覆盖',
'transfers.upload.conflict.skip': '跳过',
'transfers.upload.submit': '上传 {count} 个文件',
'transfers.upload.submitting': '正在加入队列…',
'transfers.upload.queued': '已加入传输队列',
'transfers.upload.failedHint': '检查文件名和目标目录后再试；已选文件不会丢。'
})
Object.assign(DICT.en, {
'transfers.title': 'Transfers',
'transfers.count': '{count} tasks',
'transfers.refresh': 'Refresh',
'transfers.empty': 'No transfers yet',
'transfers.emptyHint': 'Upload local files to the remote or download remote files; progress appears here.',
'transfers.upload': 'Upload files',
'transfers.loadFailed': 'Could not load the transfer queue',
'transfers.noHost': 'No device selected, so the transfer queue cannot be shown',
'transfers.cancel': 'Cancel',
'transfers.cancelling': 'Cancelling…',
'transfers.retry': 'Retry',
'transfers.retrying': 'Retrying…',
'transfers.retryFailed': 'Retry failed; the task may have expired. Refresh the list and try again.',
'transfers.retryBusy': 'The queue is full or the task is still running; try again shortly.',
'transfers.eta': '{eta} left',
'transfers.progressText': '{name}: {percent}% ({done} / {total})',
'transfers.live': 'Transfers: {running} in progress, {failed} failed',
'transfers.failedFallback': 'Transfer failed',
'transfers.taskFiles': '{done}/{total} files',
'transfers.taskUnnamed': 'Transfer',
'transfers.state.queued': 'Queued',
'transfers.state.running': 'Transferring',
'transfers.state.done': 'Done',
'transfers.state.failed': 'Failed',
'transfers.state.cancelled': 'Cancelled',
'transfers.state.unknown': 'Unknown',
'transfers.upload.title': 'Upload files',
'transfers.upload.to': 'Target folder: {dir}',
'transfers.upload.noTarget': 'No remote folder yet; reopen the files list.',
'transfers.upload.localDir': 'Local folder',
'transfers.upload.files': 'Files here',
'transfers.upload.loading': 'Listing files…',
'transfers.upload.loadFailed': 'Could not list files in this folder',
'transfers.upload.empty': 'No files in this folder',
'transfers.upload.emptyHint': 'Pick another local folder.',
'transfers.upload.selectAll': 'Select all',
'transfers.upload.clearAll': 'Clear',
'transfers.upload.selected': '{count} selected',
'transfers.upload.conflict': 'Same-name file',
'transfers.upload.conflict.rename': 'Rename',
'transfers.upload.conflict.overwrite': 'Overwrite',
'transfers.upload.conflict.skip': 'Skip',
'transfers.upload.submit': 'Upload {count} files',
'transfers.upload.submitting': 'Adding to the queue…',
'transfers.upload.queued': 'Added to the transfer queue',
'transfers.upload.failedHint': 'Check the file names and the target folder, then retry; your selection is kept.'
})

const TRANSFER_POLL_MS = 900
const TRANSFER_IDLE_POLL_MS = 5000

const transferRefreshListeners = new Set()

function transferRefreshQueue() {
for (const listener of [...transferRefreshListeners]) {
try {
listener()
} catch {
}
}
}


function transferStateKey(state) {
const known = {
queued: 'transfers.state.queued',
running: 'transfers.state.running',
done: 'transfers.state.done',
failed: 'transfers.state.failed',
cancelled: 'transfers.state.cancelled'
}
return known[String(state || '')] || 'transfers.state.unknown'
}

function transferPercent(progress) {
const item = progress || {}
const total = Number(item.totalBytes)
if (!Number.isFinite(total) || total <= 0) return null
const done = Number(item.transferredBytes)
const value = Number.isFinite(done) && done > 0 ? done : 0
const percent = Math.floor((value / total) * 100)
if (percent <= 0) return 0
if (percent >= 100) return 100
return percent
}

function transferBytesText(bytes) {
const value = Number(bytes)
if (!Number.isFinite(value) || value < 0) return ''
if (value < 1024) return `${Math.round(value)} B`
const units = ['KiB', 'MiB', 'GiB']
let size = value / 1024
let index = 0
while (size >= 1024 && index < units.length - 1) {
size /= 1024
index += 1
}
const digits = size >= 100 ? 0 : 1
return `${size.toFixed(digits)} ${units[index]}`
}

function transferRateText(bytesPerSec) {
const value = Number(bytesPerSec)
if (!Number.isFinite(value) || value <= 0) return ''
return `${transferBytesText(value)}/s`
}

function transferEtaText(etaSec) {
const value = Number(etaSec)
if (!Number.isFinite(value) || value <= 0) return ''
if (value < 1) return '<1s'
const total = Math.round(value)
const hours = Math.floor(total / 3600)
const minutes = Math.floor((total % 3600) / 60)
const seconds = total % 60
if (hours > 0) return `${hours}h ${minutes}m`
if (minutes > 0) return `${minutes}m ${seconds}s`
return `${seconds}s`
}

function transferBaseName(path) {
const text = String(path || '').replace(/[\\/]+$/u, '')
if (!text) return ''
const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
return cut >= 0 ? text.slice(cut + 1) : text
}

function transferTaskName(task) {
const item = task || {}
const progress = item.progress || {}
const files = item.files || {}
let total = Number(files.total)
if (!Number.isFinite(total)) total = Number(progress.filesTotal)
let done = Number(files.done)
if (!Number.isFinite(done)) done = Number(progress.filesDone)
if (!Number.isFinite(done) || done < 0) done = 0
if (Number.isFinite(total) && total > 1) {
return t('transfers.taskFiles', { done: done, total: total })
}
const current = transferBaseName(progress.currentFile)
if (current) return current
return t('transfers.taskUnnamed')
}

function transferStateTone(state) {
const key = String(state || '')
if (key === 'running') return 'progress'
if (key === 'done') return 'success'
if (key === 'failed') return 'error'
return 'neutral'
}

function transferErrorHint(error) {
if (!error) return ''
const english = typeof document !== 'undefined' &&
String((document.documentElement && document.documentElement.lang) || '').startsWith('en')
const hint = english ? (error.hintEn || error.hint) : (error.hint || error.hintEn)
return String(hint || '')
}


function transferHasActiveTasks(tasks) {
for (const task of Array.isArray(tasks) ? tasks : []) {
const state = String((task && task.state) || '')
if (state === 'queued' || state === 'running') return true
}
return false
}

/**
* Should one interval tick issue a read? An active queue says yes on every
* tick; an idle one only once TRANSFER_IDLE_POLL_MS have passed since the
* last read. The caller filters hidden pages before asking.
*/
function transferPollDue(input) {
const source = input || {}
if (source.active === true) return true
const now = Number(source.now)
const last = Number(source.lastPollAt)
if (!Number.isFinite(now) || !Number.isFinite(last)) return true
return now - last >= TRANSFER_IDLE_POLL_MS
}

/**
* Identity key of everything one row renders. Two snapshots with the same key
* paint the same pixels, so the old task object can be kept and the memoized
* row can skip its re-render.
*/
function transferTaskSignature(task) {
const item = task || {}
const files = item.files || {}
const progress = item.progress || {}
const error = item.error || {}
return JSON.stringify([
String(item.id || ''),
String(item.state || ''),
String(item.op || ''),
Number(item.attempts) || 0,
files.total ?? null,
files.done ?? null,
progress.totalBytes ?? null,
progress.transferredBytes ?? null,
progress.bytesPerSec ?? null,
progress.etaSec ?? null,
progress.filesDone ?? null,
progress.filesTotal ?? null,
String(progress.currentFile || ''),
String(error.code || ''),
String(error.message || ''),
String(error.hint || ''),
String(error.hintEn || ''),
error.retryable === true
])
}

/**
* Reconcile one `/transfer/list` answer with the rows already on screen.
* Returns the previous array reference when nothing rendered changed (React
* then bails out of the commit); otherwise a new array that reuses every task
* object whose rendered content is identical, which is what lets the memoized
* rows stay still while one row's progress moves.
*/
function transferMergeTasks(previous, incoming) {
const rows = Array.isArray(incoming) ? incoming : []
const before = Array.isArray(previous) ? previous : []
const byId = new Map()
for (const row of before) {
const id = String((row && row.id) || '')
if (id) byId.set(id, row)
}
let changed = before !== previous || before.length !== rows.length
const next = new Array(rows.length)
for (let index = 0; index < rows.length; index += 1) {
const task = rows[index]
const id = String((task && task.id) || '')
const old = id ? byId.get(id) : undefined
const kept = old && transferTaskSignature(old) === transferTaskSignature(task) ? old : task
next[index] = kept
if (!changed && kept !== before[index]) changed = true
}
return changed ? next : previous
}

function transferLiveSummary(tasks) {
const counts = { running: 0, failed: 0 }
for (const task of Array.isArray(tasks) ? tasks : []) {
const state = String((task && task.state) || '')
if (state === 'queued' || state === 'running') counts.running += 1
else if (state === 'failed') counts.failed += 1
}
return counts
}

function transferLiveText(tasks) {
const counts = transferLiveSummary(tasks)
if (counts.running === 0 && counts.failed === 0) return ''
return t('transfers.live', counts)
}

function transferProgressLabel(task) {
const progress = (task && task.progress) || {}
const percent = transferPercent(progress)
if (percent === null) return ''
const transferred = Number(progress.transferredBytes)
const total = Number(progress.totalBytes)
return t('transfers.progressText', {
name: transferTaskName(task),
percent,
done: transferBytesText(Number.isFinite(transferred) && transferred > 0 ? transferred : 0),
total: transferBytesText(total)
})
}

function TransferRow(props) {
const task = props.task || {}
const state = String(task.state || '')
const progress = task.progress || {}
const percent = transferPercent(progress)
const name = transferTaskName(task)
const progressLabel = transferProgressLabel(task)
const busy = props.busy === true
const failed = state === 'failed'
const error = task.error || {}
const cancelable = (state === 'queued' || state === 'running') && typeof props.onCancel === 'function'
const retryable = (state === 'failed' || state === 'cancelled') && typeof props.onRetry === 'function' && props.retried !== true
const [retrying, setRetrying] = useState(false)
const doRetry = async () => {
if (retrying) return
setRetrying(true)
try {
await props.onRetry(task)
} finally {
setRetrying(false)
}
}

const meta = []
const transferred = Number(progress.transferredBytes)
const total = Number(progress.totalBytes)
if (Number.isFinite(total) && total > 0) {
meta.push(`${transferBytesText(transferred)} / ${transferBytesText(total)}`)
} else if (Number.isFinite(transferred) && transferred > 0) {
meta.push(transferBytesText(transferred))
}
const rate = transferRateText(progress.bytesPerSec)
if (rate && state === 'running') meta.push(rate)
const eta = transferEtaText(progress.etaSec)
if (eta && state === 'running') meta.push(t('transfers.eta', { eta: eta }))

return h('div', { className: 'sshR-transfer-row', 'data-state': state },
h('span', { className: 'sshR-transfer-op', 'aria-hidden': 'true' },
h(Icon, { name: task.op === 'download' ? 'chevronDown' : 'chevronUp', size: 14 })
),
h('div', { className: 'sshR-transfer-main' },
h('div', { className: 'sshR-transfer-head' },
h('span', { className: 'sshR-transfer-name sshR-truncate', title: name }, name),
h(Tag, { tone: transferStateTone(state) }, t(transferStateKey(state)))
),
h('div', {
className: 'sshR-transfer-bar',
role: 'progressbar',
'aria-label': name,
'aria-valuemin': 0,
'aria-valuemax': 100,
'aria-valuenow': percent === null ? undefined : percent,
'aria-valuetext': progressLabel || undefined,
'data-state': state,
'data-indeterminate': percent === null ? 'true' : 'false'
},
h('div', {
className: 'sshR-transfer-bar-fill',
style: percent === null ? undefined : { '--sshR-progress': percent + '%' }
})
),
meta.length > 0 ? h('div', { className: 'sshR-transfer-meta' },
meta.map((text, index) => h('span', { key: index, className: 'sshR-transfer-meta-item' }, text))
) : null,
failed ? h(ErrorRow, {
className: 'sshR-transfer-error',
message: String(error.message || t('transfers.failedFallback')),
detail: transferErrorHint(error) || undefined,
code: String(error.code || '') || undefined
}) : null
),
cancelable ? h(Btn, {
kind: 'outline',
size: 'sm',
className: 'sshR-transfer-cancel',
disabled: busy,
loading: busy,
onClick: () => props.onCancel(task)
}, busy ? t('transfers.cancelling') : t('transfers.cancel')) : null,
retryable ? h('button', {
type: 'button',
className: 'sshR-transfer-retry',
'data-testid': 'transfer-retry',
disabled: retrying,
'aria-busy': retrying ? 'true' : undefined,
title: t('transfers.retry'),
onClick: () => { void doRetry() }
}, retrying ? t('transfers.retrying') : t('transfers.retry')) : null
)
}

const TRANSFER_ROW_MEMO = typeof React.memo === 'function' ? React.memo : function (component) { return component }
const TransferRowMemo = TRANSFER_ROW_MEMO(TransferRow)

function TransferQueue(props) {
const hostId = String((props && props.hostId) || '')
const onOpenFiles = props && typeof props.onOpenFiles === 'function' ? props.onOpenFiles : null
const [tasks, setTasks] = useState([])
const [loading, setLoading] = useState(Boolean(hostId))
const [loadError, setLoadError] = useState('')
const [cancelBusy, setCancelBusy] = useState({})
const [retryError, setRetryError] = useState(null)
const [retriedFrom, setRetriedFrom] = useState(() => new Set())
const mountedRef = useRef(true)
const seqRef = useRef(0)
const timerRef = useRef(null)
const refreshRef = useRef(null)
const cancelBusyRef = useRef(null)
if (cancelBusyRef.current === null) cancelBusyRef.current = new Set()
const tasksRef = useRef([])
const activeRef = useRef(false)
const lastPollAtRef = useRef(0)

const applyTasks = useCallback((next) => {
tasksRef.current = next
activeRef.current = transferHasActiveTasks(next)
setTasks(next)
}, [])

const refresh = useCallback(async (options) => {
const silent = Boolean(options && options.silent)
if (!hostId) return
const seq = seqRef.current + 1
seqRef.current = seq
lastPollAtRef.current = Date.now()
if (!silent) setLoading(true)
try {
const data = await api('GET', `/ssh-remote/transfer/list?hostId=${encodeURIComponent(hostId)}`)
if (!mountedRef.current || seq !== seqRef.current) return
const list = Array.isArray(data && data.tasks) ? data.tasks : []
applyTasks(transferMergeTasks(tasksRef.current, list))
setLoadError('')
if (!silent) {
setRetryError(null)
setRetriedFrom((prev) => {
if (prev.size === 0) return prev
const live = new Set(list.map((row) => String((row && row.id) || '')))
const next = new Set()
for (const oldId of prev) if (live.has(oldId)) next.add(oldId)
return next.size === prev.size ? prev : next
})
}
} catch (failure) {
if (!mountedRef.current || seq !== seqRef.current) return
if (!silent) setLoadError(errorMessage(failure))
} finally {
if (mountedRef.current && seq === seqRef.current && !silent) setLoading(false)
}
}, [hostId, applyTasks])
refreshRef.current = refresh

useEffect(() => {
mountedRef.current = true
applyTasks([])
lastPollAtRef.current = 0
setLoadError('')
setCancelBusy({})
setRetryError(null)
setRetriedFrom(new Set())
if (cancelBusyRef.current) cancelBusyRef.current.clear()
seqRef.current += 1
if (!hostId) {
setLoading(false)
return undefined
}
void refresh()
return () => {
mountedRef.current = false
}
}, [hostId, refresh, applyTasks])

useEffect(() => {
if (!hostId) return undefined
const tick = () => {
if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
if (!transferPollDue({ active: activeRef.current, now: Date.now(), lastPollAt: lastPollAtRef.current })) return
if (refreshRef.current) void refreshRef.current({ silent: true }).catch((error) => pollFailure(error, 'transfers'))
}
timerRef.current = setInterval(tick, TRANSFER_POLL_MS)
const onVisibility = () => {
if (typeof document !== 'undefined' && document.visibilityState === 'visible' && refreshRef.current) {
void refreshRef.current({ silent: true }).catch((error) => pollFailure(error, 'transfers'))
}
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
return () => {
if (timerRef.current) {
clearInterval(timerRef.current)
timerRef.current = null
}
if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
}
}, [hostId])

useEffect(() => {
const listener = () => {
if (!mountedRef.current || !refreshRef.current) return
void refreshRef.current({ silent: true }).catch(() => {})
}
transferRefreshListeners.add(listener)
return () => {
transferRefreshListeners.delete(listener)
}
}, [])

const cancelTask = useCallback(async (task) => {
const id = String((task && task.id) || '')
if (!id) return
if (cancelBusyRef.current && cancelBusyRef.current.has(id)) return
if (cancelBusyRef.current) cancelBusyRef.current.add(id)
setCancelBusy((current) => ({ ...current, [id]: true }))
try {
const data = await api('POST', '/ssh-remote/transfer/cancel', { id })
if (!mountedRef.current) return
const snapshot = data && data.task
if (snapshot && snapshot.id) {
applyTasks(tasksRef.current.map((row) => (String(row.id) === String(snapshot.id) ? snapshot : row)))
} else {
void refresh({ silent: true })
}
} catch (failure) {
if (!mountedRef.current) return
setLoadError(errorMessage(failure))
void refresh({ silent: true })
} finally {
if (cancelBusyRef.current) cancelBusyRef.current.delete(id)
if (mountedRef.current) {
setCancelBusy((current) => {
const next = { ...current }
delete next[id]
return next
})
}
}
}, [refresh, applyTasks])

const retryTask = useCallback(async (task) => {
const id = String((task && task.id) || '')
if (!id) return
setRetryError(null)
try {
const data = await api('POST', '/ssh-remote/transfer/retry', { id })
if (!mountedRef.current) return
const snapshot = data && data.task
if (snapshot && snapshot.id) {
if (String(snapshot.id) !== id) {
setRetriedFrom((prev) => {
const next = new Set(prev)
next.add(id)
return next
})
}
const rows = Array.isArray(tasksRef.current) ? tasksRef.current : []
const at = rows.findIndex((row) => String(row.id) === String(snapshot.id))
if (at < 0) {
applyTasks([snapshot, ...rows])
} else {
const next = rows.slice()
next[at] = snapshot
applyTasks(next)
}
} else {
void refresh({ silent: true })
}
} catch (failure) {
if (!mountedRef.current) return
const busy = String((failure && failure.code) || '') === 'transfer-busy'
setRetryError({
message: t(busy ? 'transfers.retryBusy' : 'transfers.retryFailed'),
detail: String((failure && failure.hint) || '') || errorMessage(failure)
})
void refresh({ silent: true })
}
}, [refresh, applyTasks])

const head = h('div', { className: 'sshR-transfers-head' },
h('h3', { className: 'sshR-transfers-title' }, t('transfers.title')),
h('span', { className: 'sshR-transfers-count' }, t('transfers.count', { count: tasks.length })),
h('div', { className: 'sshR-transfers-actions' },
h(Btn, {
kind: 'ghost',
size: 'icon',
title: t('transfers.refresh'),
'aria-label': t('transfers.refresh'),
disabled: loading,
icon: h(Icon, { name: 'rotate', size: 14 }),
onClick: () => void refresh()
})
)
)

let body
if (!hostId) {
body = h(EmptyState, { title: t('transfers.noHost') })
} else if (loading && tasks.length === 0 && !loadError) {
body = h('div', { className: 'sshR-transfers-loading' },
h(Spinner, { size: 14 }),
h('span', { className: 'sshR-caption' }, t('common.loading'))
)
} else if (tasks.length === 0 && loadError) {
body = h(ErrorRow, {
message: t('transfers.loadFailed'),
detail: loadError,
onRetry: () => void refresh()
})
} else if (tasks.length === 0) {
body = h('div', { className: 'sshR-transfers-body' },
retryError ? h(ErrorRow, {
className: 'sshR-transfers-error',
message: retryError.message,
detail: retryError.detail || undefined
}) : null,
h(EmptyState, {
icon: h(Icon, { name: 'box', size: 20 }),
title: t('transfers.empty'),
hint: t('transfers.emptyHint'),
action: onOpenFiles
? h(Btn, { kind: 'primary', size: 'sm', onClick: () => onOpenFiles() }, t('transfers.upload'))
: undefined
})
)
} else {
body = h('div', { className: 'sshR-transfers-body' },
loadError ? h(ErrorRow, {
className: 'sshR-transfers-error',
message: t('transfers.loadFailed'),
detail: loadError,
onRetry: () => void refresh()
}) : null,
retryError ? h(ErrorRow, {
className: 'sshR-transfers-error',
message: retryError.message,
detail: retryError.detail || undefined
}) : null,
h('div', { className: 'sshR-transfers-list' },
tasks.map((task, index) => h(TransferRowMemo, {
key: String(task.id || `row-${index}`),
task: task,
busy: Boolean(cancelBusy[String(task.id || '')]),
retried: retriedFrom.has(String(task.id || '')),
onCancel: cancelTask,
onRetry: retryTask
}))
)
)
}

return h('div', { className: 'sshR-transfers', 'data-testid': 'transfer-queue' },
h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' }, transferLiveText(tasks)),
head,
body
)
}


const TRANSFER_CONFLICT_VALUES = ['rename', 'overwrite', 'skip']

function transferConflictOptions() {
return [
{ value: 'rename', label: t('transfers.upload.conflict.rename') },
{ value: 'overwrite', label: t('transfers.upload.conflict.overwrite') },
{ value: 'skip', label: t('transfers.upload.conflict.skip') }
]
}

function TransferUploadPanel(props) {
const hostId = String((props && props.hostId) || '')
const remoteDir = String((props && props.remoteDir) || '')
const onClose = props && typeof props.onClose === 'function' ? props.onClose : null
const [localDir, setLocalDir] = useState('')
const [listing, setListing] = useState('idle')
const [files, setFiles] = useState([])
const [listError, setListError] = useState('')
const [chosen, setChosen] = useState([])
const [conflict, setConflict] = useState('rename')
const [busy, setBusy] = useState(false)
const [failure, setFailure] = useState(null)
const aliveRef = useRef(true)
const listSeqRef = useRef(0)
useEffect(() => () => { aliveRef.current = false }, [])

const listFiles = useCallback(async (dir) => {
const target = String(dir || '')
const seq = listSeqRef.current + 1
listSeqRef.current = seq
if (!target) {
setListing('idle')
setFiles([])
setChosen([])
return
}
setListing('loading')
setListError('')
setFiles([])
setChosen([])
try {
const data = await api('GET', `/ssh-remote/local/list-files?path=${encodeURIComponent(target)}`)
if (!aliveRef.current || seq !== listSeqRef.current) return
setFiles(Array.isArray(data && data.entries) ? data.entries : [])
setListing('ready')
} catch (error) {
if (!aliveRef.current || seq !== listSeqRef.current) return
setListError(errorMessage(error))
setListing('failed')
}
}, [])

useEffect(() => { void listFiles(localDir) }, [localDir, listFiles])

const chosenSet = new Set(chosen)
const allChosen = files.length > 0 && files.every((entry) => chosenSet.has(String(entry.path)))

const toggleFile = (path, on) => {
const key = String(path || '')
if (!key) return
setChosen((current) => {
const next = new Set(current)
if (on) next.add(key)
else next.delete(key)
return [...next]
})
}

const toggleAll = () => {
setChosen(allChosen ? [] : files.map((entry) => String(entry.path)))
}

const submit = async () => {
if (busy) return
const localPaths = files
.filter((entry) => chosenSet.has(String(entry.path)))
.map((entry) => String(entry.path))
if (localPaths.length === 0 || !hostId || !remoteDir) return
setBusy(true)
setFailure(null)
try {
await api('POST', '/ssh-remote/transfer/enqueue', {
hostId,
op: 'upload',
localPaths,
remoteDir,
conflict
})
if (!aliveRef.current) return
if (typeof showFilesNotice === 'function') showFilesNotice(t('transfers.upload.queued'))
transferRefreshQueue()
if (onClose) onClose()
else setBusy(false)
} catch (error) {
if (!aliveRef.current) return
const hint = String((error && error.hint) || '') || t('transfers.upload.failedHint')
setFailure({ message: errorMessage(error), hint })
setBusy(false)
}
}

const head = h('div', { className: 'sshR-upload-head' },
h('div', { className: 'sshR-upload-head-main' },
h('h4', { className: 'sshR-upload-title' }, t('transfers.upload.title')),
remoteDir
? h('p', { className: 'sshR-upload-target', title: remoteDir }, t('transfers.upload.to', { dir: remoteDir }))
: h('p', { className: 'sshR-upload-target' }, t('transfers.upload.noTarget'))
),
h('div', { className: 'sshR-upload-head-actions' },
h(Btn, {
kind: 'ghost',
size: 'icon',
title: t('common.close'),
'aria-label': t('common.close'),
icon: h(Icon, { name: 'x', size: 14 }),
disabled: busy,
onClick: () => { if (onClose && !busy) onClose() }
})
)
)

const filesBar = h('div', { className: 'sshR-upload-bar' },
h('span', { className: 'sshR-upload-label' }, t('transfers.upload.files')),
h('span', { className: 'sshR-upload-count' }, t('transfers.upload.selected', { count: chosen.length })),
h(Btn, {
kind: 'ghost',
size: 'sm',
disabled: busy || listing !== 'ready' || files.length === 0,
onClick: toggleAll
}, allChosen ? t('transfers.upload.clearAll') : t('transfers.upload.selectAll'))
)

let fileBody
if (listing === 'loading') {
fileBody = h('div', { className: 'sshR-upload-state' },
h(Spinner, { size: 14 }),
h('span', { className: 'sshR-caption' }, t('transfers.upload.loading'))
)
} else if (listing === 'failed') {
fileBody = h(ErrorRow, {
className: 'sshR-upload-error',
message: t('transfers.upload.loadFailed'),
detail: listError,
onRetry: () => void listFiles(localDir)
})
} else if (files.length === 0) {
fileBody = h(EmptyState, {
icon: h(Icon, { name: 'box', size: 20 }),
title: t('transfers.upload.empty'),
hint: t('transfers.upload.emptyHint')
})
} else {
fileBody = h('div', { className: 'sshR-upload-list' },
files.map((entry) => h('div', {
key: String(entry.path),
className: 'sshR-upload-row',
title: String(entry.path)
},
h(Check, {
checked: chosenSet.has(String(entry.path)),
disabled: busy,
label: String(entry.name || entry.path || ''),
onChange: (on) => toggleFile(entry.path, on)
}),
h('span', { className: 'sshR-upload-size' }, transferBytesText(entry.size))
))
)
}

const foot = h('div', { className: 'sshR-upload-foot' },
h('div', { className: 'sshR-upload-conflict' },
h('span', { className: 'sshR-upload-label' }, t('transfers.upload.conflict')),
h(SegmentedControl, {
value: conflict,
label: t('transfers.upload.conflict'),
disabled: busy,
options: transferConflictOptions(),
onChange: (next) => {
const value = String(next || '')
setConflict(TRANSFER_CONFLICT_VALUES.includes(value) ? value : 'rename')
}
})
),
h('div', { className: 'sshR-upload-actions' },
h(Btn, {
kind: 'outline',
disabled: busy,
onClick: () => { if (onClose && !busy) onClose() }
}, t('common.cancel')),
h(Btn, {
kind: 'primary',
loading: busy,
disabled: busy || chosen.length === 0 || !hostId || !remoteDir,
onClick: () => void submit()
}, busy ? t('transfers.upload.submitting') : t('transfers.upload.submit', { count: chosen.length }))
)
)

return h('div', {
className: 'sshR-upload-panel',
'data-testid': 'transfer-upload-panel',
onKeyDown: (event) => {
if (event.key !== 'Escape' || busy || !onClose) return
event.stopPropagation()
onClose()
}
},
head,
h('div', { className: 'sshR-upload-browse' },
h('span', { className: 'sshR-upload-label' }, t('transfers.upload.localDir')),
h(LocalBrowser, { value: localDir, onChange: setLocalDir })
),
h('div', { className: 'sshR-upload-files' }, filesBar, fileBody),
failure ? h(ErrorRow, {
className: 'sshR-upload-error',
message: failure.message,
detail: failure.hint || undefined
}) : null,
foot
)
}
const REMOTE_FILES_KIND = 'ssh-remote-files'
const REMOTE_FILES_ID = 'dsh-ssh-remote-files'
const REMOTE_FILE_KIND = 'ssh-remote-file'
const REMOTE_FILE_ID = 'dsh-ssh-remote-file'
const REMOTE_FILE_LIMIT = 256 * 1024
const REMOTE_EDIT_MAX_BYTES = 10 * 1024 * 1024
const REMOTE_EDIT_POLL_MS = 2000
const REMOTE_TREE_PAGE_SIZE = 500

Object.assign(DICT.zh, {
'files.reload': '重新加载',
'files.download': '下载',
'files.emptyFile': '空文件',
'files.showMore': '显示更多（还有 {count} 项）',
'files.directory': '这是一个目录，不能预览',
'files.unavailable': '远程文件暂不可用，请稍后再试',
'editor.open': '用本机编辑器打开',
'editor.openShort': '本机编辑',
'editor.editing': '编辑中',
'editor.save': '保存到远端',
'editor.overwriteRemote': '覆盖远端',
'editor.discardLocal': '放弃本地',
'editor.retry': '重试',
'editor.stop': '停止编辑',
'editor.stopConfirmTitle': '停止编辑？',
'editor.stopConfirmBody': '本地还有没处理完的改动（保存失败或远端冲突）。停止后本机临时文件会被清理，这些改动会丢失。',
'editor.stopConfirmKeep': '继续编辑',
'editor.stopConfirmStop': '停止并丢弃',
'editor.localEditorFallback': '本机编辑器',
'editor.sshOnly': '只有 SSH 设备支持用本机编辑器打开',
'editor.tipTooLarge': '文件超过 10 MB，只能下载',
'editor.tipBinary': '二进制文件只能下载',
'editor.state.clean': '已同步',
'editor.state.saved': '已保存',
'editor.state.conflict': '远端已变化，未覆盖',
'editor.state.error': '同步失败：{message}',
'editor.state.unknown': '保存结果未知',
'editor.state.notExecuted': '保存未执行，远端没有改动',
'editor.unknownDetail': '远端可能已经写入，但没能确认。先在远端核对文件，再决定是否覆盖。',
'editor.recheck': '重新核对',
'editor.unavailable': '本机编辑器不可用',
'editor.conflictNote': '覆盖会丢掉远端的新改动；放弃本地会重新拉取远端内容。',
'editor.localLabel': '本地',
'editor.remoteLabel': '远端',
'editor.openDir': '打开目录',
'editor.openSettings': '设置本机编辑器',
'editor.settingsTitle': '本机编辑器',
'editor.settingsSubtitle': '本机临时文件一改就同步回远端；远端变了会停下来让你选。',
'editor.settingsLabel': '可执行文件路径',
'editor.settingsPlaceholder': 'code 或 C:\\Program Files\\...\\cursor.exe',
'editor.settingsHint': '填可执行文件路径，例如 code 或 C:\\Program Files\\...\\cursor.exe；留空自动检测。',
'editor.notice.opened': '已用 {name} 打开，改动会自动同步到远端',
'editor.notice.closed': '已停止同步，本地临时文件已清理',
'editor.notice.stopped': '已停止编辑',
'editor.notice.discarded': '已放弃本地修改，重新拉取远端文件',
'editor.diffToggle': '查看远端改动',
'editor.diffHide': '收起改动',
'editor.diffHint': '对比的是「你打开时」和「远端现在」：绿色是远端新增的行，红色是远端删掉的行。',
'editor.diffLines': '你打开时 {before} 行 · 远端现在 {after} 行',
'editor.diffLoading': '正在读取远端改动…',
'editor.diffFailed': '读取远端改动失败，稍后再试一次',
'editor.diffEmpty': '远端和你打开时一模一样，没有行级差异',
'editor.diffTruncated': '改动较多，只显示前 {count} 处',
'editor.diffTooLarge': '文件太大，无法展示行级差异',
'editor.diffBinary': '二进制文件，无法展示行级差异',
'editor.diffUnavailable': '暂时拿不到差异'
})
Object.assign(DICT.en, {
'files.reload': 'Reload',
'files.download': 'Download',
'files.emptyFile': 'Empty file',
'files.showMore': 'Show more ({count} remaining)',
'files.directory': 'This is a directory; it cannot be previewed',
'files.unavailable': 'Remote files are unavailable right now; try again in a moment.',
'editor.open': 'Open in local editor',
'editor.openShort': 'Local',
'editor.editing': 'Editing',
'editor.save': 'Save to remote',
'editor.overwriteRemote': 'Overwrite remote',
'editor.discardLocal': 'Discard local',
'editor.retry': 'Retry',
'editor.stop': 'Stop editing',
'editor.stopConfirmTitle': 'Stop editing?',
'editor.stopConfirmBody': 'Local changes are still unresolved (a failed save or a remote conflict). Stopping deletes the local temp copy, so those changes are lost.',
'editor.stopConfirmKeep': 'Keep editing',
'editor.stopConfirmStop': 'Stop and discard',
'editor.localEditorFallback': 'Local editor',
'editor.sshOnly': 'Only SSH devices support the local editor',
'editor.tipTooLarge': 'File is over 10 MB; download only',
'editor.tipBinary': 'Binary files can only be downloaded',
'editor.state.clean': 'Synced',
'editor.state.saved': 'Saved',
'editor.state.conflict': 'Remote changed; not overwritten',
'editor.state.error': 'Sync failed: {message}',
'editor.state.unknown': 'Save result unknown',
'editor.state.notExecuted': 'Save did not run; the remote is unchanged',
'editor.unknownDetail': 'The remote file may already have been written, but the result could not be confirmed. Check the remote file before overwriting.',
'editor.recheck': 'Check again',
'editor.unavailable': 'Local editor unavailable',
'editor.conflictNote': 'Overwriting discards the remote changes; discarding local reloads the remote file.',
'editor.localLabel': 'Local',
'editor.remoteLabel': 'Remote',
'editor.openDir': 'Open folder',
'editor.openSettings': 'Set local editor',
'editor.settingsTitle': 'Local editor',
'editor.settingsSubtitle': 'The local temp copy syncs back whenever it changes; if the remote changes first, syncing stops and asks you.',
'editor.settingsLabel': 'Executable path',
'editor.settingsPlaceholder': 'code or C:\\Program Files\\...\\cursor.exe',
'editor.settingsHint': 'Enter the executable path, such as code or C:\\Program Files\\...\\cursor.exe; leave empty to auto-detect.',
'editor.notice.opened': 'Opened in {name}; changes sync back automatically',
'editor.notice.closed': 'Stopped syncing; local temp files cleaned up',
'editor.notice.stopped': 'Stopped editing',
'editor.notice.discarded': 'Local changes discarded; the remote file was downloaded again',
'editor.diffToggle': 'View remote changes',
'editor.diffHide': 'Hide changes',
'editor.diffHint': 'This compares the version you opened with the remote now: green lines were added on the remote, red lines were removed on the remote.',
'editor.diffLines': '{before} lines when you opened · {after} lines on the remote now',
'editor.diffLoading': 'Loading the remote changes…',
'editor.diffFailed': 'Could not load the remote changes; try again in a moment',
'editor.diffEmpty': 'The remote is identical to the version you opened; no line-level changes',
'editor.diffTruncated': 'Many changes; only the first {count} are shown',
'editor.diffTooLarge': 'File too large to show a line-level diff',
'editor.diffBinary': 'Binary file; no line-level diff',
'editor.diffUnavailable': 'The diff is unavailable right now'
})

const REMOTE_FILES_PREFIX = 'dsh-resource://ssh-files/'
const REMOTE_FILE_PREFIX = 'dsh-resource://ssh-file/'

function remoteFilesAddress(hostId, path) {
return `${REMOTE_FILES_PREFIX}${encodeURIComponent(hostId)}/${encodeURIComponent(path)}`
}

function remoteFileAddress(hostId, path) {
return `${REMOTE_FILE_PREFIX}${encodeURIComponent(hostId)}/${encodeURIComponent(path)}`
}

function parseRemoteAddress(address, prefix) {
const text = String(address || '')
if (!text.startsWith(prefix)) return null
const rest = text.slice(prefix.length)
const cut = rest.indexOf('/')
if (cut < 0) return null
try {
const hostId = decodeURIComponent(rest.slice(0, cut))
const path = decodeURIComponent(rest.slice(cut + 1))
return hostId && path ? { hostId, path } : null
} catch {
return null
}
}

function tabAddress(props) {
try {
const info = props?.useTabInfo?.()
return String(info?.tab?.contentId || info?.tab?.navigation?.address || '')
} catch {
return ''
}
}

function remotePathBase(path) {
const parts = String(path || '').split('/').filter(Boolean)
return parts.pop() || String(path || '')
}

function remoteParentDir(path) {
const parts = String(path || '').split('/')
parts.pop()
return parts.join('/') || '/'
}

/** Reveal the file's remote folder in the sidebar tree tab (conflict bar). */
function openRemoteDirectory(hostId, filePath) {
if (!hostId) return
const dir = remoteParentDir(filePath)
try {
const right = runtimeCtx?.get?.('sidebarRight')
if (!right) return
if (typeof right.openResource === 'function') {
right.openResource(remoteFilesAddress(hostId, dir), { kind: REMOTE_FILES_KIND })
} else {
right.openTab?.(REMOTE_FILES_KIND, { params: { hostId, path: dir } })
}
} catch {
}
}

const activeFileEdits = new Map()
let filesCloseHandlerReady = false
const FILE_EDIT_NOTICE_MS = 4000

function fileClock(iso) {
const time = Date.parse(String(iso || ''))
if (!Number.isFinite(time)) return ''
const date = new Date(time)
const pad = (part) => String(part).padStart(2, '0')
return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function shortSha(value) {
const text = String(value || '')
return text ? text.slice(0, 8) : '—'
}

/** Catalog hints travel bilingual; pick the one matching the UI language. */
function localizedHint(source) {
const english = typeof document !== 'undefined' && String(document.documentElement.lang || '').toLowerCase().startsWith('en')
return english
? String(source?.hintEn || source?.hint || '')
: String(source?.hint || source?.hintEn || '')
}

/** Failure text for the file actions; never show a bare server message. */
function fileFailureText(failure) {
const code = String(failure?.code || '')
if (code === 'editor-unavailable') return t('editor.unavailable')
if (code === 'file-binary') return t('files.binary')
if (code === 'file-too-large') return t('editor.tipTooLarge')
return failure?.message || t('common.unknownError')
}

/**
* PERF-03: the preview answer already stats the remote file before reading it,
* so the toolbar's size/mtime come from that same answer instead of a second
* `/files/stat` round trip. `size` is the full remote size when the Host knows
* it (SSH attrs.size); for a truncated WSL/Docker prefix the byte count is only
* the capped prefix, so an unknown size stays unknown instead of pretending the
* prefix is the file. `mode` was never read by this pane.
*/
function previewToolbarStat(data) {
const source = data || {}
const hasSize = source.size !== null && source.size !== undefined && source.size !== ''
const rawSize = hasSize ? Number(source.size) : NaN
let size = Number.isFinite(rawSize) ? rawSize : null
if (size === null && source.truncated !== true) {
const hasBytes = source.bytes !== null && source.bytes !== undefined && source.bytes !== ''
const readBytes = hasBytes ? Number(source.bytes) : NaN
if (Number.isFinite(readBytes) && readBytes >= 0) size = readBytes
}
const mtime = typeof source.mtime === 'string' && source.mtime ? source.mtime : ''
return { size, mtime }
}

/**
* UI-A11Y-08: stopping an edit session deletes the local temp copy. A clean
* session stops in one click; a conflicted or failed one asks first, because
* that is exactly the state where an unresolved local change can still exist.
*/
function editorStopNeedsConfirm(status) {
const state = String((status && status.state) || '')
return state === 'conflict' || state === 'error'
}

const filesTimers = new Set()
let filesTimerDisposerReady = false

function scheduleFilesTimer(run, ms) {
const id = window.setTimeout(() => {
filesTimers.delete(id)
try {
run()
} catch {
}
}, ms)
filesTimers.add(id)
return id
}

function clearFilesTimers() {
for (const id of filesTimers) {
try {
window.clearTimeout(id)
} catch {
}
}
filesTimers.clear()
}

function ensureFilesTimerDisposer() {
if (filesTimerDisposerReady || typeof window === 'undefined') return
filesTimerDisposerReady = true
try {
window.addEventListener('pagehide', clearFilesTimers, { once: true })
} catch {
}
}

function showFilesNotice(text) {
const message = String(text || '').trim()
if (!message || typeof document === 'undefined') return
ensureFilesTimerDisposer()
try {
const node = document.createElement('div')
node.className = 'sshR-files-notice'
node.setAttribute('role', 'status')
node.textContent = message
document.body.appendChild(node)
scheduleFilesTimer(() => {
try {
node.remove()
} catch {
node.parentNode?.removeChild(node)
}
}, FILE_EDIT_NOTICE_MS)
} catch {
}
}

function base64Bytes(text) {
const binary = window.atob(String(text || ''))
const bytes = new Uint8Array(binary.length)
for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
return bytes
}

function saveBlobDownload(name, blob) {
try {
const url = URL.createObjectURL(blob)
const link = document.createElement('a')
link.href = url
link.download = String(name || 'download')
link.style.display = 'none'
document.body.appendChild(link)
link.click()
link.remove()
ensureFilesTimerDisposer()
scheduleFilesTimer(() => URL.revokeObjectURL(url), 1500)
return true
} catch {
return false
}
}

/**
* Download through the route and save the bytes locally. Raw carriers answer
* with the file body; the Desktop connection carrier answers JSON+base64,
* so the content type decides how to read the response.
*/
async function downloadRemoteFile(hostId, remotePath, fallbackName) {
const query = `/ssh-remote/files/download?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(remotePath)}`
let controller = null
let timer = null
if (typeof AbortController === 'function') {
controller = new AbortController()
timer = window.setTimeout(() => { try { controller.abort() } catch { /* already aborted */ } }, 120000)
}
try {
const response = await fetch(apiPath(query), controller ? { signal: controller.signal } : undefined)
const contentType = String(response.headers.get('content-type') || '')
if (contentType.includes('application/json')) {
const data = await response.json().catch(() => ({}))
if (!response.ok || data.ok === false || typeof data.data !== 'string') {
const failure = new Error(data.error || data.message || `HTTP ${response.status}`)
failure.code = data.code || ''
failure.hint = localizedHint(data)
throw failure
}
const saved = saveBlobDownload(data.name || fallbackName, new Blob([base64Bytes(data.data)], { type: 'application/octet-stream' }))
if (!saved) throw new Error(t('common.unknownError'))
return Number(data.size) || 0
}
if (!response.ok) throw new Error(`HTTP ${response.status}`)
const blob = await response.blob()
if (!saveBlobDownload(fallbackName, blob)) throw new Error(t('common.unknownError'))
return blob.size
} catch (error) {
if (error?.name === 'AbortError') throw new Error(t('api.timeout'))
throw error
} finally {
if (timer) window.clearTimeout(timer)
}
}

function ensureFilesCloseHandler() {
if (filesCloseHandlerReady) return
let right = null
try {
right = runtimeCtx?.get?.('sidebarRight')
} catch {
right = null
}
if (!right || typeof right.registerCloseHandler !== 'function') return
try {
right.registerCloseHandler(REMOTE_FILE_KIND, (_sessionId, tab) => {
const address = String(tab?.contentId || '')
const editId = address ? activeFileEdits.get(address) : ''
if (!editId) return
activeFileEdits.delete(address)
void api('POST', '/ssh-remote/files/stop-edit', { editId }).catch(() => {})
showFilesNotice(t('editor.notice.closed'))
})
filesCloseHandlerReady = true
} catch {
}
}

function RemoteFilesTitle() {
return t('files.title')
}

function RemoteFileTitle(props) {
const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILE_PREFIX)
const base = coords ? coords.path.split('/').filter(Boolean).pop() : ''
return base || t('files.previewTitle')
}

function remoteTreeRows(root, levels, expanded, limits) {
const source = levels || {}
const open = expanded instanceof Set ? expanded : new Set(Array.isArray(expanded) ? expanded : [])
const pages = limits || {}
const rows = []
const pageOf = (path) => {
const value = Number(pages[path])
if (!Number.isFinite(value) || value < REMOTE_TREE_PAGE_SIZE) return REMOTE_TREE_PAGE_SIZE
return Math.floor(value)
}
const walk = (path, depth) => {
const level = source[path]
if (!level || level.status === 'loading') {
rows.push({ kind: 'loading', path, depth })
return
}
if (level.status === 'failed') {
rows.push({ kind: 'failed', path, depth, error: String(level.error || '') })
return
}
const entries = Array.isArray(level.entries) ? level.entries : []
if (entries.length === 0) {
rows.push({ kind: 'empty', path, depth })
return
}
const shown = entries.slice(0, pageOf(path))
for (const entry of shown) {
const isOpen = entry.dir === true && open.has(entry.path)
rows.push({ kind: 'entry', entry, depth, expanded: isOpen })
if (isOpen) walk(entry.path, depth + 1)
}
if (entries.length > shown.length) {
rows.push({ kind: 'more', path, depth, remaining: entries.length - shown.length })
}
}
walk(String(root || ''), 0)
return rows
}

/** Roving tabindex: exactly one actionable tree row is the Tab stop. */
function remoteTreeTabStop(key, focusPath, firstActionable) {
const target = String(focusPath || firstActionable || '')
return target && String(key) === target ? 0 : -1
}

/** The arrow-key part of the tree keyboard model (Home/End/Up/Down). */
function remoteTreeFocusIndex(key, current, count) {
const size = Number(count)
if (!Number.isFinite(size) || size <= 0) return -1
const at = Number.isFinite(Number(current)) ? Math.max(0, Math.floor(Number(current))) : -1
if (key === 'Home') return 0
if (key === 'End') return size - 1
if (key === 'ArrowDown') return at < 0 ? 0 : Math.min(size - 1, at + 1)
if (key === 'ArrowUp') return at < 0 ? 0 : Math.max(0, at - 1)
return -1
}

function RemoteFileRow(props) {
const row = props.row || {}
const entry = row.entry || {}
const depth = Number(row.depth) || 0
const active = props.active === true
const tabStop = props.tabStop === true ? 0 : -1
const style = { paddingLeft: `${8 + depth * 18}px` }
const name = h('span', { className: 'dsh-ssh-files-name' }, entry.name)
const icon = h('span', { className: 'dsh-ssh-files-icon' }, h(Icon, { name: entry.dir ? 'folder' : 'file', size: 16 }))
if (entry.dir) {
return h('button', {
type: 'button',
className: 'dsh-ssh-files-row',
style,
title: entry.path,
role: 'treeitem',
'aria-level': depth + 1,
'aria-expanded': row.expanded ? 'true' : 'false',
tabIndex: tabStop,
onFocus: () => props.onFocus(entry.path),
onClick: () => props.onToggle(entry.path)
},
h('span', { className: 'dsh-ssh-files-caret' }, h(Icon, { name: 'chevronRight', size: 16 })),
icon,
name
)
}
return h('button', {
type: 'button',
className: 'dsh-ssh-files-row',
style,
title: entry.path,
role: 'treeitem',
'aria-level': depth + 1,
'aria-current': active ? 'true' : undefined,
tabIndex: tabStop,
onFocus: () => props.onFocus(entry.path),
onClick: () => props.onOpen(entry.path)
},
h('span', { className: 'dsh-ssh-files-caret' }),
icon,
name
)
}
const REMOTE_FILE_ROW_MEMO = typeof React.memo === 'function' ? React.memo : function (component) { return component }
const RemoteFileRowMemo = REMOTE_FILE_ROW_MEMO(RemoteFileRow)

function remoteTreeRowExtra(row, options) {
const source = row || {}
const depth = Number(source.depth) || 0
const level = depth + 1
if (source.kind === 'loading') {
return h('p', {
key: `loading:${source.path}`,
className: 'dsh-ssh-files-note',
role: 'treeitem',
'aria-level': level,
'aria-disabled': 'true'
}, t('files.loading'))
}
if (source.kind === 'failed') {
return h('div', {
key: `failed:${source.path}`,
className: 'dsh-ssh-files-failed',
role: 'treeitem',
'aria-level': level,
'aria-disabled': 'true'
},
h('p', { className: 'dsh-ssh-files-note' }, `${t('files.failed')}: ${source.error || ''}`),
h('button', { type: 'button', className: 'dsh-ssh-files-retry', onClick: () => options.onRetry(source.path) }, t('files.retry'))
)
}
if (source.kind === 'empty') {
return h('p', {
key: `empty:${source.path}`,
className: 'dsh-ssh-files-note',
role: 'treeitem',
'aria-level': level,
'aria-disabled': 'true'
}, t('files.empty'))
}
const moreKey = `more:${source.path}`
return h('button', {
type: 'button',
key: moreKey,
className: 'dsh-ssh-files-retry',
style: { marginLeft: `${8 + depth * 18}px` },
role: 'treeitem',
'aria-level': level,
tabIndex: remoteTreeTabStop(moreKey, options.focusPath, options.firstActionable),
onFocus: () => options.onFocus(moreKey),
onClick: () => options.onShowMore(source.path)
}, t('files.showMore', { count: source.remaining }))
}

function RemoteFilesBody(props) {
const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILES_PREFIX)
const hostId = coords?.hostId || ''
const root = coords?.path || ''
const [levels, setLevels] = useState({})
const [expanded, setExpanded] = useState(() => new Set(root ? [root] : []))
const [uploadOpen, setUploadOpen] = useState(false)
const [treeLimits, setTreeLimits] = useState({})
const [focusPath, setFocusPath] = useState('')
const [activePath, setActivePath] = useState('')
const pending = useRef(new Set())
const requested = useRef(new Set())

const load = useCallback(async (path) => {
if (!hostId || !path || pending.current.has(path)) return
pending.current.add(path)
requested.current.add(path)
setLevels((prev) => ({
...prev,
[path]: prev[path]?.entries ? { ...prev[path], status: 'ready' } : { status: 'loading' }
}))
try {
const data = await api('GET', `/ssh-remote/remote/list?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}`)
setLevels((prev) => ({ ...prev, [path]: { status: 'ready', entries: data.entries || [] } }))
} catch (error) {
setLevels((prev) => ({ ...prev, [path]: { status: 'failed', error: error.message } }))
} finally {
pending.current.delete(path)
}
}, [hostId])

useEffect(() => {
if (root) void load(root)
}, [root, load])

const toggle = useCallback((path) => {
setExpanded((prev) => {
const next = new Set(prev)
if (next.has(path)) next.delete(path)
else next.add(path)
return next
})
if (!requested.current.has(path)) void load(path)
}, [load])

const openFile = useCallback((path) => {
if (!hostId) return
setActivePath(path)
try {
const right = runtimeCtx?.get?.('sidebarRight')
if (right && typeof right.openResource === 'function') {
right.openResource(remoteFileAddress(hostId, path), { kind: REMOTE_FILE_KIND })
} else {
right?.openTab?.(REMOTE_FILE_KIND, { params: { hostId, path } })
}
} catch (error) {
console.warn('[dsh-ssh-remote] file preview failed', error)
}
}, [hostId])

const focusRow = useCallback((key) => {
setFocusPath(String(key || ''))
}, [])

const showMore = useCallback((path) => {
setTreeLimits((prev) => ({
...prev,
[path]: (Number(prev[path]) || REMOTE_TREE_PAGE_SIZE) + REMOTE_TREE_PAGE_SIZE
}))
}, [])

const retryLevel = useCallback((path) => {
setLevels((prev) => {
const next = { ...prev }
delete next[path]
return next
})
void load(path)
}, [load])

const treeRows = useMemo(
() => (hostId && root ? remoteTreeRows(root, levels, expanded, treeLimits) : []),
[hostId, root, levels, expanded, treeLimits]
)

if (!hostId || !root) {
return h('div', { className: 'dsh-ssh-files' },
h('div', { className: 'dsh-ssh-files-tree' },
h('p', { className: 'dsh-ssh-files-note', role: 'alert' }, t('files.failed'))
)
)
}

let firstActionable = ''
const actionable = new Set()
for (const row of treeRows) {
if (row.kind === 'entry') {
actionable.add(row.entry.path)
if (!firstActionable) firstActionable = row.entry.path
} else if (row.kind === 'more') {
const moreKey = `more:${row.path}`
actionable.add(moreKey)
if (!firstActionable) firstActionable = moreKey
}
}
const tabTarget = focusPath && actionable.has(focusPath) ? focusPath : firstActionable
const rows = treeRows.map((row) => {
if (row.kind === 'entry') {
return h(RemoteFileRowMemo, {
key: row.entry.path,
row,
active: !row.entry.dir && row.entry.path === activePath,
tabStop: remoteTreeTabStop(row.entry.path, tabTarget, firstActionable) === 0,
onFocus: focusRow,
onToggle: toggle,
onOpen: openFile
})
}
return remoteTreeRowExtra(row, {
focusPath: tabTarget,
firstActionable,
onFocus: focusRow,
onRetry: retryLevel,
onShowMore: showMore
})
})
const onTreeKeyDown = (event) => {
const key = String((event && event.key) || '')
const tree = event.currentTarget
if (!tree || typeof tree.querySelectorAll !== 'function') return
const items = []
for (const node of tree.querySelectorAll('[role="treeitem"]')) {
if (node.getAttribute('aria-disabled') !== 'true') items.push(node)
}
if (items.length === 0) return
const target = event.target && typeof event.target.closest === 'function'
? event.target.closest('[role="treeitem"]')
: null
const current = items.indexOf(target)
if (key === 'ArrowRight' || key === 'ArrowLeft') {
const node = current >= 0 ? items[current] : null
const expanded = node ? node.getAttribute('aria-expanded') : null
if (node && key === 'ArrowRight' && expanded === 'false') {
event.preventDefault()
node.click()
return
}
if (node && key === 'ArrowLeft' && expanded === 'true') {
event.preventDefault()
node.click()
return
}
if (node && key === 'ArrowLeft') {
const level = Number(node.getAttribute('aria-level')) || 1
for (let index = current - 1; index >= 0; index -= 1) {
if ((Number(items[index].getAttribute('aria-level')) || 1) < level) {
event.preventDefault()
items[index].focus()
return
}
}
return
}
}
const next = remoteTreeFocusIndex(key, current, items.length)
if (next < 0) return
event.preventDefault()
const node = items[next]
if (node && typeof node.focus === 'function') node.focus()
}
const actions = h('div', { className: 'sshR-files-actions' },
h('button', {
type: 'button',
className: 'sshR-files-upload-btn',
'data-testid': 'remote-files-upload',
disabled: !hostId || !root,
onClick: () => setUploadOpen(true)
},
h(Icon, { name: 'chevronUp', size: 14 }),
h('span', { className: 'sshR-files-upload-label' }, t('transfers.upload'))
)
)
return h('div', { className: 'dsh-ssh-files', 'data-dsh-ssh-files': root },
h('div', { className: 'dsh-ssh-files-tree' },
actions,
uploadOpen
? h(TransferUploadPanel, {
hostId,
remoteDir: root,
onClose: () => setUploadOpen(false)
})
: null,
h('div', { role: 'tree', 'aria-label': t('files.title'), onKeyDown: onTreeKeyDown }, rows)
),
h('div', { className: 'dsh-ssh-files-queue' },
h(TransferQueue, {
hostId,
onOpenFiles: () => setUploadOpen(true)
})
)
)
}

function RemoteFileToolbar(props) {
const stat = props.stat
const sizeText = stat && stat.size != null ? fmtBytes(stat.size) : '—'
const mtime = stat?.mtime ? String(stat.mtime) : ''
const mtimeText = mtime ? fmtRelative(mtime) : ''
const mtimeTitle = mtime ? new Date(mtime).toLocaleString() : ''
const showEditor = props.hostKind === 'ssh' || props.editing
const editorLabel = props.editing ? t('editor.editing') : t('editor.openShort')
const editorTitle = props.editing ? t('editor.editing') : (props.editBlock || t('editor.open'))
const editorDisabled = props.busy || (!props.editing && Boolean(props.editBlock))
return h('div', { className: 'sshR-files-toolbar' },
h('div', { className: 'sshR-files-toolbar-path' },
h('span', { className: 'sshR-files-toolbar-icon' }, h(Icon, { name: 'file', size: 14 })),
h(PathLabel, { path: props.path, title: props.path, mono: true, copy: true, className: 'sshR-files-toolbar-name' })
),
h('div', { className: 'sshR-files-toolbar-meta' },
h('span', { className: 'sshR-files-toolbar-size' }, sizeText),
mtimeText ? h('span', { className: 'sshR-files-toolbar-dot' }, '·') : null,
mtimeText ? h('span', { className: 'sshR-files-toolbar-time', title: mtimeTitle || mtime }, mtimeText) : null
),
h('div', { className: 'sshR-files-toolbar-actions' },
h(Btn, {
kind: 'ghost',
size: 'sm',
className: 'sshR-files-tool-btn',
title: t('files.reload'),
'aria-label': t('files.reload'),
disabled: props.busy,
onClick: props.onReload
}, h(Icon, { name: 'rotate', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, t('files.reload'))),
h(Btn, {
kind: 'ghost',
size: 'sm',
className: 'sshR-files-tool-btn',
title: t('files.download'),
'aria-label': t('files.download'),
disabled: props.busy,
onClick: props.onDownload
}, h(Icon, { name: 'box', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, t('files.download'))),
showEditor
? h(Btn, {
kind: props.editing ? 'primary' : 'ghost',
size: 'sm',
className: 'sshR-files-tool-btn',
title: editorTitle,
'aria-label': editorTitle,
disabled: editorDisabled,
onClick: props.onEdit
}, h(Icon, { name: 'edit', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, editorLabel))
: null
)
)
}

function editStatusText(status) {
const state = status?.state || 'clean'
const outcome = String(status?.outcome || '')
if (state === 'saved') return t('editor.state.saved')
if (state === 'conflict') return t('editor.state.conflict')
if (state === 'error') {
if (outcome === 'unknown') return t('editor.state.unknown')
if (outcome === 'not-executed') return t('editor.state.notExecuted')
return t('editor.state.error', { message: status?.message || t('common.unknownError') })
}
return t('editor.state.clean')
}

const REMOTE_DIFF_MAX_ROWS = 400
const REMOTE_DIFF_REASONS = {
'not-in-conflict': 'editor.diffUnavailable',
'too-large': 'editor.diffTooLarge',
'binary': 'editor.diffBinary',
'no-baseline': 'editor.diffUnavailable'
}

function conflictDiffNotice(reason) {
const key = REMOTE_DIFF_REASONS[String(reason || '')]
return t(key || 'editor.diffUnavailable')
}

/** A hunk's line number, or '' when that side has no line (add/del). */
function conflictDiffLineNo(value) {
return Number.isFinite(value) ? String(value) : ''
}

function RemoteFileConflictDiff({ data, state }) {
const hunks = Array.isArray(data && data.hunks) ? data.hunks : []
const shown = hunks.slice(0, REMOTE_DIFF_MAX_ROWS)
const truncated = Boolean(data && data.truncated === true) || hunks.length > shown.length
const beforeLines = Number(data && data.baselineLines)
const afterLines = Number(data && data.remoteLines)
const lines = Number.isFinite(beforeLines) && Number.isFinite(afterLines)
? h('div', { className: 'sshR-files-diff-hint' },
t('editor.diffLines', { before: beforeLines, after: afterLines }))
: null
let body = null
if (state === 'loading') {
body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffLoading'))
} else if (state === 'failed') {
body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffFailed'))
} else if (!data || data.available !== true) {
body = h('div', { className: 'sshR-files-diff-note' }, conflictDiffNotice(data && data.reason))
} else if (shown.length === 0) {
body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffEmpty'))
} else {
body = h('div', { className: 'sshR-files-diff-hunks' },
shown.map((hunk, index) => h('div', {
key: index,
className: 'sshR-files-diff-row',
'data-op': String((hunk && hunk.op) || 'ctx')
},
h('span', { className: 'sshR-files-diff-no' }, conflictDiffLineNo(hunk && hunk.before)),
h('span', { className: 'sshR-files-diff-no' }, conflictDiffLineNo(hunk && hunk.after)),
h('span', { className: 'sshR-files-diff-text' }, String((hunk && hunk.text) || ''))
))
)
}
return h('div', { className: 'sshR-files-diff' },
h('div', { className: 'sshR-files-diff-hint' }, t('editor.diffHint')),
lines,
truncated
? h('div', { className: 'sshR-files-diff-hint' }, t('editor.diffTruncated', { count: shown.length }))
: null,
body
)
}

function RemoteFileConflictSummary({ edit, conflict, onOpenDir }) {
const [diffOpen, setDiffOpen] = useState(false)
const [diff, setDiff] = useState(null)
const [diffState, setDiffState] = useState('idle')
const mountedRef = useRef(true)
useEffect(() => {
mountedRef.current = true
return () => { mountedRef.current = false }
}, [])
if (!conflict) return null
const localSize = Number(conflict.localSize)
const remoteSize = Number(conflict.remoteSize)
const remoteTime = Number(conflict.remoteMtimeMs)

const toggleDiff = async () => {
if (diffOpen) {
setDiffOpen(false)
setDiff(null)
setDiffState('idle')
return
}
setDiffOpen(true)
setDiff(null)
const editId = String((edit && edit.editId) || '')
if (!editId) {
setDiffState('failed')
return
}
setDiffState('loading')
try {
const data = await api('GET', `/ssh-remote/files/conflict-diff?editId=${encodeURIComponent(editId)}`)
if (!mountedRef.current) return
setDiff(data || null)
setDiffState('ready')
} catch {
if (!mountedRef.current) return
setDiff(null)
setDiffState('failed')
}
}

return h('div', { className: 'sshR-files-conflict' },
h('div', { className: 'sshR-files-conflict-row' },
h('span', { className: 'sshR-files-conflict-label' }, t('editor.localLabel')),
h('span', { className: 'sshR-files-conflict-value' },
`${remotePathBase(edit.localName || '')} · ${Number.isFinite(localSize) ? fmtBytes(localSize) : '—'} · ${shortSha(conflict.localSha256)}`)
),
h('div', { className: 'sshR-files-conflict-row' },
h('span', { className: 'sshR-files-conflict-label' }, t('editor.remoteLabel')),
h('span', {
className: 'sshR-files-conflict-value',
title: Number.isFinite(remoteTime) && remoteTime > 0 ? new Date(remoteTime).toLocaleString() : ''
}, `${Number.isFinite(remoteSize) ? fmtBytes(remoteSize) : '—'} · ${shortSha(conflict.remoteSha256)}`)
),
h('div', { className: 'sshR-files-conflict-row' },
h('span', { className: 'sshR-files-editbar-text' }, t('editor.conflictNote'))
),
h('div', { className: 'sshR-files-conflict-actions' },
h('button', {
type: 'button',
className: 'sshR-files-tool-btn sshR-files-diff-toggle',
'data-testid': 'file-conflict-diff-toggle',
'aria-expanded': diffOpen ? 'true' : 'false',
title: diffOpen ? t('editor.diffHide') : t('editor.diffToggle'),
onClick: () => { void toggleDiff() }
}, diffOpen ? t('editor.diffHide') : t('editor.diffToggle')),
onOpenDir
? h(Btn, { size: 'sm', kind: 'ghost', onClick: onOpenDir }, t('editor.openDir'))
: null
),
diffOpen ? h(RemoteFileConflictDiff, { data: diff, state: diffState }) : null
)
}

function RemoteFileEditBar(props) {
const status = props.status || { state: 'clean' }
const state = status.state || 'clean'
const outcome = String(status.outcome || '')
const unknown = state === 'error' && outcome === 'unknown'
const tone = state === 'error' ? 'error' : state === 'conflict' ? 'warn' : state === 'saved' ? 'success' : 'neutral'
const time = state === 'conflict' || state === 'error' ? '' : fileClock(status.lastSyncedAt)
const editor = props.edit?.editor || {}
const localName = String(props.edit?.localName || '')
const showSave = state !== 'error' && state !== 'conflict'
const showConflictActions = state === 'conflict'
const showRetry = state === 'error'
const retryLabel = unknown ? t('editor.recheck') : t('editor.retry')
return h('div', { className: 'sshR-files-editbar', 'data-state': state },
h('div', { className: 'sshR-files-editbar-main' },
h(StateDot, { tone, size: 8 }),
h('span', { className: 'sshR-files-editbar-text' }, editStatusText(status)),
time ? h('span', { className: 'sshR-files-editbar-time' }, `· ${time}`) : null,
h('span', { className: 'sshR-files-editbar-local' },
`${editor.name || t('editor.localEditorFallback')}${localName ? ` · ${localName}` : ''}`),
h('div', { className: 'sshR-files-editbar-actions' },
showSave
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onSave }, t('editor.save'))
: null,
showConflictActions
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onOverwrite }, t('editor.overwriteRemote'))
: null,
showConflictActions
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onDiscard }, t('editor.discardLocal'))
: null,
showRetry
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onRetry }, retryLabel)
: null,
h(Btn, { size: 'sm', kind: 'ghost', disabled: props.busy, onClick: props.onStop }, t('editor.stop'))
)
),
state === 'conflict'
? h(RemoteFileConflictSummary, { edit: props.edit, conflict: (props.status?.conflict) || null, onOpenDir: props.onOpenDir })
: state === 'error'
? h('div', { className: 'sshR-files-edit-error' },
h(ErrorRow, {
message: unknown ? t('editor.unknownDetail') : (status.message || t('common.unknownError')),
detail: localizedHint(status),
code: status.code || '',
onRetry: () => props.onRetry(),
retryLabel
})
)
: null
)
}

function RemoteEditorSettingsDialog({ open, onClose, onSaved }) {
const [value, setValue] = useState('')
const [loading, setLoading] = useState(false)
const [saving, setSaving] = useState(false)
const [error, setError] = useState(null)
useEffect(() => {
if (!open) return undefined
let alive = true
setError(null)
setLoading(true)
void api('GET', '/ssh-remote/settings')
.then((data) => {
if (alive) setValue(String(data?.settings?.localEditor || ''))
})
.catch((failure) => {
if (alive) setError(errorMessage(failure))
})
.finally(() => {
if (alive) setLoading(false)
})
return () => { alive = false }
}, [open])
const save = async () => {
if (saving) return
setSaving(true)
setError(null)
try {
await api('POST', '/ssh-remote/settings', { settings: { localEditor: String(value || '').trim() } })
if (onSaved) onSaved()
} catch (failure) {
setError(errorMessage(failure))
} finally {
setSaving(false)
}
}
if (!open) return null
return h(Modal, {
open: true,
title: t('editor.settingsTitle'),
subtitle: t('editor.settingsSubtitle'),
width: 480,
onClose,
footer: h('div', { className: 'sshR-files-settings-actions' },
h(Btn, { kind: 'outline', disabled: saving || loading, onClick: onClose }, t('common.cancel')),
h(Btn, { kind: 'primary', loading: saving, disabled: loading, onClick: () => void save() }, t('common.save'))
)
},
loading ? h('p', { className: 'dsh-ssh-files-note' }, t('files.loading')) : null,
h(Field, { label: t('editor.settingsLabel'), hint: t('editor.settingsHint') },
h(Input, {
value,
placeholder: t('editor.settingsPlaceholder'),
autoFocus: true,
disabled: loading,
onChange: (next) => setValue(next)
})
),
error ? h(ErrorRow, { message: error, className: 'sshR-files-edit-error' }) : null
)
}

function RemoteFilePreviewBody(props) {
const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILE_PREFIX)
const hostId = coords?.hostId || ''
const path = coords?.path || ''
const [state, setState] = useState({ status: 'loading' })
const [hostKind, setHostKind] = useState('')
const [edit, setEdit] = useState(null)
const [status, setStatus] = useState(null)
const [busy, setBusy] = useState(false)
const [actionError, setActionError] = useState(null)
const [settingsOpen, setSettingsOpen] = useState(false)
const [stopConfirmOpen, setStopConfirmOpen] = useState(false)
const [tick, setTick] = useState(0)
const visible = useVisibility()
const editIdRef = useRef('')
const sessionAddress = hostId && path ? remoteFileAddress(hostId, path) : ''

useEffect(() => {
ensureFilesCloseHandler()
}, [])

useEffect(() => {
if (!hostId || !path) {
setState({ status: 'failed', error: t('files.failed') })
return undefined
}
let alive = true
setState({ status: 'loading' })
void api('GET', `/ssh-remote/files/preview?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}&maxBytes=${REMOTE_FILE_LIMIT}`)
.then((data) => {
if (!alive) return
const statFields = previewToolbarStat(data)
setState({
status: 'ready',
text: data.text || '',
truncated: data.truncated === true,
binary: data.binary === true,
bytes: Number(data.bytes) || 0,
size: statFields.size,
mtime: statFields.mtime
})
})
.catch((failure) => {
if (!alive) return
if (failure.code === 'file-is-directory') setState({ status: 'directory' })
else setState({ status: 'failed', error: fileFailureText(failure), code: failure.code || '' })
})
return () => { alive = false }
}, [hostId, path, tick])

useEffect(() => {
if (!hostId) return undefined
let alive = true
void api('GET', '/ssh-remote/hosts')
.then((data) => {
if (!alive) return
const row = (data.hosts || []).find((candidate) => String(candidate.id) === hostId)
setHostKind(String(row?.kind || ''))
})
.catch(() => {
})
return () => { alive = false }
}, [hostId])

useEffect(() => {
editIdRef.current = ''
setEdit(null)
setStatus(null)
setActionError(null)
setStopConfirmOpen(false)
return () => {
const editId = editIdRef.current
editIdRef.current = ''
if (!editId) return
if (sessionAddress) activeFileEdits.delete(sessionAddress)
void api('POST', '/ssh-remote/files/stop-edit', { editId }).catch(() => {})
}
}, [sessionAddress])

useEffect(() => {
if (!edit || !visible) return undefined
let alive = true
const poll = async () => {
try {
const data = await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(edit.editId)}`)
if (alive) setStatus(data)
} catch (failure) {
if (alive) setStatus((prev) => ({ ...(prev || {}), state: 'error', message: failure.message }))
}
}
void poll()
const timer = setInterval(() => {
void poll().catch((error) => pollFailure(error, 'files'))
}, REMOTE_EDIT_POLL_MS)
return () => { alive = false; clearInterval(timer) }
}, [edit, visible])

const loadEditStatus = async (editId) => {
try {
return await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(editId)}`)
} catch {
return null
}
}

const openEditor = async () => {
if (busy) return
if (edit) {
try {
const data = await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(edit.editId)}`)
setStatus(data)
} catch {
}
return
}
if (hostKind !== 'ssh') return
setBusy(true)
setActionError(null)
try {
const data = await api('POST', '/ssh-remote/files/open-local', { hostId, path })
const record = {
editId: data.editId,
editor: data.editor || {},
localName: remotePathBase(data.localPath || path),
name: remotePathBase(data.localPath || path),
baseline: data.baseline || {}
}
setEdit(record)
editIdRef.current = String(data.editId || '')
setStatus({
state: 'clean',
message: '',
lastSyncedAt: new Date().toISOString(),
remoteMtimeMs: data.mtime ?? null,
baseline: data.baseline || {},
conflict: null
})
if (sessionAddress) activeFileEdits.set(sessionAddress, data.editId)
ensureFilesCloseHandler()
showFilesNotice(t('editor.notice.opened', { name: record.editor.name || t('editor.localEditorFallback') }))
} catch (failure) {
setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}

const saveToRemote = async (force) => {
if (!edit || busy) return
const editId = edit.editId
setBusy(true)
setActionError(null)
try {
const data = await api('POST', '/ssh-remote/files/upload', { editId, force: force === true })
setStatus((prev) => ({
...(prev || {}),
state: data.state || 'saved',
outcome: '',
code: '',
hint: '',
hintEn: '',
message: '',
lastSyncedAt: data.savedAt || new Date().toISOString(),
remoteMtimeMs: data.remoteMtimeMs ?? prev?.remoteMtimeMs ?? null,
conflict: null
}))
} catch (failure) {
const latest = await loadEditStatus(editId)
if (latest) {
setStatus(latest)
} else if (failure.code === 'file-remote-changed') {
setStatus((prev) => ({
...(prev || {}),
state: 'conflict',
outcome: '',
message: failure.message,
conflict: {
localSha256: failure.localSha256 || '',
localSize: failure.localSize ?? prev?.conflict?.localSize,
remoteSha256: failure.remoteSha256 ?? prev?.conflict?.remoteSha256,
remoteMtimeMs: failure.remoteMtimeMs ?? null,
remoteSize: failure.remoteSize ?? null
}
}))
} else {
setStatus((prev) => ({
...(prev || {}),
state: 'error',
outcome: String(failure.outcome || ''),
message: failure.message,
code: failure.code || '',
hint: failure.hint || '',
hintEn: ''
}))
}
if (!latest) setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}

const discardLocal = async () => {
if (!edit || busy) return
const editId = edit.editId
setBusy(true)
setActionError(null)
try {
const data = await api('POST', '/ssh-remote/files/discard-local', { editId })
setStatus(data)
showFilesNotice(t('editor.notice.discarded'))
} catch (failure) {
const latest = await loadEditStatus(editId)
if (latest) setStatus(latest)
else setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}

const stopEditing = async () => {
if (!edit || busy) return
const editId = edit.editId
editIdRef.current = ''
setBusy(true)
try {
await api('POST', '/ssh-remote/files/stop-edit', { editId })
} catch {
}
if (sessionAddress) activeFileEdits.delete(sessionAddress)
setEdit(null)
setStatus(null)
setActionError(null)
setBusy(false)
showFilesNotice(t('editor.notice.stopped'))
}

const requestStop = () => {
if (!edit || busy) return
if (editorStopNeedsConfirm(status)) {
setStopConfirmOpen(true)
return
}
void stopEditing()
}

const reload = () => {
if (busy) return
setTick((value) => value + 1)
}

const download = async () => {
if (busy) return
setBusy(true)
setActionError(null)
try {
await downloadRemoteFile(hostId, path, remotePathBase(path))
} catch (failure) {
setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}

const editBlock = (() => {
if (!hostId || !path) return t('editor.sshOnly')
if (hostKind !== 'ssh') return t('editor.sshOnly')
if (state.status === 'ready' && Number.isFinite(state.size) && state.size > REMOTE_EDIT_MAX_BYTES) return t('editor.tipTooLarge')
if (state.status === 'ready' && state.binary === true) return t('editor.tipBinary')
return ''
})()

const head = h(RemoteFileToolbar, {
path,
stat: state.status === 'ready' ? { size: state.size, mtime: state.mtime } : null,
hostKind,
editing: Boolean(edit),
busy,
editBlock,
onReload: reload,
onDownload: () => void download(),
onEdit: () => void openEditor()
})
const statusBar = edit
? h(RemoteFileEditBar, {
edit,
status,
busy,
onSave: () => void saveToRemote(false),
onOverwrite: () => void saveToRemote(true),
onDiscard: () => void discardLocal(),
onRetry: () => void saveToRemote(false),
onStop: () => requestStop(),
onOpenDir: () => openRemoteDirectory(hostId, path)
})
: null
const errorRow = actionError
? h('div', { className: 'sshR-files-edit-error' },
h(ErrorRow, {
message: actionError.message,
detail: actionError.detail,
code: actionError.code,
onDismiss: () => setActionError(null)
}),
actionError.code === 'editor-unavailable'
? h(Btn, { size: 'sm', kind: 'outline', onClick: () => setSettingsOpen(true) }, t('editor.openSettings'))
: null
)
: null
const settings = h(RemoteEditorSettingsDialog, {
open: settingsOpen,
onClose: () => setSettingsOpen(false),
onSaved: () => {
setSettingsOpen(false)
void openEditor()
}
})
const stopConfirm = h(Modal, {
open: stopConfirmOpen,
title: t('editor.stopConfirmTitle'),
subtitle: t('editor.stopConfirmBody'),
width: 420,
onClose: () => setStopConfirmOpen(false),
footer: h('div', { className: 'sshR-files-settings-actions' },
h(Btn, { kind: 'outline', disabled: busy, onClick: () => setStopConfirmOpen(false) }, t('editor.stopConfirmKeep')),
h(Btn, {
kind: 'danger',
disabled: busy,
onClick: () => {
setStopConfirmOpen(false)
void stopEditing()
}
}, t('editor.stopConfirmStop'))
)
})

if (state.status === 'loading') {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.loading')))
}
if (state.status === 'failed') {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h(ErrorRow, {
message: state.error || t('files.failed'),
code: state.code || '',
onRetry: reload,
retryLabel: t('files.retry')
})
)
}
if (state.status === 'directory') {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.directory')))
}
if (state.binary) {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.binary')))
}
if (!state.text && state.bytes === 0) {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.emptyFile')))
}
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
state.truncated ? h('p', { className: 'dsh-ssh-files-note' }, t('files.truncated')) : null,
h('pre', { className: 'dsh-ssh-file-code' }, state.text || '')
)
}

function openWorkspaceFiles(workspace) {
const nativeId = String(workspace?.nativeWorkspaceId || '')
if (!nativeId) return false
try {
const ui = runtimeCtx?.get?.('uiWorkspace')
if (ui && typeof ui.openWorkspace === 'function') ui.openWorkspace(nativeId)
} catch {
}
let right = null
try { right = runtimeCtx?.get?.('sidebarRight') } catch { right = null }
if (!right || (typeof right.openTab !== 'function' && typeof right.openResource !== 'function')) {
showFilesNotice(t('files.unavailable'))
return true
}
const hostId = String(workspace.hostId || '')
const remotePath = String(workspace.remotePath || '')
if (!hostId || !remotePath) {
showFilesNotice(t('files.unavailable'))
return false
}
ensureFilesTimerDisposer()
let attempts = 0
const retry = () => {
attempts += 1
if (attempts < 12) scheduleFilesTimer(show, 120)
else showFilesNotice(t('files.unavailable'))
}
const show = () => {
if (!remoteFilesTabReady) {
retry()
return
}
try {
if (typeof right.openResource === 'function') {
right.openResource(remoteFilesAddress(hostId, remotePath), { kind: REMOTE_FILES_KIND })
} else {
right.openTab(REMOTE_FILES_KIND, { params: { hostId, path: remotePath } })
}
} catch {
retry()
}
}
scheduleFilesTimer(show, 120)
return true
}
const FILES_TAB_RETRY_MS = 250
const FILES_TAB_ATTEMPTS = 40

let filesTabsDisposed = false
let filesTabTimer = 0
let tabAttempts = 0
let filesProvideWarned = false

/**
* Registers the two real tab types, their four slot injections and the
* REMOTE_FILE_KIND close handler, then flips `remoteFilesTabReady`.
* Returns the uninstall closure (called by installFilesClient).
*/
function registerFilesTabs(ctx) {
filesTabsDisposed = false
filesTabTimer = 0
tabAttempts = 0
remoteFilesTabReady = false
const disposers = []

const clearTimer = () => {
if (!filesTabTimer) return
clearTimeout(filesTabTimer)
filesTabTimer = 0
}
const uninstall = () => {
filesTabsDisposed = true
clearTimer()
for (const dispose of disposers.splice(0).reverse()) {
try { dispose() } catch { /* already disposed */ }
}
remoteFilesTabReady = false
}
const schedule = () => {
if (filesTabsDisposed || filesTabTimer) return
tabAttempts += 1
if (tabAttempts >= FILES_TAB_ATTEMPTS) return
filesTabTimer = setTimeout(attempt, FILES_TAB_RETRY_MS)
}

const attempt = () => {
filesTabTimer = 0
if (filesTabsDisposed) return
let tabTypes = null
let slots = null
try { tabTypes = ctx.get('sidebarRightTabs') } catch { tabTypes = null }
try { slots = ctx.get('slots') } catch { slots = null }
if (!tabTypes || typeof tabTypes.register !== 'function') {
schedule()
return
}
if (!slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') {
schedule()
return
}
try {
for (const definition of [
{
id: REMOTE_FILES_ID,
kind: REMOTE_FILES_KIND,
patterns: [`${REMOTE_FILES_PREFIX}**`],
canOpen: (address) => parseRemoteAddress(address, REMOTE_FILES_PREFIX) !== null,
title: () => t('files.title')
},
{
id: REMOTE_FILE_ID,
kind: REMOTE_FILE_KIND,
patterns: [`${REMOTE_FILE_PREFIX}**`],
canOpen: (address) => parseRemoteAddress(address, REMOTE_FILE_PREFIX) !== null,
title: (address) => {
const coords = parseRemoteAddress(address, REMOTE_FILE_PREFIX)
const base = coords ? coords.path.split('/').filter(Boolean).pop() : ''
return base || t('files.previewTitle')
}
}
]) {
const dispose = tabTypes.register(definition)
if (typeof dispose === 'function') disposers.push(dispose)
}
for (const registration of [
{ name: 'sidebar.right.pane.tab', key: REMOTE_FILES_ID, component: RemoteFilesBody },
{ name: 'sidebar.right.pane.tab', key: REMOTE_FILE_ID, component: RemoteFilePreviewBody },
{ name: 'sidebar.right.pane.tab.title', key: REMOTE_FILES_ID, component: RemoteFilesTitle },
{ name: 'sidebar.right.pane.tab.title', key: REMOTE_FILE_ID, component: RemoteFileTitle }
]) {
const { name, key, component } = registration
const dispose = slots.inject(name, () => slots.register({ name, key }, component))
if (typeof dispose === 'function') disposers.push(dispose)
}
ensureFilesCloseHandler()
remoteFilesTabReady = true
} catch (error) {
console.warn('[dsh-ssh-files] files tab registration failed', error)
}
}

attempt()
return uninstall
}

/**
* Optional `sshRemoteFiles` client service, the same shape the split terminal
* package exposes for its own surface: other packages can open the files view
* or reuse the address codec without importing this bundle. A missing
* `ctx.provide` only warns once -- the tabs keep working.
*/
function provideFilesService(ctx) {
if (typeof ctx?.provide !== 'function') {
if (!filesProvideWarned) {
filesProvideWarned = true
console.warn('[dsh-ssh-files] files client service not exposed: ctx.provide is unavailable')
}
return () => {}
}
let dispose = null
try {
dispose = ctx.provide('sshRemoteFiles', {
open: openWorkspaceFiles,
parseAddress: parseRemoteAddress,
address: remoteFilesAddress
})
} catch (error) {
console.warn('[dsh-ssh-files] files client service registration failed', error)
return () => {}
}
let active = true
return () => {
if (!active) return
active = false
if (typeof dispose !== 'function') return
try { dispose() } catch { /* already disposed */ }
}
}

/** One install step, returning the closure that undoes it. */
function installFilesClient(ctx) {
runtimeCtx = ctx
const disposers = []
const track = (dispose) => {
if (typeof dispose === 'function') disposers.push(dispose)
}
try {
track(installFilesStyles())
} catch (error) {
console.warn('[dsh-ssh-files] files stylesheet install failed', error)
}
try {
track(registerFilesTabs(ctx))
} catch (error) {
console.warn('[dsh-ssh-files] files tab install failed', error)
}
try {
track(provideFilesService(ctx))
} catch (error) {
console.warn('[dsh-ssh-files] files client service install failed', error)
}
let active = true
return () => {
if (!active) return
active = false
for (const dispose of disposers.splice(0).reverse()) {
try { dispose() } catch { /* keep releasing the rest */ }
}
if (runtimeCtx === ctx) runtimeCtx = null
remoteFilesTabReady = false
}
}

function apply(ctx) {
let dispose = null
const install = () => {
if (!dispose) dispose = installFilesClient(ctx)
return dispose
}
if (typeof ctx?.effect === 'function') {
try {
ctx.effect(install, 'dsh-ssh-files.client')
} catch (error) {
console.warn('[dsh-ssh-files] files client effect registration failed', error)
}
}
if (!dispose) install()
return () => {
if (!dispose) return
const run = dispose
dispose = null
run()
}
}
exports.name = PACKAGE_NAME
exports.NS = PACKAGE_NAME
exports.inject = ['slots']
exports.apply = apply
exports.t = t
exports.open = openWorkspaceFiles
exports.remoteFilesAddress = remoteFilesAddress
exports.remoteFileAddress = remoteFileAddress
exports.parseRemoteAddress = parseRemoteAddress
return module.exports
}
})
