// 0.6.0 Wave 7C regression tests: two P2 "real bug" findings from
// `analysis/optimize/reports/w7c-ui-code-audit.md` — both are about the data
// flow between the Host payloads and the rendered UI, not about styling.
//
// W7C-01 (`lib/client/53-device-detail.js`, the `host` merge in DeviceDetail):
//   The device page merges the one-shot `/hosts/info` probe result ON TOP of
//   the 5 s `/overview` snapshot: `{ ...snapshotHost, ...info.host }`. The probe
//   runs once when the page opens (and on a manual refresh), while the snapshot
//   keeps polling — so from the moment the page opens the header/service/version
//   status is frozen at the probe's old values. The fix makes the polled
//   snapshot win and keeps the probe as the initial/fallback value only.
//
//   The methods below drive the REAL part in a `node:vm` with a tiny fake React
//   (the same hand-off used by `test/0.6.0-w7a-ui-keyboard.test.mjs`): useEffect
//   work is queued and flushed explicitly, and `useState` cells persist across
//   renders so a polled snapshot change can be re-rendered exactly like React
//   would. Nothing is re-implemented in the test.
//
// W7C-02 (`lib/client/20-api.js` api() failure object):
//   The Host sends `stage` (which part of the chain failed) and `action` (the
//   suggested next step) on every catalogued failure, and 50/53/56/40/68 all
//   render them — but api() only copied code/hint/retryable, so spec T / §W-12
//   "the error names its stage and the next action" was dead code on the real
//   request path. The tests below exercise the REAL part with a stubbed fetch,
//   then hand the real thrown error to the REAL panel error helpers and render
//   the REAL DeviceLogs error row: stage + action must reach the screen.
//
// The split packages own separate wire helpers (`terminalFetchJson` /
// `filesFetchJson`), not copies of the aggregate api(); the parity test pins
// that (and fails if a verbatim copy or a stage/action consumer appears) so a
// future port is a deliberate, reported change instead of silent drift.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const CLIENT = join(ROOT, 'lib', 'client')
const read = (name) => readFileSync(join(CLIENT, name), 'utf8')

const DETAIL = read('53-device-detail.js')
const API = read('20-api.js')
const STORE = read('50-panel-store.js')

/** The part body without its `// part:` header line (the build strips it). */
const API_BODY = API.slice(API.indexOf('\n') + 1)

/**
 * `panelErrorOf` + the spec T helpers (`errorStageOf`/`errorActionOf`/
 * `errorStageLabel`/`errorActionLabel`/`errorDetailOf`) sliced out of the real
 * 50-panel-store part, exactly like test/0.6.0-client-error-detail.test.mjs
 * does. The slice starts at panelErrorOf so the tests can prove the whole
 * Host-payload → rendered-row chain, not just the transport half.
 */
const ERROR_HELPERS = (() => {
  const start = STORE.indexOf('function panelErrorOf')
  const end = STORE.indexOf('// Action wrappers throw this shape', start)
  assert.ok(start >= 0 && end > start, '50-panel-store must still declare panelErrorOf and the spec T helpers')
  return STORE.slice(start, end)
})()

// ── tiny fake React elements (not rendered; inspected by the tests) ────────
const h = (type, props, ...children) => ({
  type,
  props: props || {},
  children: children.flat(Infinity).filter((child) => child != null)
})

/** Every element in the tree, depth-first. */
function descendants(node, found = []) {
  if (!node || typeof node !== 'object') return found
  found.push(node)
  for (const child of node.children || []) descendants(child, found)
  return found
}

function findElement(tree, predicate) {
  return descendants(tree).find((node) => node.type !== undefined && predicate(node)) || null
}

// ══════════════════════════════════════════════════════════════════════════
// W7C-01 — DeviceDetail must follow the polled snapshot, not the one-shot probe
// ══════════════════════════════════════════════════════════════════════════

// The probe (`/hosts/info`) and the poll (`/overview`) both return `publicHost`
// rows, so every field below exists in both sources. The probe's row is the one
// captured when the page opened; the polled row is the live one.
const PROBE_HOST = {
  id: 'host-alpha',
  kind: 'ssh',
  name: 'Alpha',
  host: '192.0.2.10',
  port: 22,
  username: 'tester',
  isDefault: false, // /hosts/info does not receive the isDefault flag
  connState: 'connected',
  serviceState: 'running',
  runtimeVersion: '0.6.0',
  lastOnlineAt: '2026-12-08T00:00:00.000Z',
  routes: []
}

/** A polled `/overview` row derived from the probe row, with overrides. */
function polledHost(overrides = {}) {
  return { ...PROBE_HOST, isDefault: true, ...overrides }
}

function snapshotOf(hosts, status = 'ready') {
  return {
    status,
    data: status === 'loading' && hosts === null ? null : { hosts: hosts || [], workspaces: [], settings: { dshVersion: '0.6.0' }, generatedAt: '2026-12-08T00:00:01.000Z' },
    error: null,
    fetchedAt: 1
  }
}

/**
 * Runs the REAL 53 part in a vm with a tiny fake React:
 *   * hooks are recorded in call order; `useState` cells persist between
 *     renders so calling DeviceDetail again is a React re-render;
 *   * passive effects are queued and run explicitly (`flushEffects`);
 *   * `api()` is a stub that answers `/hosts/info` with `probe` (the one-shot
 *     result) so the real effect fills `info.host` like it does in production.
 */
function createDetailRuntime(probe = PROBE_HOST) {
  let snapshot = snapshotOf(null, 'loading')
  const cells = []
  let cursor = 0
  const effects = []
  const effectsLog = []
  const doc = {
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => []
  }
  const panelStore = {
    getState: () => ({ view: 'detail', selectedDeviceId: 'host-alpha' }),
    hasRecentNavigation: () => false,
    showList() {},
    refresh: async () => {}
  }
  const context = {
    DICT: { zh: {}, en: {} },
    h,
    t: (key) => key,
    document: doc,
    panelStore,
    // Fake React: every hook consumes one slot so the order stays stable.
    usePanelSnapshot: () => snapshot,
    useState(initial) {
      const index = cursor
      cursor += 1
      if (!cells[index]) cells[index] = { value: typeof initial === 'function' ? initial() : initial }
      const cell = cells[index]
      return [cell.value, (next) => { cell.value = typeof next === 'function' ? next(cell.value) : next }]
    },
    useRef(initial) {
      const index = cursor
      cursor += 1
      if (!cells[index]) cells[index] = { ref: { current: initial === undefined ? null : initial } }
      return cells[index].ref
    },
    useEffect(fn) {
      cursor += 1
      effects.push(fn)
    },
    useCallback: (fn) => fn,
    // Wire stubs the part calls during render / in the info effect.
    api: async () => ({ ok: true, host: probe, logs: [], error: '' }),
    panelHostOf: (snap, hostId) => ((snap?.data?.hosts) || []).find((host) => host.id === hostId) || null,
    panelProjectsOf: (snap, hostId) => ((snap?.data?.workspaces) || []).filter((workspace) => workspace.hostId === hostId),
    panelDataOf: (snap) => (snap && snap.data) || { hosts: [], workspaces: [], settings: null },
    panelSettingsOf: (snap) => (snap && snap.data && snap.data.settings) || null,
    panelExpectedVersion: () => '0.6.0',
    panelPresence: (host) => ({ tone: 'idle', label: String(host?.connState || ''), online: false }),
    panelVersionState: () => ({ label: '', tone: 'idle', needsUpdate: false }),
    panelErrorOf: (error) => ({ message: String((error && error.message) || ''), code: '', hint: '', retryable: true, stage: '', action: '' }),
    panelFailure: (error) => error,
    errorDetailOf: () => '',
    fmtRelative: () => '',
    targetLabelFor: () => '',
    kindIconName: () => 'server',
    kindLabel: () => '',
    stateLabel: () => '',
    setTimeout,
    clearTimeout,
    // Controls (see bottom of the fake UI kit).
    Icon: function Icon() {},
    IconBtn: function IconBtn() {},
    Btn: function Btn() {},
    Input: function Input() {},
    Select: function Select() {},
    ScrollArea: function ScrollArea() {},
    Spinner: function Spinner() {},
    EmptyState: function EmptyState() {},
    PanelDisclosure: function PanelDisclosure() {},
    StateDot: function StateDot() {},
    Switch: function Switch() {},
    Tag: function Tag() {},
    Modal: function Modal() {},
    Field: function Field() {},
    MenuItem: function MenuItem() {},
    ErrorRow: function ErrorRow() {},
    PathLabel: function PathLabel() {}
  }
  const api = vm.runInNewContext(
    `(function () {\n${DETAIL}\nreturn { DeviceDetail, DeviceHeader };\n})()`,
    context
  )

  function render() {
    cursor = 0
    effects.length = 0
    return api.DeviceDetail({ hostId: 'host-alpha', onBack: () => {} })
  }

  /**
   * Runs the queued passive effects (the info fetch is effect #0). Cleanups are
   * NOT run: the page is still mounted and React would only run them on unmount
   * or before a re-run effect (the `alive` guard must stay true for the probe
   * promise that the test is about to settle).
   */
  function flushEffects() {
    for (const fn of effects.splice(0)) {
      effectsLog.push(fn)
      fn()
    }
  }

  /** The `host` prop DeviceDetail handed to the header (the rendered state). */
  function headerHost(tree) {
    const header = findElement(tree, (node) => node.type === api.DeviceHeader)
    assert.ok(header, 'DeviceDetail must render DeviceHeader once a host is known')
    return header.props.host
  }

  return {
    setSnapshot(next) { snapshot = next },
    DeviceHeader: api.DeviceHeader,
    render,
    flushEffects,
    headerHost
  }
}

/** Lets the `/hosts/info` promise chain (api().then(setInfo)) settle. */
async function settle() {
  await Promise.resolve()
  await Promise.resolve()
}

test('W7C-01: the detail header follows the polled snapshot, not the one-shot info probe', async () => {
  const runtime = createDetailRuntime()
  // Snapshot arrives first (the page was opened from the list, which had data).
  runtime.setSnapshot(snapshotOf([polledHost()]))
  runtime.render()
  runtime.flushEffects() // starts the real /hosts/info effect
  await settle()
  // Both sources are now loaded: the live snapshot says connected.
  const connected = runtime.headerHost(runtime.render())
  assert.equal(connected.connState, 'connected')
  assert.equal(connected.isDefault, true, 'the polled snapshot owns the isDefault flag (/hosts/info never gets it)')

  // The 5 s poll now reports a disconnect / stopped service / new version.
  runtime.setSnapshot(snapshotOf([
    polledHost({ connState: 'disconnected', serviceState: 'stopped', runtimeVersion: '0.6.1' })
  ]))
  const afterPoll = runtime.headerHost(runtime.render())
  assert.equal(afterPoll.connState, 'disconnected', 'the header must show the polled connection state, not the stale probe')
  assert.equal(afterPoll.serviceState, 'stopped', 'the service state must follow the polled snapshot')
  assert.equal(afterPoll.runtimeVersion, '0.6.1', 'the runtime version must follow the polled snapshot')
  assert.equal(afterPoll.isDefault, true)

  // And it recovers: the next poll reconnecting must be visible too.
  runtime.setSnapshot(snapshotOf([polledHost({ connState: 'connected', serviceState: 'running', runtimeVersion: '0.6.1' })]))
  const reconnected = runtime.headerHost(runtime.render())
  assert.equal(reconnected.connState, 'connected')
  assert.equal(reconnected.serviceState, 'running')
})

test('W7C-01: before the first snapshot arrives, the one-shot probe is the initial value', async () => {
  const runtime = createDetailRuntime()
  // Store has not delivered /overview yet; the page is in its loading state.
  runtime.setSnapshot(snapshotOf(null, 'loading'))
  const loadingTree = runtime.render()
  assert.equal(findElement(loadingTree, (node) => node.type === runtime.DeviceHeader), null)
  runtime.flushEffects()
  await settle()
  const tree = runtime.render()
  const host = runtime.headerHost(tree)
  assert.equal(host.id, PROBE_HOST.id)
  assert.equal(host.connState, PROBE_HOST.connState, 'the probe is used while the store has no snapshot yet')
  assert.equal(host.hostname, undefined) // probe row carries only its own fields
})

test('W7C-01: the probe does not overwrite a snapshot field with an empty probe value', async () => {
  const runtime = createDetailRuntime({ ...PROBE_HOST, runtimeVersion: '', connState: 'connected' })
  runtime.setSnapshot(snapshotOf([polledHost({ connState: 'disconnected', runtimeVersion: '0.6.1' })]))
  runtime.render()
  runtime.flushEffects()
  await settle()
  const host = runtime.headerHost(runtime.render())
  assert.equal(host.connState, 'disconnected')
  assert.equal(host.runtimeVersion, '0.6.1')
})

// ══════════════════════════════════════════════════════════════════════════
// W7C-02 — api() must carry the Host's `stage`/`action` evidence to the UI
// ══════════════════════════════════════════════════════════════════════════

/**
 * Runs the REAL 20-api body + the REAL 50 spec T helpers + the REAL 53 part in
 * one vm. fetch answers every request with `payload`; the test then feeds the
 * genuinely thrown error into the genuinely rendered error row.
 */
function createUiRuntime(payload, { status = 400 } = {}) {
  const labels = {
    'common.unknownError': '未知错误',
    'error.stage.label': '阶段：{stage}',
    'error.stage.ssh.auth': '身份验证',
    'error.stage.remote.runtime': '远端运行时',
    'error.action.label': '下一步：{action}',
    'error.action.retry': '重试',
    'error.action.editCredentials': '修改连接凭据',
    'panel.loading': '加载中',
    'device.recentLog': '最近日志',
    'device.noLogs': '暂无日志',
    'panel.section.projects': '项目',
    'panel.section.projects.empty': '暂无项目',
    'panel.section.projects.emptyHint': '',
    // Every other key falls back to itself; the rendered text under test has a
    // real label for both halves of the error row.
  }
  const t = (key, vars = {}) => (labels[key] || key).replace(/\{(\w+)\}/gu, (_, name) => String(vars[name] ?? ''))
  const context = {
    DICT: { zh: {}, en: {} },
    h,
    t,
    document: { documentElement: { lang: 'zh-CN' }, addEventListener() {}, removeEventListener() {} },
    window: { location: { protocol: 'http:' } },
    isEnglishUi: () => false,
    fetch: async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload
    }),
    setTimeout,
    clearTimeout,
    AbortController,
    JSON,
    String,
    Error,
    console,
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (initial) => ({ current: initial === undefined ? null : initial }),
    useEffect: () => {},
    usePanelSnapshot: () => ({ status: 'idle', data: null, error: null, fetchedAt: 0 }),
    panelHostOf: () => null,
    panelProjectsOf: () => [],
    panelDataOf: () => ({ hosts: [], workspaces: [], settings: null }),
    panelSettingsOf: () => null,
    panelExpectedVersion: () => '',
    panelPresence: () => ({ tone: 'idle', label: '', online: false }),
    panelVersionState: () => ({ label: '', tone: 'idle', needsUpdate: false }),
    fmtRelative: () => '',
    targetLabelFor: () => '',
    kindIconName: () => 'server',
    kindLabel: () => '',
    stateLabel: () => '',
    formatLogClock: () => '',
    panelStore: { getState: () => ({ view: 'detail' }), hasRecentNavigation: () => false },
    Icon: function Icon() {},
    IconBtn: function IconBtn() {},
    Btn: function Btn() {},
    Input: function Input() {},
    Select: function Select() {},
    ScrollArea: function ScrollArea() {},
    Spinner: function Spinner() {},
    EmptyState: function EmptyState() {},
    PanelDisclosure: function PanelDisclosure() {},
    StateDot: function StateDot() {},
    Switch: function Switch() {},
    Tag: function Tag() {},
    Modal: function Modal() {},
    Field: function Field() {},
    MenuItem: function MenuItem() {},
    ErrorRow: function ErrorRow() {},
    PathLabel: function PathLabel() {}
  }
  return vm.runInNewContext(
    `(function () {\n${ERROR_HELPERS}\n${DETAIL}\n${API_BODY}\nreturn { api, panelErrorOf, errorDetailOf, DeviceLogs, rawFailureMessage };\n})()`,
    context
  )
}

/** Runs api() and returns the failure it threw (it must throw on a bad response). */
async function thrownBy(runtime) {
  try {
    await runtime.api('GET', '/ssh-remote/test')
  } catch (error) {
    return error
  }
  assert.fail('api() must throw on a failed response')
}

/** Every rendered ErrorRow prop object in a tree. */
function renderedErrorRows(tree) {
  return descendants(tree)
    .filter((node) => node.type !== undefined && node.type.name === 'ErrorRow')
    .map((node) => node.props)
}

const STAGE_ACTION_PAYLOAD = {
  ok: false,
  error: 'authentication failed',
  code: 'remote-authentication-failed',
  stage: 'ssh/auth',
  action: 'edit-credentials',
  hint: '检查密码后再试。',
  retryable: false
}

test('W7C-02: a failed response keeps stage/action end-to-end (api → panelErrorOf → rendered row)', async () => {
  const runtime = createUiRuntime(STAGE_ACTION_PAYLOAD)
  const failure = await thrownBy(runtime)

  // The transport no longer drops the spec T evidence.
  assert.equal(failure.message, 'authentication failed')
  assert.equal(failure.code, 'remote-authentication-failed')
  assert.equal(failure.stage, 'ssh/auth', 'api() must forward the Host stage token')
  assert.equal(failure.action, 'edit-credentials', 'api() must forward the Host action token')
  assert.equal(failure.hint, '检查密码后再试。')
  assert.equal(failure.retryable, false)

  // The shared error helpers turn the tokens into the spec T copy.
  assert.equal(runtime.errorDetailOf(failure), '阶段：身份验证 · 下一步：修改连接凭据')
  const record = runtime.panelErrorOf(failure)
  assert.equal(record.stage, 'ssh/auth')
  assert.equal(record.action, 'edit-credentials')

  // And a real consumer renders it: DeviceLogs -> ErrorRow detail.
  const rows = renderedErrorRows(runtime.DeviceLogs({ host: { id: 'host-alpha' }, info: { logs: [], error: record } }))
  assert.equal(rows.length, 1)
  assert.match(rows[0].detail, /阶段：身份验证/u)
  assert.match(rows[0].detail, /下一步：修改连接凭据/u)
  assert.match(rows[0].detail, /检查密码后再试。/u)
  assert.equal(rows[0].code, 'remote-authentication-failed')
})

test('W7C-02: a payload without spec T evidence gains no invented stage/action', async () => {
  const runtime = createUiRuntime({
    ok: false,
    error: 'auth failed',
    code: 'remote-authentication-failed',
    hint: '检查密码后再试。',
    retryable: true
  })
  const failure = await thrownBy(runtime)
  // The code has a catalogued stage on the Host side, but api() must not infer
  // one: evidence crosses the wire or it does not exist.
  assert.equal(failure.stage, '')
  assert.equal(failure.action, '')
  assert.equal(runtime.errorDetailOf(failure), '')
})

test('W7C-02: non-string stage/action values are dropped instead of being coerced', async () => {
  const runtime = createUiRuntime({
    ok: false,
    error: 'boom',
    code: 'remote-runtime-failed',
    stage: 42,
    action: { token: 'retry' },
    hint: '',
    retryable: false
  })
  const failure = await thrownBy(runtime)
  assert.equal(failure.stage, '')
  assert.equal(failure.action, '')
  // A number/object must never reach a rendered label (no "[object Object]").
  assert.equal(runtime.errorDetailOf(failure), '')
})

test('W7C-02: over-long stage/action strings are rejected, the bounded token survives', async () => {
  const bounded = createUiRuntime({
    ok: false,
    error: 'boom',
    code: 'remote-runtime-failed',
    stage: 's'.repeat(64),
    action: 'a'.repeat(64)
  })
  const ok = await thrownBy(bounded)
  assert.equal(ok.stage, 's'.repeat(64))
  assert.equal(ok.action, 'a'.repeat(64))

  const overLong = createUiRuntime({
    ok: false,
    error: 'boom',
    code: 'remote-runtime-failed',
    stage: 's'.repeat(65),
    action: 'a'.repeat(65)
  })
  const dropped = await thrownBy(overLong)
  assert.equal(dropped.stage, '')
  assert.equal(dropped.action, '')
})

test('W7C-02: an unknown stage/action vocabulary is dropped by the consumer (no invented label)', async () => {
  // The transport only enforces "bounded plain string"; the closed spec T
  // vocabulary stays enforced by 50's errorStageOf/errorActionOf, so a bogus
  // token can never become a UI label.
  const runtime = createUiRuntime({
    ok: false,
    error: 'boom',
    code: 'remote-runtime-failed',
    stage: 'ssh/gremlins',
    action: 'make-coffee',
    hint: '下一步？'
  })
  const failure = await thrownBy(runtime)
  assert.equal(failure.stage, 'ssh/gremlins')
  assert.equal(failure.action, 'make-coffee')
  const record = runtime.panelErrorOf(failure)
  assert.equal(record.stage, '', 'the consumer stage validator rejects a token outside the closed vocabulary')
  assert.equal(record.action, 'make-coffee', 'the action token shape is valid but has no label')
  assert.equal(runtime.errorDetailOf(record), '', 'no label means no invented copy')
  // The hint still renders; the bogus tokens contribute nothing.
  const rows = renderedErrorRows(runtime.DeviceLogs({ host: { id: 'host-alpha' }, info: { logs: [], error: record } }))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].detail, '下一步？')
})

test('W7C-02: api() only copies named fields onto the failure (presentation-only)', () => {
  // The whitelist stays a copy of two bounded plain strings: no stage inference
  // helper, no write back into the parsed body, no extra Host field crossing over.
  assert.match(API_BODY, /function specTField\(value\) \{/u, 'the whitelist helper must exist')
  assert.match(API_BODY, /typeof value === 'string' && value\.length <= SPEC_T_FIELD_LIMIT/u, 'only bounded strings pass')
  assert.match(API_BODY, /failure\.stage = specTField\(data\?\.stage\)/u, 'api() must assign the forwarded stage')
  assert.match(API_BODY, /failure\.action = specTField\(data\?\.action\)/u, 'api() must assign the forwarded action')
  assert.doesNotMatch(API_BODY, /stageForCode|actionForCode|isStageValue/u, '20-api must not infer spec T evidence')
  assert.doesNotMatch(API_BODY, /data\.stage\s*=|data\.action\s*=/u, 'the parsed payload must not be written to')
})

// ══════════════════════════════════════════════════════════════════════════
// Split packages — the "did a copy drift?" parity pin
// ══════════════════════════════════════════════════════════════════════════

test('split packages: their 20-api parts are separate wire helpers, not copies of api()', () => {
  const splitParts = ['packages/terminal/client/20-api.js', 'packages/files/client/20-api.js']
  for (const name of splitParts) {
    const source = readFileSync(join(ROOT, name), 'utf8')
    // Each split part declares ITS OWN fetch helper; the aggregate `api()`
    // (with the stage/action whitelist under test) lives only in lib/client.
    assert.doesNotMatch(source, /async function api\(/u, `${name} must not behave like a copy of the aggregate api()`)
    assert.doesNotMatch(source, /FAILURE_EN|apiFailureMessage/u, `${name} must not carry the aggregate failure-message table`)
    assert.match(source, /function (?:terminal|files)FetchJson\(/u, `${name} must keep its own fetch helper`)
  }
  // The aggregate twin (`packages/client/client.js`) is a generated artifact of
  // lib/client parts, so it is covered by the root rebuild — there is no
  // package-local source part to keep in sync by hand.
  const packagesClient = readFileSync(join(ROOT, 'packages', 'client', 'scripts', 'build.mjs'), 'utf8')
  assert.match(packagesClient, /partsDir = path\.join\(root, 'lib', 'client'\)/u)
  assert.equal(
    readFileSync(join(ROOT, 'packages', 'client', 'scripts', 'build.mjs'), 'utf8').includes("path.join(packageDir, 'client')"),
    false,
    'packages/client must build from the root parts, not from a package-local copy'
  )
})

test('split packages: no split shard consumes stage/action yet, so no copy needs the whitelist today', () => {
  // If a split UI starts rendering spec T evidence, this test turns red and its
  // failure names the part: the split helper must then port the same bounded
  // stage/action whitelist (and the report must say so), instead of silently
  // repeating W7C-02 inside the split package.
  for (const dir of ['packages/terminal/client', 'packages/files/client']) {
    const names = readdirSync(join(ROOT, dir)).filter((name) => name.endsWith('.js'))
    assert.ok(names.length > 0, `${dir} must hold source parts`)
    for (const name of names) {
      const source = readFileSync(join(ROOT, dir, name), 'utf8')
      assert.doesNotMatch(
        source,
        /errorStageOf|errorActionOf|errorDetailOf|panelErrorOf/u,
        `${dir}/${name} started consuming spec T error helpers; port the stage/action whitelist into that package's 20-api and update this test`
      )
    }
  }
})
