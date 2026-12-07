// W12-3: VM-only behavioural checks for B.8 error-row payloads (no DOM/network).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const client = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'client')
const read = (part) => readFileSync(join(client, part), 'utf8')
const store = read('50-panel-store.js')
const start = store.indexOf('const SSH_ERROR_STAGE_RE')
const end = store.indexOf('    // Action wrappers throw this shape', start)
assert.ok(start >= 0 && end > start)
const errorHelpers = store.slice(start, end)
const list = read('51-panel-list.js')
const detail = read('53-device-detail.js')
const h = (type, props, ...children) => ({ type, props: props || {}, children })
const ErrorRow = function ErrorRow() {}
const labels = {
  'error.stage.ssh.auth': '身份验证',
  'error.stage.label': '阶段：{stage}',
  'error.action.retry': '重试',
  'error.action.editCredentials': '修改连接凭据',
  'error.action.label': '下一步：{action}'
}
const t = (key, args = {}) => (labels[key] || key).replace(/\{(\w+)\}/gu, (_, name) => args[name] ?? '')
const failure = {
  code: 'ssh-auth-failed', message: '身份验证失败', hint: '检查密码后再试。',
  stage: 'ssh/auth', action: 'edit-credentials', retryable: false
}
const contradictoryFailure = { ...failure, action: 'retry' }

function harness(states = []) {
  let stateIndex = 0
  const panelStore = { refresh: async () => {}, deleteHost: async () => {} }
  const context = {
    h, ErrorRow, t, panelStore,
    // 53 now owns a paired copy override (disabled project action hint), and
    // every part in the real bundle sees 10/11's dictionary object first.
    DICT: { zh: {}, en: {} },
    useState: (initial) => [stateIndex < states.length ? states[stateIndex++] : initial, () => {}],
    useRef: (value) => ({ current: value }), useEffect: () => {}, useCallback: (fn) => fn,
    usePanelUiState: () => ({ sort: 'attention', search: '', selectedDeviceId: '', expandedAttention: false }),
    panelDataOf: (snapshot) => snapshot.data || { hosts: [], workspaces: [], settings: null },
    panelAttentionItems: () => [], panelMatchesQuery: () => true,
    panelProjectsOf: () => [], fmtRelative: () => '', targetLabelFor: () => 'example.invalid',
    panelSortHosts: (snapshot) => (snapshot.data?.hosts || []).map((host) => ({
      host, presence: { tone: 'idle', online: false, label: '未连接' },
      service: { tone: 'idle', label: '未知' }, version: { tone: 'idle', label: '' }
    })),
    PANEL_ATTENTION_LIMIT: 4,
    Icon: () => {}, IconBtn: () => {}, Btn: () => {}, Input: () => {}, Select: () => {},
    ScrollArea: () => {}, Spinner: () => {}, EmptyState: () => {}, PanelDisclosure: () => {},
    StateDot: () => {}, Switch: () => {}, Tag: () => {}, Modal: () => {},
    Field: () => {}, MenuItem: () => {}
  }
  return vm.runInNewContext(`(function () {\n${errorHelpers}\n${list}\n${detail}\nreturn { PanelList, ProjectsSection, DeviceLogs, DangerZone, errorDetailOf };\n})()`, context)
}

function rows(tree) {
  const found = []
  const visit = (value) => {
    if (Array.isArray(value)) { value.forEach(visit); return }
    if (!value || typeof value !== 'object') return
    if (value.type === ErrorRow) found.push(value.props)
    if (value.children) visit(value.children)
    if (value.props?.children) visit(value.props.children)
    if (value.props?.footer) visit(value.props.footer)
  }
  visit(tree)
  return found
}

function checkRow(row) {
  assert.equal(row.code, failure.code)
  assert.equal(row.message, failure.message)
  assert.match(row.detail, /阶段：身份验证/u)
  assert.match(row.detail, /下一步：修改连接凭据/u)
  assert.match(row.detail, /检查密码后再试。/u)
}

test('list cached error keeps one stale row; uncached error has exactly one alert row', () => {
  const { PanelList } = harness()
  const cached = PanelList({ snapshot: { status: 'error', data: { hosts: [{ id: 'cached-host', name: '缓存设备' }], workspaces: [], settings: {} }, error: failure } })
  const stale = rows(cached)
  assert.equal(stale.length, 1)
  assert.equal(JSON.stringify(cached).includes('缓存设备'), true)
  checkRow(stale[0])
  assert.equal(stale[0].onRetry, null)
  const full = rows(PanelList({ snapshot: { status: 'error', data: null, error: failure } }))
  assert.equal(full.length, 1) // ErrorRow renders role=alert; no duplicate stale alert without cache.
  checkRow(full[0])
  assert.equal(full[0].onRetry, null)
})

test('contradictory retry action with retryable false preserves stage and hint, not retry advice or button', () => {
  const { PanelList, errorDetailOf } = harness()
  assert.equal(errorDetailOf(contradictoryFailure), '阶段：身份验证')
  for (const data of [null, { hosts: [], workspaces: [], settings: {} }]) {
    const alerts = rows(PanelList({ snapshot: { status: 'error', data, error: contradictoryFailure } }))
    assert.equal(alerts.length, 1)
    assert.equal(alerts[0].code, contradictoryFailure.code)
    assert.equal(alerts[0].message, contradictoryFailure.message)
    assert.match(alerts[0].detail, /阶段：身份验证/u)
    assert.match(alerts[0].detail, /检查密码后再试。/u)
    assert.doesNotMatch(alerts[0].detail, /下一步：重试/u)
    assert.equal(alerts[0].onRetry, null)
  }
})

test('project action, device logs and danger confirmation keep stage/action AND hint', () => {
  const { ProjectsSection } = harness([false, false, '', null, '', null, false, failure])
  checkRow(rows(ProjectsSection({ host: { name: '设备' }, workspaces: [] }))[0])
  const { DeviceLogs } = harness()
  checkRow(rows(DeviceLogs({ info: { logs: [], error: failure } }))[0])
  const { DangerZone } = harness([true, true, false, failure])
  checkRow(rows(DangerZone({ host: { id: 'device' } }))[0])
})

test('legacy hint-only payload and retryability survive, empty hint is not duplicated', () => {
  const { PanelList } = harness()
  const legacy = { code: 'ssh-connect-failed', message: '连接失败', hint: '检查网络。', retryable: true }
  const row = rows(PanelList({ snapshot: { status: 'error', data: null, error: legacy } }))[0]
  assert.equal(row.detail, legacy.hint)
  assert.equal(typeof row.onRetry, 'function')
  const noHint = rows(PanelList({ snapshot: { status: 'error', data: null, error: { ...failure, hint: '' } } }))[0]
  assert.equal(noHint.detail, '阶段：身份验证 · 下一步：修改连接凭据')
})
