// 0.6.0 Wave-2 设计系统优化回归测试（w2-design）。
//
// 覆盖四类改动，全部读仓库源码、在 vm 里跑被测函数的真实实现，不依赖浏览器：
//   1. 可访问性：Field 标签↔输入框程序化关联、AnchoredMenu/设备菜单角色与键盘、
//      copyText 失败可见提示、ModalFallback 焦点陷阱、HostPicker/Segmented* 状态播报。
//   2. 错误可恢复：62 RemoteBrowser 保留真实错误消息/错误码并原地重试。
//   3. i18n：fmtUptime/fmtBytes 跟随界面语言与统一单位。
//   4. 死代码清理：F-05/F-06/F-07/F-10 的删除与「不能回潮」的静态闸门。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { KNOWN_DEAD_CLASSES } from '../scripts/classes.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const PART_35 = read('lib/client/35-ui-primitives.js')
const PART_62 = read('lib/client/62-remote-browser.js')
const PART_64 = read('lib/client/64-create-dialog.js')
const STYLE_30 = read('lib/client/30-styles.js')
const STYLE_BASE = read('lib/client/31-styles-base.js')
const STYLE_PANEL = read('lib/client/31-styles-panel.js')
const STYLE_PORTS = read('lib/client/34-styles-ports.js')
const STYLE_FILES = read('lib/client/38-styles-files.js')
const STYLE_TRANSFERS = read('lib/client/39-styles-transfers.js')

/** 从 `marker` 开始做花括号配平，取出一个顶层函数/对象的完整源码。
 *  `braceAfter` 用于参数里自带 `{` 的函数（AnchoredMenu 的解构参数）。 */
function braceBlock(source, marker, braceAfter = '{') {
  const start = source.indexOf(marker)
  assert.ok(start >= 0, `源码里找不到：${marker.trim()}`)
  const found = source.indexOf(braceAfter, start)
  assert.ok(found >= 0, `源码里找不到左花括号：${marker.trim()}`)
  const open = braceAfter === '{' ? found : source.indexOf('{', found)
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  assert.fail(`花括号不配平：${marker.trim()}`)
}

/** 把若干源码块拼成 IIFE，在沙箱里求值并返回指定名字。 */
function runSource(code, names, sandbox = {}) {
  const expression = `(function(){\n${code}\nreturn { ${names.join(', ')} };\n})()`
  return vm.runInNewContext(expression, { DshUI: null, ...sandbox })
}

function functionBlock(source, marker) {
  return braceBlock(source, marker)
}

// ── 假 DOM / 假 hooks ───────────────────────────────────────────────────
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

function descendants(node) {
  const out = []
  for (const child of node.children || []) {
    if (!child || typeof child !== 'object') continue
    if (child.props) {
      out.push(child)
      out.push(...descendants(child))
    }
  }
  return out
}

function matchesSelector(node, selector) {
  return selector.split(',').some((raw) => {
    const part = raw.trim()
    if (part === '[data-autofocus="true"]') return Boolean(node.props && node.props['data-autofocus'] === 'true')
    if (part === '[tabindex]') return Boolean(node.props && node.props.tabIndex !== undefined)
    if (part === '[tabindex]:not([tabindex="-1"])') return Boolean(node.props && node.props.tabIndex !== undefined && String(node.props.tabIndex) !== '-1')
    if (part === '[href]') return Boolean(node.props && node.props.href)
    if (part === 'a[href]') return node.type === 'a' && Boolean(node.props && node.props.href)
    if (part === 'button') return node.type === 'button'
    if (part === 'button:not([disabled])') return node.type === 'button' && !(node.props && node.props.disabled)
    if (part === 'input:not([disabled])') return node.type === 'input' && !(node.props && node.props.disabled)
    if (part === 'select:not([disabled])') return node.type === 'select' && !(node.props && node.props.disabled)
    if (part === 'textarea:not([disabled])') return node.type === 'textarea' && !(node.props && node.props.disabled)
    return false
  })
}

/**
 * 渲染用的沙箱：h 产出可遍历节点，ref 立即绑定，useEffect 先收集再 flush，
 * 这样 ModalFallback 这类"渲染后跑副作用"的组件能按真实顺序被测到。
 */
function createRenderRuntime() {
  const effects = []
  const doc = {
    activeElement: null,
    createElement() {
      return {
        value: '',
        style: {},
        attrs: {},
        setAttribute(name, value) { this.attrs[name] = String(value) },
        select() {},
        parentNode: null
      }
    },
    body: {
      children: [],
      appendChild(node) { this.children.push(node); node.parentNode = this },
      removeChild(node) {
        this.children = this.children.filter((child) => child !== node)
        node.parentNode = null
      }
    }
  }
  const listeners = new Map()
  const win = {
    addEventListener(name, handler) { listeners.set(name, handler) },
    removeEventListener(name) { listeners.delete(name) },
    setTimeout(handler, ms) { this.timers.push({ handler, ms }); return this.timers.length },
    clearTimeout() {},
    timers: []
  }
  const h = (type, props, ...children) => {
    const node = { type, props: props || {}, children: children.flat(Infinity).filter((child) => child != null) }
    if (node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = node
    return node
  }
  for (const node of [h('div', {})]) void node
  const runtime = {
    effects,
    document: doc,
    window: win,
    listeners,
    h,
    flush() {
      const cleanups = []
      for (const effect of effects.splice(0)) cleanups.push(effect.fn())
      return cleanups
    },
    context(extra = {}) {
      return {
        DshUI: null,
        document: doc,
        window: win,
        h,
        useRef: (initial) => ({ current: initial === undefined ? null : initial }),
        useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
        useEffect: (fn) => { effects.push({ fn }) },
        useMemo: (fn) => fn(),
        useCallback: (fn) => fn(),
        joinClasses: (list) => list.filter(Boolean).join(' '),
        t: (key) => key,
        Icon: function IconStub() { return null },
        ...extra
      }
    }
  }
  return runtime
}

/** 把 h 生成的节点补上 DOM 查询/聚焦能力（ModalFallback、Segmented* 需要）。 */
function domify(runtime) {
  const { document, h } = runtime
  const decorate = (node) => {
    node.querySelector = (selector) => node.querySelectorAll(selector)[0] || null
    node.querySelectorAll = (selector) => descendants(node).filter((child) => matchesSelector(child, selector))
    node.contains = (other) => node === other || descendants(node).includes(other)
    node.focus = () => { document.activeElement = node }
    for (const child of node.children || []) if (child && child.props) decorate(child)
    return node
  }
  return (type, props, ...children) => decorate(h(type, props, ...children))
}

// ── UI-A11Y-01：Field 的标签与输入框程序化关联 ──────────────────────────
test('UI-A11Y-01 Field 把 label 的 htmlFor 指向第一个输入框，并接上 hint/aria-invalid', () => {
  const { Field } = runSource(functionBlock(PART_35, '    function Field(props) {'), ['Field'], {
    h: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useRef: (initial) => ({ current: initial }),
    joinClasses: (list) => list.filter(Boolean).join(' ')
  })

  const tree = Field({
    label: '名称',
    hint: '1-64 个字符',
    invalid: true,
    children: [{ type: 'input', props: {}, children: [] }]
  })
  const [label, control, hint] = tree.children
  assert.equal(label.type, 'label', 'Field 必须渲染真实 label 元素（读屏才能读出字段名）')
  assert.equal(label.props.htmlFor, control.props.id, 'label.htmlFor 必须等于输入框 id')
  assert.ok(control.props.id, '输入框必须拿到 id')
  assert.equal(control.props['aria-describedby'], hint.props.id, '输入框必须用 aria-describedby 指向提示文本')
  assert.equal(control.props['aria-invalid'], 'true', 'invalid 必须同步成 aria-invalid')
  assert.equal(hint.type, 'p')
  assert.match(hint.props.className, /sshR-hint/u)

  // 调用点自带 id 时以它为准（52/45/84 等表单已经写死 id，不能改它们的 DOM）。
  const kept = Field({ label: '路径', children: { type: 'input', props: { id: 'rem-custom-path' }, children: [] } })
  assert.equal(kept.children[0].props.htmlFor, 'rem-custom-path', '已有 id 必须优先，不能另生成一个')
  assert.equal(kept.children[1].props.id, 'rem-custom-path')

  // htmlFor 显式优先，供调用点跨组件写 label。
  const explicit = Field({ label: '端口', htmlFor: 'rem-port', children: { type: 'input', props: {}, children: [] } })
  assert.equal(explicit.children[0].props.htmlFor, 'rem-port')
  assert.equal(explicit.children[1].props.id, 'rem-port')

  // 非原生控件（组件）没有 labelable 语义，用 aria-labelledby 关联。
  const custom = Field({ label: '主机', children: { type: function HostPicker() {}, props: {}, children: [] } })
  assert.equal(custom.children[1].props['aria-labelledby'], custom.children[0].props.id)
})

test('UI-A11Y-01 64 的设备/目录自建标签都有关联目标，字段标签仍是测试钉住的 sshR-fieldLabel', () => {
  assert.match(PART_64, /id: 'rem-project-device-label'/u, '设备标签需要稳定的 id')
  assert.match(PART_64, /'aria-labelledby': 'rem-project-device-label'/u, '触发按钮必须用标签 id 命名')
  assert.match(PART_64, /'aria-haspopup': 'listbox'/u)
  assert.match(PART_64, /'aria-controls': 'rem-project-device-menu'/u)
  assert.match(PART_64, /'aria-selected': isLocal \? 'true' : 'false'/u)
  assert.match(PART_64, /'aria-selected': deviceId === row\.id \? 'true' : 'false'/u)
  assert.match(PART_64, /id: 'rem-project-folders-label'/u)
  assert.match(PART_64, /role: 'group',\n\s+'aria-labelledby': 'rem-project-folders-label'/u)
  // 0.6.0-ui-unification 钉住的字面量不能被改成变量。
  assert.ok((PART_64.match(/className: 'sshR-fieldLabel'/gu) || []).length >= 3, '既有 sshR-fieldLabel 字面量必须保留')
})

// ── UI-A11Y-09：AnchoredMenu 键盘契约 ───────────────────────────────────
test('UI-A11Y-09 AnchoredMenu 的索引游走：方向键环绕、Home/End 归位', () => {
  const { anchoredMenuNextIndex } = runSource(
    functionBlock(PART_62, '    function anchoredMenuNextIndex(length, current, key) {'),
    ['anchoredMenuNextIndex']
  )
  assert.equal(anchoredMenuNextIndex(0, -1, 'ArrowDown'), -1, '空菜单不处理方向键')
  assert.equal(anchoredMenuNextIndex(3, -1, 'ArrowDown'), 0, '没有聚焦项时 Down 落到第一项')
  assert.equal(anchoredMenuNextIndex(3, -1, 'ArrowUp'), 2, '没有聚焦项时 Up 落到最后一项')
  assert.equal(anchoredMenuNextIndex(3, 2, 'ArrowDown'), 0, 'Down 在末项环绕到第一项')
  assert.equal(anchoredMenuNextIndex(3, 0, 'ArrowUp'), 2, 'Up 在首项环绕到末项')
  assert.equal(anchoredMenuNextIndex(3, 1, 'Home'), 0)
  assert.equal(anchoredMenuNextIndex(3, 1, 'End'), 2)
  assert.equal(anchoredMenuNextIndex(3, 1, 'Enter'), -1, '其他键交回浏览器默认行为')
})

test('UI-A11Y-09 AnchoredMenu 有容器角色/可访问名，Escape/Tab 关闭并把焦点还给触发按钮', () => {
  const code = braceBlock(PART_62, '    function AnchoredMenu(', ') {')
  assert.match(code, /role = 'menu'/u, '默认角色必须是 menu（51/53 的行菜单子项是 menuitem）')
  assert.match(code, /role,\n\s+'aria-label': ariaLabel \|\| undefined/u, '容器必须能带可访问名')
  assert.match(code, /'aria-labelledby': ariaLabelledby \|\| undefined/u, 'listbox 用 labelledby 指向字段标签')
  assert.match(code, /menuId/u, '容器需要可被 aria-controls 指向的 id')
  assert.match(code, /ANCHORED_MENU_ITEMS/u, '焦点必须落在真正的菜单项上')
  assert.match(code, /event\.key === 'Escape' \|\| event\.key === 'Tab'/u, 'Escape/Tab 都要关闭菜单')
  assert.match(code, /focusAnchor\(\)/u, '关闭后焦点回到触发按钮')
  assert.match(code, /document\.addEventListener\('keydown', onKey\)/u)
  assert.match(code, /removeEventListener\('keydown', onKey\)/u, '监听器必须清理（AGENTS §11）')
  // 子项角色已存在：listbox 的 option、菜单的 menuitem 都在其它 part 里声明。
  assert.match(PART_64, /role: 'listbox'/u)
  assert.match(PART_64, /role: 'option'/u)
})

// ── UI-A11Y-10：复制失败不再静默 ────────────────────────────────────────
function copySandbox() {
  const runtime = createRenderRuntime()
  // 两条剪贴板车道都失败：navigator.clipboard 不存在、execCommand 返回 false。
  runtime.document.execCommand = () => false
  const timers = []
  const sandbox = {
    document: runtime.document,
    window: {
      setTimeout(handler, ms) { timers.push({ handler, ms }); return timers.length },
      clearTimeout() {}
    },
    navigator: {},
    DshUI: null,
    t: (key) => (key === 'common.copyFailed' ? '复制失败，请手动选中文本复制' : key)
  }
  const notice = functionBlock(PART_35, '    function copyFailureNotice() {')
  const start = PART_35.indexOf('    let copyFailureEl = null')
  const end = PART_35.indexOf(notice) + notice.length
  const code = `${PART_35.slice(start, end)}\n${braceBlock(PART_35, '    async function copyText(', ') {')}`
  return { runtime, timers, sandbox, code }
}

test('UI-A11Y-10 复制失败时插入一个 alert live region，并复用同一元素', async () => {
  const { runtime, sandbox, code } = copySandbox()
  const { copyText } = runSource(code, ['copyText'], sandbox)
  assert.equal(await copyText('ssh-ed25519 AAAA'), false, '所有剪贴板车道都失败时必须返回 false')
  assert.equal(runtime.document.body.children.length, 1, '第一次失败要插入提示元素')
  const notice = runtime.document.body.children[0]
  assert.equal(notice.className, 'sshR-copy-fail')
  assert.equal(notice.attrs.role, 'alert', '失败提示必须能被读屏立即播报')
  assert.equal(notice.attrs['aria-live'], 'assertive')
  assert.equal(notice.textContent, '复制失败，请手动选中文本复制', '必须给出下一步动作')
  assert.equal(await copyText('again'), false)
  assert.equal(runtime.document.body.children.length, 1, '第二次失败必须复用同一元素，不能堆叠')
})

test('UI-A11Y-10 提示元素 4 秒后自行移除，下次失败重新创建', async () => {
  const { runtime, timers, sandbox, code } = copySandbox()
  const { copyText } = runSource(code, ['copyText'], sandbox)
  await copyText('x')
  assert.equal(timers.length, 1)
  assert.equal(timers[0].ms, 4000, '提示不能一直挂在界面上')
  timers[0].handler()
  assert.equal(runtime.document.body.children.length, 0, '计时器到点必须移除提示')
  await copyText('y')
  assert.equal(runtime.document.body.children.length, 1, '移除后再次失败要重新插入')
})

test('UI-A11Y-10 copyText(..., { silent: true }) 不再弹统一提示，供已有本地提示的调用点使用', async () => {
  const { runtime, sandbox, code } = copySandbox()
  const { copyText } = runSource(code, ['copyText'], sandbox)
  assert.equal(await copyText('ssh-ed25519 AAAA', { silent: true }), false, '静默模式仍要返回失败，调用点才能自己提示')
  assert.equal(runtime.document.body.children.length, 0, '自带提示的调用点不能触发第二次播报')
  assert.equal(await copyText('x'), false)
  assert.equal(runtime.document.body.children.length, 1, '不传 silent 时仍走统一提示')
})

// ── UI-A11Y-12：fallback 车道缺口 ───────────────────────────────────────
test('UI-A11Y-12 ModalFallback 焦点进弹层、Tab 环绕、Escape 关闭、关闭后焦点归还', () => {
  const runtime = createRenderRuntime()
  const h = domify(runtime)
  const opener = { focus() { runtime.document.activeElement = opener } }
  runtime.document.activeElement = opener
  let closed = 0
  const sandbox = runtime.context({ h, onClose: () => { closed += 1 } })
  const { ModalFallback } = runSource(functionBlock(PART_35, '    function ModalFallback(props) {'), ['ModalFallback'], sandbox)

  const tree = ModalFallback({
    open: true,
    title: '选择目录',
    onClose: sandbox.onClose,
    children: h('button', { id: 'inner-confirm' })
  })
  assert.equal(tree.props.className, 'rem-ui rem-overlay')

  // 副作用 1：打开时把焦点移进弹层（优先 data-autofocus，否则第一个可聚焦元素）。
  const cleanups = runtime.flush()
  const card = tree.children[0]
  const inner = card.querySelector('#inner-confirm') || descendants(card).find((node) => node.props.id === 'inner-confirm')
  assert.ok(runtime.document.activeElement && runtime.document.activeElement !== opener, '打开后焦点必须进弹层')
  assert.equal(runtime.document.activeElement.type, 'button')

  // 副作用 2：Tab 在弹层内环绕。
  const onKey = runtime.listeners.get('keydown')
  assert.equal(typeof onKey, 'function', 'fallback 弹层必须接管键盘')
  const focusables = card.querySelectorAll(FOCUSABLE)
  assert.ok(focusables.length >= 2, '测试树需要至少两个可聚焦元素')
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  let prevented = false
  runtime.document.activeElement = last
  onKey({ key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true } })
  assert.equal(runtime.document.activeElement, first, 'Tab 在末项必须回到首项')
  assert.equal(prevented, true)
  runtime.document.activeElement = first
  onKey({ key: 'Tab', shiftKey: true })
  assert.equal(runtime.document.activeElement, last, 'Shift+Tab 在首项必须回到末项')

  // Escape 关闭。
  let escaped = false
  onKey({ key: 'Escape', preventDefault: () => { escaped = true } })
  assert.equal(closed, 1, 'Escape 必须关闭弹层')
  assert.equal(escaped, true)

  // 卸载清理：Escape 监听移除、焦点回到打开它的按钮。
  for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
  assert.equal(runtime.listeners.has('keydown'), false, '卸载必须移除 keydown 监听')
  assert.equal(runtime.document.activeElement, opener, '关闭后焦点必须回到触发按钮')

  assert.equal(ModalFallback({ open: false, title: 'x' }), null, 'open=false 不渲染弹层')
  void inner
})

test('UI-A11Y-12 HostPicker 用 aria-pressed 播报选中项，容器带分组名', () => {
  const { HostPicker } = runSource(functionBlock(PART_35, '    function HostPicker(props) {'), ['HostPicker'], {
    h: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    joinClasses: (list) => list.filter(Boolean).join(' '),
    hostAuthLabel: () => '密钥'
  })
  const tree = HostPicker({
    label: '选择设备',
    value: 'h2',
    hosts: [{ id: 'h1', name: '开发机' }, { id: 'h2', name: '测试机' }],
    onChange: () => {}
  })
  assert.equal(tree.props.role, 'group')
  assert.equal(tree.props['aria-label'], '选择设备')
  const buttons = tree.children
  assert.equal(buttons.length, 2)
  assert.equal(buttons[0].props['aria-pressed'], 'false')
  assert.equal(buttons[1].props['aria-pressed'], 'true', '选中的设备必须被读屏播报')
})

test('UI-A11Y-12 SegmentedTabs/SegmentedControl fallback 是 tablist：roving tabIndex + 方向键', () => {
  const runtime = createRenderRuntime()
  const h = domify(runtime)
  let changed = null
  const sandbox = runtime.context({ h, onChange: (value) => { changed = value } })
  const { SegmentedTabs, SegmentedControl } = runSource(
    `let segmentedUid = 0\n${functionBlock(PART_35, '    function SegmentedTabs(props) {')}\n${functionBlock(PART_35, '    function SegmentedControl(props) {')}`,
    ['SegmentedTabs', 'SegmentedControl'],
    sandbox
  )

  const tabs = SegmentedTabs({
    label: '视图',
    value: 'b',
    items: [
      { value: 'a', label: 'A', panelId: 'panel-a' },
      { value: 'b', label: 'B', panelId: 'panel-b' }
    ],
    onChange: sandbox.onChange
  })
  assert.equal(tabs.props.role, 'tablist')
  assert.equal(tabs.props['aria-label'], '视图')
  assert.equal(tabs.children[0].props.tabIndex, -1, '未选中的 tab 不能进 Tab 序列')
  assert.equal(tabs.children[1].props.tabIndex, 0, '只有选中的 tab 是 Tab 停靠点')
  assert.equal(tabs.children[1].props['aria-selected'], 'true')
  assert.equal(tabs.children[0].props['aria-controls'], 'panel-a')

  let prevented = false
  runtime.document.activeElement = tabs.children[1]
  tabs.props.onKeyDown({ key: 'ArrowRight', preventDefault: () => { prevented = true } })
  assert.equal(prevented, true, '方向键必须阻止默认滚动')
  assert.equal(runtime.document.activeElement, tabs.children[0], 'ArrowRight 从末项环绕到首项')
  assert.equal(changed, 'a', '方向键移动焦点时同步切换选中项')
  runtime.document.activeElement = tabs.children[0]
  tabs.props.onKeyDown({ key: 'End', preventDefault: () => {} })
  assert.equal(runtime.document.activeElement, tabs.children[1])
  runtime.document.activeElement = tabs.children[1]
  tabs.props.onKeyDown({ key: 'ArrowLeft', preventDefault: () => {} })
  assert.equal(runtime.document.activeElement, tabs.children[0])

  const control = SegmentedControl({
    label: '类型',
    value: 'one',
    options: [{ value: 'one', label: '1' }, { value: 'two', label: '2' }],
    onChange: sandbox.onChange
  })
  assert.equal(control.props.role, 'tablist')
  assert.equal(control.children[0].props.tabIndex, 0)
  assert.equal(control.children[1].props.tabIndex, -1)
  assert.equal(control.children[0].props['aria-selected'], 'true')
  runtime.document.activeElement = control.children[0]
  control.props.onKeyDown({ key: 'ArrowRight', preventDefault: () => {} })
  assert.equal(runtime.document.activeElement, control.children[1])
  assert.equal(changed, 'two')
})

// ── UI-A11Y-04：远程目录浏览器保留真实错误并原地重试 ────────────────────
test('UI-A11Y-04 62 RemoteBrowser 保存真实错误对象、显示错误码/提示，并提供原地重试', () => {
  assert.match(PART_62, /const \[error, setError\] = useState\(null\)/u, '错误状态必须是对象，不能提前压成一句通用文案')
  assert.match(PART_62, /setError\(err && typeof err === 'object' \? err : \{ message: errorMessage\(err\) \}\)/u)
  assert.match(PART_62, /function remoteBrowserErrorHint\(error\)/u)
  assert.match(PART_62, /errorMessage\(error\)/u, '错误行优先展示 Host 的真实 message')
  assert.match(PART_62, /remoteBrowserErrorHint\(error\) \|\| undefined/u)
  assert.match(PART_62, /code: error && error\.code \? String\(error\.code\) : undefined/u, '错误码要显示出来')
  assert.match(PART_62, /onRetry: retry/u, '必须有重试动作')
  assert.match(PART_62, /void load\(draft \|\| value \|\| '~'\)/u, '重试沿用当前路径，不逼用户重开对话框')
  assert.match(PART_62, /role: 'status', 'aria-busy': 'true'/u, '加载态必须可被读屏播报')
  assert.match(PART_62, /className: 'rem-browser-error'/u, '错误行仍保留既有类名，视觉不漂移')
  assert.doesNotMatch(PART_62, /t\('z\.folder\.errorUnavailable'\)/u, '不能再把真实错误吞成一句通用提示')
})

test('UI-A11Y-04 错误提示跟随界面语言，英文用 hintEn，中文用 hint', () => {
  const code = functionBlock(PART_62, '    function remoteBrowserErrorHint(error) {')
  const error = { message: 'permission denied', code: 'file/permission-denied', hint: '请检查目录权限', hintEn: 'Check the directory permissions', detail: '/root' }
  const zh = runSource(code, ['remoteBrowserErrorHint'], {
    isEnglishUi: () => false,
    errorDetailOf: (value) => value.detail || ''
  })
  assert.equal(zh.remoteBrowserErrorHint(error), '请检查目录权限 · /root')
  const en = runSource(code, ['remoteBrowserErrorHint'], {
    isEnglishUi: () => true,
    errorDetailOf: (value) => value.detail || ''
  })
  assert.equal(en.remoteBrowserErrorHint(error), 'Check the directory permissions · /root')
  assert.equal(en.remoteBrowserErrorHint({ message: 'x' }), '', '没有 hint/detail 时不编造文案')
})

// ── i18n-06：单位格式跟随界面语言 ───────────────────────────────────────
function formatterRuntime(english) {
  const templates = english
    ? {
        'common.uptimeDays': '{count}d',
        'common.uptimeHours': '{count}h',
        'common.uptimeMinutes': '{count}m',
        'common.uptimeSeconds': '{count}s'
      }
    : {
        'common.uptimeDays': '{count}天',
        'common.uptimeHours': '{count}小时',
        'common.uptimeMinutes': '{count}分',
        'common.uptimeSeconds': '{count}秒'
      }
  return {
    DshUI: null,
    isEnglishUi: () => english,
    t: (key, variables) => {
      const template = templates[key]
      return variables ? String(template).replace('{count}', String(variables.count)) : key
    }
  }
}

test('i18n-06 fmtUptime 中文输出「2天3小时」、英文输出「2d 3h」，不再中英混排', () => {
  const code = functionBlock(PART_35, '    function fmtUptime(seconds) {')
  const zh = runSource(code, ['fmtUptime'], formatterRuntime(false)).fmtUptime
  const en = runSource(code, ['fmtUptime'], formatterRuntime(true)).fmtUptime
  assert.equal(zh(2 * 86400 + 3 * 3600), '2天3小时')
  assert.equal(en(2 * 86400 + 3 * 3600), '2d 3h')
  assert.equal(zh(90), '1分30秒')
  assert.equal(en(90), '1m 30s')
  assert.equal(zh(45), '45秒')
  assert.equal(en(45), '45s')
  assert.equal(zh(Number.NaN), '—')
  assert.equal(zh(-1), '—')
})

test('i18n-06 fmtBytes 用 1024 进制且单位统一为 KiB/MiB/GiB（不再混用 KB）', () => {
  const { fmtBytes } = runSource(functionBlock(PART_35, '    function fmtBytes(bytes) {'), ['fmtBytes'], { DshUI: null })
  assert.equal(fmtBytes(1.5 * 1024 * 1024), '1.5 MiB')
  assert.equal(fmtBytes(1024), '1.0 KiB')
  assert.equal(fmtBytes(1024 * 1024 * 1024), '1.0 GiB')
  assert.equal(fmtBytes(512), '512 B')
  assert.equal(fmtBytes(0), '—')
  assert.doesNotMatch(PART_35, /units = \['B', 'KB'/u, 'KiB 才是 1024 进制的诚实单位')
})

// ── F-05 / F-06 / F-07：死代码清理不能回潮 ─────────────────────────────
test('F-06 六个从未应用的样式类已删除，rem-pill 只由减少动效规则保留', () => {
  const sheets = [STYLE_30, STYLE_BASE, STYLE_PANEL, STYLE_PORTS, STYLE_FILES, STYLE_TRANSFERS].join('\n')
  // 精确到选择器边界：`.rem-search` 不能误伤仍然使用的 `.rem-search-wrap`。
  for (const selector of ['\\.sshR-err\\{', '\\.rem-badge-warning[\\s,{]', '\\.rem-search[\\s,{:]', '\\.rem-conn-indicator[\\s,{]', '\\.sshR-panel-project-empty[\\s,{]']) {
    assert.equal(new RegExp(selector, 'u').test(sheets), false, `${selector} 是 F-06 删除的死选择器，不能加回来`)
  }
  assert.equal(/\.rem-pill\{/u.test(sheets), false, '.rem-pill 的规则本体已删')
  const reducedMotion = sheets.split('\n').filter((line) => line.includes('@media (prefers-reduced-motion'))
  assert.ok(reducedMotion.length > 0, '减少动效规则必须还在')
  assert.match(STYLE_BASE, /\.rem-pill,\.rem-pill \*,\s*\.rem-spin\{animation:none!important;transition:none!important\}/u, '减少动效仍要兜住 .rem-pill/.rem-spin')
  assert.match(sheets, /\.sshR-copy-fail\{/u, 'UI-A11Y-10 的提示样式必须存在')
  // 类名门禁的唯一欠账保持 = ['rem-pill']（0.5.0-ux-styles UX.2 要求 knownDebt 非空）。
  assert.deepEqual(Object.keys(KNOWN_DEAD_CLASSES['lib/client']), ['rem-pill'])
})

test('F-05/F-07 35/62 的死声明已删除：ConnectionIndicator、5 个死图标、未用 FolderIcon', () => {
  assert.equal(PART_35.includes('ConnectionIndicator'), false)
  assert.equal(PART_35.includes('rem-conn-indicator'), false)
  assert.equal(PART_62.includes('rem-conn-indicator'), false)
  const icons = braceBlock(PART_62, '    const ICONS = {')
  for (const name of ['externalLink', 'cloudOff', 'cloudAlert', 'cloudX', 'scrollText']) {
    assert.equal(icons.includes(`${name}:`), false, `${name} 从未被引用，F-07 已删除`)
  }
  assert.equal(PART_62.includes('function FolderIcon('), false, 'FolderIcon 未被引用')
  // Icon/Spinner 双份是 A.5 的 fallback 设计，不能"顺手"删掉桥接。
  assert.match(PART_62, /function Icon\(\{ name, size = 14, className \}\)/u)
  assert.match(PART_62, /function Spinner\(\{ className = 'rem-spin' \}\)/u)
})

test('F-10 样式分片里没有新的一模一样重复声明（仅保留 @media/@container 成对规则）', () => {
  const files = [STYLE_30, STYLE_BASE, STYLE_PANEL, STYLE_PORTS, STYLE_FILES, STYLE_TRANSFERS]
  const RULE = /^([^{}@]+?)\{([^{}]*)\}$/u
  const seen = new Map()
  const duplicates = []
  for (const text of files) {
    let context = 'top'
    const lines = text.split('\n')
    lines.forEach((line) => {
      const trimmed = line.trim()
      if (trimmed.startsWith('@media')) { context = 'media'; return }
      if (trimmed.startsWith('@container')) { context = 'container'; return }
      if (trimmed === '}') { context = 'top'; return }
      const match = RULE.exec(trimmed)
      if (!match) return
      const selector = match[1].trim().replace(/\s+/gu, ' ')
      const body = match[2].trim()
      const key = `${selector}\u0000${body}`
      const entry = { context, selector }
      if (seen.has(key)) duplicates.push({ selector, first: seen.get(key), second: entry })
      else seen.set(key, entry)
    })
  }
  const unexpected = duplicates.filter(({ first, second }) => !(
    first.context === 'media' && second.context === 'container'
  ))
  assert.deepEqual(unexpected, [], '出现新的逐字重复声明：要么删掉，要么登记成可解释的一对')
  // F-10 审计点名的两条：媒体查询与容器查询能力不同，必须成对保留（合并会丢一种布局）。
  for (const selector of ['.sshR-ports-desc', '.sshR-transfer-row']) {
    assert.ok(duplicates.some((entry) => entry.selector === selector), `${selector} 的 @media/@container 成对规则必须保留`)
  }
  assert.equal(duplicates.length, 7, '已知成对规则共 7 条；新增重复要先过这条断言')
})
