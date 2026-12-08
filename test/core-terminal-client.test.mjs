// `node --test test/core-terminal-client.test.mjs`
//
// Phase M1 of the split terminal package: `packages/terminal/client/*.js` are the
// hand-written parts, `packages/terminal/client.js` is the concatenated bundle
// that the DSH Web shell loads as a classic script through
// `window.__ModuleLoader__`. There is no bundler and no browser here, so this file
// pins the contract from both ends:
//
//   1. static: the bundle exists, the loader id is the package id, the vendored
//      xterm body and the terminal stylesheet were inlined, every part carries a
//      `// part:` header, and the parts are concatenated in numeric order;
//   2. behaviour: the bundle is executed inside a `node:vm` sandbox that fakes the
//      shell (`window`, `document`, `navigator`, storage, timers, `fetch`) and the
//      loader; the factory is called with a fake `react`, and the resulting module
//      is applied to a fake `ctx`. That exercises the real registration code --
//      tab type, both slot injections, close handler, retry chain, disposer chain,
//      address codec, locale and clipboard -- with no real timers: the sandbox
//      `setTimeout` only queues callbacks, and `drain()` runs them.
//
// Not covered here: a real Web GUI, a real PTY, or xterm rendering. Those need the
// M2 view part and a live host.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const PACKAGE_DIR = join(ROOT, 'packages', 'terminal')
const PARTS_DIR = join(PACKAGE_DIR, 'client')
const BUNDLE_FILE = join(PACKAGE_DIR, 'client.js')
const PACKAGE_ID = '@looooong/dsh-ssh-terminal'
const KIND = 'dsh-ssh-remote-terminal'
const PREFIX = 'dsh-resource://ssh-terminal/'

const bundle = readFileSync(BUNDLE_FILE, 'utf8')
const partNames = readdirSync(PARTS_DIR)
  .filter((name) => name.endsWith('.js'))
  .sort()
const readPart = (name) => readFileSync(join(PARTS_DIR, name), 'utf8')

// ── 1. static contract of the build output ────────────────────────────────

test('构建产物存在、注册包自己的 loader id、内联了 xterm 与样式', () => {
  assert.ok(bundle.length > 100_000, `the bundle looks too small: ${bundle.length} bytes`)
  // The first meaningful statement is the loader registration for this package.
  assert.match(bundle, /^window\.__ModuleLoader__\.load\(\{\s*\n\s*id: '@looooong\/dsh-ssh-terminal',/u)
  assert.match(bundle, /factory: \(require\) => \{/u)
  // The two vendored xterm bodies are inlined, not required at runtime.
  assert.match(bundle, /const __vendorXterm = \(\(\) => \{/u)
  assert.match(bundle, /const __vendorFit = \(\(\) => \{/u)
  assert.match(bundle, /const XTerm = __vendorXterm\.Terminal/u)
  assert.match(bundle, /const FitAddon = __vendorFit\.FitAddon/u)
  assert.match(bundle, /@xterm\/xterm@\d+\.\d+\.\d+/u, 'the vendored core carries its exact version')
  assert.match(bundle, /@xterm\/addon-fit@\d+\.\d+\.\d+/u)
  // The terminal stylesheet is a literal in the bundle, not an external file.
  assert.match(bundle, /\.sshR-terminal\{display:flex/u)
  assert.match(bundle, /\.sshR-terminal-body \.xterm-viewport\{scrollbar-width:thin/u)
  // No hardcoded colours in the package's own stylesheet (AGENTS §4).
  const css = bundle.slice(bundle.indexOf('.sshR-terminal{'), bundle.indexOf('`', bundle.indexOf('.sshR-terminal{')))
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/iu)
  assert.doesNotMatch(css, /oklch\(/iu)
  // A classic script, so the syntax check is just "parses as a script".
  assert.doesNotThrow(() => new Function(bundle))
  assert.equal(partNames.length, 10, `expected the ten M2 parts, got ${partNames.join(', ')}`)
})

test('每个分片首行都是 // part: 头，且产物按编号顺序拼接', () => {
  const expected = [
    ['00-header.js', "id: '@looooong/dsh-ssh-terminal',"],
    ['05-vendor-xterm.js', 'const XTerm = __vendorXterm.Terminal'],
    ['10-locale.js', 'const TERMINAL_DICT = {'],
    ['20-api.js', 'function terminalFetchJson('],
    ['25-clipboard.js', 'function terminalWriteClipboard('],
    ['30-styles.js', 'const TERMINAL_CSS = `'],
    ['40-tab.js', "const TERMINAL_TAB_ID = 'dsh-ssh-remote-terminal'"],
    ['60-view.js', 'function TerminalTabView('],
    ['90-apply.js', 'function provideTerminalService(ctx)'],
    ['99-footer.js', 'exports.apply = apply']
  ]
  assert.deepEqual(partNames, expected.map(([name]) => name))
  let previous = -1
  for (const [name, marker] of expected) {
    const first = readPart(name).split('\n')[0]
    assert.match(first, /^\/\/ part: \d\d-[a-z0-9-]+ -- .+$/u, `${name}: bad // part: header`)
    // The header is build metadata: it must not survive into the bundle.
    assert.ok(!bundle.includes(first), `${name}: the // part: header leaked into the bundle`)
    const at = bundle.indexOf(marker)
    assert.ok(at >= 0, `${name}: its source did not reach the bundle (marker ${marker})`)
    assert.ok(at > previous, `${name}: out of order in the bundle`)
    previous = at
  }
  // The parts are the source of truth: the bundle is a concatenation of them.
  assert.ok(!bundle.includes('lib/client/'), 'the split bundle must not reference the aggregate client parts')
})

test('分片源码不跨包读取（无 legacy 词法依赖）', () => {
  // Only code counts: the part headers deliberately name the legacy helpers they
  // replace, and those mentions must not be mistaken for a dependency.
  const codeOnly = (source) => source
    .split('\n')
    .filter((line) => !/^\s*\/\//u.test(line))
    .join('\n')
  for (const name of partNames) {
    const source = codeOnly(readPart(name))
    // Names that only exist in the aggregate client's module scope.
    for (const forbidden of ['panelStore', 'rowMeta', 'loadRowMeta', 'hoverWriteClipboard']) {
      assert.ok(!source.includes(forbidden), `${name} must not read the aggregate client's \`${forbidden}\``)
    }
    // `runtimeCtx?.` is fine only as this package's own `terminalRuntimeCtx?.`.
    assert.doesNotMatch(source, /(?<!terminal)runtimeCtx\?\./u, `${name} must not read the aggregate client's \`runtimeCtx\``)
  }
  // The seam renames are present where the split put them: the tab part renders
  // the view it no longer defines, and reads the runtime ctx defensively.
  const tab = codeOnly(readPart('40-tab.js'))
  assert.match(tab, /TerminalTabView/u)
  assert.match(tab, /terminalRuntimeCtx\?\.get\?\./u)
  // M2 moved the xterm view and the poll scheduler into 60-view.js; the tab part
  // only calls `terminalForgetSession`, so the definition must live there.
  assert.doesNotMatch(tab, /function terminalForgetSession\(/u, '40-tab.js must not redeclare the scheduler function that 60-view.js owns')
  assert.match(codeOnly(readPart('60-view.js')), /function terminalForgetSession\(/u)
})

test('分片之间没有重复的顶层声明（拼接后是同一个闭包，重复会静默覆盖）', () => {
  // The parts are concatenated into ONE factory closure, so two parts declaring
  // the same top-level name do not shadow each other — the later one wins and
  // the earlier definition is dead code that still passes review. Catch it here.
  const declaration = /^[ ]{0,4}(?:const|let|function|async function)\s+([A-Za-z_$][\w$]*)/u
  const owner = new Map()
  for (const name of partNames) {
    for (const line of readPart(name).split('\n')) {
      const match = declaration.exec(line)
      if (!match) continue
      const symbol = match[1]
      const previous = owner.get(symbol)
      assert.equal(
        previous,
        undefined,
        `\`${symbol}\` is declared in both ${previous} and ${name}: the parts share one closure, so the second declaration silently replaces the first`
      )
      owner.set(symbol, name)
    }
  }
  assert.ok(owner.size > 100, `the scan must actually find the parts' declarations, found ${owner.size}`)
})

// ── 2. a vm sandbox that behaves like the Web shell ───────────────────────

/** A controllable timer queue: nothing fires until `drain()` runs it. */
function createClock() {
  const queue = new Map()
  let nextId = 1
  return {
    setTimeout(callback, delay) {
      const id = nextId
      nextId += 1
      queue.set(id, { callback, delay: Number(delay) || 0 })
      return id
    },
    clearTimeout(id) {
      queue.delete(id)
    },
    get pending() {
      return queue.size
    },
    /** Runs queued callbacks (in delay order) until the queue is empty. */
    drain(limit = 200, maxDelay = Infinity) {
      let steps = 0
      while (true) {
        const due = [...queue.entries()]
          .filter(([, entry]) => entry.delay <= maxDelay)
          .sort((left, right) => left[1].delay - right[1].delay)
        if (due.length === 0) break
        steps += 1
        if (steps > limit) throw new Error(`timer queue did not settle after ${limit} steps`)
        const [id, entry] = due[0]
        queue.delete(id)
        entry.callback()
      }
      return steps
    }
  }
}

/** Lets every pending promise callback run before the next assertion. */
const flush = () => new Promise((resolve) => setImmediate(resolve))

/**
 * Records the page-visibility listeners on the fake document so a test can fire
 * them the way a browser does. `size` is the number of live listeners, and
 * `removeEventListener` deletes by identity, so a mismatched handler shows up.
 */
function trackVisibility(document) {
  const listeners = new Set()
  document.visibilityState = 'visible'
  document.hidden = false
  document.addEventListener = (type, handler) => {
    if (type === 'visibilitychange') listeners.add(handler)
  }
  document.removeEventListener = (type, handler) => {
    if (type === 'visibilitychange') listeners.delete(handler)
  }
  return {
    get size() {
      return listeners.size
    },
    fire(hidden) {
      document.visibilityState = hidden ? 'hidden' : 'visible'
      document.hidden = Boolean(hidden)
      for (const handler of [...listeners]) handler()
    }
  }
}

/** A minimal DOM: enough for the stylesheet writer and the clipboard fallback. */
function createDocument() {
  const created = []
  const element = (tagName) => {
    const node = {
      tagName: String(tagName || '').toUpperCase(),
      style: {},
      attributes: {},
      children: [],
      textContent: '',
      value: '',
      parentNode: null,
      setAttribute(name, value) {
        this.attributes[name] = String(value)
      },
      removeAttribute(name) {
        delete this.attributes[name]
      },
      appendChild(child) {
        child.parentNode = this
        this.children.push(child)
        return child
      },
      removeChild(child) {
        const at = this.children.indexOf(child)
        if (at >= 0) this.children.splice(at, 1)
        child.parentNode = null
        return child
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this)
      },
      select() {},
      focus() {}
    }
    created.push(node)
    return node
  }
  const head = element('head')
  const body = element('body')
  const documentElement = element('html')
  documentElement.lang = 'zh'
  return {
    documentElement,
    head,
    body,
    created,
    createElement: element,
    createTextNode: (text) => ({ textContent: String(text) }),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    execCommand: () => true
  }
}

const REACT = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useMemo: (factory) => factory(),
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
  Fragment: 'fragment'
}

/**
 * Loads the bundle in a fresh sandbox and returns the module the factory built.
 * `options.lang` drives the locale; `options.storage` seeds localStorage.
 */
function loadBundle(options = {}) {
  const clock = createClock()
  const document = createDocument()
  const visibility = trackVisibility(document)
  const warns = []
  const storage = new Map(Object.entries(options.storage || {}))
  const storageWrites = []
  const sandbox = {
    console: {
      log: () => {},
      info: () => {},
      debug: () => {},
      warn: (...args) => warns.push(args.map(String).join(' ')),
      error: (...args) => warns.push(args.map(String).join(' '))
    },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: (callback) => {
      throw new Error('the client bundle must not call setInterval without a disposer (AGENTS §11)')
    },
    clearInterval: () => {},
    queueMicrotask,
    Promise,
    JSON,
    Math,
    Date,
    RegExp,
    Error,
    TypeError,
    Map,
    Set,
    WeakMap,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Symbol,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    document,
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => {
        storageWrites.push([key, String(value)])
        storage.set(key, String(value))
      },
      removeItem: (key) => storage.delete(key)
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {}
    },
    navigator: {
      language: options.lang === 'en' ? 'en-US' : 'zh-CN',
      languages: [options.lang === 'en' ? 'en-US' : 'zh-CN'],
      // xterm's UMD body sniffs the UA at load time, so it must look like a
      // browser engine; nothing in the test depends on the exact string.
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      platform: 'Win32',
      maxTouchPoints: 0,
      clipboard: undefined
    },
    location: { protocol: 'http:', href: 'http://127.0.0.1/' },
    fetch: options.fetch || (async () => ({ ok: true, status: 200, json: async () => ({}) })),
    requestAnimationFrame: (callback) => clock.setTimeout(callback, 0),
    cancelAnimationFrame: (id) => clock.clearTimeout(id)
  }
  sandbox.window = sandbox
  sandbox.self = sandbox
  sandbox.globalThis = sandbox
  const captured = []
  sandbox.window.__ModuleLoader__ = {
    load(definition) {
      captured.push(definition)
    }
  }
  vm.createContext(sandbox)
  vm.runInContext(bundle, sandbox, { filename: 'packages/terminal/client.js' })
  assert.equal(captured.length, 1, 'the bundle must register exactly one client module')
  assert.equal(captured[0].id, PACKAGE_ID)
  const module = captured[0].factory((name) => {
    if (name === 'react') return REACT
    // DSH primitives are optional in this phase; a throw must be tolerated.
    throw new Error(`unexpected require(${name})`)
  })
  return { module, sandbox, clock, document, visibility, warns, storageWrites }
}

/** A fake ctx whose registries can be withheld until the retry chain runs. */
function createCtx(options = {}) {
  const calls = {
    tabTypes: [],
    slots: [],
    closeHandlers: [],
    provided: [],
    effects: []
  }
  const disposers = {
    tabType: [],
    slot: [],
    close: [],
    provide: []
  }
  let tabTypesAvailable = options.tabTypes !== false
  let slotsAvailable = options.slots !== false
  let closeAvailable = options.close !== false
  const ctx = {
    get(name) {
      if (name === 'sidebarRightTabs') {
        if (!tabTypesAvailable) return null
        return {
          register(definition) {
            calls.tabTypes.push(definition)
            const dispose = () => disposers.tabType.push('tab')
            disposers.tabType.push(null)
            return dispose
          }
        }
      }
      if (name === 'slots') {
        if (!slotsAvailable) return null
        return {
          register(target, component) {
            calls.slots.push({ target, component })
            return () => disposers.slot.push(target.name)
          },
          inject(name, factory) {
            return factory()
          }
        }
      }
      if (name === 'sidebarRight') {
        if (!closeAvailable) return null
        return {
          registerCloseHandler(kind, handler) {
            calls.closeHandlers.push({ kind, handler })
            return () => disposers.close.push(kind)
          }
        }
      }
      return null
    },
    provide(name, value) {
      calls.provided.push({ name, value })
      return () => disposers.provide.push(name)
    },
    effect(callback, label) {
      const dispose = callback()
      calls.effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    }
  }
  return {
    ctx,
    calls,
    disposers,
    enableTabTypes() {
      tabTypesAvailable = true
    },
    enableSlots() {
      slotsAvailable = true
    },
    enableClose() {
      closeAvailable = true
    }
  }
}

// ── 3. behaviour: registration, slots, close handler, disposers ───────────

test('factory 返回 apply/open/parseAddress，apply 在假 ctx 上完成注册', () => {
  const { module } = loadBundle()
  assert.equal(module.name, PACKAGE_ID)
  assert.equal(module.NS, PACKAGE_ID)
  // Cross-realm values (the bundle runs in the vm) are spread into this realm
  // before a structural comparison.
  assert.deepEqual([...module.inject], ['slots'])
  assert.equal(typeof module.apply, 'function')
  assert.equal(typeof module.open, 'function')
  assert.equal(typeof module.parseAddress, 'function')
  assert.equal(typeof module.address, 'function')

  const { ctx, calls, disposers } = createCtx()
  const dispose = module.apply(ctx)
  assert.equal(typeof dispose, 'function')

  // 1. the tab type: id/kind/patterns/canOpen/title/keepMounted
  assert.equal(calls.tabTypes.length, 1)
  const tabType = calls.tabTypes[0]
  assert.equal(tabType.id, KIND)
  assert.equal(tabType.kind, KIND)
  assert.deepEqual([...tabType.patterns], [`${PREFIX}**`])
  assert.equal(tabType.keepMounted, true)
  assert.equal(typeof tabType.title, 'function')
  assert.equal(tabType.canOpen(`${PREFIX}h//w`), true)
  assert.equal(tabType.canOpen('dsh-resource://something-else/x'), false)

  // 2. both slot injections, body then title
  assert.equal(calls.slots.length, 2)
  assert.deepEqual(calls.slots.map((call) => call.target.name), ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
  for (const call of calls.slots) {
    assert.equal(call.target.key, KIND)
    assert.equal(typeof call.component, 'function')
  }

  // 3. the close handler is bound to this kind
  assert.equal(calls.closeHandlers.length, 1)
  assert.equal(calls.closeHandlers[0].kind, KIND)
  assert.equal(typeof calls.closeHandlers[0].handler, 'function')

  // 4. the optional client service
  assert.equal(calls.provided.length, 1)
  assert.equal(calls.provided[0].name, 'sshRemoteTerminal')
  assert.equal(typeof calls.provided[0].value.open, 'function')
  assert.equal(typeof calls.provided[0].value.parseAddress, 'function')
  assert.equal(typeof calls.provided[0].value.address, 'function')

  // 5. the effect owns the install
  assert.equal(calls.effects.length, 1)
  assert.equal(calls.effects[0].label, 'dsh-ssh-remote.terminal-client')

  // 6. the disposer chain releases everything exactly once, in reverse order
  dispose()
  assert.deepEqual(disposers.provide, ['sshRemoteTerminal'])
  assert.deepEqual(disposers.close, [KIND])
  assert.deepEqual(disposers.slot, ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
  assert.equal(disposers.tabType.filter((entry) => entry === 'tab').length, 1)
  assert.doesNotThrow(() => dispose(), 'the disposer is idempotent')
  assert.equal(disposers.provide.length, 1, 'a second dispose must not release anything twice')
})

test('ctx.provide 缺失时只警告一次，不抛错，tab 照常注册', () => {
  const { module } = loadBundle()
  const { ctx, calls } = createCtx()
  ctx.provide = undefined
  const dispose = module.apply(ctx)
  assert.equal(typeof dispose, 'function')
  assert.equal(calls.tabTypes.length, 1, 'the tab still registers without a service registry')
  assert.doesNotThrow(() => dispose())
})

test('注册表后到时按重试链重试；dispose 后不留任何 timer', () => {
  const { module, clock } = loadBundle()
  const harness = createCtx({ tabTypes: false, slots: false, close: false })
  const dispose = module.apply(harness.ctx)
  // Nothing registered yet: the retry chain is pending.
  assert.equal(harness.calls.tabTypes.length, 0)
  assert.equal(harness.calls.closeHandlers.length, 0)
  assert.ok(clock.pending > 0, 'a retry timer must be scheduled')

  // Registries arrive: the next tick completes the registration.
  harness.enableTabTypes()
  harness.enableSlots()
  harness.enableClose()
  clock.drain()
  assert.equal(harness.calls.tabTypes.length, 1)
  assert.equal(harness.calls.slots.length, 2)
  assert.equal(harness.calls.closeHandlers.length, 1)
  assert.equal(clock.pending, 0, 'no timer may outlive a successful registration')

  // Dispose after the retry chain settled: still nothing pending.
  dispose()
  assert.equal(clock.pending, 0)
})

test('dispose 会取消尚未完成的注册重试链', () => {
  const { module, clock } = loadBundle()
  const harness = createCtx({ tabTypes: false, slots: false, close: false })
  const dispose = module.apply(harness.ctx)
  assert.ok(clock.pending > 0)
  dispose()
  assert.equal(clock.pending, 0, 'the pending retry timer must be cleared by the disposer')
  harness.enableTabTypes()
  harness.enableSlots()
  harness.enableClose()
  clock.drain()
  assert.equal(harness.calls.tabTypes.length, 0, 'a disposed install must not register anything')
})

test('open 的地址编解码可往返；无注册表返回 false，有注册表返回 true', () => {
  const { module, clock } = loadBundle()
  const address = module.address('host-1', 'sess-2', '/home/u/项目')
  assert.ok(address.startsWith(PREFIX))
  assert.deepEqual({ ...module.parseAddress(address) }, { hostId: 'host-1', sessionId: 'sess-2', cwd: '/home/u/项目' })
  assert.equal(module.parseAddress('dsh-resource://other/x/y/z'), null)
  assert.equal(module.parseAddress(`${PREFIX}only-two/parts`), null)
  // A session-less address still parses: '' means "create on first mount".
  assert.deepEqual({ ...module.parseAddress(module.address('h', '', '/w')) }, { hostId: 'h', sessionId: '', cwd: '/w' })

  // No sidebar-right registry: refuse without throwing.
  assert.equal(module.open({ hostId: 'h', cwd: '/w' }), false)
  // Incomplete coordinates are refused too.
  assert.equal(module.open({ hostId: 'h' }), false)

  // With a registry the opener schedules and then opens the resource.
  const opened = []
  const { ctx } = createCtx()
  const get = ctx.get
  ctx.get = (name) => {
    if (name === 'sidebarRight') {
      return {
        openResource(address, options) {
          opened.push({ address, options })
        }
      }
    }
    return get(name)
  }
  module.apply(ctx)
  assert.equal(module.open({ hostId: 'h', cwd: '/w' }), true)
  clock.drain()
  assert.equal(opened.length, 1)
  assert.equal(opened[0].address, module.address('h', '', '/w'))
  assert.equal(opened[0].options.kind, KIND)
})

test('close handler 清掉会话并 POST 关闭；无 sessionId 时什么都不做', () => {
  const { module, sandbox, clock } = loadBundle()
  const requests = []
  sandbox.fetch = async (path, init) => {
    requests.push({ path, init })
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }
  const { ctx, calls } = createCtx()
  module.apply(ctx)
  const handler = calls.closeHandlers[0].handler

  // An address without a session id cannot identify a PTY: no request.
  handler('conversation', { contentId: module.address('h', '', '/w') })
  assert.equal(requests.length, 0)
  // A malformed address is ignored as well.
  handler('conversation', { contentId: 'nonsense' })
  assert.equal(requests.length, 0)

  handler('conversation', { contentId: module.address('h', 'sess-9', '/w') })
  clock.drain()
  const close = requests.find((request) => String(request.path).includes('/ssh-remote/terminal/close'))
  assert.ok(close, `expected a close request, got ${JSON.stringify(requests.map((request) => request.path))}`)
  assert.equal(close.init.method, 'POST')
  assert.equal(JSON.parse(close.init.body).id, 'sess-9')
})

test('两处 slot 组件可渲染：body 渲染 60-view 的 xterm 视图并转发 tab 记录', () => {
  const { module, document } = loadBundle()
  const { ctx, calls } = createCtx()
  module.apply(ctx)
  const body = calls.slots[0].component
  const title = calls.slots[1].component

  // M2: the body no longer degrades to a shell div — it renders the view that
  // 60-view.js owns and forwards the sidebar tab record to it. Rendering goes
  // through the fake `h`, so nothing is mounted: no xterm, no DOM. The wiring is
  // what this test pins; the view's own render is covered by the browser pass.
  const address = module.address('h', 's', '/w')
  const actions = { openResource() {} }
  const tree = body({ useTabInfo: () => ({ tab: { id: 't1', contentId: address, visible: false, actions } }) })
  assert.equal(tree.type, module.view, 'the body renders the view exported by 60-view.js')
  assert.equal(typeof tree.type, 'function')
  assert.equal(tree.props.address, address)
  assert.equal(tree.props.visible, false, 'a background tab stays mounted but is marked invisible')
  assert.equal(tree.props.tabId, 't1')
  assert.equal(tree.props.tabActions, actions)

  // `navigation.address` is the other place the Host puts the content address.
  const viaNavigation = body({ useTabInfo: () => ({ tab: { navigation: { address } } }) })
  assert.equal(viaNavigation.props.address, address)
  assert.equal(viaNavigation.props.visible, true, 'visibility defaults to visible')

  // No tab record (or a hook that throws) must not break the render.
  for (const props of [{ useTabInfo: () => null }, { useTabInfo: () => { throw new Error('no host') } }]) {
    const bare = body(props)
    assert.equal(bare.type, module.view)
    assert.equal(bare.props.address, '', 'without a tab record there is no address to show')
    assert.equal(bare.props.tabId, '')
    assert.equal(bare.props.tabActions, null)
  }

  // The title reads the directory name from the address (no Host answer yet).
  const label = title({ useTabInfo: () => ({ tab: { contentId: module.address('h', 's', '/home/me/project') } }) })
  assert.equal(label.type, 'span')
  assert.equal(label.props.className, 'sshR-terminal-title')
  assert.equal(label.children[0], 'project')

  // The stylesheet node was appended to <head> exactly once.
  assert.equal(document.head.children.length, 1)
  assert.equal(document.head.children[0].tagName, 'STYLE')
  assert.ok(String(document.head.children[0].textContent).includes('.sshR-terminal{'))
})

test('轮询调度器：前台长轮询、后台短轮询、forget 与最后一个 detach 的清理', async () => {
  // M2 moved the scheduler into 60-view.js. Nothing else exports it and a real
  // mount needs a DOM + xterm, so the footer exposes `poller` (attach/forget/size)
  // for this test only. Everything below drives the real scheduler functions.
  const { module, sandbox, clock, visibility } = loadBundle()

  // A fetch that stays pending until the test settles it: "in flight" is then a
  // real state and an abort is observable through the request's own signal.
  const requests = []
  sandbox.fetch = (path, init) => {
    const entry = { path, signal: init?.signal || null, aborted: false, settle: null }
    requests.push(entry)
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (error, body) => {
        if (settled) return
        settled = true
        if (error) reject(error)
        else resolve({ ok: true, status: 200, json: async () => body })
      }
      entry.abort = () => {
        entry.aborted = true
        const error = new Error('aborted')
        error.name = 'AbortError'
        finish(error)
      }
      entry.settle = (body) => finish(null, body || {})
      const signal = entry.signal
      if (!signal) return
      if (signal.aborted) entry.abort()
      else signal.addEventListener('abort', entry.abort, { once: true })
    })
  }
  const reads = () => requests.filter((entry) => entry.path.startsWith('/ssh-remote/terminal/read'))
  const seen = []

  // (b) A visible tab long-polls immediately, and the shared visibility listener
  // is installed with the first poller.
  const detachVisible = module.poller.attach({
    sessionId: 'sess-a',
    cursor: 0,
    state: 'live',
    title: 'A',
    delegate: { visible: true, onData: (chunk) => seen.push(chunk) }
  })
  assert.equal(module.poller.size(), 1, 'one session owns exactly one poller')
  assert.equal(visibility.size, 1, 'the shared visibility listener is installed once')
  assert.equal(reads().length, 1)
  assert.match(reads()[0].path, /\?id=sess-a&cursor=0&waitMs=15000$/u, 'a foreground tab uses the long poll')

  // The page-visibility listener really drives the scheduler: hiding aborts the
  // in-flight long poll and starts nothing, showing reconciles from a snapshot
  // first and then restarts the long poll from the snapshot cursor.
  //
  // w7b F-02 (fixed in BOTH scheduler copies: root lib/client/63-terminal-view.js
  // and the split packages/terminal/client/60-view.js): the pause flag is now
  // computed with a pause-independent predicate, so a foreground poller paused
  // mid-long-poll sets `pausedForeground` and the resume path GETs a snapshot
  // before polling again. This test loads the COMMITTED split bundle; root
  // rebuilds that product centrally after this task, so until that rebuild lands
  // the vm below still runs the old scheduler and the resume assertions are red.
  // They pass unchanged after `node packages/terminal/scripts/build-client.mjs`
  // -- do not relax them and do not edit the product by hand.
  visibility.fire(true)
  await flush()
  assert.equal(reads()[0].aborted, true, 'hiding the page aborts the in-flight long poll')
  assert.equal(reads().length, 1, 'a hidden page starts no new read')
  assert.equal(clock.pending, 0, 'a paused scheduler leaves no timer behind')

  visibility.fire(false)
  const snapshots = () => requests.filter((entry) => String(entry.path).startsWith('/ssh-remote/terminal/snapshot'))
  assert.equal(snapshots().length, 1, 'showing the page catches up with a snapshot first')
  assert.equal(reads().length, 1, 'no long poll may interleave with the catch-up snapshot')
  snapshots()[0].settle({ cursor: 5, snapshot: '', state: 'live' })
  await flush()
  assert.equal(reads().length, 2, 'showing the page restarts the poll after the catch-up')
  assert.match(reads()[1].path, /cursor=5&waitMs=15000$/u, 'the next long poll starts from the snapshot cursor')

  // (a) At most one read per session: the second only starts once the first
  // settles, and it resumes from the cursor the packet carried.
  reads()[1].settle({ cursor: 6, data: ['hi'], state: 'live' })
  await flush()
  assert.deepEqual(seen, ['hi'], 'the bytes reach the subscriber')
  assert.equal(reads().length, 3, 'one read per session: no overlap, no duplicate')
  assert.match(reads()[2].path, /cursor=6&waitMs=15000$/u, 'the next poll resumes from the packet cursor')

  // (b) A hidden but mounted tab does not hold a long poll: it short-polls after
  // the gap, outside the global slot budget.
  module.poller.attach({
    sessionId: 'sess-b',
    cursor: 0,
    state: 'live',
    delegate: { visible: false }
  })
  assert.equal(module.poller.size(), 2)
  assert.equal(reads().length, 3, 'a hidden tab does not long poll')
  assert.ok(clock.pending > 0, 'a hidden tab schedules its short-poll gap')
  clock.drain(200, 1000)
  assert.equal(reads().length, 4)
  assert.match(reads()[3].path, /id=sess-b&cursor=0&waitMs=1000$/u, 'a hidden tab short-polls')

  // (c) forget aborts the in-flight read, drops the poller and leaves no timer.
  module.poller.forget('sess-b')
  assert.equal(module.poller.size(), 1, 'forget removes the poller')
  await flush()
  assert.equal(reads()[3].aborted, true, 'forget aborts the in-flight read')
  assert.equal(clock.pending, 1, 'only the surviving session still owns a timer')

  // (d) The last detach uninstalls the shared listener and leaves nothing behind.
  detachVisible()
  assert.equal(module.poller.size(), 0)
  assert.equal(visibility.size, 0, 'the last detach uninstalls the shared visibility listener')
  await flush()
  assert.equal(clock.pending, 0, 'no timer outlives the last view')
})

// ── 4. locale and clipboard ───────────────────────────────────────────────

test('t() 中英双语；未知 key 回退为 key 本身', () => {
  const zh = loadBundle({ lang: 'zh' })
  assert.equal(zh.module.t('terminal.title'), '终端')
  assert.equal(zh.module.t('terminal.dead', { code: 7 }), '远端进程已结束（exit 7）')
  assert.equal(zh.module.t('terminal.missing.key'), 'terminal.missing.key')

  const en = loadBundle({ lang: 'en' })
  assert.equal(en.module.t('terminal.title'), 'Terminal')
  assert.equal(en.module.t('terminal.dead', { code: 7 }), 'Remote process ended (exit 7)')
})

test('语言选择沿用 localStorage 里既有的 dsh-ssh-remote.lang', () => {
  const zh = loadBundle({ lang: 'en', storage: { 'dsh-ssh-remote.lang': 'zh' } })
  assert.equal(zh.module.t('terminal.title'), '终端', 'the saved language wins over navigator.language')
  const en = loadBundle({ lang: 'zh', storage: { 'dsh-ssh-remote.lang': 'en' } })
  assert.equal(en.module.t('terminal.title'), 'Terminal')
})

test('terminalWriteClipboard("") 返回 false 且不碰 DOM', async () => {
  const { module, document } = loadBundle()
  const before = document.created.length
  assert.equal(await module.writeClipboard(''), false)
  assert.equal(await module.writeClipboard(null), false)
  assert.equal(document.created.length, before, 'an empty value must not create a textarea')
})

test('terminalWriteClipboard 非空时走 navigator.clipboard 并解析 true', async () => {
  const { module, sandbox } = loadBundle()
  const written = []
  sandbox.navigator.clipboard = { writeText: async (text) => written.push(text) }
  assert.equal(await module.writeClipboard('hello'), true)
  assert.deepEqual(written, ['hello'])
})

// ── 5. the build script is the only writer of the bundle ──────────────────

test('构建脚本能重建出与提交一致的 bundle（确定性，且不写仓库）', async () => {
  // NOTE (w7b): the two scheduler copies were fixed in this task (root
  // lib/client/63-terminal-view.js and packages/terminal/client/60-view.js), but
  // the committed `packages/terminal/client.js` product is rebuilt centrally by
  // root, not here. Until that rebuild lands, build() into the temp dir yields
  // the fixed bundle, which differs from the committed one, so this freshness
  // test is expected red; do not weaken the comparison or hand-edit the product.
  const script = join(PACKAGE_DIR, 'scripts', 'build-client.mjs')
  const source = readFileSync(script, 'utf8')
  // The script reuses the root build's transforms instead of copying them.
  assert.match(source, /from '\.\.\/\.\.\/\.\.\/scripts\/build-client\.mjs'/u)
  assert.match(source, /stripWholeLineComments/u)
  assert.match(source, /stripCodeIndent/u)
  assert.match(source, /id: '\$\{packageId\}'/u, 'the build asserts the package loader id')
  const { build } = await import(pathToFileURL(script).href)
  const before = readFileSync(BUNDLE_FILE, 'utf8')
  const dir = await mkdtemp(join(tmpdir(), 'dsh-terminal-build-'))
  try {
    // Build into a temp path, never over the tracked bundle: a freshness test
    // must not write the repository it is checking (0.6.0 test-writes-repo fix).
    const result = build({ output: join(dir, 'client.js'), log: false })
    assert.equal(result.bytes, Buffer.byteLength(before))
    assert.equal(readFileSync(result.output, 'utf8'), before, 'the build must be deterministic: rebuild equals the committed bundle')
    assert.equal(readFileSync(BUNDLE_FILE, 'utf8'), before, 'the tracked bundle must be untouched')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
