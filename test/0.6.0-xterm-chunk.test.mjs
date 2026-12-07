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
//      F7), never as a synchronous throw.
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
function vendorScope({ requireAsync, boot, document, eager } = {}) {
  const body = VENDOR.split('\n').slice(1).join('\n')
  const context = vm.createContext({ __DSH_BOOT__: boot, document })
  const wrapper = `(function (require, name, __vendorXterm, __vendorFit) {\n${body}\n` +
    'return { loadTerminalVendor, terminalVendorReady, terminalVendorChunkUrl }\n})'
  const factory = new vm.Script(wrapper, { filename: '05-vendor-xterm.js' }).runInContext(context)
  const requireFn = () => {}
  if (requireAsync) requireFn.async = requireAsync
  const api = factory(requireFn, '@looooong/dsh-ssh', eager?.__vendorXterm, eager?.__vendorFit)
  // The part reads its own realm's `globalThis`; the context lets a test park the
  // chunk exports there, exactly like the real chunk script does.
  api.context = context
  return api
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
  const scope = vendorScope({
    requireAsync: async () => {
      attempts += 1
      throw new Error('hot reload broke the chunk re-execution')
    }
  })
  await assert.rejects(scope.loadTerminalVendor(), /hot reload broke/u, 'a fresh page has no parked vendor')
  assert.equal(scope.terminalVendorReady(), null, 'the failed attempt must not poison the cache')
  // The previous (successful) execution of this chunk left its exports here.
  scope.context.__dshSshTerminalVendor = chunkExports
  const engine = await scope.loadTerminalVendor()
  assert.equal(engine.XTerm, xterm.Terminal)
  assert.equal(engine.FitAddon, fit.FitAddon)
  assert.equal(attempts, 2, 'the retry still performs a fresh load attempt before using the fallback')
  assert.equal(scope.terminalVendorReady(), engine, 'the recovered engine is cached for later tabs')
  assert.equal(await scope.loadTerminalVendor(), engine)
})

test('a malformed parked global is not used as a recovery source', async () => {
  const scope = vendorScope({ requireAsync: async () => { throw new Error('offline') } })
  scope.context.__dshSshTerminalVendor = { __vendorXterm: {} }
  await assert.rejects(scope.loadTerminalVendor(), /offline/u, 'the original transport error must win')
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

test('without require.async the chunk URL is derived from the boot graph and scripted', async () => {
  const appended = []
  const url = vendorScope({
    boot: { entries: [{ id: '@looooong/dsh-ssh', url: 'plugins/??@looooong/dsh-ssh/client.js&rev=abc123', rev: 'abc123' }] }
  }).terminalVendorChunkUrl('@looooong/dsh-ssh')
  assert.equal(url, 'plugins/@looooong/dsh-ssh/client.xterm.js?rev=abc123')

  // A fake <script> element: the loader appends it, then the test plays the
  // load event after parking the chunk exports global, like the real chunk does.
  const document = {
    createElement: () => {
      const script = {
        eventHandlers: {},
        addEventListener(type, handler) { this.eventHandlers[type] = handler },
        remove() {}
      }
      appended.push(script)
      return script
    },
    head: { appendChild() {} }
  }
  const scope = vendorScope({
    boot: { entries: [{ id: '@looooong/dsh-ssh', url: 'plugins/??@looooong/dsh-ssh/client.js&rev=abc123', rev: 'abc123' }] },
    document
  })
  const pending = scope.loadTerminalVendor()
  assert.equal(appended.length, 1, 'the fallback appends one script tag')
  assert.equal(appended[0].src, 'plugins/@looooong/dsh-ssh/client.xterm.js?rev=abc123')
  // The real chunk parks its exports on the page global before registering; the
  // fallback path reads that after the script's load event.
  scope.context.__dshSshTerminalVendor = chunkExports
  appended[0].eventHandlers.load()
  const engine = await pending
  assert.equal(engine.XTerm, xterm.Terminal)
})

test('a shell with neither require.async nor a boot graph fails with an actionable message', async () => {
  const scope = vendorScope({})
  await assert.rejects(scope.loadTerminalVendor(), /not supported by this DSH shell/u)
  assert.equal(scope.terminalVendorReady(), null)
})

// ── the view/UX contract ──────────────────────────────────────────────────

test('the terminal view shows loading and failure states and offers a retry', () => {
  assert.match(VIEW, /const \[engineEpoch, setEngineEpoch\] = useState\(0\)/u)
  assert.match(VIEW, /setStatus\(\{ kind: 'engine' \}\)/u)
  assert.match(VIEW, /kind: 'engineFailed', detail: terminalErrorText\(error\), hint: t\('terminal.engineHint'\)/u)
  assert.match(VIEW, /\}, \[address, engineEpoch\]\)/u)
  // Retry re-runs the mount effect, which retries the load.
  assert.match(VIEW, /runtimeRef\.current\.retry = \(\) => \{ if \(!cancelled\) setEngineEpoch/u)
  assert.match(VIEW, /addAction\(t\('terminal\.retryNow'\), \(\) => runtimeRef\.current\.retry\?\.\(\)\)/u)
  // The status bar is the visible surface: it must never be hidden for the two
  // engine states.
  assert.match(VIEW, /if \(kind === 'engine'\) return t\('terminal\.engineLoading'\)/u)
  assert.match(VIEW, /if \(kind === 'engineFailed'\) return t\('terminal\.engineFailed'\)/u)
})

test('the engine status copy is paired in both dictionaries', () => {
  for (const key of ['terminal.engineLoading', 'terminal.engineFailed', 'terminal.engineHint']) {
    assert.equal(TAB.split(`'${key}'`).length - 1, 2, `${key} must be defined in DICT.zh and DICT.en`)
  }
})
