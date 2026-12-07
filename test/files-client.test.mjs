// `node --test test/files-client.test.mjs`
//
// S4 behaviour test for the split files package. `packages/files/client/*.js` are
// the hand-written parts, `packages/files/client.js` is the concatenated bundle
// the DSH Web shell loads as a classic script through `window.__ModuleLoader__`.
// There is no bundler and no browser here, so this file executes the real bundle
// inside a `node:vm` sandbox that fakes the shell (`window`, `document`,
// `navigator`, storage, timers, `fetch`) and the loader, then applies the module
// to a fake `ctx`. That exercises the real registration code -- two tab types,
// four slot injections, the REMOTE_FILE_KIND close handler, the stylesheet, the
// retry chain, the reverse disposer chain, the address codec, the locale and the
// optional `sshRemoteFiles` service -- with no real timers (the sandbox
// `setTimeout` only queues callbacks and `drain()` runs them) and no network.
//
// Not covered here: a real Web GUI, a real SFTP session, or React rendering.
// Those need a live host and are part of the follow-up wiring task.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { buildStylesheet } from '../packages/files/scripts/build-client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const PACKAGE_DIR = join(ROOT, 'packages', 'files')
const PARTS_DIR = join(PACKAGE_DIR, 'client')
const BUNDLE_FILE = join(PACKAGE_DIR, 'client.js')
const PACKAGE_ID = '@looooong/dsh-ssh-files'

const FILES_KIND = 'ssh-remote-files'
const FILES_ID = 'dsh-ssh-remote-files'
const FILE_KIND = 'ssh-remote-file'
const FILE_ID = 'dsh-ssh-remote-file'
// The two address prefixes are part of the codec contract with the Host side, so
// the test hardcodes them instead of reading them back from the module.
const FILES_PREFIX = 'dsh-resource://ssh-files/'
const FILE_PREFIX = 'dsh-resource://ssh-file/'

const bundle = readFileSync(BUNDLE_FILE, 'utf8')
const partNames = readdirSync(PARTS_DIR)
  .filter((name) => name.endsWith('.js'))
  .sort()
const readPart = (name) => readFileSync(join(PARTS_DIR, name), 'utf8')
const STYLE_PARTS = new Map([
  ['32-styles-system.js', 'CSS_SYSTEM'],
  ['31-styles-atoms.js', 'CSS_ATOMS'],
  ['35-styles-files.js', 'CSS_FILES'],
  ['36-styles-transfers.js', 'CSS_TRANSFERS']
])
const jsPartNames = partNames.filter((name) => !STYLE_PARTS.has(name))
// F-01: the bundle mounts the *filtered* sheet. `31/32-styles-*` still carry the
// aggregate CSS verbatim, so the expected text has to come from the build's own
// stylesheet helper, not from the raw copied shards.
const styleText = buildStylesheet({ dir: PARTS_DIR })

// ── 1. a vm sandbox that behaves like the Web shell ───────────────────────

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
    setInterval() {
      throw new Error('the client bundle must not call setInterval (AGENTS §11)')
    },
    clearInterval() {},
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

/**
 * A minimal DOM: enough for the stylesheet writer and for 84's notice toast.
 * `order` is the shared teardown log the test also fills from the fake ctx, so the
 * disposer test can prove the stylesheet is the LAST thing released.
 */
function createDocument(order = []) {
  const created = []
  const bodyAppends = []
  const element = (tagName) => {
    const node = {
      tagName: String(tagName || '').toUpperCase(),
      style: {},
      attributes: {},
      children: [],
      className: '',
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
        if (this === body) bodyAppends.push(child)
        return child
      },
      removeChild(child) {
        const at = this.children.indexOf(child)
        if (at >= 0) this.children.splice(at, 1)
        child.parentNode = null
        return child
      },
      remove() {
        if (this.attributes['data-dsh-ssh-css']) order.push('style')
        if (this.parentNode) this.parentNode.removeChild(this)
      },
      select() {},
      focus() {},
      click() {}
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
    bodyAppends,
    createElement(tagName) {
      const node = element(tagName)
      return node
    },
    createTextNode: (text) => ({ textContent: String(text) }),
    addEventListener() {},
    removeEventListener() {},
    querySelector(selector) {
      const match = /^style\[data-dsh-ssh-css="(.+)"\]$/u.exec(String(selector || ''))
      if (!match) return null
      return head.children.find((child) => child.attributes['data-dsh-ssh-css'] === match[1]) || null
    },
    querySelectorAll: () => [],
    getElementById: () => null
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
 * `options.lang` drives the locale; `options.fetch` can record API calls.
 */
function loadBundle(options = {}) {
  const clock = createClock()
  const order = []
  const document = createDocument(order)
  const warns = []
  const fetchCalls = []
  const listeners = []
  const storage = new Map(Object.entries(options.storage || {}))
  const sandbox = {
    console: {
      log: () => {},
      info: () => {},
      debug: () => {},
      warn: (...args) => warns.push(args.map(String).join(' ')),
      error: (...args) => warns.push(args.map(String).join(' '))
    },
    setTimeout: (callback, delay) => clock.setTimeout(callback, delay),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (callback) => clock.setInterval(callback),
    clearInterval: (id) => clock.clearInterval(id),
    queueMicrotask,
    Promise,
    JSON,
    Math,
    Date,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Symbol,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    Blob: globalThis.Blob,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    atob: (text) => Buffer.from(String(text), 'base64').toString('binary'),
    btoa: (text) => Buffer.from(String(text), 'binary').toString('base64'),
    document,
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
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
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      platform: 'Win32',
      maxTouchPoints: 0
    },
    location: { protocol: 'http:', href: 'http://127.0.0.1/' },
    fetch: options.fetch || (async (url, init) => {
      fetchCalls.push({ url: String(url), init })
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) }
    }),
    addEventListener(type, handler) {
      listeners.push({ type, handler })
    },
    removeEventListener() {},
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
  vm.runInContext(bundle, sandbox, { filename: 'packages/files/client.js' })
  assert.equal(captured.length, 1, 'the bundle must register exactly one client module')
  assert.equal(captured[0].id, PACKAGE_ID)
  const module = captured[0].factory((name) => {
    if (name === 'react') return REACT
    // DSH primitives are optional: the header tolerates a throw here and degrades
    // to plain elements, which is what the split package must survive.
    throw new Error(`unexpected require(${name})`)
  })
  return { module, sandbox, clock, document, order, warns, fetchCalls, listeners }
}

/** A fake ctx whose registries can be withheld until the retry chain runs. */
function createCtx(options = {}) {
  const order = options.order || []
  const calls = {
    tabTypes: [],
    slots: [],
    closeHandlers: [],
    provided: [],
    effects: [],
    openResource: [],
    openTab: []
  }
  const disposers = { tabType: [], slot: [], close: [], provide: [] }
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
            disposers.tabType.push('tab')
            return () => {
              order.push('tab')
              disposers.tabType.push('tab-dispose')
            }
          }
        }
      }
      if (name === 'slots') {
        if (!slotsAvailable) return null
        return {
          register(target, component) {
            calls.slots.push({ target, component })
            return () => {
              order.push('slot')
              disposers.slot.push(target.name)
            }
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
            return () => {
              order.push('close')
              disposers.close.push(kind)
            }
          },
          openResource(address, opts) {
            calls.openResource.push({ address, opts })
          },
          openTab(kind, opts) {
            calls.openTab.push({ kind, opts })
          }
        }
      }
      return null
    },
    effect(callback, label) {
      const dispose = callback()
      calls.effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    }
  }
  if (options.provide === false) {
    // A host without `ctx.provide`: the service is optional, the tabs are not.
  } else {
    ctx.provide = (name, value) => {
      calls.provided.push({ name, value })
      return () => {
        order.push('service')
        disposers.provide.push(name)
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
    disableTabTypes() {
      tabTypesAvailable = false
    },
    enableSlots() {
      slotsAvailable = true
    }
  }
}

const styleNodes = (document) => document.head.children.filter((child) => Boolean(child.attributes['data-dsh-ssh-css']))

// ── 2. registration, slots, close handler, service (§8.1-§8.3, §8.7, §8.8) ─

test('apply 注册 2 个真实 tab 类型、4 次 slot、关闭处理器与 sshRemoteFiles 服务', () => {
  const { module } = loadBundle()
  assert.equal(module.name, PACKAGE_ID)
  assert.equal(module.NS, PACKAGE_ID)
  assert.deepEqual([...module.inject], ['slots'])
  assert.equal(typeof module.apply, 'function')
  assert.equal(typeof module.t, 'function')
  assert.equal(typeof module.open, 'function')
  assert.equal(typeof module.remoteFilesAddress, 'function')
  assert.equal(typeof module.remoteFileAddress, 'function')
  assert.equal(typeof module.parseRemoteAddress, 'function')

  const env = createCtx()
  const dispose = module.apply(env.ctx)
  assert.equal(typeof dispose, 'function')
  const { calls } = env

  // (1) two tab types, same id/kind/patterns/canOpen shape as the aggregate.
  assert.equal(calls.tabTypes.length, 2)
  const [tree, preview] = calls.tabTypes
  assert.equal(tree.id, FILES_ID)
  assert.equal(tree.kind, FILES_KIND)
  assert.deepEqual([...tree.patterns], [`${FILES_PREFIX}**`])
  assert.equal(tree.canOpen(module.remoteFilesAddress('host-1', '/srv/app')), true)
  assert.equal(tree.canOpen('dsh-resource://something-else/x'), false)
  assert.equal(tree.canOpen(''), false)
  assert.equal(preview.id, FILE_ID)
  assert.equal(preview.kind, FILE_KIND)
  assert.deepEqual([...preview.patterns], [`${FILE_PREFIX}**`])
  const fileAddress = module.remoteFileAddress('host-1', '/srv/app/README.md')
  assert.equal(preview.canOpen(fileAddress), true)
  // The two prefixes must not be confused with each other.
  assert.equal(preview.canOpen(module.remoteFilesAddress('host-1', '/srv/app')), false)
  // Title functions mirror the aggregate: tree title is fixed, preview title is
  // the last path segment and falls back to files.previewTitle.
  assert.equal(typeof tree.title, 'function')
  assert.equal(tree.title(), '文件')
  assert.equal(preview.title(fileAddress), 'README.md')
  assert.equal(preview.title('dsh-resource://ssh-file/'), '预览')

  // (2) four slot injections: body then title, both keys, real components.
  assert.equal(calls.slots.length, 4)
  assert.deepEqual(calls.slots.map((call) => call.target.name), [
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab.title',
    'sidebar.right.pane.tab.title'
  ])
  assert.deepEqual(calls.slots.map((call) => call.target.key), [FILES_ID, FILE_ID, FILES_ID, FILE_ID])
  for (const call of calls.slots) assert.equal(typeof call.component, 'function')
  assert.equal(new Set(calls.slots.map((call) => call.component)).size, 4, 'four distinct components expected')

  // (3) the REMOTE_FILE_KIND close handler is registered by 84, exactly once.
  assert.equal(calls.closeHandlers.length, 1)
  assert.equal(calls.closeHandlers[0].kind, FILE_KIND)
  assert.equal(typeof calls.closeHandlers[0].handler, 'function')

  // (7a) ctx.provide exposes the optional service with the terminal-shaped API.
  assert.equal(calls.provided.length, 1)
  assert.equal(calls.provided[0].name, 'sshRemoteFiles')
  const service = calls.provided[0].value
  assert.equal(service.open, module.open)
  assert.equal(service.parseAddress, module.parseRemoteAddress)
  assert.equal(service.address, module.remoteFilesAddress)

  // The install is owned by the effect the host provides.
  assert.equal(calls.effects.length, 1)
  assert.equal(calls.effects[0].label, 'dsh-ssh-files.client')
  dispose()
})

test('地址编解码往返（前缀硬编码）', () => {
  const { module } = loadBundle()
  const address = module.remoteFilesAddress('host-a', '/srv/项目/a b.txt')
  assert.ok(address.startsWith(FILES_PREFIX), `unexpected files address: ${address}`)
  const decoded = module.parseRemoteAddress(address, FILES_PREFIX)
  assert.deepEqual({ ...decoded }, { hostId: 'host-a', path: '/srv/项目/a b.txt' })
  const fileAddress = module.remoteFileAddress('host-a', '/srv/项目/a b.txt')
  assert.ok(fileAddress.startsWith(FILE_PREFIX), `unexpected file address: ${fileAddress}`)
  assert.deepEqual({ ...module.parseRemoteAddress(fileAddress, FILE_PREFIX) }, { hostId: 'host-a', path: '/srv/项目/a b.txt' })
  // A file address is not a files address and vice versa.
  assert.equal(module.parseRemoteAddress(fileAddress, FILES_PREFIX), null)
  assert.equal(module.parseRemoteAddress(address, FILE_PREFIX), null)
  assert.equal(module.parseRemoteAddress('garbage', FILES_PREFIX), null)
})

test('apply 后 head 里恰好一个样式节点，组合出四块 CSS（无裸色/无占位类）', () => {
  const { module, document } = loadBundle()
  const env = createCtx()
  const dispose = module.apply(env.ctx)
  const nodes = styleNodes(document)
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].attributes['data-dsh-ssh-css'], 'dsh-ssh-files')
  const css = nodes[0].textContent
  // F-01 trimmed the copied aggregate sheet: the two copied shards now embed
  // ~35.7 KiB instead of ~82.5 KiB, so the mounted sheet is ~51 KiB. The lower
  // bound catches a missing shard, the upper bound catches the trim silently
  // reverting to verbatim copies.
  assert.ok(css.length > 45_000, `combined stylesheet looks too small: ${css.length} bytes`)
  assert.ok(css.length < 60_000, `combined stylesheet was not trimmed: ${css.length} bytes`)
  // One selector from each of the four style shards proves all of them were joined.
  for (const selector of ['.dsh-ssh-files{', '.dsh-ssh-files-row{', '.rem-browser{', '.sshR-field{', '.sshR-transfers{']) {
    assert.ok(css.includes(selector), `the combined stylesheet is missing ${selector}`)
  }
  assert.ok(!css.includes('sshR-files-placeholder'), 'the S3 placeholder CSS must be gone')
  // AGENTS §4: tokens only, no hardcoded colours.
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/iu)
  assert.doesNotMatch(css, /oklch\(/iu)
  dispose()
})

test('remoteFilesTabReady：注册后 open() 能打开 tab；未注册时只提示不上屏', () => {
  // (4a) ready: the exported open() puts the tree tab on screen.
  {
    const { module, clock } = loadBundle()
    const env = createCtx()
    const dispose = module.apply(env.ctx)
    assert.equal(module.open({ nativeWorkspaceId: 'w1', hostId: 'h1', remotePath: '/srv/a' }), true)
    clock.drain()
    assert.equal(env.calls.openResource.length, 1)
    assert.equal(env.calls.openResource[0].address, module.remoteFilesAddress('h1', '/srv/a'))
    assert.equal(env.calls.openResource[0].opts.kind, FILES_KIND)
    // (4b) after unload the readiness bit is false again: open() must not register
    // a tab any more (the runtime ctx is gone, so it falls back to the notice).
    dispose()
    assert.equal(module.open({ nativeWorkspaceId: 'w1', hostId: 'h1', remotePath: '/srv/a' }), true)
    clock.drain()
    assert.equal(env.calls.openResource.length, 1, 'open() after dispose must not open a tab')
  }
  // (4c) never registered: open() retries briefly and then shows the notice.
  {
    const { module, clock, document } = loadBundle()
    const env = createCtx({ tabTypes: false })
    const dispose = module.apply(env.ctx)
    assert.equal(env.calls.tabTypes.length, 0)
    assert.equal(module.open({ nativeWorkspaceId: 'w1', hostId: 'h1', remotePath: '/srv/a' }), true)
    clock.drain()
    assert.equal(env.calls.openResource.length, 0, 'without the tab registry open() must not open a tab')
    assert.equal(env.calls.openTab.length, 0)
    const notices = document.bodyAppends.filter((child) => child.className === 'sshR-files-notice')
    assert.equal(notices.length, 1, 'the user gets one "files unavailable" notice')
    assert.ok(notices[0].textContent.length > 0)
    dispose()
  }
})

// ── 3. retry chain and disposer order (§8.5, §8.6) ────────────────────────

test('sidebarRightTabs 一开始拿不到：排 1 个重试 timer，卸载后队列为空', () => {
  const { module, clock } = loadBundle()
  const env = createCtx({ tabTypes: false })
  const dispose = module.apply(env.ctx)
  assert.equal(clock.pending, 1, 'exactly one retry timer is pending')
  assert.equal(env.calls.tabTypes.length, 0)
  dispose()
  assert.equal(clock.pending, 0, 'the disposer must clear the retry timer (AGENTS §11)')
})

test('重试链在注册表出现后完成注册，之后不再排 timer', () => {
  const { module, clock } = loadBundle()
  const env = createCtx({ tabTypes: false })
  const dispose = module.apply(env.ctx)
  assert.equal(clock.pending, 1)
  env.enableTabTypes()
  clock.drain()
  assert.equal(env.calls.tabTypes.length, 2, 'the retry attempt registers both tab types')
  assert.equal(clock.pending, 0, 'a successful registration stops the retry chain')
  dispose()
  assert.equal(clock.pending, 0)
})

test('disposer 逆序释放（服务 → tab → 样式），幂等，并清掉 runtimeCtx', () => {
  const { module, clock, document, order } = loadBundle()
  const env = createCtx({ order })
  const dispose = module.apply(env.ctx)
  assert.equal(env.calls.provided.length, 1)
  assert.equal(styleNodes(document).length, 1)

  dispose()
  // Reverse install order: the service goes first, the stylesheet goes last.
  assert.equal(order[0], 'service')
  assert.equal(order[order.length - 1], 'style')
  assert.equal(order.filter((entry) => entry === 'style').length, 1)
  assert.equal(order.filter((entry) => entry === 'slot').length, 4)
  assert.equal(order.filter((entry) => entry === 'tab').length, 2)
  assert.equal(styleNodes(document).length, 0, 'the disposer removes the stylesheet node')
  assert.deepEqual(env.disposers.provide, ['sshRemoteFiles'])
  assert.deepEqual(env.disposers.close, [])

  // Idempotent: a second dispose neither throws nor releases anything twice.
  assert.doesNotThrow(() => dispose())
  assert.equal(order.filter((entry) => entry === 'style').length, 1)
  assert.equal(order.filter((entry) => entry === 'service').length, 1)

  // runtimeCtx was cleared: open() no longer reaches the sidebar registry.
  module.open({ nativeWorkspaceId: 'w1', hostId: 'h1', remotePath: '/srv/a' })
  clock.drain()
  assert.equal(env.calls.openResource.length, 0)
})

test('ctx.provide 不存在时只 warn 一次、不抛，tab 照常注册', () => {
  const { module, warns } = loadBundle()
  const env = createCtx({ provide: false })
  const dispose = module.apply(env.ctx)
  assert.equal(env.calls.tabTypes.length, 2, 'the tabs do not depend on ctx.provide')
  assert.equal(env.calls.provided.length, 0)
  assert.ok(warns.some((line) => line.includes('ctx.provide')), `expected a ctx.provide warning, got ${warns.join(' | ')}`)
  dispose()
  // The warning is emitted once per bundle lifetime, not on every apply.
  const second = createCtx({ provide: false })
  const disposeSecond = module.apply(second.ctx)
  assert.equal(warns.filter((line) => line.includes('ctx.provide')).length, 1)
  disposeSecond()
})

// ── 4. locale completeness and class coverage (§8.9, §8.10) ───────────────

/** Every `'key':` defined for one language across the split parts. */
function collectDictKeys() {
  const keys = { zh: new Set(), en: new Set() }
  let language = ''
  for (const name of partNames) {
    const source = readPart(name)
    for (const line of source.split('\n')) {
      const code = line.trim()
      if (/^zh: \{$/u.test(code)) { language = 'zh'; continue }
      if (/^en: \{$/u.test(code)) { language = 'en'; continue }
      const assign = /^Object\.assign\(DICT\.(zh|en), \{$/u.exec(code)
      if (assign) { language = assign[1]; continue }
      if (!language) continue
      if (code === '}' || code === '},' || code === '})') { language = ''; continue }
      const key = /^'([^']+)':/u.exec(code)
      if (key) keys[language].add(key[1])
    }
  }
  return keys
}

test('语言包完整：所有 t() 字面量 key 在 zh 与 en 都存在', () => {
  const keys = collectDictKeys()
  const used = new Set()
  for (const name of jsPartNames) {
    for (const line of readPart(name).split('\n')) {
      if (/^\s*\/\//u.test(line)) continue
      for (const match of line.matchAll(/\bt\('([^']+)'/gu)) used.add(match[1])
    }
  }
  assert.ok(used.size > 80, `the scan must actually find the t() keys, found ${used.size}`)
  const missingZh = [...used].filter((key) => !keys.zh.has(key)).sort()
  const missingEn = [...used].filter((key) => !keys.en.has(key)).sort()
  assert.deepEqual(missingZh, [], `t() keys missing from DICT.zh: ${missingZh.join(', ')}`)
  assert.deepEqual(missingEn, [], `t() keys missing from DICT.en: ${missingEn.join(', ')}`)
  // Both languages must stay paired: a one-sided key is the aggregate's i18n-parity failure.
  const zhOnly = [...keys.zh].filter((key) => !keys.en.has(key)).sort()
  const enOnly = [...keys.en].filter((key) => !keys.zh.has(key)).sort()
  assert.deepEqual(zhOnly, [], `keys only in DICT.zh: ${zhOnly.join(', ')}`)
  assert.deepEqual(enOnly, [], `keys only in DICT.en: ${enOnly.join(', ')}`)
})

test('类名覆盖：JS 里用到的 sshR-* / rem-* 类在 installFilesStyles() 的 CSS 里都有选择器', () => {
  // `sshR-seg` is the prefix of an element id (`props.id || `sshR-seg-${uid}``), not
  // a class; it has no selector by design. Assert that it really is only an id, so
  // a future real class under that name cannot slip through this exemption.
  const idOnly = new Set(['sshR-seg'])
  const used = new Map()
  for (const name of jsPartNames) {
    for (const line of readPart(name).split('\n')) {
      if (/^\s*\/\//u.test(line)) continue
      for (const match of line.matchAll(/(?<![-\w$])((?:sshR|rem)-[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)/gu)) {
        const token = match[1]
        if (idOnly.has(token)) {
          assert.match(line, /props\.id \|\| `sshR-seg-\$\{/u, `${token} must only be an element id`)
          continue
        }
        if (!used.has(token)) used.set(token, new Set())
        used.get(token).add(name)
      }
    }
  }
  // The bundle mounts exactly this text as its stylesheet.
  const { module, document } = loadBundle()
  const env = createCtx()
  const dispose = module.apply(env.ctx)
  const css = styleNodes(document)[0].textContent
  dispose()
  assert.ok(used.size > 100, `the scan must actually find the classes, found ${used.size}`)
  const uncovered = [...used].filter(([token]) => !new RegExp(`\\.${token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?![\\w-])`, 'u').test(css))
  assert.deepEqual(uncovered.map(([token]) => token), [], 'classes without a selector (bare styles)')
  // The scanned text and the mounted text must be the same source of truth.
  assert.equal(css, styleText)
})

// ── 5. bundle hygiene (§8.11, §8.12) ─────────────────────────────────────

test('bundle 不跨包引用终端包，且 20-api 的 api 别名就是 filesFetchJson', () => {
  assert.ok(bundle.length > 150_000, `the bundle looks too small: ${bundle.length} bytes`)
  assert.ok(!bundle.includes('sshRemoteTerminal'), 'the split files bundle must not name the terminal service')
  assert.ok(!bundle.includes('@looooong/dsh-ssh-terminal'), 'the split files bundle must not reference the terminal package')
  assert.ok(!bundle.includes('lib/client/'), 'the split bundle must not reference the aggregate client parts')
  assert.ok(bundle.includes("ctx.provide('sshRemoteFiles'"), 'the files service is provided under its own name')

  // `const api = filesFetchJson` keeps every copied 83/84 call site (`api(method,
  // path, body)`) verbatim. The alias lives in the shared factory scope, so the
  // static check is the honest one: the declaration exists once, is not wrapped in
  // another function, and no shard shadows it with a different implementation.
  const apiPart = readPart('20-api.js')
  assert.match(apiPart, /^ {4}const api = filesFetchJson$/mu)
  // The prose above the declaration names the alias too, so count only the
  // declaration line itself (exact indentation, nothing else on the line).
  assert.equal(apiPart.match(/^ {4}const api = filesFetchJson$/gmu).length, 1)
  assert.match(apiPart, /function filesFetchJson\(/u)
  for (const name of partNames) {
    assert.doesNotMatch(readPart(name), /^(?:const|let|var|function) api\b/mu, `${name} must not redeclare api`)
  }
  // The bundle text carries the alias exactly once, right after the helper.
  assert.equal(bundle.match(/^const api = filesFetchJson$/gmu).length, 1)
})
