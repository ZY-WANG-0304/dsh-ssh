// 0.6.0 Wave 4B (w4-fix-clientfinds): two quick-palette regressions found by
// the Wave 4A client audit (analysis/optimize/reports/w4a-client.md F-01/F-02).
//
// Both run against the REAL part source (lib/client/71-quick-connect.js) and the
// REAL panelPresence (lib/client/50-panel-store.js), never a re-implementation.
// The fake React below caches useMemo by dependency array on purpose: the older
// wave-2 harness used `useMemo = (fn) => fn()`, so it could never observe a stale
// memo and both bugs stayed invisible.
//
//   F-01  quickSignatureOf() serialized every value with String(), so the object
//         `workspace.status` became "[object Object]": running -> stopped did not
//         change workspaceKey, the inventory memo was not rebuilt and the palette
//         kept the stale presence label until it was reopened.
//   F-02  C9 defers /forwards until the first non-empty query. A fresh palette
//         mount started with forwardRows = [] even when the module cache was
//         warm, so a `forward:` id in the Recent list mapped to nothing.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (path) => readFileSync(join(ROOT, path), 'utf8')

const QUICK = read('lib/client/71-quick-connect.js')
const STORE = read('lib/client/50-panel-store.js')

// Extract one top-level `function name(...) { ... }` declaration verbatim.
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `function ${name} not found`)
  let depth = 0
  for (let at = source.indexOf('{', start); at < source.length; at += 1) {
    const char = source[at]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, at + 1)
    }
  }
  throw new Error(`unterminated function ${name}`)
}

const flush = () => new Promise((resolve) => setImmediate(resolve))
const nodes = (tree) => (tree && typeof tree === 'object' ? [tree, ...(tree.children || []).flatMap(nodes)] : [])
const textOf = (tree) => (typeof tree === 'string' ? tree : (tree && tree.children ? tree.children.map(textOf).join('') : ''))

// panelPresence is a top-level function of 50-panel-store; the palette only sees
// it through the aggregate factory scope, so the harness injects it by name.
const PANEL_PRESENCE = extractFunction(STORE, 'panelPresence')

/**
 * Render the real QuickConnectPanel with a minimal fake React whose useMemo is
 * dependency-cached (the whole point of F-01). `remount()` discards the hook
 * slots and renders again, i.e. close -> reopen of the palette; module-level
 * state (the forwards cache) and localStorage survive it, exactly like a real
 * close (the overlay unmounts, the module scope does not).
 */
function paletteHarness(initial, options = {}) {
  const { forwards = [], recent = [], forwardsFails = false } = options
  let snapshot = initial
  let listener = null
  const storage = new Map()
  if (recent.length) storage.set('dsh-ssh-remote.quickRecent', JSON.stringify(recent))
  const forwardCalls = []

  const hooks = []
  let cursor = 0
  let effects = []
  let inventoryRuns = 0
  const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index])

  const useState = (initialValue) => {
    const index = cursor++
    if (!(index in hooks)) hooks[index] = { kind: 'state', value: typeof initialValue === 'function' ? initialValue() : initialValue }
    return [hooks[index].value, (next) => { hooks[index].value = typeof next === 'function' ? next(hooks[index].value) : next }]
  }
  const useRef = () => {
    const index = cursor++
    if (!(index in hooks)) hooks[index] = { kind: 'ref', value: { current: null } }
    return hooks[index].value
  }
  const useMemo = (fn, deps) => {
    const index = cursor++
    const slot = hooks[index]
    if (!slot || slot.kind !== 'memo' || !sameDeps(slot.deps, deps)) {
      // The inventory memo is the only useMemo with five deps:
      // [hostKey, workspaceKey, forwardRows, ready, failed]. Counting its
      // evaluations is how the tests prove "memo rebuilt" vs "memo stayed".
      const isInventory = Array.isArray(deps) && deps.length === 5
        && typeof deps[0] === 'string' && typeof deps[1] === 'string' && typeof deps[3] === 'boolean'
      if (isInventory) inventoryRuns += 1
      hooks[index] = { kind: 'memo', deps: deps ? deps.slice() : null, value: fn() }
    }
    return hooks[index].value
  }
  const useCallback = (fn, deps) => useMemo(() => fn, deps)
  const useEffect = (fn, deps) => {
    const index = cursor++
    const slot = hooks[index]
    if (!slot || slot.kind !== 'effect' || !sameDeps(slot.deps, deps)) {
      hooks[index] = { kind: 'effect', deps: deps ? deps.slice() : null, cleanup: slot && slot.cleanup }
      effects.push({ index, fn, previous: slot && slot.cleanup })
    }
  }

  const window = {
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value))
    },
    setTimeout: (fn) => { fn(); return 1 },
    clearTimeout() {},
    addEventListener() {},
    removeEventListener() {},
    open() {}
  }
  const document = { activeElement: null, hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, getElementById() { return null } }
  const panelStore = {
    getSnapshot: () => snapshot,
    subscribe: (fn) => { listener = fn; return () => { listener = null } },
    refresh: () => Promise.resolve(snapshot),
    openFiles() {}
  }
  const api = (method, url) => {
    if (method === 'GET' && String(url).startsWith('/ssh-remote/forwards?hostId=')) {
      forwardCalls.push(decodeURIComponent(String(url).slice('/ssh-remote/forwards?hostId='.length)))
      if (forwardsFails) return Promise.reject(new Error('forwards unavailable'))
      return Promise.resolve({ forwards })
    }
    return Promise.resolve({ ok: true })
  }
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(Boolean) })
  const context = {
    window,
    document,
    panelStore,
    useState,
    useRef,
    useEffect,
    useMemo,
    useCallback,
    h,
    DICT: { zh: {}, en: {} },
    exports: {},
    t: (key) => key,
    panelPresence: (host, workspaces) => panelPresenceImpl(host, workspaces),
    sshDialogStack: [],
    sshModalScrollLock() {},
    Spinner: 'spinner',
    Input: 'input',
    Icon: 'icon',
    StateDot: 'dot',
    Btn: 'btn',
    EmptyState: 'empty',
    openPanel() {},
    copyText: () => true,
    api,
    console: { warn() {}, info() {} }
  }
  // panelPresence is defined by 50-panel-store with an unqualified t(); evaluate
  // it once in a scope where the harness' t exists.
  // eslint-disable-next-line no-new-func
  const panelPresenceImpl = new Function('t', `return ${PANEL_PRESENCE}`)(context.t)
  const names = Object.keys(context)
  // eslint-disable-next-line no-new-func
  const module = new Function(...names, `${QUICK}
return {
  panel: QuickConnectPanel,
  palette: quickPalette,
  quickLoadForwards,
  quickForwardsNeeded,
  quickForwardsHostKey,
  quickInitialForwardRows,
  quickWorkspaceSignature,
  quickHostSignature
}`)(...names.map((name) => context[name]))

  const applyEffects = (pending) => {
    for (const entry of pending) {
      if (entry.previous) entry.previous()
      hooks[entry.index].cleanup = entry.fn()
    }
  }
  const render = () => {
    cursor = 0
    effects = []
    const tree = module.panel()
    const pending = effects
    effects = []
    applyEffects(pending)
    return tree
  }
  const unmount = () => {
    for (let index = hooks.length - 1; index >= 0; index -= 1) {
      const slot = hooks[index]
      if (slot && typeof slot.cleanup === 'function') slot.cleanup()
    }
    hooks.length = 0
    cursor = 0
    effects = []
  }
  return {
    module,
    render,
    unmount,
    remount: () => { unmount(); return render() },
    forwardCalls,
    get inventoryRuns() { return inventoryRuns },
    update(value) { snapshot = value; if (listener) listener() }
  }
}

const host = { id: 'h1', name: 'Alpha', host: '10.0.0.5', username: 'dev', port: 22, connState: 'connected' }
const project = (state) => ({ id: 'w1', name: 'proj', hostId: 'h1', remotePath: '/srv/proj', status: { state } })
const forward = { id: 'f1', hostId: 'h1', state: 'listening', direction: 'local', boundPort: 39400, remotePort: 5432 }
const rowTexts = (tree) => nodes(tree)
  .filter((node) => node.type === 'button' && node.props.role === 'option')
  .map((node) => textOf(node))
const presenceLabel = (tree) => {
  const label = nodes(tree).find((node) => node.type === 'span' && node.props.className === 'sshR-quick-item-side-text')
  return label ? textOf(label) : ''
}

// ── F-01: object-valued signature content ──────────────────────────────────

test('F-01: workspace.status is in the content signature (objects must not collapse to [object Object])', () => {
  const app = paletteHarness({ status: 'ready', data: { hosts: [], workspaces: [] } })
  const { quickWorkspaceSignature } = app.module

  const running = quickWorkspaceSignature(project('running'))
  const stopped = quickWorkspaceSignature(project('stopped'))
  assert.notEqual(running, stopped, 'a status-only change must change the workspace signature')
  assert.doesNotMatch(running, /\[object Object\]/u, 'the object value must be serialized, not String()-ed')
  assert.notEqual(
    quickWorkspaceSignature({ ...project('running'), status: { state: 'running', error: 'boom' } }),
    running,
    'every rendered status field participates in the signature'
  )

  // Stability: same content in a new object (any key order) is the same key, so
  // the 5 s snapshot poll still does not rebuild the index (C9 preserved).
  assert.equal(quickWorkspaceSignature({ ...project('running'), status: { state: 'running' } }), running)
  assert.equal(
    quickWorkspaceSignature({ ...project('running'), status: { since: 1, state: 'running' } }),
    quickWorkspaceSignature({ ...project('running'), status: { state: 'running', since: 1 } })
  )
  // A host signature (no object values in the current payload) is unchanged.
  assert.equal(app.module.quickHostSignature({ ...host }), app.module.quickHostSignature({ ...host }))
  assert.notEqual(app.module.quickHostSignature(host), app.module.quickHostSignature({ ...host, connState: 'disconnected' }))
})

test('F-01: a running -> stopped workspace rebuilds the memo and the presence label', () => {
  const app = paletteHarness(
    { status: 'ready', data: { hosts: [host], workspaces: [project('running')] } },
    { recent: ['device:h1'] }
  )

  let tree = app.render()
  assert.equal(app.inventoryRuns, 1)
  assert.equal(presenceLabel(tree), 'panel.presence.running')
  assert.deepEqual(app.forwardCalls, [], 'an empty query still makes no /forwards request (C9)')

  // Content-identical 5 s poll: same signatures -> the inventory memo holds.
  app.update({ status: 'ready', data: { hosts: [{ ...host }], workspaces: [project('running')] } })
  tree = app.render()
  assert.equal(app.inventoryRuns, 1, 'an unchanged snapshot must not rebuild the inventory')
  assert.equal(presenceLabel(tree), 'panel.presence.running')

  // Only the workspace status changes. The old code kept [object Object] here,
  // so the memo kept its stale presence object -- this is the audited regression.
  app.update({ status: 'ready', data: { hosts: [host], workspaces: [project('stopped')] } })
  tree = app.render()
  assert.equal(app.inventoryRuns, 2, 'a status-only change must rebuild the inventory')
  assert.equal(presenceLabel(tree), 'panel.presence.connected', 'the label must not stay on the stale "running"')
})

// ── F-02: Recent keeps a port entry after close -> reopen ──────────────────

test('F-02: a recent port entry resolves from the module cache on an empty-query reopen (no new GET)', async () => {
  const app = paletteHarness(
    { status: 'ready', data: { hosts: [host], workspaces: [] } },
    { forwards: [forward], recent: ['forward:h1:f1', 'device:h1'] }
  )

  // First open: C9 skips /forwards and the cold module cache has nothing to
  // restore, so the remembered port id is (correctly) not rendered yet.
  let tree = app.render()
  assert.deepEqual(app.forwardCalls, [])
  assert.ok(!rowTexts(tree).some((text) => text.includes('39400')), 'a cold start has no cached port row')

  // The first non-empty query warms the module cache, exactly like a user
  // searching for the port before picking it.
  const input = nodes(tree).find((node) => node.type === 'input')
  input.props.onChange('39400')
  app.render()
  await flush()
  tree = app.render()
  assert.deepEqual(app.forwardCalls, ['h1'])
  assert.ok(rowTexts(tree).some((text) => text.includes('39400')), 'the search result shows the listening port')

  // Close and reopen: an empty query must not fetch /forwards again, yet the
  // Recent group still resolves the remembered forward id from the cache.
  app.unmount()
  tree = app.remount()
  assert.deepEqual(app.forwardCalls, ['h1'], 'reopen must not add a /forwards request')
  assert.ok(rowTexts(tree).some((text) => text.includes('39400')), 'the recent port entry must render from the cache')
  const heads = nodes(tree)
    .filter((node) => node.type === 'div' && node.props.className === 'sshR-quick-group-head')
    .map((node) => textOf(node))
  assert.equal(heads[0], 'quick.group.recent', 'an empty query still starts with Recent')
})

test('F-02: a failed /forwards load degrades gracefully (no crash, no invented port row)', async () => {
  const app = paletteHarness(
    { status: 'ready', data: { hosts: [host], workspaces: [] } },
    { forwardsFails: true, recent: ['forward:h1:f1', 'device:h1'] }
  )

  let tree = app.render()
  const input = nodes(tree).find((node) => node.type === 'input')
  input.props.onChange('39400')
  app.render()
  await flush()
  tree = app.render()
  assert.deepEqual(app.forwardCalls, ['h1'])

  app.unmount()
  tree = app.remount()
  const rows = rowTexts(tree)
  assert.ok(rows.length > 0, 'the palette still renders its recents')
  assert.ok(rows.some((text) => text.includes('Alpha')), 'the remembered device entry is unaffected')
  assert.ok(!rows.some((text) => text.includes('39400')), 'a failed load must not invent a port row')
})

test('F-02: only fresh (30 s TTL) cached rows are restored; expired ones are not invented', async () => {
  const realNow = Date.now
  let clock = 1_000_000
  Date.now = () => clock
  try {
    const app = paletteHarness(
      { status: 'ready', data: { hosts: [host], workspaces: [] } },
      { forwards: [forward], recent: ['forward:h1:f1'] }
    )
    // Warm through the same public path the palette uses (one GET per host).
    const warmed = await app.module.quickLoadForwards([host])
    assert.equal(warmed.length, 1)
    assert.equal(app.module.quickInitialForwardRows().length, 1, 'fresh rows are restorable')

    clock += 30_000
    assert.deepEqual(app.module.quickInitialForwardRows(), [], 'an expired cache is not reused without a refresh')
  } finally {
    Date.now = realNow
  }
})
