// 0.6.0 W7b — 键盘契约修复（真实浏览器审计 w7a-ui-audit 的 U-01 / U-04 / U-07）。
//
// 客户端是拼接成一个 factory 的文本分片，这里沿用同目录 client 测试的 vm/fixture
// 手法：把真实的 51/53 分片放进 vm，用一套小号假 React + 假 DOM 求值。
//   * useState/useRef/useEffect 被记录，测试显式 flush（等价于 React 跑 passive effect）；
//   * h 生成可遍历节点，ref 立刻绑定，node.focus() 会移动 document.activeElement；
//   * document 的 keydown 监听被捕获，测试直接朝产品真实注册的那个监听派发 Escape，
//     而不是 grep 源码里有没有 "Escape" 这个词。
//
// 覆盖：
//   U-04 详情页：进入时焦点进页面、Esc 走既有 onBack/showList、对话框/菜单打开时不返回、
//        返回列表后焦点回到原设备行（行已不存在时落到搜索框）。
//   U-07 搜索框 Esc：清空并失焦；原本为空时只失焦。
//   U-01 排序控件：渲染出来的 title/可访问名带当前值；样式不再固定 108px、留出自适应宽度。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = join(here, '..', 'lib', 'client')
const read = (name) => readFileSync(join(clientDir, name), 'utf8')

const LIST = read('51-panel-list.js')
const DETAIL = read('53-device-detail.js')
const STYLE_PANEL = read('31-styles-panel.js')

/** 与产品同一套取词（params 用 JSON 展开，断言里就能看到当前值）。 */
const t = (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key)

// ── 假控件：组件只是节点类型标记，测试按类型/属性找节点 ─────────────────────
const UI = {
  Icon: function Icon() {},
  IconBtn: function IconBtn() {},
  Btn: function Btn() {},
  Input: function Input() {},
  Select: function Select() {},
  ScrollArea: function ScrollArea() {},
  Spinner: function Spinner() {},
  EmptyState: function EmptyState() {},
  StateDot: function StateDot() {},
  Switch: function Switch() {},
  Tag: function Tag() {},
  Modal: function Modal() {},
  Field: function Field() {},
  MenuItem: function MenuItem() {},
  ErrorRow: function ErrorRow() {},
  AnchoredMenu: function AnchoredMenu() {},
  PathLabel: function PathLabel() {}
}

const HOSTS = [
  {
    id: 'host-alpha',
    name: 'Alpha',
    kind: 'ssh',
    username: 'tester',
    host: '192.0.2.10',
    port: 22,
    connState: 'connected',
    serviceState: 'running',
    runtimeVersion: '0.6.0',
    routes: []
  },
  {
    id: 'host-bravo',
    name: 'Bravo',
    kind: 'ssh',
    username: 'tester',
    host: '192.0.2.11',
    port: 22,
    connState: 'disconnected',
    serviceState: 'stopped',
    runtimeVersion: '',
    routes: []
  }
]

function snapshotOf(hosts = HOSTS) {
  return {
    status: 'ready',
    data: { hosts, workspaces: [], settings: { dshVersion: '0.6.0', onboarded: true }, generatedAt: '2026-12-08T00:00:00.000Z' },
    error: null,
    fetchedAt: 1
  }
}

/** 列表页打开时共用的 UI 状态（搜索词按用例覆盖）。 */
function uiState(extra = {}) {
  return { sort: 'attention', search: '', selectedDeviceId: '', expandedAttention: false, ...extra }
}

/**
 * panelStore 的桩：view 会被 showList() 改掉，这样 DeviceDetail 卸载清理能读到
 * 「是否真的回到了列表」；列表页的 setSearch/setSort 调用被记录。
 */
function makeStore(options = {}) {
  const calls = { setSearch: [], setSort: [], showList: 0, navigate: [] }
  const state = {
    view: options.view || 'list',
    selectedDeviceId: options.selectedDeviceId || '',
    search: '',
    sort: 'attention'
  }
  return {
    calls,
    state,
    getState: () => state,
    hasRecentNavigation: () => options.recentNavigation !== false,
    setSearch(value) {
      calls.setSearch.push(value)
      state.search = String(value ?? '')
    },
    setSort(value) {
      calls.setSort.push(value)
      state.sort = value
    },
    setExpandedAttention() {},
    navigate(options2 = {}) {
      calls.navigate.push(options2)
      state.view = options2.deviceId ? 'detail' : 'list'
    },
    showList() {
      calls.showList += 1
      state.view = 'list'
    },
    refresh: async () => {},
    warmHost: async () => {},
    openTerminal() {},
    openFiles() {},
    deleteHost: async () => {}
  }
}

function descendants(node, out = []) {
  for (const child of node.children || []) {
    if (!child || typeof child !== 'object') continue
    if (child.props) out.push(child)
    descendants(child, out)
  }
  return out
}

function findNode(tree, predicate) {
  return descendants(tree).find(predicate) || null
}

/**
 * 在同一个闭包里求值真实的 51 + 53 分片（顺序同构建），这样详情页留下的回焦目标
 * 能被列表页读到；假 DOM 只实现这段逻辑真正用到的那一小块。
 */
function createRuntime(options = {}) {
  const effects = []
  const listeners = new Map()
  const doc = {
    activeElement: options.activeElement || null,
    addEventListener(name, handler) {
      const list = listeners.get(name)
      if (list) list.push(handler)
      else listeners.set(name, [handler])
    },
    removeEventListener(name, handler) {
      const list = listeners.get(name)
      if (!list) return
      const index = list.indexOf(handler)
      if (index >= 0) list.splice(index, 1)
    },
    querySelectorAll(selector) {
      return typeof options.querySelectorAll === 'function' ? options.querySelectorAll(selector) : []
    }
  }
  const h = (type, props, ...children) => {
    const node = {
      type,
      props: props || {},
      children: children.flat(Infinity).filter((child) => child != null)
    }
    node.focus = () => {
      node.focusCalls = (node.focusCalls || 0) + 1
      doc.activeElement = node
    }
    node.blur = () => {
      node.blurCalls = (node.blurCalls || 0) + 1
      if (doc.activeElement === node) doc.activeElement = null
    }
    node.contains = (other) => node === other || descendants(node).includes(other)
    if (node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = node
    if (typeof node.props.ref === 'function') node.props.ref(node)
    return node
  }
  const store = options.store || makeStore()
  const snapshot = options.snapshot || snapshotOf()
  const shared = {
    DICT: { zh: {}, en: {} },
    t,
    h,
    document: doc,
    setTimeout,
    clearTimeout,
    api: async () => ({}),
    panelStore: store,
    usePanelSnapshot: () => snapshot,
    usePanelUiState: () => options.ui || uiState(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (initial) => ({ current: initial === undefined ? null : initial }),
    useEffect: (fn) => { effects.push(fn) },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    panelDataOf: (value) => (value && value.data) || { hosts: [], workspaces: [], settings: null },
    panelHostOf: (value, hostId) => ((value && value.data && value.data.hosts) || []).find((host) => host.id === hostId) || null,
    panelProjectsOf: () => [],
    panelSettingsOf: (value) => (value && value.data && value.data.settings) || null,
    panelExpectedVersion: () => '0.6.0',
    panelPresence: () => ({ tone: 'success', label: '已连接', online: true }),
    panelVersionState: () => ({ label: '', tone: 'idle', needsUpdate: false }),
    panelAttentionItems: () => [],
    panelSortHosts: (snap) => ((snap && snap.data && snap.data.hosts) || []).map((host) => ({
      host,
      presence: { tone: 'idle', online: false, label: '未连接' },
      service: { tone: 'idle', label: '运行中' },
      version: { tone: 'idle', label: 'v0.6.0', needsUpdate: false }
    })),
    panelMatchesQuery: () => true,
    panelErrorOf: (error) => ({ code: '', message: String((error && error.message) || ''), hint: '', retryable: true, stage: '', action: '' }),
    panelFailure: (error) => error,
    errorDetailOf: () => '',
    fmtRelative: () => '刚刚',
    targetLabelFor: (host) => `${host.username || ''}@${host.host}:${host.port || 22}`,
    copyText: async () => true,
    kindIconName: () => 'server',
    kindLabel: () => '',
    formatLogClock: () => '',
    startNativeSession: () => {},
    runtimeCtx: { get: () => null },
    PANEL_ATTENTION_LIMIT: 4,
    visibleHosts: (hosts) => (Array.isArray(hosts) ? hosts : []),
    ...UI
  }
  const exports = vm.runInNewContext(
    `(function () {\n${LIST}\n${DETAIL}\nreturn { PanelList, DeviceDetail, panelTakeDetailFocusReturn: typeof panelTakeDetailFocusReturn === 'function' ? panelTakeDetailFocusReturn : null };\n})()`,
    shared
  )
  return {
    exports,
    store,
    doc,
    listeners,
    h,
    snapshot,
    /** 跑一遍收集到的 passive effect，返回各自的 cleanup（等价于 React commit）。 */
    flush() {
      const cleanups = []
      for (const fn of effects.splice(0)) {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      }
      return cleanups
    }
  }
}

function pressEscape(runtime, overrides = {}) {
  const handlers = runtime.listeners.get('keydown') || []
  let prevented = 0
  const event = {
    key: 'Escape',
    preventDefault() { prevented += 1 },
    ...overrides
  }
  for (const handler of handlers) handler(event)
  return prevented
}

// ── U-04：进入详情、Esc 返回、焦点管理 ─────────────────────────────────────

test('U-04: 进详情把焦点放到页面首个可聚焦控件，Esc 走既有返回路径', () => {
  const store = makeStore({ view: 'detail', selectedDeviceId: 'host-alpha' })
  const runtime = createRuntime({ store, snapshot: snapshotOf() })
  const backs = []
  const tree = runtime.exports.DeviceDetail({
    hostId: 'host-alpha',
    onBack: () => { backs.push(1); store.showList() }
  })
  assert.equal(tree.props.className, 'sshR-panel-page')

  // 返回按钮在真实 DOM 里是页面第一个可聚焦元素；假的 page 容器把它交出来。
  const backButton = runtime.h('button', { className: 'sshR-btn ghost', type: 'button' })
  let queried = ''
  tree.querySelector = (selector) => { queried = selector; return backButton }
  const cleanups = runtime.flush()

  assert.match(queried, /button:not\(\[disabled\]\)/u, '必须按「首个可聚焦元素」去找落点')
  assert.equal(runtime.doc.activeElement, backButton, '进入详情后焦点不能留在 body')

  // Esc = 既有返回路径（onBack -> panelStore.showList）。
  assert.equal(runtime.listeners.get('keydown').length, 1, '详情页必须挂一个文档级 Esc 监听')
  const prevented = pressEscape(runtime)
  assert.equal(backs.length, 1)
  assert.equal(store.calls.showList, 1)
  assert.equal(prevented, 1)

  // 卸载清理不能留下监听；同时把「回到哪一行」交给列表页。
  for (const cleanup of cleanups) cleanup()
  assert.equal((runtime.listeners.get('keydown') || []).length, 0, '卸载必须移除 Esc 监听')
  const pending = runtime.exports.panelTakeDetailFocusReturn()
  assert.equal(pending && pending.hostId, 'host-alpha', '返回列表时应记下原设备行')
  assert.equal(runtime.exports.panelTakeDetailFocusReturn(), null, '回焦目标只能被消费一次')
})

test('U-04: 有对话框/菜单/弹层打开时 Esc 不返回（B.9：它们先消费 Esc）', () => {
  // 1) 详情页自己打开的行菜单（锚定弹层渲染在页面内部）。
  {
    const popover = {}
    const store = makeStore({ view: 'detail' })
    const runtime = createRuntime({
      store,
      snapshot: snapshotOf(),
      querySelectorAll: (selector) => (selector.includes('data-rem-popover') ? [popover] : [])
    })
    const tree = runtime.exports.DeviceDetail({ hostId: 'host-alpha', onBack: () => store.showList() })
    tree.contains = () => true // 弹层是页面容器里的节点
    runtime.flush()
    pressEscape(runtime)
    assert.equal(store.calls.showList, 0, '菜单打开时 Esc 只关菜单，不能同时返回列表')
  }

  // 2) 浮层对话框（不在页面容器内）也要拦住。
  {
    const dialog = { contains: () => false }
    const store = makeStore({ view: 'detail' })
    const runtime = createRuntime({
      store,
      snapshot: snapshotOf(),
      querySelectorAll: (selector) => (selector.includes('role="dialog"') ? [dialog] : [])
    })
    runtime.exports.DeviceDetail({ hostId: 'host-alpha', onBack: () => store.showList() })
    runtime.flush()
    pressEscape(runtime)
    assert.equal(store.calls.showList, 0, '对话框打开时 Esc 属于对话框')
  }

  // 3) 设置壳对话框是「宿主页」而不是弹层：它包着面板，不能把详情页的 Esc 永久禁用。
  {
    const store = makeStore({ view: 'detail' })
    let page = null
    const shellDialog = { contains: (node) => node === page }
    const runtime = createRuntime({
      store,
      snapshot: snapshotOf(),
      querySelectorAll: (selector) => (selector.includes('role="dialog"') ? [shellDialog] : [])
    })
    page = runtime.exports.DeviceDetail({ hostId: 'host-alpha', onBack: () => store.showList() })
    runtime.flush()
    pressEscape(runtime)
    assert.equal(store.calls.showList, 1, '包住面板的壳对话框不算「详情页打开的对话框」')
  }
})

test('U-04: 已被内层控件消费的 Esc 与其它按键都不触发返回', () => {
  const store = makeStore({ view: 'detail' })
  const runtime = createRuntime({ store, snapshot: snapshotOf() })
  runtime.exports.DeviceDetail({ hostId: 'host-alpha', onBack: () => store.showList() })
  runtime.flush()

  pressEscape(runtime, { defaultPrevented: true })
  assert.equal(store.calls.showList, 0, 'defaultPrevented 的 Esc 已被别的控件处理')

  const handlers = runtime.listeners.get('keydown') || []
  for (const handler of handlers) handler({ key: 'Enter', preventDefault() {} })
  assert.equal(store.calls.showList, 0)
})

test('U-04: 没有新导航时（例如设置页带着上次选中的设备挂载）不去抢焦点', () => {
  const opener = { focus() {} }
  const store = makeStore({ view: 'detail', selectedDeviceId: 'host-alpha', recentNavigation: false })
  const runtime = createRuntime({ store, snapshot: snapshotOf(), activeElement: opener })
  const tree = runtime.exports.DeviceDetail({ hostId: 'host-alpha' })
  let queried = 0
  tree.querySelector = () => { queried += 1; return null }
  runtime.flush()
  assert.equal(queried, 0, '不是用户刚导航进来时，不应查询/移动焦点')
  assert.equal(runtime.doc.activeElement, opener, '壳的焦点不能被插件抢走')
})

test('U-04: 返回列表后焦点回到原来那台设备的行', () => {
  const store = makeStore({ view: 'detail' })
  const runtime = createRuntime({ store, snapshot: snapshotOf() })

  // 1) 详情页打开并按 Esc 返回（showList 让 store 变成 view:'list'）。
  const tree = runtime.exports.DeviceDetail({ hostId: 'host-alpha', onBack: () => store.showList() })
  const backButton = runtime.h('button', {})
  tree.querySelector = () => backButton
  const cleanups = runtime.flush()
  pressEscape(runtime)
  for (const cleanup of cleanups) cleanup()
  assert.equal(store.getState().view, 'list')

  // 2) 列表重新挂载：回焦目标被消费，焦点落到 Alpha 行。
  const listTree = runtime.exports.PanelList({ snapshot: snapshotOf() })
  runtime.flush()
  const focused = runtime.doc.activeElement
  assert.ok(focused, '返回列表后焦点不能留在 body')
  assert.match(String(focused.props && focused.props['aria-label']), /Alpha/u, '焦点必须回到原设备行')

  // 3) 目标只消费一次：下一次列表挂载不再移动焦点。
  runtime.exports.PanelList({ snapshot: snapshotOf() })
  runtime.flush()
  assert.equal(runtime.doc.activeElement, focused, '回焦目标不能被第二次挂载重复消费')
})

test('U-04: 原设备行已不存在（返回前被删）时焦点落到搜索框', () => {
  const store = makeStore({ view: 'detail' })
  const runtime = createRuntime({ store, snapshot: snapshotOf() })

  const tree = runtime.exports.DeviceDetail({ hostId: 'host-alpha', onBack: () => store.showList() })
  const backButton = runtime.h('button', {})
  tree.querySelector = () => backButton
  const cleanups = runtime.flush()
  pressEscape(runtime)
  for (const cleanup of cleanups) cleanup()

  // 设备已被删掉：列表只剩空态 + 工具栏搜索框。
  const empty = snapshotOf([])
  const listTree = runtime.exports.PanelList({ snapshot: empty })
  const search = findNode(listTree, (node) => node.type === UI.Input && node.props.className === 'sshR-panel-search-input')
  assert.ok(search, '列表页必须有搜索框')
  listTree.querySelector = (selector) => (selector.includes('sshR-panel-search') ? search : null)
  runtime.flush()
  assert.equal(runtime.doc.activeElement, search, '行没了就把焦点放在搜索框，而不是 body')
})

// ── U-07：搜索框 Esc 清空并失焦 ────────────────────────────────────────────

test('U-07: 搜索框 Esc 清空并 blur；输入框原本为空时只 blur', () => {
  // 有搜索词：清空 + 失焦。
  {
    const store = makeStore({ view: 'list' })
    const runtime = createRuntime({ store, snapshot: snapshotOf(), ui: uiState({ search: 'alpha' }) })
    const tree = runtime.exports.PanelList({ snapshot: snapshotOf() })
    const input = findNode(tree, (node) => node.type === UI.Input && node.props.className === 'sshR-panel-search-input')
    assert.ok(input, '搜索框必须存在')
    const field = { blurs: 0, blur() { this.blurs += 1 } }
    let prevented = 0
    input.props.onKeyDown({ key: 'Escape', currentTarget: field, preventDefault: () => { prevented += 1 } })
    assert.deepEqual(store.calls.setSearch, [''], 'Esc 必须清空搜索')
    assert.equal(field.blurs, 1, 'Esc 必须把焦点移出搜索框')
    assert.equal(prevented, 1)
  }

  // 空搜索词：不清空（本来就没内容），但仍然失焦。
  {
    const store = makeStore({ view: 'list' })
    const runtime = createRuntime({ store, snapshot: snapshotOf(), ui: uiState() })
    const tree = runtime.exports.PanelList({ snapshot: snapshotOf() })
    const input = findNode(tree, (node) => node.type === UI.Input && node.props.className === 'sshR-panel-search-input')
    const field = { blurs: 0, blur() { this.blurs += 1 } }
    input.props.onKeyDown({ key: 'Escape', currentTarget: field, preventDefault() {} })
    assert.deepEqual(store.calls.setSearch, [], '本来为空时不需要额外写一次空搜索')
    assert.equal(field.blurs, 1, 'Esc 仍然要失焦')
  }
})

// ── U-01：排序控件当前值可见（title / 可访问名）且宽度自适应 ────────────────

test('U-01: 排序控件的 title 与可访问名带上当前排序值', () => {
  for (const [sort, optionKey] of [['attention', 'panel.sort.attention'], ['name', 'panel.sort.name']]) {
    const store = makeStore({ view: 'list' })
    const runtime = createRuntime({ store, snapshot: snapshotOf(), ui: uiState({ sort }) })
    const tree = runtime.exports.PanelList({ snapshot: snapshotOf() })
    const select = findNode(tree, (node) => node.type === UI.Select)
    assert.ok(select, '排序控件必须存在')
    const escaped = optionKey.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const current = new RegExp(escaped, 'u')
    assert.match(String(select.props.title), current, `title 必须含当前值 ${optionKey}`)
    assert.match(String(select.props.label), current, `可访问名必须含当前值 ${optionKey}`)
    assert.notEqual(select.props.title, t('panel.sortLabel'), 'title 不能只是固定的「排序方式」')
    assert.notEqual(select.props.label, t('panel.sortLabel'), '可访问名不能只是固定的「排序方式」')
  }
})

test('U-01: 排序控件不再固定 108px，宽度按内容自适应且 272px 侧栏不超半行', () => {
  function ruleBody(source, selector) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const match = new RegExp(`^${escaped}\\{([^}]*)\\}`, 'mu').exec(source)
    assert.ok(match, `缺少 ${selector} 规则`)
    return match[1]
  }
  const sortRule = ruleBody(STYLE_PANEL, '.sshR-panel-sort')
  assert.doesNotMatch(sortRule, /(?:^|;)width:108px(?:;|$)/u, '固定 108px 会把「需要处理优先」截断')
  assert.match(sortRule, /width:max-content/u, '控件宽度必须由内容决定')
  assert.match(sortRule, /max-width:min\([^)]*50%/u, '窄侧栏下最多占工具栏一半，搜索框不能被挤到横向溢出')
})

// ── 回归闸门：不要为了 Esc 重新引入导航总线 ────────────────────────────────

test('U-04: 详情页/列表页没有重新引入 panelNav 订阅总线', () => {
  for (const [name, source] of [['53-device-detail.js', DETAIL], ['51-panel-list.js', LIST]]) {
    assert.doesNotMatch(source, /subscribePanelNav|emitPanelNav|panelNavListeners/u, `${name} 不得使用已删除的导航总线`)
  }
})
