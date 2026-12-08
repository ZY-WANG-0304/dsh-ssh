// C7/F-02: the terminal vendor is a package-local chunk, loaded on demand.
//
// Three contracts are pinned here:
//   1. the build emits `lib/client.xterm.js` next to `lib/client.js`, deterministically,
//      and the bundle carries none of the ~290 KB UMD bytes;
//   2. the chunk registers through the DSH client module system and materializes
//      xterm.js + addon-fit (the same shape `require.async()` resolves with), and
//      it is safe to execute AGAIN in the same page realm -- DSH hot reload
//      re-fetches the chunk after a plugin rebuild (w5a-chunk F1);
//   3. 05-vendor-xterm.js loads it once per page, retries after a failure, recovers
//      from the vendor a previous execution parked globally, accepts the eager
//      `packages/client` twin shape, falls back to a plain script tag on a shell
//      without `require.async`, fails visibly (retryable status) when no path
//      works, and always reports a broken eager shape as a promise rejection (w5a
//      F7), never as a synchronous throw;
//   4. the page-level ready notification (w6-engine-ux F8): a successful load
//      wakes every waiting tab once (a failed tab follows another tab's retry),
//      a failed load does not notify, and Retry drops a stalled single-flight
//      request so the next attempt really re-fetches;
//   5. the view's bounded wait (w6-engine-ux F8): a stalled load becomes a
//      retryable failure after TERMINAL_ENGINE_LOAD_TIMEOUT_MS without cancelling
//      the load, a failure clears the deadline, a late success still heals the
//      tab, and the mount-effect cleanup drops the timer and subscription.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

import { build } from '../scripts/build-client.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(path.join(repoRoot, file), 'utf8')
const VIEW = read('lib/client/63-terminal-view.js')
const TAB = read('lib/client/61-terminal-tab.js')
const VENDOR = read('lib/client/05-vendor-xterm.js')
const BUNDLE = read('lib/client.js')
const CHUNK = read('lib/client.xterm.js')

// ── the part under test as a function scope ────────────────────────────────
//
// The part is a slice of the bundle factory body, so it is evaluated inside one
// function that receives what the factory would have in scope: `require` (the
// module system's require, with `.async`), `name` (the loader module id), and the
// two vendored bindings (present only in the eager `packages/client` twin).
function vendorScope({ requireAsync, boot, document, eager, timers } = {}) {
  const body = VENDOR.split('\n').slice(1).join('\n')
  // The plain-script fallback arms a bounded request deadline (w7b-chunk F-05).
  // Tests inject deterministic timers so the 20 s case costs one tick, never a
  // real wait; the `require.async` and eager paths never touch a timer.
  const sandbox = { __DSH_BOOT__: boot, document }
  if (timers) {
    sandbox.setTimeout = timers.setTimeout
    sandbox.clearTimeout = timers.clearTimeout
  }
  const context = vm.createContext(sandbox)
  const wrapper = `(function (require, name, __vendorXterm, __vendorFit) {\n${body}\n` +
    'return { loadTerminalVendor, terminalVendorReady, terminalVendorChunkUrl, onTerminalVendorReady, terminalVendorRetryLoad }\n})'
  const factory = new vm.Script(wrapper, { filename: '05-vendor-xterm.js' }).runInContext(context)
  const requireFn = () => {}
  if (requireAsync) requireFn.async = requireAsync
  const api = factory(requireFn, '@looooong/dsh-ssh', eager?.__vendorXterm, eager?.__vendorFit)
  // The part reads its own realm's `globalThis`; the context lets a test park the
  // chunk exports there, exactly like the real chunk script does.
  api.context = context
  return api
}

/** Extract one top-level `function name(...) { ... }` declaration verbatim. */
function viewFunction(name) {
  const start = VIEW.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `function ${name} not found in 63-terminal-view.js`)
  const bodyStart = VIEW.indexOf('{', start)
  let depth = 0
  for (let at = bodyStart; at < VIEW.length; at += 1) {
    const char = VIEW[at]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return VIEW.slice(start, at + 1)
    }
  }
  throw new Error(`function ${name} has no closing brace`)
}

/** Deterministic timers: the watchdog is exercised without waiting 20 s. */
function fakeTimers() {
  let sequence = 0
  const pending = new Map()
  return {
    setTimeout(callback, delay) {
      sequence += 1
      pending.set(sequence, { callback, delay })
      return sequence
    },
    clearTimeout(id) { pending.delete(id) },
    pending: () => pending.size,
    tick(ms) {
      for (const [id, entry] of [...pending.entries()]) {
        if (entry.delay > ms) continue
        pending.delete(id)
        entry.callback()
      }
    }
  }
}

/** The watchdog function alone, in a vm realm with the fake timer pair. */
function watchRuntime() {
  const timers = fakeTimers()
  const context = vm.createContext({ setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout })
  new vm.Script(viewFunction('terminalEngineWatch'), { filename: '63-terminal-view.js' }).runInContext(context)
  return { watch: context.terminalEngineWatch, timers }
}

/** Let promise continuations (including cross-realm ones) run. */
const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolveFn, rejectFn) => {
    resolve = resolveFn
    reject = rejectFn
  })
  return { promise, resolve, reject }
}

const xterm = { Terminal: class Terminal {} }
const fit = { FitAddon: class FitAddon {} }
const chunkExports = { __vendorXterm: xterm, __vendorFit: fit }

// ── build output contract ──────────────────────────────────────────────────

test('the build emits the bundle and the on-demand chunk deterministically', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-xterm-chunk-'))
  try {
    // Two DIFFERENT output directories: the chunk is always written into the
    // bundle's directory, so building both into one directory would compare the
    // same file with itself (the old fixture bug found by w5a-chunk F3).
    const firstDir = path.join(dir, 'first')
    const secondDir = path.join(dir, 'second')
    mkdirSync(firstDir)
    mkdirSync(secondDir)
    const first = build({ output: path.join(firstDir, 'client.js'), log: false })
    const second = build({ output: path.join(secondDir, 'client.js'), log: false })
    assert.ok(first.chunk, 'the build must report the generated chunk')
    assert.equal(path.basename(first.chunk.output), 'client.xterm.js')
    assert.equal(first.chunk.output, path.join(firstDir, 'client.xterm.js'))
    assert.notEqual(first.chunk.output, second.chunk.output, 'the determinism fixture must build into two roots')
    assert.equal(readFileSync(first.chunk.output, 'utf8'), readFileSync(second.chunk.output, 'utf8'), 'chunk builds must be byte-identical')
    assert.equal(readFileSync(first.output, 'utf8'), readFileSync(second.output, 'utf8'), 'bundle builds must be byte-identical')
    assert.equal(second.chunk.bytes, first.chunk.bytes)
    // The chunk carries the vendor bytes; the bundle lost them.
    assert.ok(first.chunk.bytes > 250_000, `chunk too small: ${first.chunk.bytes} B`)
    assert.ok(first.bytes < 900_000, `bundle too big: ${first.bytes} B`)
    // The committed artifacts are the source of truth for the next assertion.
    assert.equal(first.chunk.bytes, Buffer.byteLength(CHUNK), 'committed chunk is stale: run npm run build:client')
    assert.equal(first.bytes, Buffer.byteLength(BUNDLE), 'committed bundle is stale: run npm run build:client')
    assert.doesNotThrow(() => new vm.Script(readFileSync(first.chunk.output, 'utf8')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the chunk registers one factory per chunk file and materializes the engine', () => {
  const registrations = []
  const context = vm.createContext({
    window: { __ModuleLoader__: { load: (value) => registrations.push(value) } },
    document: { createElement: () => ({}), head: { appendChild() {} } },
    navigator: { userAgent: 'node', platform: 'win32' }
  })
  new vm.Script(CHUNK, { filename: 'client.xterm.js' }).runInContext(context)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].id, '@looooong/dsh-ssh')
  assert.equal(registrations[0].chunk, 'client.xterm.js')
  const exported = registrations[0].factory()
  assert.equal(typeof exported.__vendorXterm.Terminal, 'function')
  assert.equal(typeof exported.__vendorFit.FitAddon, 'function')
  // The plain-script fallback reads the same object: it is parked before the
  // module-system registration, so a shell that rejects the `chunk` field still
  // gets the engine.
  assert.equal(vm.runInContext('globalThis.__dshSshTerminalVendor', context), exported)
})

// ── the loader contract ────────────────────────────────────────────────────

test('the committed chunk can execute twice in the same page realm (DSH hot reload)', () => {
  // DSH's HMR invalidates the module entry and re-fetches the chunk at the new
  // revision, executing it AGAIN in the same realm (w5a-chunk F1). A top-level
  // `const exported = {}` used to throw `Identifier 'exported' has already been
  // declared` at parse time, so the terminal stayed broken until a page reload.
  const registrations = []
  const context = vm.createContext({
    window: { __ModuleLoader__: { load: (value) => registrations.push(value) } },
    document: { createElement: () => ({}), head: { appendChild() {} } },
    navigator: { userAgent: 'node', platform: 'win32' }
  })
  const script = new vm.Script(CHUNK, { filename: 'client.xterm.js' })
  script.runInContext(context)
  assert.equal(registrations.length, 1)
  const firstExport = registrations[0].factory()
  assert.equal(typeof firstExport.__vendorXterm.Terminal, 'function')
  // A hot reload re-executes the same script text in the same page realm.
  assert.doesNotThrow(() => script.runInContext(context), 'the chunk must be re-executable after an HMR refetch')
  assert.equal(registrations.length, 2, 'the second execution registers its factory again')
  const secondExport = registrations[1].factory()
  assert.equal(typeof secondExport.__vendorXterm.Terminal, 'function')
  assert.equal(typeof secondExport.__vendorFit.FitAddon, 'function')
  // Zero top-level lexical declarations: re-declaring a name the chunk used at the
  // top level must not collide with the page realm.
  assert.doesNotThrow(() => new vm.Script('const exported = 1').runInContext(context))
  assert.equal(vm.runInContext('typeof __vendorXterm', context), 'undefined', 'the chunk must not declare bindings in the page realm')
  assert.equal(vm.runInContext('typeof __vendorFit', context), 'undefined')
  // The global fallback is refreshed to the newest execution's exports.
  assert.equal(vm.runInContext('globalThis.__dshSshTerminalVendor', context), secondExport)
})

test('the loader fetches the chunk once per page and caches the normalized engine', async () => {
  const calls = []
  const scope = vendorScope({
    requireAsync: async (specifier) => {
      calls.push(specifier)
      return chunkExports
    }
  })
  assert.equal(scope.terminalVendorReady(), null, 'nothing is ready before the first use')
  const first = scope.loadTerminalVendor()
  const second = scope.loadTerminalVendor()
  assert.equal(first, second, 'concurrent mounts share one in-flight load')
  const engine = await first
  assert.deepEqual(calls, ['./client.xterm.js'], 'exactly one chunk request, through require.async')
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.equal(engine.FitAddon, fit.FitAddon)
  assert.equal(scope.terminalVendorReady(), engine, 'later tabs read the cache instead of fetching again')
  assert.equal(await scope.loadTerminalVendor(), engine)
})

test('the eager packages/client twin shape needs no chunk request at all', async () => {
  let requested = 0
  const scope = vendorScope({
    requireAsync: async () => { requested += 1; return chunkExports },
    eager: { __vendorXterm: xterm, __vendorFit: fit }
  })
  const engine = await scope.loadTerminalVendor()
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.equal(requested, 0, 'an inlined twin must not fetch a chunk')
})

test('a failed chunk load rejects, stays retryable and succeeds on the next attempt', async () => {
  let attempts = 0
  const scope = vendorScope({
    requireAsync: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('offline')
      return chunkExports
    }
  })
  await assert.rejects(scope.loadTerminalVendor(), /offline/u)
  assert.equal(scope.terminalVendorReady(), null, 'a failure must not poison the cache')
  const engine = await scope.loadTerminalVendor()
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.equal(attempts, 2, 'the retry performs a fresh load')
})

test('a malformed chunk export is a readable error, not a broken terminal', async () => {
  const scope = vendorScope({ requireAsync: async () => ({ __vendorXterm: {} }) })
  await assert.rejects(scope.loadTerminalVendor(), /exported no xterm Terminal/u)
})

test('a failed require.async recovers from the vendor a previous execution parked globally', async () => {
  // HMR scenario: the first execution of the chunk on this page succeeded and
  // parked its exports on `__dshSshTerminalVendor`; the module was then invalidated
  // and re-fetch/re-execution fails. The loader must fall back to the parked
  // vendor instead of leaving the terminal permanently failed (w5a-chunk F1).
  let attempts = 0
  const notified = []
  const scope = vendorScope({
    requireAsync: async () => {
      attempts += 1
      throw new Error('hot reload broke the chunk re-execution')
    }
  })
  scope.onTerminalVendorReady(() => notified.push('ready'))
  await assert.rejects(scope.loadTerminalVendor(), /hot reload broke/u, 'a fresh page has no parked vendor')
  assert.deepEqual(notified, [], 'the rejected attempt is not a ready event')
  assert.equal(scope.terminalVendorReady(), null, 'the failed attempt must not poison the cache')
  // The previous (successful) execution of this chunk left its exports here.
  scope.context.__dshSshTerminalVendor = chunkExports
  const engine = await scope.loadTerminalVendor()
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.equal(engine.FitAddon, fit.FitAddon)
  assert.equal(attempts, 2, 'the retry still performs a fresh load attempt before using the fallback')
  assert.equal(scope.terminalVendorReady(), engine, 'the recovered engine is cached for later tabs')
  assert.deepEqual(notified, ['ready'], 'the recovery publishes the engine to every waiting tab')
  assert.equal(await scope.loadTerminalVendor(), engine)
})

test('a malformed parked global is not used as a recovery source', async () => {
  const scope = vendorScope({ requireAsync: async () => { throw new Error('offline') } })
  scope.context.__dshSshTerminalVendor = { __vendorXterm: {} }
  await assert.rejects(scope.loadTerminalVendor(), /offline/u, 'the original transport error must win')
})

// ── page-level ready notification (w6-engine-ux F8) ────────────────────────
//
// A tab that already failed cannot notice a later success through its own load
// promise (it settled rejected). The page-level notification is what lets it
// follow another tab's retry, or the stalled request finally landing.

test('a successful load notifies every waiting tab exactly once', async () => {
  const scope = vendorScope({ requireAsync: async () => chunkExports })
  const calls = []
  scope.onTerminalVendorReady(() => calls.push('first'))
  scope.onTerminalVendorReady(() => calls.push('second'))
  const engine = await scope.loadTerminalVendor()
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.deepEqual(calls.sort(), ['first', 'second'])
  await scope.loadTerminalVendor()
  assert.equal(calls.length, 2, 'a cache hit must not notify again')
})

test('a failed load does not notify, and the next successful retry does', async () => {
  let attempts = 0
  const scope = vendorScope({
    requireAsync: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('offline')
      return chunkExports
    }
  })
  const calls = []
  // Subscribed while still loading: this is exactly the failed tab's shape.
  scope.onTerminalVendorReady(() => calls.push('ready'))
  await assert.rejects(scope.loadTerminalVendor(), /offline/u)
  assert.deepEqual(calls, [], 'a failure is not a ready notification')
  const engine = await scope.loadTerminalVendor()
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.deepEqual(calls, ['ready'], 'the retry that succeeds wakes every waiting tab')
})

test('unsubscribing stops the ready notification, and one throwing listener starves nobody', async () => {
  const scope = vendorScope({ requireAsync: async () => chunkExports })
  let calls = 0
  const unsubscribe = scope.onTerminalVendorReady(() => { calls += 1 })
  unsubscribe()
  unsubscribe() // idempotent
  scope.onTerminalVendorReady(() => { throw new Error('a listener bug must not break the page') })
  scope.onTerminalVendorReady(() => { calls += 1 })
  await scope.loadTerminalVendor()
  assert.equal(calls, 1, 'only the still-subscribed listener ran')
})

test('a stalled request is dropped by Retry so the next attempt issues a fresh request', async () => {
  // w6-engine-ux: the view's deadline never cancels the load, so without this the
  // single-flight slot would keep returning the same hung promise forever and the
  // Retry button could not do anything.
  let calls = 0
  const scope = vendorScope({
    requireAsync: () => {
      calls += 1
      if (calls === 1) return new Promise(() => {}) // a request that never settles
      return Promise.resolve(chunkExports)
    }
  })
  const stalled = scope.loadTerminalVendor()
  assert.equal(typeof stalled?.then, 'function')
  scope.terminalVendorRetryLoad()
  const engine = await scope.loadTerminalVendor()
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.equal(calls, 2, 'the retry issued a fresh chunk request instead of re-waiting on the stalled one')
  assert.equal(scope.terminalVendorReady(), engine)
})

test('a malformed eager vendor is a promise rejection, never a synchronous throw', async () => {
  // w5a-chunk F7: the view does `void loadTerminalVendor().then(...).catch(...)`,
  // so a synchronous throw in terminalVendorBundled() bypassed its failure UI.
  const cases = [
    [{ __vendorXterm: {}, __vendorFit: fit }, /exported no xterm Terminal/u],
    [{ __vendorXterm: xterm, __vendorFit: {} }, /exported no FitAddon/u]
  ]
  for (const [eager, expected] of cases) {
    const scope = vendorScope({ requireAsync: async () => chunkExports, eager })
    let pending
    assert.doesNotThrow(() => { pending = scope.loadTerminalVendor() }, 'the loader must always return a promise')
    assert.equal(typeof pending?.then, 'function')
    await assert.rejects(pending, expected)
    assert.equal(scope.terminalVendorReady(), null, 'a shape error must not be cached as an engine')
  }
})

// ── the plain-script fallback's bounded request (w7b-chunk F-05) ───────────
//
// A shell without require.async loads the chunk with a plain <script> tag. A tag
// that fires NEITHER load nor error (a proxy swallowing the response) used to
// leave its promise pending forever and the element in <head>; every Retry then
// appended another same-URL tag. The loader owns a bounded request now: it
// rejects at a deadline, detaches its own marked element, and Retry detaches
// leftover nodes without pretending to cancel a request that has no abort handle.
const SCRIPT_BOOT = {
  entries: [{ id: '@looooong/dsh-ssh', url: 'plugins/??@looooong/dsh-ssh/client.js&rev=abc123', rev: 'abc123' }]
}
const SCRIPT_URL = 'plugins/@looooong/dsh-ssh/client.xterm.js?rev=abc123'
const SCRIPT_MARK = 'data-dsh-ssh-terminal-vendor-chunk'

/** The loader's script deadline, read from the part so the test cannot drift. */
function scriptDeadlineMs() {
  const match = /const TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS = ([\d_]+)/u.exec(VENDOR)
  assert.ok(match, '05-vendor-xterm.js must bound the plain-script fallback with TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS')
  const timeoutMs = Number(match[1].replace(/_/gu, ''))
  assert.ok(timeoutMs > 0 && timeoutMs <= 60_000, `script deadline ${timeoutMs} ms is not a sane bound`)
  return timeoutMs
}

/**
 * A fake <head>/<script> pair. `live()` is how many loader-created elements are
 * still in the document; `created` carries the fake elements for event playback.
 */
function scriptDocument() {
  const head = []
  const created = []
  const document = {
    createElement(tag) {
      assert.equal(tag, 'script')
      const script = {
        attributes: {},
        eventHandlers: {},
        removed: 0,
        setAttribute(name, value) { this.attributes[name] = String(value) },
        getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null },
        addEventListener(type, handler) { this.eventHandlers[type] = handler },
        remove() {
          this.removed += 1
          const index = head.indexOf(this)
          if (index >= 0) head.splice(index, 1)
        }
      }
      created.push(script)
      return script
    },
    head: { appendChild(node) { head.push(node) } }
  }
  return { document, created, head, live: () => head.filter((node) => created.includes(node)).length }
}

/** Tracks settlement without leaving the rejection unhandled. */
function trackSettlement(promise) {
  const state = { settled: false }
  promise.then(() => { state.settled = true }, () => { state.settled = true })
  return state
}

test('without require.async the chunk URL is derived from the boot graph and scripted', async () => {
  const url = vendorScope({ boot: SCRIPT_BOOT }).terminalVendorChunkUrl('@looooong/dsh-ssh')
  assert.equal(url, SCRIPT_URL)

  // The real chunk parks its exports on the page global before registering; the
  // fallback path reads that after the script's load event.
  const timers = fakeTimers()
  const page = scriptDocument()
  const scope = vendorScope({ boot: SCRIPT_BOOT, document: page.document, timers })
  const pending = scope.loadTerminalVendor()
  assert.equal(page.live(), 1, 'the fallback appends one script tag')
  assert.equal(page.created[0].src, SCRIPT_URL)
  scope.context.__dshSshTerminalVendor = chunkExports
  page.created[0].eventHandlers.load()
  const engine = await pending
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.equal(page.live(), 0, 'a loaded chunk script is detached')
  assert.equal(timers.pending(), 0, 'a settled request clears its deadline')
})

test('a chunk script that never settles times out with a readable error and leaves no element behind', async () => {
  const timers = fakeTimers()
  const page = scriptDocument()
  const scope = vendorScope({ boot: SCRIPT_BOOT, document: page.document, timers })
  const pending = scope.loadTerminalVendor()
  const state = trackSettlement(pending)
  const script = page.created[0]
  assert.equal(page.live(), 1)
  assert.equal(script.getAttribute(SCRIPT_MARK), '', 'the node is marked, so only this loader may ever detach it')
  const deadline = scriptDeadlineMs()
  timers.tick(deadline)
  await assert.rejects(pending, (error) => {
    assert.match(error.message, /terminal engine chunk/u)
    assert.ok(error.message.includes(`timed out after ${deadline} ms`), error.message)
    assert.ok(error.message.includes(SCRIPT_URL), error.message)
    return true
  })
  await flushMicrotasks()
  assert.equal(state.settled, true)
  assert.equal(script.removed, 1, 'the hung node is detached exactly once')
  assert.equal(page.live(), 0, 'no script element is left in <head>')
  assert.equal(timers.pending(), 0, 'the deadline is not left armed')
  assert.equal(scope.terminalVendorReady(), null, 'a timeout must not poison the cache')
})

test('a chunk script error rejects with the failing URL, detaches its node and stays retryable', async () => {
  const timers = fakeTimers()
  const page = scriptDocument()
  const scope = vendorScope({ boot: SCRIPT_BOOT, document: page.document, timers })
  const pending = scope.loadTerminalVendor()
  const script = page.created[0]
  script.eventHandlers.error()
  await assert.rejects(pending, (error) => {
    assert.ok(error.message.includes('terminal engine chunk failed to load'), error.message)
    assert.ok(error.message.includes(SCRIPT_URL), error.message)
    return true
  })
  assert.equal(script.removed, 1)
  assert.equal(page.live(), 0)
  assert.equal(timers.pending(), 0)
  assert.equal(scope.terminalVendorReady(), null)
  // The rejection cleared the single-flight slot: the next load is a fresh request.
  const retry = scope.loadTerminalVendor()
  assert.equal(page.live(), 1, 'the retry appends exactly one new script')
  scope.context.__dshSshTerminalVendor = chunkExports
  page.created[1].eventHandlers.load()
  assert.equal((await retry).XTerm, xterm.Terminal)
})

test('Retry detaches a hung chunk script instead of stacking a second element', async () => {
  const timers = fakeTimers()
  const page = scriptDocument()
  const scope = vendorScope({ boot: SCRIPT_BOOT, document: page.document, timers })
  const first = scope.loadTerminalVendor()
  const firstState = trackSettlement(first)
  assert.equal(page.live(), 1)
  // A node some other component put in <head> is not this loader's to remove.
  const foreign = { removed: 0, remove() { this.removed += 1 } }
  page.head.push(foreign)
  scope.terminalVendorRetryLoad()
  await flushMicrotasks()
  assert.equal(page.created[0].removed, 1, 'the abandoned attempt element is detached')
  assert.equal(foreign.removed, 0, 'only loader-created nodes are touched')
  assert.equal(firstState.settled, false, 'Retry detaches the node, it does not cancel the request')
  const second = scope.loadTerminalVendor()
  assert.notEqual(second, first, 'Retry dropped the stalled single-flight slot')
  assert.equal(page.live(), 1, 'exactly one chunk script is live after Retry (not two)')
  // The abandoned request keeps running: landing it late still publishes the
  // engine (first success wins), and its own deadline would settle it otherwise.
  scope.context.__dshSshTerminalVendor = chunkExports
  page.created[1].eventHandlers.load()
  const engine = await second
  assert.equal(engine.XTerm, xterm.Terminal)
  timers.tick(scriptDeadlineMs())
  await flushMicrotasks()
  assert.equal(firstState.settled, true, 'the abandoned request settles at its own deadline')
  assert.equal(page.created[0].removed, 1, 'the already-detached node is not removed twice')
  assert.equal(timers.pending(), 0)
  assert.equal(scope.terminalVendorReady(), engine)
})

test('a shell with neither require.async nor a boot graph fails with an actionable message', async () => {
  const scope = vendorScope({})
  await assert.rejects(scope.loadTerminalVendor(), /not supported by this DSH shell/u)
  assert.equal(scope.terminalVendorReady(), null)
})

// ── the engine watchdog: bounded wait + recovery (w6-engine-ux F8) ─────────

test('a stalled engine load becomes a retryable failure after the deadline and still heals on a late success', async () => {
  const { watch, timers } = watchRuntime()
  const pending = deferred()
  const events = []
  let subscribed = null
  let unsubscribed = 0
  const dispose = watch({
    load: () => pending.promise,
    subscribe: (listener) => {
      subscribed = listener
      return () => { unsubscribed += 1 }
    },
    timeoutMs: 20000,
    onReady: () => events.push('ready'),
    onFailed: (error) => events.push(`failed:${error.message}`)
  })
  assert.equal(typeof subscribed, 'function', 'the watchdog subscribes while it waits')
  assert.deepEqual(events, [], 'nothing is reported before the deadline')
  timers.tick(20000)
  assert.deepEqual(events, ['failed:terminal engine chunk load timed out after 20000 ms'])
  assert.equal(unsubscribed, 0, 'a timed-out tab stays subscribed so another tab can heal it')
  // The deadline is status-only: the underlying load keeps running, and landing
  // later must remount the view instead of leaving the engineFailed status stuck.
  pending.resolve({ XTerm: class XTerm {} })
  await flushMicrotasks()
  assert.deepEqual(events, ['failed:terminal engine chunk load timed out after 20000 ms', 'ready'])
  assert.equal(unsubscribed, 1, 'the subscription is dropped once the engine lands')
  dispose()
})

test('a failed tab follows a later success in another tab', async () => {
  const { watch, timers } = watchRuntime()
  const pending = deferred()
  const listeners = new Set()
  const events = []
  const dispose = watch({
    load: () => pending.promise,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    timeoutMs: 20000,
    onReady: () => events.push('ready'),
    onFailed: (error) => events.push(`failed:${error.message}`)
  })
  pending.reject(new Error('offline'))
  await flushMicrotasks()
  assert.deepEqual(events, ['failed:offline'])
  assert.equal(timers.pending(), 0, 'a reported failure must not leave the deadline armed')
  assert.equal(listeners.size, 1, 'the failed tab keeps waiting for another tab')
  // Another tab's retry succeeds and the page-level notification fires.
  for (const listener of [...listeners]) listener()
  assert.deepEqual(events, ['failed:offline', 'ready'], 'the failed tab remounts itself')
  assert.equal(listeners.size, 0, 'the healed tab unsubscribes')
  dispose()
})

test('a normal load clears the deadline and reports ready once', async () => {
  const { watch, timers } = watchRuntime()
  const pending = deferred()
  const events = []
  const dispose = watch({
    load: () => pending.promise,
    subscribe: () => () => {},
    timeoutMs: 20000,
    onReady: () => events.push('ready'),
    onFailed: (error) => events.push(`failed:${error.message}`)
  })
  assert.equal(timers.pending(), 1, 'exactly one deadline is armed')
  pending.resolve({})
  await flushMicrotasks()
  assert.deepEqual(events, ['ready'])
  assert.equal(timers.pending(), 0, 'success clears the deadline')
  timers.tick(60000)
  assert.deepEqual(events, ['ready'], 'a cleared deadline can never fire')
  dispose()
})

test('unmounting a waiting tab clears its deadline and subscription', async () => {
  const { watch, timers } = watchRuntime()
  const pending = deferred()
  const events = []
  let unsubscribed = 0
  const dispose = watch({
    load: () => pending.promise,
    subscribe: () => () => { unsubscribed += 1 },
    timeoutMs: 20000,
    onReady: () => events.push('ready'),
    onFailed: (error) => events.push(`failed:${error.message}`)
  })
  assert.equal(timers.pending(), 1)
  dispose()
  assert.equal(timers.pending(), 0, 'the mount-effect cleanup clears the deadline')
  assert.equal(unsubscribed, 1, 'the mount-effect cleanup drops the ready subscription')
  timers.tick(60000)
  pending.resolve({})
  await flushMicrotasks()
  assert.deepEqual(events, [], 'a disposed watchdog never reports')
})

test('the view wires the bounded wait, the ready subscription and its cleanup', () => {
  // 20 s: above a slow first-open chunk download, short enough to surface a hang.
  assert.match(VIEW, /const TERMINAL_ENGINE_LOAD_TIMEOUT_MS = 20000/u)
  assert.match(VIEW, /function terminalEngineWatch\(options\)/u)
  assert.match(VIEW, /load: loadTerminalVendor,/u)
  assert.match(VIEW, /subscribe: onTerminalVendorReady,/u)
  assert.match(VIEW, /timeoutMs: TERMINAL_ENGINE_LOAD_TIMEOUT_MS,/u)
  // The engine branch owns the watcher and disposes it from the early-return cleanup.
  const engineBranch = VIEW.slice(VIEW.indexOf('if (!engine) {'), VIEW.indexOf('const currentGeometry'))
  assert.match(engineBranch, /const stopEngineWatch = terminalEngineWatch\(\{/u)
  assert.match(engineBranch, /stopEngineWatch\(\)/u)
  // A later success (own late load or another tab) remounts by bumping the epoch.
  assert.match(engineBranch, /setEngineEpoch\(\(value\) => value \+ 1\)/u)
  // Retry drops a stalled single-flight slot before remounting.
  assert.match(engineBranch, /terminalVendorRetryLoad\(\)/u)
})

// ── the view/UX contract ──────────────────────────────────────────────────

test('the terminal view shows loading and failure states and offers a retry', () => {
  assert.match(VIEW, /const \[engineEpoch, setEngineEpoch\] = useState\(0\)/u)
  assert.match(VIEW, /setStatus\(\{ kind: 'engine' \}\)/u)
  assert.match(VIEW, /kind: 'engineFailed', detail: terminalErrorText\(error\), hint: t\('terminal.engineHint'\)/u)
  assert.match(VIEW, /\}, \[address, engineEpoch\]\)/u)
  // Retry re-runs the mount effect, which retries the load.
  assert.match(VIEW, /runtimeRef\.current\.retry = \(\) => \{\n\s+if \(cancelled\) return/u)
  assert.match(VIEW, /addAction\(t\('terminal\.retryNow'\), \(\) => runtimeRef\.current\.retry\?\.\(\)\)/u)
  // The status bar is the visible surface: it must never be hidden for the two
  // engine states.
  assert.match(VIEW, /if \(kind === 'engine'\) return t\('terminal\.engineLoading'\)/u)
  assert.match(VIEW, /if \(kind === 'engineFailed'\) return t\('terminal\.engineFailed'\)/u)
})

test('the engine status copy is paired in both dictionaries and points at a page refresh', () => {
  for (const key of ['terminal.engineLoading', 'terminal.engineFailed', 'terminal.engineHint']) {
    assert.equal(TAB.split(`'${key}'`).length - 1, 2, `${key} must be defined in DICT.zh and DICT.en`)
  }
  // w6-engine-ux: a chunk failure is retried first; a failure that survives the
  // retry is an old PAGE (Wave 5B made the chunk re-executable), so the hint must
  // say refresh, not "upgrade DeepSeek Harness".
  assert.match(TAB, /'terminal\.engineHint': '[^']*刷新页面'/u)
  assert.match(TAB, /'terminal\.engineHint': '[^']*refresh the page'/u)
  assert.doesNotMatch(TAB, /升级 DeepSeek Harness',/u)
  assert.doesNotMatch(TAB, /upgrade DeepSeek Harness',/u)
})
