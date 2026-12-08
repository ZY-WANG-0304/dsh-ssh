// W1 (0.6.0 performance/accessibility wave): regression tests for the panel fixes.
//
// Findings covered, each by one or more tests below:
//   C5   device list recomputed O(3×H×W)+O(H²) per render, no memo
//   C6   a pointer crossing a device row fires an SSH warm probe
//   C8   launch issues four parallel GETs; two of them duplicate /overview
//   C10  panel subscriptions / getState object churn / rebuilt ref callbacks
//   C3   the panel refresh does not backfill the rowMeta cache (duplicate GET)
//   UI-A11Y-02  focusable div without button role, aria-label hides the state
//   UI-A11Y-06  transient flash toast is the live region and auto-clears
//   startup-reconnect-per-tab  sessionStorage marker made every new tab re-run it
//   i18n-04  U+8DEF separator; only legitimate 线路 may stay in these shards
//
// Browser halves are concatenated into a classic script, so the behavioural
// checks evaluate the real part sources in a vm with fake React/dom/api, exactly
// like the other client tests in this folder.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = join(here, '..', 'lib', 'client')
const read = (name) => readFileSync(join(clientDir, name), 'utf8')

const STORE = read('50-panel-store.js')
const LIST = read('51-panel-list.js')
const PANE = read('52-hosts-pane.js')
const DETAIL = read('53-device-detail.js')
const RECONNECT = read('59-reconnect.js')
const PROJECTION = read('82-row-projection.js')
const APPLY = read('90-apply.js')

/** Slice one `function name(...) { ... }` out of a part (same helper as the panel test). */
function extractFunction(source, name) {
  const patterns = [
    new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu'),
    new RegExp(`^[ \\t]*(?:const|let) ${name} = (?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*) => \\{`, 'mu')
  ]
  let match = null
  for (const pattern of patterns) {
    match = pattern.exec(source)
    if (match) break
  }
  assert.ok(match, `missing function ${name}`)
  let index = source.indexOf('{', match.index)
  let depth = 0
  for (; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        index += 1
        break
      }
    }
  }
  return source.slice(match.index, index)
}

const t = (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key)
const targetLabelFor = (host) => {
  if (host.kind === 'wsl') return ['WSL', host.distro, host.user].filter(Boolean).join(' · ')
  if (host.kind === 'docker') return `Docker · ${host.container || 'container'}`
  const user = String(host.username || '')
  const address = String(host.host || '')
  const port = Number(host.port) || 22
  return `${user ? `${user}@` : ''}${address}:${port}`
}

const canon = (value) => JSON.stringify(value)
function assertSame(actual, expected, message) {
  assert.equal(canon(actual), canon(expected), message)
}

// ─── C5: one grouped join instead of a full workspace scan per state field ───

// The old shape, kept verbatim as the reference: every helper got the whole
// workspace list and filtered it again. Anything below must match it row for row.
const LEGACY_FUNCTIONS = `
function legacyPanelAttentionItems(snapshot) {
  const data = panelDataOf(snapshot)
  const expectedVersion = panelExpectedVersion(data.settings)
  const items = []
  for (const host of data.hosts) {
    const entry = panelAttentionForHost(host, data.workspaces, expectedVersion)
    if (entry) items.push({ hostId: host.id, hostName: host.name || '', ...entry })
  }
  return items.sort((left, right) => {
    const weight = (PANEL_ATTENTION_WEIGHT[left.tone] ?? 9) - (PANEL_ATTENTION_WEIGHT[right.tone] ?? 9)
    if (weight !== 0) return weight
    return String(left.hostName).localeCompare(String(right.hostName))
  })
}

function legacyPanelSortHosts(snapshot, sort = 'attention') {
  const data = panelDataOf(snapshot)
  const expectedVersion = panelExpectedVersion(data.settings)
  const rows = data.hosts.map((host) => ({
    host,
    presence: panelPresence(host, data.workspaces),
    service: panelServiceState(host, data.workspaces),
    version: panelVersionState(host, data.workspaces, expectedVersion)
  }))
  const byName = (left, right) => String(left.host.name || '').localeCompare(String(right.host.name || ''))
  if (sort === 'recent') {
    return rows.sort((left, right) => {
      const rightAt = String(right.host.lastOnlineAt || '')
      const leftAt = String(left.host.lastOnlineAt || '')
      if (rightAt !== leftAt) return rightAt.localeCompare(leftAt)
      return byName(left, right)
    })
  }
  if (sort === 'projects') {
    return rows.sort((left, right) => {
      const count = (Number(right.host.projectCount) || 0) - (Number(left.host.projectCount) || 0)
      return count !== 0 ? count : byName(left, right)
    })
  }
  if (sort === 'name') return rows.sort(byName)
  return rows.sort((left, right) => {
    const leftWeight = left.presence.failed ? 0 : left.presence.tone === 'progress' ? 1 : left.version.needsUpdate || left.service.tone === 'warn' ? 2 : 3
    const rightWeight = right.presence.failed ? 0 : right.presence.tone === 'progress' ? 1 : right.version.needsUpdate || right.service.tone === 'warn' ? 2 : 3
    if (leftWeight !== rightWeight) return leftWeight - rightWeight
    return byName(left, right)
  })
}
`

function panelHelpers() {
  const names = [
    'panelDataOf',
    'panelHostOf',
    'panelProjectsOf',
    'panelSettingsOf',
    'panelExpectedVersion',
    'panelPresence',
    'panelServiceState',
    'panelVersionState',
    'panelAttentionForHost',
    'panelAttentionItems',
    'panelSortHosts',
    'panelMatchesQuery'
  ]
  const script = [
    '(function () {',
    'const PANEL_ATTENTION_LIMIT = 4;',
    "const PANEL_SORT_KEYS = ['attention', 'name', 'recent', 'projects'];",
    "const PANEL_ATTENTION_WEIGHT = { error: 0, progress: 1, warn: 2 };",
    'const PANEL_LIST_MODEL_CACHE = { data: null, hostKey: \'\', sort: \'\', search: \'\', model: null };',
    ...names.map((name) => extractFunction(STORE, name)),
    extractFunction(LIST, 'panelListModelFor'),
    LEGACY_FUNCTIONS,
    `return { ${names.join(', ')}, panelListModelFor, legacyPanelSortHosts, legacyPanelAttentionItems, PANEL_ATTENTION_LIMIT };`,
    '})()'
  ].join('\n\n')
  return vm.runInNewContext(script, { t, targetLabelFor })
}

const helpers = panelHelpers()

/** Deterministic mixed fixture: every state branch the rows read is present. */
function fixtureSnapshot(hostCount, workspaceCount) {
  const base = Date.parse('2026-12-07T00:00:00.000Z')
  const connStates = ['connected', 'running', 'error', 'connecting', 'reconnecting', 'disconnected', '', 'connected']
  const serviceStates = ['running', 'stopped', 'error', 'running']
  const versions = ['0.6.0', 'v0.6.0', '0.5.0', '', '0.6.0', '0.6.0-next.1']
  const kinds = ['ssh', 'wsl', 'docker']
  const hosts = Array.from({ length: hostCount }, (_, index) => {
    const host = {
      id: `host-${index}`,
      name: `Device ${String(index).padStart(2, '0')}`,
      kind: kinds[index % kinds.length],
      connState: connStates[index % connStates.length],
      serviceState: serviceStates[index % serviceStates.length],
      runtimeVersion: versions[index % versions.length],
      lastOnlineAt: new Date(base - index * 36 * 60 * 1000).toISOString(),
      projectCount: index % 5
    }
    if (host.kind === 'ssh') {
      host.username = `user${index % 4}`
      host.host = `10.0.0.${index % 250}`
      host.port = 22 + (index % 3)
    } else if (host.kind === 'wsl') {
      host.distro = 'Ubuntu'
      host.user = `user${index % 3}`
    } else {
      host.container = `container-${index}`
    }
    if (host.connState === 'error') host.connError = 'remote-host-unreachable'
    if (index % 11 === 5) {
      host.updating = true
      host.updatingVersion = '0.6.0'
    }
    if (host.serviceState === 'stopped') host.disconnectedAt = new Date(base).toISOString()
    if (index % 4 === 0) host.routes = [{ via: 'direct' }, { via: 'proxy' }]
    return host
  })
  const workspaceStates = ['running', 'starting', 'error', 'idle']
  const workspaces = Array.from({ length: workspaceCount }, (_, index) => ({
    id: `ws-${index}`,
    hostId: `host-${index % hostCount}`,
    name: `project-${index}`,
    remotePath: `/srv/project-${index}`,
    status: { state: workspaceStates[index % workspaceStates.length], errorText: index % 9 === 2 ? 'boom' : '' },
    lastOpenedAt: new Date(base - index * 60 * 60 * 1000).toISOString(),
    dshVersion: index % 6 === 1 ? '0.5.0' : ''
  }))
  return {
    status: 'ready',
    data: { hosts, workspaces, settings: { dshVersion: '0.6.0' }, generatedAt: '2026-12-07T00:00:00.000Z' },
    error: null,
    fetchedAt: 1
  }
}

test('C5: grouping by device returns exactly the old rows, fields and order', () => {
  for (const [hostCount, workspaceCount] of [[1, 0], [7, 9], [50, 120]]) {
    const snapshot = fixtureSnapshot(hostCount, workspaceCount)
    for (const sort of ['attention', 'name', 'recent', 'projects']) {
      assertSame(
        helpers.panelSortHosts(snapshot, sort),
        helpers.legacyPanelSortHosts(snapshot, sort),
        `${hostCount} hosts / ${workspaceCount} workspaces, sort=${sort}`
      )
    }
    assertSame(
      helpers.panelAttentionItems(snapshot),
      helpers.legacyPanelAttentionItems(snapshot),
      `attention list, ${hostCount} hosts / ${workspaceCount} workspaces`
    )
  }
})

test('C5: the grouped join also covers payloads without a workspaces array', () => {
  const snapshot = { status: 'ready', data: { hosts: [{ id: 'a', name: 'A', connState: 'connected' }], settings: null }, error: null, fetchedAt: 1 }
  // The old helpers tolerated a missing workspaces array (they wrapped it as []).
  assertSame(helpers.panelSortHosts(snapshot, 'attention'), helpers.legacyPanelSortHosts(snapshot, 'attention'))
  assertSame(helpers.panelAttentionItems(snapshot), helpers.legacyPanelAttentionItems(snapshot))
})

test('C5: the list model derives the same visible rows, projects and attention list', () => {
  const snapshot = fixtureSnapshot(50, 120)
  const data = snapshot.data
  const workspacesBefore = canon(data.workspaces)
  for (const sort of ['attention', 'name', 'recent', 'projects']) {
    for (const search of ['', 'device 0', 'srv', 'nothing-matches-this']) {
      const model = helpers.panelListModelFor(snapshot, data.hosts, sort, search)
      const expectedRows = helpers.legacyPanelSortHosts(snapshot, sort)
        .filter((row) => helpers.panelMatchesQuery(row.host, data.workspaces, search))
      assert.equal(
        model.rows.map((row) => row.host.id).join(','),
        expectedRows.map((row) => row.host.id).join(','),
        `sort=${sort} search="${search}"`
      )
      assert.equal(model.projectCount, data.workspaces.length)
      assertSame(model.attention, helpers.legacyPanelAttentionItems(snapshot), `attention sort=${sort}`)
      for (const host of data.hosts) {
        assertSame(model.projectsByHost.get(host.id) || [], helpers.panelProjectsOf(snapshot, host.id), `projects of ${host.id}`)
      }
    }
  }
  // Building the model must never reorder the snapshot's own workspace array.
  assert.equal(canon(data.workspaces), workspacesBefore)
})

test('C5: the model is cached per data object + sort + search', () => {
  const snapshot = fixtureSnapshot(10, 20)
  const first = helpers.panelListModelFor(snapshot, snapshot.data.hosts, 'attention', '')
  assert.equal(helpers.panelListModelFor(snapshot, snapshot.data.hosts, 'attention', ''), first, 'same inputs reuse the model')
  assert.notEqual(helpers.panelListModelFor(snapshot, snapshot.data.hosts, 'name', ''), first, 'sort change recomputes')
  assert.notEqual(helpers.panelListModelFor(snapshot, snapshot.data.hosts, 'attention', 'dev'), first, 'search change recomputes')
  const nextSnapshot = { ...snapshot, data: { ...snapshot.data } }
  assert.notEqual(helpers.panelListModelFor(nextSnapshot, nextSnapshot.data.hosts, 'attention', ''), first, 'new poll payload recomputes')
})

// ─── 51 list harness: fake React/dom, rendering the real PanelList ───────────

const h = (type, props, ...children) => ({ type, props: props || {}, children })
const UI_STUBS = {
  Icon: () => {},
  IconBtn: () => {},
  Btn: () => {},
  Input: () => {},
  Select: () => {},
  ScrollArea: () => {},
  Spinner: () => {},
  EmptyState: () => {},
  PanelDisclosure: () => {},
  StateDot: () => {},
  Switch: () => {},
  Tag: () => {},
  Modal: () => {},
  Field: () => {},
  MenuItem: () => {}
}

function fakeClock() {
  let now = 0
  let seq = 0
  const timers = new Map()
  const clock = {
    setTimeout(fn, ms) {
      seq += 1
      timers.set(seq, { fn, at: now + Number(ms || 0), ms: Number(ms || 0) })
      return seq
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    advance(ms) {
      now += ms
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id)
          timer.fn()
        }
      }
    },
    pending: () => timers.size,
    now: () => now
  }
  return clock
}

function listSnapshot(hosts, workspaces = []) {
  return {
    status: 'ready',
    data: { hosts, workspaces, settings: { dshVersion: '0.6.0' }, generatedAt: '2026-12-07T00:00:00.000Z' },
    error: null,
    fetchedAt: 1
  }
}

function listHarness(options = {}) {
  const clock = options.clock || fakeClock()
  const counts = { sort: 0, attention: 0, match: 0 }
  const warm = []
  const cleanups = []
  const states = options.states || []
  let stateIndex = 0
  const context = {
    h,
    ...UI_STUBS,
    // W7b: 51 now extends the shared dictionary (the sort trigger's accessible
    // name carries the current value), exactly like every part in the bundle.
    DICT: { zh: {}, en: {} },
    t: (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key),
    targetLabelFor: (host) => targetLabelFor(host),
    fmtRelative: () => '刚刚',
    api: async () => ({ entries: [] }),
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    panelStore: {
      warmHost: (hostId) => { warm.push(hostId); return Promise.resolve() },
      refresh: async () => {},
      setSearch: () => {},
      setSort: () => {},
      setSelectedDeviceId: () => {},
      setExpandedAttention: () => {},
      navigate: () => {}
    },
    usePanelUiState: () => options.ui || { sort: 'attention', search: '', selectedDeviceId: '', expandedAttention: false },
    useState: (initial) => {
      const value = stateIndex < states.length ? states[stateIndex] : (typeof initial === 'function' ? initial() : initial)
      stateIndex += 1
      return [value, () => {}]
    },
    useRef: (value) => ({ current: value }),
    useEffect: (fn) => {
      if (!options.runEffects) return
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    useCallback: (fn) => fn,
    panelDataOf: (snapshot) => snapshot.data || { hosts: [], workspaces: [], settings: null },
    panelAttentionItems: () => { counts.attention += 1; return [] },
    panelMatchesQuery: () => { counts.match += 1; return true },
    panelSortHosts: (snapshot) => {
      counts.sort += 1
      return (snapshot.data?.hosts || []).map((host) => ({
        host,
        presence: host.connState === 'connected' || host.connState === 'running'
          ? { stage: 'connected', tone: 'success', online: true, label: '已连接' }
          : { stage: 'unconnected', tone: 'idle', online: false, label: '未连接' },
        service: { state: 'running', tone: 'idle', label: '运行中' },
        version: { tone: 'idle', label: 'v0.6.0', needsUpdate: false }
      }))
    },
    PANEL_ATTENTION_LIMIT: 4
  }
  const exports = vm.runInNewContext(
    `(function () {\n${LIST}\nreturn { PanelList, panelListModelFor };\n})()`,
    context
  )
  return { ...exports, counts, warm, clock, cleanups }
}

function collectNodes(tree, predicate, out = []) {
  if (Array.isArray(tree)) {
    for (const item of tree) collectNodes(item, predicate, out)
    return out
  }
  if (!tree || typeof tree !== 'object') return out
  if (predicate(tree)) out.push(tree)
  if (tree.children) collectNodes(tree.children, predicate, out)
  if (tree.props?.children) collectNodes(tree.props.children, predicate, out)
  return out
}

function findRows(tree) {
  return collectNodes(tree, (node) => node.type === 'div'
    && typeof node.props.className === 'string'
    && node.props.className.split(' ')[0] === 'sshR-panel-row')
}

test('C5: re-rendering with the same snapshot does not re-run the list derivation', () => {
  const harness = listHarness()
  const snapshot = listSnapshot([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Bravo' }])
  const firstTree = harness.PanelList({ snapshot })
  assert.equal(harness.counts.sort, 1)
  assert.equal(harness.counts.attention, 1)
  const derived = harness.counts.sort + harness.counts.attention + harness.counts.match
  const secondTree = harness.PanelList({ snapshot })
  assert.equal(harness.counts.sort + harness.counts.attention + harness.counts.match, derived, 'cache hit must not re-derive')
  assert.equal(findRows(firstTree).length, 2)
  assert.equal(findRows(secondTree).length, 2)
})

// ─── C6: warm only after a deliberate pointer dwell, never for live devices ──

test('C6: a hovered device already connected never starts a warm probe', () => {
  const harness = listHarness()
  const tree = harness.PanelList({
    snapshot: listSnapshot([{ id: 'hot', name: 'Hot', connState: 'connected' }, { id: 'cold', name: 'Cold', connState: 'disconnected' }])
  })
  const rows = findRows(tree)
  rows[0].props.onPointerEnter()
  harness.clock.advance(3000)
  assert.deepEqual(harness.warm, [], 'connected device must not be probed')
})

test('C6: warm fires after a 400ms dwell and a leave cancels it', () => {
  const harness = listHarness()
  const tree = harness.PanelList({
    snapshot: listSnapshot([{ id: 'cold', name: 'Cold', connState: 'disconnected' }])
  })
  const [row] = findRows(tree)
  row.props.onPointerEnter()
  harness.clock.advance(399)
  assert.deepEqual(harness.warm, [])
  harness.clock.advance(1)
  assert.deepEqual(harness.warm, ['cold'])

  // A second dwell is deduped while pending, and pointerleave clears the timer.
  row.props.onPointerEnter()
  row.props.onPointerEnter()
  row.props.onPointerLeave()
  harness.clock.advance(1000)
  assert.deepEqual(harness.warm, ['cold'], 'leave must cancel the pending dwell')
})

test('C6: unmounting the list clears a pending dwell timer', () => {
  const harness = listHarness({ runEffects: true })
  const tree = harness.PanelList({
    snapshot: listSnapshot([{ id: 'cold', name: 'Cold', connState: 'disconnected' }])
  })
  const [row] = findRows(tree)
  row.props.onPointerEnter()
  assert.equal(harness.clock.pending(), 1)
  for (const cleanup of harness.cleanups) cleanup()
  assert.equal(harness.clock.pending(), 0, 'the dwell timer must have a disposer')
  harness.clock.advance(1000)
  assert.deepEqual(harness.warm, [])
})

// ─── UI-A11Y-02: the row exposes button semantics and its state ──────────────

test('UI-A11Y-02: the device row is a button, Space and Enter both open it, label carries state', () => {
  const harness = listHarness()
  const opened = []
  const tree = harness.PanelList({
    snapshot: listSnapshot([{ id: 'a', name: 'Alpha', connState: 'connected' }]),
    onOpenDevice: (hostId) => opened.push(hostId)
  })
  const [row] = findRows(tree)
  assert.equal(row.props.role, 'button')
  assert.equal(row.props.tabIndex, 0)
  assert.match(row.props['aria-label'], /Alpha/u)
  assert.match(row.props['aria-label'], /已连接/u, 'the accessible name must not hide the connection state')

  let prevented = 0
  const press = (key) => row.props.onKeyDown({ key, preventDefault: () => { prevented += 1 }, stopPropagation() {} })
  press('Enter')
  press(' ')
  assert.deepEqual(opened, ['a', 'a'])
  assert.equal(prevented, 2)
})

test('UI-A11Y-02: the row state label is a polite live region', () => {
  assert.match(LIST, /className: 'sshR-panel-state-label', 'aria-live': 'polite'/u)
})

test('C10: row ref callbacks are cached instead of rebuilt every render', () => {
  assert.match(LIST, /const rowRefCallbacks = useRef\(new Map\(\)\)/u)
  assert.match(LIST, /ref: rowRefFor\(host\.id\)/u)
  assert.doesNotMatch(LIST, /ref: \(node\) => \{/u, 'the old per-render ref closure must be gone')
})

// ─── C10: stable UI state object, no emit on a no-op setUi ──────────────────

function storeHarness(options = {}) {
  const clock = { now: 1000000 }
  const gets = []
  const posts = []
  const backfills = []
  const overview = options.overview || { ok: true, hosts: [], workspaces: [], settings: { dshVersion: '0.6.0' }, generatedAt: '2026-12-07T00:00:00.000Z' }
  const api = async (method, url, body) => {
    if (method === 'GET' && url === '/ssh-remote/overview') {
      gets.push({ url, at: clock.now })
      if (options.getThrows) throw new Error('offline')
      return overview
    }
    if (method === 'POST') {
      posts.push({ url, body: body ? JSON.parse(JSON.stringify(body)) : body })
      return { ok: true }
    }
    return { ok: true }
  }
  const document = {
    visibilityState: 'visible',
    hidden: false,
    addEventListener() {},
    removeEventListener() {}
  }
  const context = {
    DICT: { zh: {}, en: {} },
    t: (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key),
    api,
    document,
    Date: { now: () => clock.now },
    setTimeout: (fn, ms) => {
      const id = Number(ms || 0) + 1
      return id
    },
    clearTimeout: () => {}
  }
  if (options.withRowMeta) context.applyRowMeta = (data) => { backfills.push(data); return null }
  const exports = vm.runInNewContext(
    `(function () {\n${STORE}\nreturn { panelStore, visibilityPayload, panelWarmHost };\n})()`,
    context
  )
  return { ...exports, gets, posts, backfills, clock }
}

test('C10: getState returns one stable object and a no-op setUi does not emit', () => {
  const harness = storeHarness()
  const store = harness.panelStore
  const before = store.getState()
  assert.equal(store.getState(), before, 'two reads must return the same object')
  let emitted = 0
  const off = store.subscribe(() => { emitted += 1 })
  store.setSearch('')
  assert.equal(emitted, 0, 'writing the same value must not notify')
  store.setSearch('dev')
  assert.equal(emitted, 1)
  assert.notEqual(store.getState(), before, 'a real UI change swaps the object')
  assert.equal(store.getState().search, 'dev')
  off()
})

test('C10: a poll that only replaces the snapshot keeps the UI object identity', async () => {
  const harness = storeHarness({ overview: { hosts: [{ id: 'a', name: 'A' }], workspaces: [], settings: {}, generatedAt: 'x' } })
  const store = harness.panelStore
  const before = store.getState()
  let emitted = 0
  store.subscribe(() => { emitted += 1 })
  await store.refresh({ force: true })
  assert.ok(emitted >= 1, 'the snapshot change is still emitted to snapshot subscribers')
  assert.equal(store.getState(), before, 'UI subscribers can compare identity and skip the render')
})

test('C10: usePanelUiState turns snapshot-only emits into no-op updates', async () => {
  const harness = storeHarness({ overview: { hosts: [], workspaces: [], settings: {}, generatedAt: 'x' } })
  const state = { ui: null, changes: 0 }
  let current = null
  const hook = vm.runInNewContext(
    `(function () {\n${extractFunction(STORE, 'usePanelUiState')}\nreturn usePanelUiState;\n})()`,
    {
      panelStore: harness.panelStore,
      useState: (initial) => {
        current = typeof initial === 'function' ? initial() : initial
        return [current, (next) => {
          const value = typeof next === 'function' ? next(current) : next
          if (value !== current) {
            current = value
            state.ui = value
            state.changes += 1
          }
        }]
      },
      useEffect: (fn) => fn()
    }
  )
  state.ui = hook()
  assert.equal(state.ui, harness.panelStore.getState())
  await harness.panelStore.refresh({ force: true })
  assert.equal(state.changes, 0, 'snapshot-only emit must not change the UI state')
  harness.panelStore.setSearch('x')
  assert.equal(state.changes, 1)
})

// ─── C3: the panel refresh backfills 82's rowMeta cache ────────────────────

test('C3: the panel refresh hands its /overview payload to the rowMeta cache', async () => {
  const payload = {
    hosts: [{ id: 'h', name: 'H' }],
    workspaces: [{ id: 'w', hostId: 'h' }],
    settings: { dshVersion: '0.6.0' },
    generatedAt: '2026-12-07T00:00:00.000Z'
  }
  const harness = storeHarness({ overview: payload, withRowMeta: true })
  await harness.panelStore.refresh({ force: true })
  assert.equal(harness.backfills.length, 1)
  assert.equal(harness.backfills[0], payload, 'the exact payload is reused, not refetched')
})

test('C3: a build without the row decorator still refreshes the panel', async () => {
  const harness = storeHarness({ overview: { hosts: [], workspaces: [], settings: {}, generatedAt: 'x' } })
  await harness.panelStore.refresh({ force: true })
  assert.equal(harness.panelStore.getSnapshot().status, 'ready')
})

test('C3: the static wiring links 50 refresh to 82 applyRowMeta', () => {
  const start = STORE.indexOf("inflight = api('GET', '/ssh-remote/overview')")
  const end = STORE.indexOf('.catch((error) =>', start)
  assert.ok(start >= 0 && end > start)
  const refresh = STORE.slice(start, end)
  assert.match(refresh, /typeof applyRowMeta === 'function'/u)
  assert.match(refresh, /applyRowMeta\(data\)/u)
})

// ─── C6 in 50: panelWarmHost itself refuses a live device ───────────────────

test('C6: panelWarmHost skips connected devices and throttles the rest', async () => {
  const harness = storeHarness({
    overview: {
      hosts: [{ id: 'hot', connState: 'connected' }, { id: 'running', connState: 'running' }, { id: 'cold', connState: 'disconnected' }],
      workspaces: [],
      settings: {},
      generatedAt: 'x'
    }
  })
  await harness.panelStore.refresh({ force: true })
  const warm = () => harness.posts.filter((row) => row.url === '/ssh-remote/hosts/warm')
  await harness.panelWarmHost('hot')
  await harness.panelWarmHost('running')
  assert.equal(warm().length, 0, 'a live connection needs no warm-up')
  await harness.panelWarmHost('cold')
  assert.equal(warm().length, 1)
  assert.deepEqual(warm()[0].body, { id: 'cold' })
  await harness.panelWarmHost('cold')
  assert.equal(warm().length, 1, 'the 60s per-device throttle still holds')
})

// ─── C8/0.6.0: visibility reports carry a per-window client id ──────────────

test('0.6.0: visibility reports identify the window, the pure payload is unchanged', () => {
  const harness = storeHarness()
  const pure = harness.visibilityPayload({ mounted: true, documentVisible: true, windowVisible: true })
  assert.deepEqual(Object.keys(pure).sort(), ['documentVisible', 'mounted', 'surface', 'visible', 'windowVisible'])
  harness.panelStore.startPolling()
  harness.panelStore.stopPolling()
  const reports = harness.posts.filter((row) => row.url === '/ssh-remote/runtime/visibility')
  assert.ok(reports.length >= 1)
  for (const report of reports) assert.match(report.body.clientId, /^[\w-]{8,}$/u)
  assert.equal(new Set(reports.map((report) => report.body.clientId)).size, 1, 'one id per window')
})

// ─── C3/82: applyRowMeta + the 6s reuse window ──────────────────────────────

function projectionHarness(options = {}) {
  const harness = { now: 100000, gets: [], payloads: [...(options.payloads || [])] }
  const api = async (method, url) => {
    harness.gets.push({ method, url, at: harness.now })
    const next = harness.payloads.shift()
    return next || {}
  }
  class FakeDate extends Date {
    static now() { return harness.now }
  }
  const exports = vm.runInNewContext(
    `(function () {\n${PROJECTION}\nreturn { applyRowMeta, loadRowMeta, subscribeRowMeta, notifyRowMeta, rowMeta };\n})()`,
    { api, Date: FakeDate }
  )
  return {
    ...exports,
    gets: harness.gets,
    tick(ms) { harness.now += ms },
    now: () => harness.now
  }
}

test('C3: applyRowMeta replaces the cache, stamps it and notifies listeners', () => {
  const run = projectionHarness()
  let notified = 0
  run.subscribeRowMeta(() => { notified += 1 })
  const payload = { hosts: [{ id: 'h1' }], workspaces: [{ id: 'w1' }], settings: { dshVersion: '0.6.0' } }
  assert.equal(run.applyRowMeta(payload), run.rowMeta)
  assert.deepEqual(JSON.parse(JSON.stringify(run.rowMeta.hosts)), [{ id: 'h1' }])
  assert.deepEqual(JSON.parse(JSON.stringify(run.rowMeta.workspaces)), [{ id: 'w1' }])
  assert.deepEqual(JSON.parse(JSON.stringify(run.rowMeta.settings)), { dshVersion: '0.6.0' })
  assert.equal(run.rowMeta.at, run.now())
  assert.equal(notified, 1)
  run.applyRowMeta(null)
  assert.equal(notified, 1, 'a broken payload must not notify')
})

test('C3: the cache survives a 5s decorator tick and is refetched after 6s', async () => {
  const run = projectionHarness({ payloads: [{ hosts: [{ id: 'network' }], workspaces: [], settings: null }] })
  run.applyRowMeta({ hosts: [], workspaces: [], settings: null })
  await run.loadRowMeta(false)
  assert.equal(run.gets.length, 0, 'immediately after a backfill the tick is free')
  run.tick(5000)
  await run.loadRowMeta(false)
  assert.equal(run.gets.length, 0, 'the 5s decorator tick reuses the panel backfill')
  run.tick(1000)
  await run.loadRowMeta(false)
  assert.equal(run.gets.length, 1, 'after 6s the cache is stale and one request refreshes it')
  assert.equal(JSON.parse(JSON.stringify(run.rowMeta.hosts))[0].id, 'network')
  run.tick(1)
  await run.loadRowMeta(true)
  assert.equal(run.gets.length, 2, 'force always refetches')
})

test('C3: 82 wires loadRowMeta through applyRowMeta and keeps the 6s window', () => {
  assert.match(PROJECTION, /function applyRowMeta\(data\)/u)
  assert.match(PROJECTION, /\.then\(\(data\) => applyRowMeta\(data\)\)/u)
  assert.doesNotMatch(PROJECTION, /< 4000/u, 'the old 4s window must be gone')
  assert.match(PROJECTION, /< 6000/u)
})

// ─── 0.6.0 startup reconnect: once per browser, one /overview request ───────

function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  const writes = []
  return {
    map,
    writes,
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(String(key), String(value))
      writes.push({ key: String(key), value: String(value) })
    },
    removeItem(key) {
      map.delete(key)
    }
  }
}

const DAY = 24 * 60 * 60 * 1000

function reconnectHosts(now) {
  return [
    { id: 'hot', name: 'Hot', lastOnlineAt: new Date(now - 60 * 60 * 1000).toISOString(), serviceState: 'running' },
    { id: 'old', name: 'Old', lastOnlineAt: new Date(now - 8 * DAY).toISOString(), serviceState: 'running' },
    { id: 'stopped', name: 'Stopped', lastOnlineAt: new Date(now - 60 * 60 * 1000).toISOString(), serviceState: 'stopped' },
    { id: 'never', name: 'Never' },
    { id: 'bogus', name: 'Bogus', lastOnlineAt: 'not-a-date', serviceState: 'running' }
  ]
}

function reconnectHarness(options = {}) {
  const now = Date.parse('2026-12-07T00:00:00.000Z')
  const gets = []
  const posts = []
  const failures = new Set(options.failIds || [])
  class FakeDate extends Date {
    static now() { return now }
  }
  const localStorage = options.localStorage || fakeStorage(options.localStorageSeed)
  const sessionStorage = fakeStorage()
  const context = {
    api: async (method, url, body) => {
      if (method === 'GET') {
        gets.push({ url, at: now })
        if (options.getThrows) throw new Error('plugin not ready')
        return options.overview || { settings: {}, hosts: [] }
      }
      posts.push({ url, body: JSON.parse(JSON.stringify(body)) })
      if (failures.has(body?.id)) throw new Error('reconnect refused')
      return { ok: true }
    },
    errorMessage: (error) => String(error?.message || error),
    Date: FakeDate,
    localStorage,
    sessionStorage
  }
  const exports = vm.runInNewContext(
    `(function () {\n${RECONNECT}\nreturn { reconnectReport, runStartupReconnect, ReconnectBanner };\n})()`,
    context
  )
  return { ...exports, now, gets, posts, localStorage, sessionStorage }
}

test('0.6.0: startup reconnect asks /overview once and keeps a per-browser marker', async () => {
  const run = reconnectHarness({ overview: { settings: {}, hosts: reconnectHosts(Date.parse('2026-12-07T00:00:00.000Z')) } })
  const state = await run.runStartupReconnect()
  assert.equal(run.gets.length, 1, 'one request for settings + hosts')
  assert.equal(run.gets[0].url, '/ssh-remote/overview')
  assert.deepEqual(run.posts.map((row) => row.body.id), ['hot'], 'only eligible devices seen in the last 7 days')
  assert.deepEqual(run.posts[0].body, { id: 'hot', op: 'reconnect' })
  assert.equal(state.phase, 'done')
  const marker = run.localStorage.map.get('dsh-ssh-remote:startup-reconnect')
  assert.equal(Number(marker), run.now)
  assert.equal(run.sessionStorage.writes.length, 0, 'the per-tab marker must be gone')
})

test('0.6.0: a second window within 10 minutes does not replay the reconnect loop', async () => {
  const now = Date.parse('2026-12-07T00:00:00.000Z')
  const run = reconnectHarness({
    localStorageSeed: { 'dsh-ssh-remote:startup-reconnect': String(now - 60 * 1000) },
    overview: { settings: {}, hosts: reconnectHosts(now) }
  })
  const state = await run.runStartupReconnect()
  assert.equal(run.gets.length, 0)
  assert.equal(run.posts.length, 0)
  assert.equal(state.phase, 'idle')
})

test('0.6.0: a launch more than 10 minutes later runs the reconnect again', async () => {
  const now = Date.parse('2026-12-07T00:00:00.000Z')
  const run = reconnectHarness({
    localStorageSeed: { 'dsh-ssh-remote:startup-reconnect': String(now - 10 * 60 * 1000 - 1000) },
    overview: { settings: {}, hosts: reconnectHosts(now) }
  })
  await run.runStartupReconnect()
  assert.equal(run.gets.length, 1)
  assert.deepEqual(run.posts.map((row) => row.body.id), ['hot'])
})

test('0.6.0: an unavailable localStorage still falls through to the best-effort run', async () => {
  const now = Date.parse('2026-12-07T00:00:00.000Z')
  const run = reconnectHarness({
    localStorage: {
      getItem() { throw new Error('storage denied') },
      setItem() { throw new Error('storage denied') }
    },
    overview: { settings: {}, hosts: reconnectHosts(now) }
  })
  await run.runStartupReconnect()
  assert.equal(run.gets.length, 1)
  assert.deepEqual(run.posts.map((row) => row.body.id), ['hot'])
})

test('0.6.0: startupAutoReconnect=false and a failed reconnect are both handled', async () => {
  const now = Date.parse('2026-12-07T00:00:00.000Z')
  const disabled = reconnectHarness({ overview: { settings: { startupAutoReconnect: false }, hosts: reconnectHosts(now) } })
  await disabled.runStartupReconnect()
  assert.equal(disabled.posts.length, 0)

  const failed = reconnectHarness({ overview: { settings: {}, hosts: reconnectHosts(now) }, failIds: ['hot'] })
  const state = await failed.runStartupReconnect()
  assert.equal(state.phase, 'failed')
  // The failed list is built in the vm realm, so compare its contents, not prototypes.
  assertSame(state.failed.map((row) => row.id), ['hot'])
  assert.match(state.failed[0].error, /reconnect refused/u)

  const notReady = reconnectHarness({ getThrows: true, overview: { settings: {}, hosts: [] } })
  const idle = await notReady.runStartupReconnect()
  assert.equal(idle.phase, 'idle')
  assert.equal(notReady.posts.length, 0)
})

test('C8: the launch burst no longer probes /discover or splits settings+hosts', () => {
  const start = APPLY.indexOf('function apply(ctx)')
  assert.ok(start >= 0, '90-apply still declares apply(ctx)')
  assert.doesNotMatch(APPLY.slice(start), /\/ssh-remote\/discover/u, 'apply-time discover probe removed')
  assert.equal((APPLY.match(/api\('GET'/gu) || []).length, 0, 'apply() issues no GET before the panel mounts')
  assert.equal((RECONNECT.match(/api\('GET'/gu) || []).length, 1, 'the startup path keeps exactly one GET')
  assert.doesNotMatch(RECONNECT, /\/ssh-remote\/settings/u)
  assert.doesNotMatch(RECONNECT, /api\('GET', '\/ssh-remote\/hosts'\)/u)
  // The panel still learns the host platform on mount; only the launch-time probe moved.
  assert.match(PANE, /\/ssh-remote\/discover\?kind=none/u)
  assert.match(APPLY, /void runStartupReconnect\(\)/u)
})

// ─── 52: permanent live region, errors linger longer ────────────────────────

test('UI-A11Y-06: the toast text goes into a permanent off-screen live region', () => {
  assert.match(PANE, /className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite'/u)
  assert.match(PANE, /'aria-live': 'polite' \}, flash\)/u)
  // The visual twin is hidden from AT so the same message is not announced twice.
  assert.match(PANE, /className: 'sshR-panel-flash', 'aria-hidden': 'true'/u)
  const root = PANE.slice(PANE.indexOf("return h('div', {"), PANE.indexOf('formModal,'))
  assert.doesNotMatch(root, /role: 'status'[^)]*panel-flash/u, 'the transient visual node must not be the live region')
})

test('UI-A11Y-06: a confirmation clears at 3.2s, an error stays 8s', () => {
  assert.match(PANE, /const PANEL_FLASH_MS = 3200/u)
  assert.match(PANE, /const PANEL_FLASH_ERROR_MS = 8000/u)
  assert.match(PANE, /flashSticky \? PANEL_FLASH_ERROR_MS : PANEL_FLASH_MS/u)
  const errorFn = PANE.slice(PANE.indexOf('const flashError = (failure) => {'), PANE.indexOf('const showFlash'))
  assert.match(errorFn, /setFlashSticky\(true\)/u)
})

// ─── C10 in 53: no extra store subscription in the header, stable anchors ───

test('C10: DeviceHeader reads the already-subscribed snapshot data as props', () => {
  const header = extractFunction(DETAIL, 'DeviceHeader')
  assert.doesNotMatch(header, /usePanelSnapshot\(\)/u, 'the header must not open a second subscription')
  assert.match(header, /expectedVersion = ''/u)
  assert.match(DETAIL, /expectedVersion: panelExpectedVersion\(panelSettingsOf\(snapshot\)\)/u)
})

test('C10: anchor ref callbacks are cached per section key', () => {
  assert.match(DETAIL, /const anchorCallbacks = useRef\(new Map\(\)\)/u)
  assert.match(DETAIL, /anchorCallbacks\.current\.get\(key\)/u)
  assert.match(DETAIL, /anchorCallbacks\.current\.clear\(\)/u)
})

// ─── i18n-04: only the legitimate 线路 word may contain U+8DEF in these shards ─

test('i18n-04: no stray U+8DEF separator inside the panel shards', () => {
  const shards = { '50-panel-store': STORE, '51-panel-list': LIST, '52-hosts-pane': PANE, '53-device-detail': DETAIL, '59-reconnect': RECONNECT, '82-row-projection': PROJECTION, '90-apply': APPLY }
  for (const [name, source] of Object.entries(shards)) {
    for (const match of source.matchAll(/\u8DEF/gu)) {
      const around = source.slice(Math.max(0, match.index - 1), match.index + 2)
      assert.match(around, /线路/u, `${name}: a U+8DEF separator leaked at offset ${match.index}`)
    }
  }
})
