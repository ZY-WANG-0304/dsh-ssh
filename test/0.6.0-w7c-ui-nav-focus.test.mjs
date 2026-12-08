// 0.6.0 Wave 7c (w7c UI audit W7C-03 + W7C-04) — stale navigation + dialog focus-return.
//
// Two P2 defects from `analysis/optimize/reports/w7c-ui-code-audit.md` are pinned
// here; both belong to the hand-drawn dialog surfaces (they must keep working when
// the DSH primitives lane is missing, e.g. an older shell or the split package):
//
//   W7C-03  `62-remote-browser.js` RemoteBrowser navigated without a request token.
//           Two listings in flight could land out of order: the slower, older
//           response overwrote the newest folder AND called `onChange(旧 path)`, so
//           the parent dialog ("打开这里 / 创建工作区") was told the user had picked a
//           directory that was no longer on screen. Expected: every navigation gets
//           a sequence number, a stale success / failure is dropped entirely, and
//           `onChange`/`onNavState` fire only for the newest navigation.
//   W7C-04  `56-import-dialog.js` SshDialogShell (import + known hosts) and
//           useSshModalA11y (create-project / folder-trust / create-connection
//           wizard) sampled "the opener" in a passive effect. React runs a child's
//           `autoFocus` in the commit phase, BEFORE passive effects, so the sample
//           was already the field inside the dialog; closing called focus() on a
//           node unmounting with the card and the browser dropped focus to <body>.
//           Expected: sample the opener during render, skip a detached opener.
//
// Technique (same as `0.6.0-w7a-fallback-modal-focus` / `0.6.0-design-opt`): the
// parts are text fragments, so the real function bodies are brace-extracted and
// evaluated in `node:vm` against a tiny fake DOM + fake hook runtime. No React, no
// browser, no build step:
//   node --test test/0.6.0-w7c-ui-nav-focus.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const PART_56 = read('lib/client/56-import-dialog.js')
const PART_62 = read('lib/client/62-remote-browser.js')

// ── source extraction: the parts are fragments, not importable modules ─────

/**
 * Cut `function <name>(...) { ... }` out of a part. The parameters may contain
 * default objects (`options = {}`), so the body brace has to be found after the
 * balanced parameter list rather than "the first `{` after the name".
 */
function functionBlock(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `source is missing: function ${name}`)
  let cursor = source.indexOf('(', start)
  let depth = 0
  for (; cursor < source.length; cursor += 1) {
    const char = source[cursor]
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) break
    }
  }
  assert.equal(depth, 0, `unbalanced parameter list: function ${name}`)
  const open = source.indexOf('{', cursor)
  assert.ok(open >= 0, `no body brace: function ${name}`)
  let braces = 0
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') braces += 1
    else if (char === '}') {
      braces -= 1
      if (braces === 0) return source.slice(start, index + 1)
    }
  }
  assert.fail(`unbalanced body: function ${name}`)
}

/** Evaluate source blocks as an IIFE and return the requested bindings. */
function runSource(code, names, sandbox = {}) {
  const expression = `(function(){\n${code}\nreturn { ${names.join(', ')} };\n})()`
  return vm.runInNewContext(expression, { console, ...sandbox })
}

// ── fake DOM (only what the widgets touch) ────────────────────────────────

/** Focusable selector, read from the source so drift fails here, not silently. */
const focusableSelectorMatch = /const SSH_DIALOG_FOCUSABLE = '([^']+)'/u.exec(PART_56)
assert.ok(focusableSelectorMatch, 'SSH_DIALOG_FOCUSABLE moved out of 56-import-dialog.js')
const FOCUSABLE = focusableSelectorMatch[1]

function descendants(node) {
  const out = []
  for (const child of node.children || []) {
    if (!child || typeof child !== 'object' || !child.props) continue
    out.push(child)
    out.push(...descendants(child))
  }
  return out
}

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
    case '[data-autofocus="true"]': return props['data-autofocus'] === 'true'
    case 'button': return node.type === 'button'
    case 'button:not([disabled])': return node.type === 'button' && !props.disabled
    case 'input:not([disabled])': return node.type === 'input' && !props.disabled
    case 'select:not([disabled])': return node.type === 'select' && !props.disabled
    case 'textarea:not([disabled])': return node.type === 'textarea' && !props.disabled
    default: return false
  }
}

/**
 * One fake window/document pair plus an `h` that builds traversable nodes, binds
 * refs, and records focus() calls so the tests can prove nothing was written to a
 * detached node. Nodes answer the handful of DOM methods the parts use.
 */
function createUiRuntime() {
  const listeners = { window: new Map(), document: new Map() }
  const document = {
    activeElement: null,
    addEventListener(name, handler) { listeners.document.set(name, handler) },
    removeEventListener(name) { listeners.document.delete(name) }
  }
  const window = {
    addEventListener(name, handler) { listeners.window.set(name, handler) },
    removeEventListener(name) { listeners.window.delete(name) }
  }

  const decorate = (node) => {
    node.focusCalls = 0
    node.focus = () => {
      node.focusCalls += 1
      document.activeElement = node
    }
    node.querySelector = (selector) => node.querySelectorAll(selector)[0] || null
    node.querySelectorAll = (selector) => descendants(node).filter((child) => matchesSelector(child, selector))
    node.contains = (other) => node === other || descendants(node).includes(other)
    node.matches = (selector) => matchesSelector(node, selector)
    return node
  }

  const h = (type, props, ...children) => {
    const node = decorate({
      type,
      props: { ...(props || {}) },
      children: children.flat(Infinity).filter((child) => child != null)
    })
    if (node.props.ref && typeof node.props.ref === 'object') node.props.ref.current = node
    return node
  }

  return { document, window, listeners, h }
}

function findNode(root, predicate) {
  if (predicate(root)) return root
  return descendants(root).find((node) => predicate(node)) || null
}

/** Run the pending microtasks of a settled async chain (vm or host realm). */
async function flushAsync() {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

// ── minimal React stand-in: persisted hook slots + deps-aware effects ──────

function createHookRuntime() {
  const ui = createUiRuntime()
  let active = null
  const sandbox = {
    document: ui.document,
    window: ui.window,
    h: ui.h,
    console,
    useRef: (initial) => active.useRef(initial),
    useState: (initial) => active.useState(initial),
    useEffect: (fn, deps) => active.useEffect(fn, deps),
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn
  }
  const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right) &&
    left.length === right.length && left.every((value, index) => Object.is(value, right[index]))

  /**
   * `beforeEffects` emulates React's commit phase, which runs a child's
   * `autoFocus` before passive effects. Without that ordering the fixture would
   * not reproduce the shipped W7C-04 bug.
   */
  const mount = (component, initialProps, options = {}) => {
    const slots = []
    let cursor = 0
    let dirty = false
    let entries = []
    let tree = null
    let props = initialProps
    let beforeEffects = options.beforeEffects || null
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
      for (let guard = 0; guard < 12; guard += 1) {
        if (dirty) {
          dirty = false
          renderOnce()
        }
        if (beforeEffects) {
          const hook = beforeEffects
          beforeEffects = null
          hook(tree)
        }
        flushEffects()
        if (!dirty) return tree
      }
      assert.fail('component did not settle within 12 renders')
    }
    renderOnce()
    settle()
    return {
      settle,
      rerender(nextProps) {
        props = nextProps
        renderOnce()
        return settle()
      },
      unmount() {
        for (const slot of slots) {
          if (typeof slot.cleanup !== 'function') continue
          const cleanup = slot.cleanup
          slot.cleanup = null
          cleanup()
        }
      },
      get tree() { return tree }
    }
  }

  return { ...ui, sandbox, mount }
}

// ── W7C-03 fixture: busy-controlled RemoteBrowser ─────────────────────────

const REMOTE_BROWSER_BLOCK = functionBlock(PART_62, 'RemoteBrowser')

function deferredApi() {
  const calls = []
  const api = (method, url) => {
    let resolve = null
    let reject = null
    const promise = new Promise((done, fail) => {
      resolve = done
      reject = fail
    })
    calls.push({ method, url, resolve, reject })
    return promise
  }
  return { calls, api }
}

function createRemoteBrowserHarness() {
  const runtime = createHookRuntime()
  const { calls, api } = deferredApi()
  const changes = []
  const navStates = []
  const sandbox = {
    ...runtime.sandbox,
    api,
    t: (key) => key,
    errorMessage: (error) => (error && error.message ? error.message : String(error)),
    errorDetailOf: () => '',
    isEnglishUi: () => false,
    remoteBrowserErrorHint: () => '',
    browserPathIntent: () => ({ kind: 'absolute', query: '', target: '', message: '' }),
    ErrorRow: function ErrorRowStub() { return null },
    Icon: function IconStub() { return null }
  }
  const { RemoteBrowser } = runSource(REMOTE_BROWSER_BLOCK, ['RemoteBrowser'], sandbox)
  const props = {
    hostId: 'host-1',
    value: '~',
    onChange: (path) => changes.push(path),
    onNavState: (ok) => navStates.push(ok)
  }
  const instance = runtime.mount(RemoteBrowser, props)
  return { runtime, instance, calls, api, changes, navStates, props }
}

const errorRowOf = (tree) => findNode(tree, (node) => String(node.props.className || '').includes('rem-browser-error'))
const busyNodeOf = (tree) => findNode(tree, (node) => node.props['aria-busy'] === 'true')
const pathInputOf = (tree) => findNode(tree, (node) => node.type === 'input' && typeof node.props.value === 'string')
const listingData = (path) => ({ path, home: '/home/u', parent: '/home/u', entries: [] })

// ── W7C-03: a stale listing must never win ────────────────────────────────

test('W7C-03 慢的旧目录响应不覆盖新导航，onChange 只收到最新路径', async () => {
  const { instance, calls, changes, navStates, props } = createRemoteBrowserHarness()
  assert.equal(calls.length, 1, 'fixture: the mount navigation is in flight')
  // Second navigation (the quick-open chip lane: the parent supplies a new request).
  instance.rerender({ ...props, request: { key: 1, path: '/b' } })
  assert.equal(calls.length, 2, 'fixture: two listings are in flight')

  calls[1].resolve(listingData('/b'))
  await flushAsync()
  instance.settle()
  calls[0].resolve(listingData('/a'))
  await flushAsync()
  instance.settle()

  assert.equal(pathInputOf(instance.tree).props.value, '/b', 'a late /a response overwrote the newest /b listing')
  assert.deepEqual(changes, ['/b'], `onChange must only report the newest path, got: ${JSON.stringify(changes)}`)
  assert.deepEqual(navStates, [true], 'a stale navigation must not flip the parent navigation state')
})

test('W7C-03 旧请求失败也不产生错误态、不把最新导航标成失败', async () => {
  const { instance, calls, changes, navStates, props } = createRemoteBrowserHarness()
  instance.rerender({ ...props, request: { key: 1, path: '/b' } })
  calls[1].resolve(listingData('/b'))
  await flushAsync()
  instance.settle()
  calls[0].reject({ message: 'permission denied', code: 'file/permission-denied' })
  await flushAsync()
  instance.settle()

  assert.equal(errorRowOf(instance.tree), null, 'a stale failure rendered an error row over the newest listing')
  assert.deepEqual(changes, ['/b'])
  assert.deepEqual(navStates, [true], 'a stale failure must not mark the newest listing as failed')
  assert.equal(busyNodeOf(instance.tree), null, 'the newest listing already finished loading')
})

test('W7C-03 旧响应迟到时不清掉新导航的 loading 状态', async () => {
  const { instance, calls, props } = createRemoteBrowserHarness()
  instance.rerender({ ...props, request: { key: 1, path: '/b' } })
  assert.ok(busyNodeOf(instance.tree), 'fixture: the newest listing is loading')

  calls[0].resolve(listingData('/a'))
  await flushAsync()
  instance.settle()

  assert.ok(busyNodeOf(instance.tree), 'the stale response cleared the loading state of the newer navigation')
})

test('保护：最新一次导航失败仍然显示错误行、可重试，并把导航状态标成失败', async () => {
  const { instance, calls, navStates, props } = createRemoteBrowserHarness()
  instance.rerender({ ...props, request: { key: 1, path: '/b' } })
  calls[1].reject({ message: 'permission denied', code: 'file/permission-denied', hint: '检查目录权限' })
  await flushAsync()
  instance.settle()

  const row = errorRowOf(instance.tree)
  assert.ok(row, 'the newest navigation failure disappeared (the sequence guard swallowed a real error)')
  assert.equal(row.props.message, 'permission denied', 'the real Host message must still be rendered')
  assert.equal(row.props.code, 'file/permission-denied', 'the error code chip must still be rendered')
  assert.deepEqual(navStates, [false], 'the newest failure must be reported to the parent')
})

// ── W7C-04 fixture: the two hand-drawn dialog layers of 56 ────────────────

const SSH_A11Y_BLOCKS = [
  functionBlock(PART_56, 'sshDialogFocusables'),
  functionBlock(PART_56, 'focusInsideSshDialog'),
  functionBlock(PART_56, 'sshModalTabTarget'),
  functionBlock(PART_56, 'sshModalInitialTarget'),
  functionBlock(PART_56, 'useSshModalA11y'),
  functionBlock(PART_56, 'SshDialogShell')
].join('\n')

const MODAL_HARNESS_BLOCK = `
function ModalHarness(props) {
  const cardRef = useSshModalA11y(true)
  return h('div', { ref: cardRef, className: 'self-drawn-card', tabIndex: -1 }, props.children)
}`

function createDialogRuntime() {
  const runtime = createHookRuntime()
  const timers = []
  let a11ySeq = 0
  const sandbox = {
    ...runtime.sandbox,
    document: runtime.document,
    window: runtime.window,
    setTimeout: (fn) => {
      timers.push(fn)
      return timers.length
    },
    clearTimeout: () => {},
    sshA11yId: (prefix) => {
      a11ySeq += 1
      return `${prefix || 'sshR-dialog'}-${a11ySeq}`
    },
    sshModalStack: [],
    sshDialogStack: [],
    sshModalScrollLock: () => {},
    sshModalIsTop: () => true,
    joinClasses: (names) => names.filter(Boolean).join(' '),
    t: (key) => key,
    Icon: function IconStub() { return null },
    IconBtn: function IconBtnStub() { return null },
    ResizeObserver: undefined
  }
  const code = [
    `const SSH_DIALOG_FOCUSABLE = ${JSON.stringify(FOCUSABLE)};`,
    SSH_A11Y_BLOCKS,
    MODAL_HARNESS_BLOCK
  ].join('\n')
  const exports = runSource(code, [
    'SshDialogShell',
    'useSshModalA11y',
    'sshModalInitialTarget',
    'sshDialogFocusables',
    'ModalHarness'
  ], sandbox)
  return { ...runtime, timers, exports }
}

/** Children with one explicit marker field and one plain field. */
function dialogChildren(h) {
  return h('div', { className: 'sshR-dialog-content' },
    h('span', { className: 'sshR-dialog-focuswrap', 'data-autofocus': 'true' },
      h('input', { id: 'dialog-search', className: 'sshR-input', autoFocus: true })),
    h('input', { id: 'dialog-plain', className: 'sshR-input' })
  )
}

/** Emulate React 18 commit: the autoFocus child is focused before effects run. */
function focusAutoField(tree) {
  const field = findNode(tree, (node) => node.props.autoFocus === true || node.props.id === 'dialog-search')
  assert.ok(field, 'fixture: the autoFocus child must be inside the dialog')
  return field
}

const triggerNode = (document) => {
  const opener = {
    isConnected: true,
    focusCalls: 0,
    focus() {
      opener.focusCalls += 1
      document.activeElement = opener
    }
  }
  return opener
}

// ── W7C-04 layer 1: SshDialogShell (import / known hosts) ─────────────────

function shellFixture() {
  const runtime = createDialogRuntime()
  const { h, document } = runtime
  const opener = triggerNode(document)
  document.activeElement = opener
  const children = dialogChildren(h)
  let closed = 0
  const props = {
    title: '导入 SSH config',
    isTop: true,
    onClose: () => { closed += 1 },
    children
  }
  const fixture = {
    field: null,
    instance: null,
    opener
  }
  fixture.instance = runtime.mount(runtime.exports.SshDialogShell, props, {
    beforeEffects(tree) {
      fixture.field = focusAutoField(tree)
      document.activeElement = fixture.field
    }
  })
  return { runtime, fixture, props, closed: () => closed }
}

test('W7C-04 SshDialogShell 关闭后焦点回到打开它的按钮，不是 commit 期 autoFocus 的字段', () => {
  const { runtime, fixture } = shellFixture()
  assert.equal(runtime.document.activeElement, fixture.field, 'fixture: React commit focused the dialog field')
  fixture.instance.unmount()
  assert.equal(runtime.document.activeElement, fixture.opener, 'closing handed focus to a node that unmounts with the dialog; focus fell to <body>')
  assert.notEqual(runtime.document.activeElement, fixture.field, 'focus was restored to the autoFocus field itself')
})

test('W7C-04 SshDialogShell 的 opener 已卸载时，不对已卸载节点写焦点', () => {
  const { runtime, fixture } = shellFixture()
  fixture.opener.isConnected = false
  fixture.field.focusCalls = 0
  fixture.opener.focusCalls = 0
  fixture.instance.unmount()
  assert.equal(fixture.opener.focusCalls, 0, 'a detached opener was focused anyway')
  assert.equal(fixture.field.focusCalls, 0, 'focus was written to the field that unmounted with the dialog')
})

test('保护：SshDialogShell 的 Tab 陷阱与 Escape 关闭行为不变', () => {
  const { runtime, fixture, closed } = shellFixture()
  const onKeyDown = runtime.listeners.window.get('keydown')
  assert.equal(typeof onKeyDown, 'function', 'the shell must install its capture keydown handler')
  const card = findNode(fixture.instance.tree, (node) => node.props.className === 'sshR-dialog-card')
  assert.ok(card, 'fixture: dialog card must be rendered')
  const focusables = runtime.exports.sshDialogFocusables(card)
  assert.ok(focusables.length >= 2, 'fixture: dialog needs at least two focusable fields')
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  runtime.document.activeElement = last
  let prevented = false
  onKeyDown({ key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true } })
  assert.equal(runtime.document.activeElement, first, 'Tab on the last control must wrap to the first')
  assert.equal(prevented, true, 'the shell must prevent the browser default while trapping Tab')
  onKeyDown({ key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} })
  assert.equal(closed(), 1, 'Escape must still close the shell')
})

// ── W7C-04 layer 2: useSshModalA11y (create project / wizard / trust) ─────

function hookFixture() {
  const runtime = createDialogRuntime()
  const { h, document } = runtime
  const opener = triggerNode(document)
  document.activeElement = opener
  const children = dialogChildren(h)
  const fixture = { field: null, opener, instance: null }
  fixture.instance = runtime.mount(runtime.exports.ModalHarness, { children }, {
    beforeEffects(tree) {
      fixture.field = focusAutoField(tree)
      document.activeElement = fixture.field
    }
  })
  return { runtime, fixture }
}

test('W7C-04 useSshModalA11y 关闭后焦点回到 opener，而不是弹窗内 autoFocus 字段', () => {
  const { runtime, fixture } = hookFixture()
  assert.equal(runtime.document.activeElement, fixture.field, 'fixture: React commit focused the dialog field')
  fixture.instance.unmount()
  assert.equal(runtime.document.activeElement, fixture.opener, 'the self-drawn overlay restored focus to a node unmounting with it')
})

test('W7C-04 useSshModalA11y 的 opener 已卸载时跳过回焦', () => {
  const { runtime, fixture } = hookFixture()
  fixture.opener.isConnected = false
  fixture.field.focusCalls = 0
  fixture.opener.focusCalls = 0
  fixture.instance.unmount()
  assert.equal(fixture.opener.focusCalls, 0, 'a detached opener was focused anyway')
  assert.equal(fixture.field.focusCalls, 0, 'focus was written to the field that unmounted with the dialog')
})

test('保护：useSshModalA11y 的初始焦点与 Tab 陷阱保持既有行为', () => {
  const { runtime, fixture } = hookFixture()
  // Initial focus is deferred one tick so children can mount; fire that timer.
  assert.equal(runtime.timers.length, 1, 'the deferred initial-focus timer disappeared')
  runtime.document.activeElement = { focusCalls: 0, focus() {} }
  runtime.timers[0]()
  const field = findNode(fixture.instance.tree, (node) => node.props.id === 'dialog-search')
  assert.equal(runtime.document.activeElement, field, 'initial focus must still land on the marked field')

  const onKeyDown = runtime.listeners.document.get('keydown')
  assert.equal(typeof onKeyDown, 'function', 'the a11y layer must still trap Tab through its capture handler')
  const card = findNode(fixture.instance.tree, (node) => node.props.className === 'self-drawn-card')
  const focusables = runtime.exports.sshDialogFocusables(card)
  runtime.document.activeElement = focusables[focusables.length - 1]
  let prevented = false
  onKeyDown({ key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true } })
  assert.equal(runtime.document.activeElement, focusables[0], 'Tab on the last control must wrap to the first')
  assert.equal(prevented, true)
})
