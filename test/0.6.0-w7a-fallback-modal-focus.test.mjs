// 0.6.0 Wave 7b (w7a UI audit U-02 + U-03) — fallback lane regressions.
//
// F-01 fixed the primitives predicate, so a real DSH shell now renders the host
// atoms. The hand-built fallback lane still has to be correct: a missing /
// incomplete primitives module, an older shell or a split package all land on
// it. Two P2 defects from `analysis/optimize/reports/w7a-ui-audit.md` are pinned
// here, plus protection for the behaviour that must not move:
//
//   U-03 `ModalFallback` (35-ui-primitives.js) applied focus late: React focuses
//        a child `autoFocus` during commit, then the effect recorded that field
//        as "the opener" and re-focused the dialog's close button. Closing handed
//        focus back to a node that unmounted with the dialog, so the browser
//        dropped it to <body>. Expected: honour the autoFocus/marker target, and
//        restore the real opener (the trigger button) on close.
//   U-02 the fallback `Select` listbox is `position:absolute` inside a 108px
//        trigger while `.sshR-menu` keeps a 168px min-width: at the viewport's
//        right edge its measured box ends 57px outside the window. Expected: the
//        measured popup gets clamped back inside the viewport (and flips above
//        the trigger when the bottom edge would overflow).
//
// Technique (same as `0.6.0-design-opt` / `0.6.0-w7a-primitives-shape`): the
// parts are text fragments, so the real function bodies are brace-extracted and
// evaluated in `node:vm` against a tiny fake DOM + fake hook runtime. No React,
// no browser, no build step: `node --test test/0.6.0-w7a-fallback-modal-focus.test.mjs`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const PART_35 = read('lib/client/35-ui-primitives.js')

// ── source extraction: the parts are fragments, not importable modules ─────

/** Brace-match the block that starts at `marker` and return its full text. */
function braceBlock(source, marker, braceAfter = '{') {
  const start = source.indexOf(marker)
  assert.ok(start >= 0, `source is missing: ${marker.trim()}`)
  const found = source.indexOf(braceAfter, start)
  assert.ok(found >= 0, `source has no opening brace for: ${marker.trim()}`)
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
  assert.fail(`unbalanced braces: ${marker.trim()}`)
}

/** Evaluate source blocks as an IIFE and return the requested bindings. */
function runSource(code, names, sandbox = {}) {
  const expression = `(function(){\n${code}\nreturn { ${names.join(', ')} };\n})()`
  return vm.runInNewContext(expression, { DshUI: null, ...sandbox })
}

// ── fake DOM (only what the two fallback widgets touch) ────────────────────

const FOCUSABLE_IN_CARD = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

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

/**
 * Minimal selector matcher for the selectors the widgets query. `[autofocus]`
 * is deliberately an explicit DOM attribute only: React's `autoFocus` prop is
 * polyfilled in the commit phase and does not paint an attribute, which is
 * exactly why the fix cannot rely on that selector alone.
 */
function matchesSelector(node, selector) {
  return selector.split(',').some((raw) => matchesSelectorPart(node, raw.trim()))
}

function matchesSelectorPart(node, part) {
  const props = node.props || {}
  switch (part) {
    case 'a[href]': return node.type === 'a' && Boolean(props.href)
    case '[href]': return Boolean(props.href)
    case '[tabindex]': return props.tabIndex !== undefined
    case '[tabindex]:not([tabindex="-1"])': return props.tabIndex !== undefined && String(props.tabIndex) !== '-1'
    case '[autofocus]': return props.autofocus !== undefined && props.autofocus !== false
    case '[data-autofocus="true"]': return props['data-autofocus'] === 'true'
    case 'button': return node.type === 'button'
    case 'button:not([disabled])': return node.type === 'button' && !props.disabled
    case 'input:not([disabled])': return node.type === 'input' && !props.disabled
    case 'select:not([disabled])': return node.type === 'select' && !props.disabled
    case 'textarea:not([disabled])': return node.type === 'textarea' && !props.disabled
    default: return false
  }
}

function makeRect(left, top, width, height) {
  return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height }
}

/**
 * One fake window/document pair plus an `h` that builds traversable nodes,
 * binds refs and answers `getBoundingClientRect` from a tiny layout table.
 * The Select fallback measures its popup itself, so the layout numbers mirror
 * the audit's real-browser evidence (U-02): trigger 108px wide at x=1465,
 * `.sshR-menu` measured 176x126 with its top 6px below the trigger.
 */
function createUiRuntime(options = {}) {
  const listeners = { window: new Map(), document: new Map() }
  const layout = {
    anchor: { left: 1465, top: 87, width: 108, height: 32 },
    popup: { width: 176, height: 126, gap: 6 },
    ...options.layout
  }
  const document = {
    activeElement: null,
    addEventListener(name, handler) { listeners.document.set(name, handler) },
    removeEventListener(name) { listeners.document.delete(name) }
  }
  const window = {
    innerWidth: options.width || 1584,
    innerHeight: options.height || 905,
    addEventListener(name, handler) { listeners.window.set(name, handler) },
    removeEventListener(name) { listeners.window.delete(name) }
  }

  const rectFor = (node) => {
    const className = String(node.props.className || '')
    if (/\bsshR-select-popup\b/u.test(className)) {
      const style = node.props.style || {}
      const shift = typeof style.left === 'string' && style.left.endsWith('px') ? Number.parseFloat(style.left) : 0
      const left = layout.anchor.left + shift
      const top = style.bottom ? layout.anchor.top - layout.popup.height - layout.popup.gap : layout.anchor.top + layout.anchor.height + layout.popup.gap
      return makeRect(left, top, layout.popup.width, layout.popup.height)
    }
    if (/\bsshR-select\b/u.test(className)) {
      const { anchor } = layout
      return makeRect(anchor.left, anchor.top, anchor.width, anchor.height)
    }
    return makeRect(0, 0, 0, 0)
  }

  const decorate = (node) => {
    node.querySelector = (selector) => node.querySelectorAll(selector)[0] || null
    node.querySelectorAll = (selector) => descendants(node).filter((child) => matchesSelector(child, selector))
    node.contains = (other) => node === other || descendants(node).includes(other)
    node.focus = () => { document.activeElement = node }
    node.getBoundingClientRect = () => rectFor(node)
    return node
  }

  const h = (type, props, ...children) => {
    const node = { type, props: { ...(props || {}) }, children: children.flat(Infinity).filter((child) => child != null) }
    if (node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = node
    return decorate(node)
  }

  return { layout, listeners, document, window, h }
}

const ICON_STUB = function IconStub() { return null }
const joinClasses = (names) => names.filter(Boolean).join(' ')

/** Hooks for a one-shot render whose effects the test flushes by hand. */
function createEffectRuntime(options = {}) {
  const ui = createUiRuntime(options)
  const effects = []
  const context = {
    DshUI: null,
    document: ui.document,
    window: ui.window,
    h: ui.h,
    useRef: (initial) => ({ current: initial === undefined ? null : initial }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (fn) => { effects.push(fn) },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn(),
    joinClasses,
    t: (key) => key,
    Icon: ICON_STUB
  }
  return {
    ...ui,
    context,
    flush() {
      const cleanups = []
      for (const effect of effects.splice(0)) cleanups.push(effect())
      return cleanups
    }
  }
}

/**
 * Minimal React stand-in that can re-render: hook slots persist across renders,
 * `setState` marks the tree dirty, effects re-run only when their deps change.
 * Enough for the fallback Select, which measures its popup after mount and
 * re-renders with the clamped inline style.
 */
function createHookRuntime(options = {}) {
  const ui = createUiRuntime(options)
  let active = null
  const sandbox = {
    DshUI: null,
    document: ui.document,
    window: ui.window,
    h: ui.h,
    useRef: (initial) => active.useRef(initial),
    useState: (initial) => active.useState(initial),
    useEffect: (fn, deps) => active.useEffect(fn, deps),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn(),
    joinClasses,
    t: (key) => key,
    Icon: ICON_STUB
  }
  const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))

  const mount = (component, props) => {
    const slots = []
    let cursor = 0
    let dirty = false
    let entries = []
    let tree = null
    const slotAt = () => {
      if (cursor >= slots.length) slots.push({ data: {} })
      return slots[cursor]
    }
    active = {
      useRef(initial) {
        const slot = slotAt()
        cursor += 1
        if (!('current' in slot.data)) slot.data.current = initial === undefined ? null : initial
        return slot.data
      },
      useState(initial) {
        const slot = slotAt()
        cursor += 1
        if (!('value' in slot.data)) slot.data.value = typeof initial === 'function' ? initial() : initial
        if (!slot.data.setter) {
          slot.data.setter = (next) => {
            const value = typeof next === 'function' ? next(slot.data.value) : next
            if (!Object.is(value, slot.data.value)) {
              slot.data.value = value
              dirty = true
            }
          }
        }
        return [slot.data.value, slot.data.setter]
      },
      useEffect(fn, deps) {
        const slot = slotAt()
        cursor += 1
        entries.push({ slot, fn, deps })
      }
    }
    const renderOnce = () => {
      cursor = 0
      entries = []
      tree = component(props)
    }
    const flushEffects = () => {
      for (const entry of entries) {
        if (entry.slot.ran && sameDeps(entry.slot.deps, entry.deps)) continue
        if (entry.slot.ran && typeof entry.slot.cleanup === 'function') entry.slot.cleanup()
        entry.slot.ran = true
        entry.slot.deps = entry.deps
        const cleanup = entry.fn()
        entry.slot.cleanup = typeof cleanup === 'function' ? cleanup : null
      }
    }
    const settle = () => {
      for (let guard = 0; guard < 10; guard += 1) {
        if (dirty) {
          dirty = false
          renderOnce()
        }
        flushEffects()
        if (!dirty) return tree
      }
      assert.fail('component did not settle within 10 renders')
    }
    renderOnce()
    settle()
    return { settle, get tree() { return tree } }
  }

  return { ...ui, sandbox, mount }
}

// ── fixtures ───────────────────────────────────────────────────────────────

const MODAL_BLOCK = braceBlock(PART_35, '    function ModalFallback(props) {')
const CLAMP_BLOCK = braceBlock(PART_35, '    function clampFallbackPopup(')
const SELECT_BLOCK = braceBlock(PART_35, '    function Select(props) {')

function modalFixture() {
  const runtime = createEffectRuntime()
  const { h, document } = runtime
  const opener = { focus() { document.activeElement = opener } }
  document.activeElement = opener
  const children = h('div', { className: 'rem-modal-body' },
    h('input', { id: 'host-name', className: 'sshR-input', autoFocus: true }),
    h('input', { id: 'host-address', className: 'sshR-input' })
  )
  let closed = 0
  const context = { ...runtime.context, onClose: () => { closed += 1 } }
  const { ModalFallback } = runSource(MODAL_BLOCK, ['ModalFallback'], context)
  const tree = ModalFallback({ open: true, title: '新建连接', onClose: context.onClose, children })
  const card = tree.children[0]
  const nameInput = descendants(card).find((node) => node.props.id === 'host-name')
  assert.ok(nameInput, 'fixture: the autoFocus field must be in the dialog')
  // React applies a child's autoFocus during commit, before passive effects:
  // mirror that ordering or the fixture would not reproduce the shipped bug.
  document.activeElement = nameInput
  const cleanups = runtime.flush()
  return { runtime, opener, tree, card, nameInput, cleanups, closed: () => closed }
}

const SORT_OPTIONS = [
  { value: 'attention', label: '需要处理优先' },
  { value: 'name', label: '名称' },
  { value: 'recent', label: '最近使用' },
  { value: 'projects', label: '工作区数' }
]

function createSelectHarness(options = {}) {
  const runtime = createHookRuntime(options)
  const { Select } = runSource(`${CLAMP_BLOCK}\n${SELECT_BLOCK}`, ['Select'], runtime.sandbox)
  const changes = []
  const props = {
    label: '排序方式',
    value: 'attention',
    options: SORT_OPTIONS,
    onChange: (value) => changes.push(value)
  }
  const instance = runtime.mount(Select, props)
  return { runtime, instance, changes }
}

// ── U-03: ModalFallback must honour autoFocus / markers ────────────────────

test('U-03 打开带 autoFocus 的弹窗时，焦点落在该字段而不是「关闭」按钮', () => {
  const { runtime, nameInput } = modalFixture()
  assert.equal(
    runtime.document.activeElement,
    nameInput,
    'fallback ModalFallback overrode the child autoFocus: focus must stay on the autoFocus field, not jump to the close button'
  )
})

test('U-03 关闭弹窗后焦点回到打开它的触发按钮，而不是丢到 body', () => {
  const { runtime, opener, cleanups } = modalFixture()
  // Closing re-renders the fallback as null and unmounts it; React then runs the
  // effect cleanups. Run the recorded cleanups to emulate that unmount.
  for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
  assert.equal(
    runtime.document.activeElement,
    opener,
    'focus must return to the trigger button that opened the dialog (the audit measured <body> instead)'
  )
})

test('U-03 显式 data-autofocus 标记仍然优先（不能回退成关闭按钮）', () => {
  const runtime = createEffectRuntime()
  const { h, document } = runtime
  const opener = { focus() { document.activeElement = opener } }
  document.activeElement = opener
  const marker = h('button', { type: 'button', id: 'danger-cancel', 'data-autofocus': 'true' }, '取消')
  const box = h('div', { className: 'rem-modal-body' }, marker)
  const { ModalFallback } = runSource(MODAL_BLOCK, ['ModalFallback'], runtime.context)
  const tree = ModalFallback({ open: true, title: '移除设备', children: box })
  const card = tree.children[0]
  const markerNode = descendants(card).find((node) => node.props.id === 'danger-cancel')
  assert.ok(markerNode, 'fixture: marker button must be in the dialog')
  runtime.flush()
  assert.equal(document.activeElement, markerNode, 'the explicit [data-autofocus] marker must win over the first focusable element')
})

// ── U-03 protection: Tab trap + Escape must keep working ───────────────────

test('保护：ModalFallback 的 Tab 陷阱与 Escape 关闭保持现状', () => {
  const { runtime, card, closed } = modalFixture()
  const onKey = runtime.listeners.window.get('keydown')
  assert.equal(typeof onKey, 'function', 'fallback dialog must listen for keyboard events')
  const focusables = card.querySelectorAll(FOCUSABLE_IN_CARD)
  assert.ok(focusables.length >= 3, 'fixture needs the close button, the autoFocus field and the address field')
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  let prevented = false
  runtime.document.activeElement = last
  onKey({ key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true } })
  assert.equal(runtime.document.activeElement, first, 'Tab on the last control must wrap to the first')
  assert.equal(prevented, true)
  runtime.document.activeElement = first
  onKey({ key: 'Tab', shiftKey: true })
  assert.equal(runtime.document.activeElement, last, 'Shift+Tab on the first control must wrap to the last')
  onKey({ key: 'Escape', preventDefault: () => {} })
  assert.equal(closed(), 1, 'Escape must still close the fallback dialog')
})

// ── U-02: fallback Select listbox must stay inside the viewport ────────────

test('U-02 fallback Select 在视口右缘打开时，listbox 完整留在视口内', () => {
  const { runtime, instance } = createSelectHarness()
  let tree = instance.tree
  const trigger = tree.children[0]
  assert.equal(trigger.props['aria-expanded'], 'false')
  trigger.props.onClick()
  instance.settle()
  tree = instance.tree
  const popup = tree.children.find((node) => String(node.props.className || '').includes('sshR-select-popup'))
  assert.ok(popup, 'the fallback listbox must render when the trigger is clicked')
  const rect = popup.getBoundingClientRect()
  assert.equal(rect.width, 176, 'fixture layout must mirror the audited popup width')
  assert.ok(
    rect.right <= runtime.window.innerWidth,
    `listbox overflows the viewport right edge: right=${rect.right} > innerWidth=${runtime.window.innerWidth} (the audit measured overflowRight=57px)`
  )
  assert.ok(rect.left >= 0, `listbox must not be pushed off the left edge: left=${rect.left}`)
})

test('U-02 夹紧助手：右侧溢出向左平移、放得下时不动、下方放不下时翻到触发按钮上方', () => {
  const { clampFallbackPopup } = runSource(CLAMP_BLOCK, ['clampFallbackPopup'])
  assert.equal(typeof clampFallbackPopup, 'function')

  const viewport = { width: 1584, height: 905 }
  const trigger = { left: 1465, top: 87, width: 108, height: 32, right: 1573, bottom: 119 }
  const popup = { left: 1465, top: 125, width: 176, height: 126, right: 1641, bottom: 251 }
  const clamped = clampFallbackPopup(trigger, popup, viewport)
  assert.equal(clamped.left, '-65px', 'shift left enough to keep the 8px viewport margin')
  assert.equal(clamped.right, 'auto', 'drop the right constraint so the measured width is kept')
  assert.equal(clamped.top, undefined, 'no vertical move needed when the list fits below')

  const roomy = { left: 100, top: 125, width: 176, height: 126, right: 276, bottom: 251 }
  const untouched = clampFallbackPopup({ left: 100, top: 87, width: 108, height: 32, right: 208, bottom: 119 }, roomy, viewport)
  assert.deepEqual({ ...untouched }, {}, 'a listbox that already fits must be left untouched')

  const lowTrigger = { left: 1400, top: 800, width: 108, height: 32, right: 1508, bottom: 832 }
  const lowPopup = { left: 1400, top: 838, width: 176, height: 126, right: 1576, bottom: 964 }
  const flipped = clampFallbackPopup(lowTrigger, lowPopup, viewport)
  assert.equal(flipped.top, 'auto', 'flip above the trigger when the bottom edge would overflow')
  assert.equal(flipped.bottom, 'calc(100% + 6px)')
  assert.equal(flipped.left, undefined, 'a horizontally fitting listbox must not be shifted')

  // Neither side has room for the whole list: pin it inside the viewport so the
  // popup's own max-height/scroll keeps the visible part reachable.
  const tallTrigger = { left: 100, top: 40, width: 108, height: 32, right: 208, bottom: 72 }
  const tallPopup = { left: 100, top: 78, width: 176, height: 900, right: 276, bottom: 978 }
  const pinned = clampFallbackPopup(tallTrigger, tallPopup, viewport)
  assert.equal(pinned.top, '-43px', 'pin the top so the bottom edge stays inside the viewport')
})

// ── U-02 protection: fallback Select keyboard contract must not move ──────

test('保护：fallback Select 的 ↑↓ 打开/移动、Enter 选择、Esc 关闭行为不变', () => {
  const { instance, changes } = createSelectHarness()
  let trigger = instance.tree.children[0]
  assert.equal(trigger.props['aria-expanded'], 'false')
  trigger.props.onKeyDown({ key: 'ArrowDown', preventDefault: () => {} })
  instance.settle()
  trigger = instance.tree.children[0]
  assert.equal(trigger.props['aria-expanded'], 'true', 'ArrowDown must open the listbox')
  trigger.props.onKeyDown({ key: 'ArrowDown', preventDefault: () => {} })
  instance.settle()
  trigger = instance.tree.children[0]
  trigger.props.onKeyDown({ key: 'Enter', preventDefault: () => {} })
  instance.settle()
  assert.equal(instance.tree.children.length, 1, 'Enter must close the listbox')
  assert.equal(instance.tree.children[0].props['aria-expanded'], 'false')
  assert.equal(changes.length, 1, 'Enter must pick the active option')
  assert.ok(SORT_OPTIONS.some((option) => option.value === changes[0]), `Enter picked an unknown value: ${changes[0]}`)

  instance.tree.children[0].props.onClick()
  instance.settle()
  assert.equal(instance.tree.children.length, 2, 'fixture: listbox must be open again')
  instance.tree.children[0].props.onKeyDown({ key: 'Escape', preventDefault: () => {} })
  instance.settle()
  assert.equal(instance.tree.children.length, 1, 'Escape must close the listbox')
})
