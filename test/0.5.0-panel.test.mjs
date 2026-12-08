// 0.5.0 functional acceptance: panel list/detail contract (spec B.4-B.6, P.2 items 1, 2, 4).
//
// The browser halves are concatenated into a classic script and cannot be
// imported by Node, so the behavioural half of this file evaluates the pure
// panel-store helpers in a vm with a tiny `t()` stub (the same approach as
// test/quick-connect.test.mjs). The static half pins the pieces the spec fixes
// by name: the six list fields, the 272px layout, the attention limit, the
// detail anchor order and the "no floating pill / no badge" rule.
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
const DETAIL = read('53-device-detail.js')
const APPLY = read('90-apply.js')
const PANEL_STYLE = read('31-styles-panel.js')

/** Slice one `function name(...) { ... }` out of a part (same helper as quick-connect). */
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

// `t()` returns the key plus its params so assertions can look at vocabulary
// without depending on the zh/en dictionaries.
const t = (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key)
const targetLabelFor = (host) => {
  if (host.kind === 'wsl') return ['WSL', host.distro, host.user].filter(Boolean).join(' · ')
  if (host.kind === 'docker') return `Docker · ${host.container || 'container'}`
  const user = String(host.username || '')
  const address = String(host.host || '')
  const port = Number(host.port) || 22
  return `${user ? `${user}@` : ''}${address}:${port}`
}

/** Evaluate the pure helpers of 50-panel-store.js in a sandbox. */
function panelHelpers() {
  const names = [
    'panelDataOf',
    'panelHostOf',
    'panelWorkspacesOf',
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
    ...names.map((name) => extractFunction(STORE, name)),
    `return { ${names.join(', ')}, PANEL_ATTENTION_LIMIT, PANEL_SORT_KEYS, PANEL_ATTENTION_WEIGHT };`,
    '})()'
  ].join('\n\n')
  return vm.runInNewContext(script, { t, targetLabelFor })
}

const helpers = panelHelpers()

function snapshot(hosts, workspaces = []) {
  return {
    status: 'ready',
    data: { hosts, workspaces, settings: { dshVersion: '0.5.0' }, generatedAt: '2026-01-01T00:00:00.000Z' },
    error: null,
    fetchedAt: 1
  }
}

const HOSTS = [
  { id: 'a', name: 'Alpha', connState: 'connected', serviceState: 'running', runtimeVersion: '0.5.0', projectCount: 3 },
  { id: 'b', name: 'Bravo', connState: 'error', connError: 'remote-host-unreachable', serviceState: 'running' },
  { id: 'c', name: 'Charlie', connState: 'connected', updating: true, updatingVersion: '0.5.0', projectCount: 2 },
  { id: 'd', name: 'Delta', serviceState: 'stopped' },
  { id: 'e', name: 'Echo', connState: 'connected', runtimeVersion: '0.4.0' },
  { id: 'f', name: 'Foxtrot', connState: 'connecting' }
]
const WORKSPACES = [
  { id: 'ws-1', hostId: 'a', name: 'demo', remotePath: '/srv/demo', status: { state: 'running' }, lastOpenedAt: '2026-01-03T00:00:00.000Z' },
  { id: 'ws-2', hostId: 'a', name: 'other', remotePath: '/srv/other', lastOpenedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'ws-3', hostId: 'd', name: 'kept', remotePath: '/home/u/kept', status: { state: 'error' }, lastOpenedAt: '2026-01-02T00:00:00.000Z' }
]

test('P.2-1: six list fields exist in the row markup', () => {
  // 名称 / 默认 tag / 在线 / username@host:port + 线路数/ 项目 / 服务 / 版本.
  assert.match(LIST, /sshR-panel-name/u, 'device name')
  assert.match(LIST, /panel\.defaultTag/u, 'default tag')
  assert.match(LIST, /sshR-panel-state-label/u, 'presence label')
  assert.match(LIST, /sshR-panel-state-time/u, 'last-online relative time')
  assert.match(LIST, /sshR-panel-row-addr[\s\S]*targetLabelFor\(host\)/u, 'username@host:port')
  assert.match(LIST, /panel\.routesCount/u, 'N routes')
  for (const key of ['projects', 'service', 'version']) {
    assert.match(LIST, new RegExp(`panel\\.fields\\.${key}`, 'u'), `field ${key}`)
  }
  // W7D dead-key cleanup: the dead `online`/`offline` entries are gone; assert
  // the presence labels the row projection actually renders.
  assert.match(STORE, /panel\.presence\.connected/u)
  assert.match(STORE, /panel\.presence\.disconnected/u)
  assert.match(STORE, /panel\.service\.running/u)
  assert.match(STORE, /panel\.service\.stopped/u)
  assert.match(STORE, /panel\.service\.error/u)
  assert.match(STORE, /panel\.version\.update/u)
})

test('P.2-1: 272px layout is three stacked rows with no horizontal scroll', () => {
  // Default (narrow) layout: three grid areas; >=360px keeps one meta line.
  assert.match(PANEL_STYLE, /\.sshR-panel-row\{[^}]*grid-template-areas:"top menu" "addr menu" "meta menu"/u)
  assert.match(PANEL_STYLE, /@container \(min-width:360px\)\{/u)
  assert.match(PANEL_STYLE, /\.sshR-panel-row\{[^}]*grid-template-areas:"top menu" "addr menu" "meta meta"/u)
  assert.match(PANEL_STYLE, /\.sshR-panel-body\{[^}]*overflow:auto/u)
  assert.doesNotMatch(PANEL_STYLE, /overflow-x\s*:\s*scroll/u)
  // Long values ellipsize instead of widening the row.
  assert.match(PANEL_STYLE, /\.sshR-panel-name\{[^}]*text-overflow:ellipsis/u)
  assert.match(PANEL_STYLE, /\.sshR-panel-field-value\{[^}]*text-overflow:ellipsis/u)
})

test('P.2-1/4: attention area keeps at most four rows and expands on demand', () => {
  assert.equal(helpers.PANEL_ATTENTION_LIMIT, 4)
  assert.match(LIST, /items\.slice\(0, PANEL_ATTENTION_LIMIT\)/u)
  assert.match(LIST, /items\.length > PANEL_ATTENTION_LIMIT/u)
  assert.match(LIST, /panel\.attentionMore/u)
  assert.match(LIST, /panel\.attentionLess/u)
  assert.match(LIST, /setExpandedAttention\(/u)
  // One entry per device, most severe first (error > progress > warn).
  const items = helpers.panelAttentionItems(snapshot(HOSTS, WORKSPACES))
  assert.deepEqual(Array.from(items, (item) => item.hostId), ['b', 'd', 'c', 'f', 'e'])
  assert.equal(items.filter((item) => item.hostId === 'd').length, 1)
  assert.deepEqual(Array.from(items, (item) => item.tone), ['error', 'error', 'progress', 'progress', 'warn'])
  // The healthy device is absent, and the stopped device appears once (worst wins).
  assert.ok(!items.some((item) => item.hostId === 'a'))
})

test('P.2-1/4: presence / service / version precedence', () => {
  const wsRunning = [{ hostId: 'a', status: { state: 'running' } }]
  const online = helpers.panelPresence(HOSTS[0], wsRunning)
  assert.equal(online.tone, 'success')
  assert.equal(online.online, true)
  // An explicit stop wins over a stale connected flag.
  const stopped = helpers.panelPresence({ id: 'x', connState: 'connected', serviceState: 'stopped' }, [])
  assert.equal(stopped.tone, 'idle')
  assert.equal(stopped.online, false)
  const failed = helpers.panelPresence({ id: 'x', connState: 'error' }, [])
  assert.equal(failed.tone, 'error')
  assert.equal(failed.failed, true)
  const connecting = helpers.panelPresence({ id: 'x', connState: 'connecting' }, [])
  assert.equal(connecting.tone, 'progress')
  assert.equal(helpers.panelServiceState({ id: 'x', updating: true }, []).tone, 'progress')
  assert.equal(helpers.panelServiceState({ id: 'x', serviceState: 'stopped' }, []).tone, 'warn')
  assert.equal(helpers.panelServiceState({ id: 'x', connState: 'error' }, []).tone, 'error')
  const outdated = helpers.panelVersionState({ runtimeVersion: '0.4.0' }, [], '0.5.0')
  assert.equal(outdated.needsUpdate, true)
  assert.equal(outdated.label, 'panel.version.update|{"from":"v0.4.0","to":"v0.5.0"}')
  assert.equal(helpers.panelVersionState({ runtimeVersion: 'v0.5.0' }, [], '0.5.0').needsUpdate, false)
})

test('P.2-1: sort keys and default attention order', () => {
  assert.deepEqual([...helpers.PANEL_SORT_KEYS], ['attention', 'name', 'recent', 'projects'])
  const attention = helpers.panelSortHosts(snapshot(HOSTS, WORKSPACES), 'attention')
  assert.deepEqual(Array.from(attention, (row) => row.host.id), ['b', 'c', 'f', 'd', 'e', 'a'])
  const byName = helpers.panelSortHosts(snapshot(HOSTS, WORKSPACES), 'name')
  assert.deepEqual(Array.from(byName, (row) => row.host.name), ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'])
  const byProjects = helpers.panelSortHosts(snapshot(HOSTS, WORKSPACES), 'projects')
  assert.deepEqual(Array.from(byProjects).slice(0, 2).map((row) => row.host.name), ['Alpha', 'Charlie'])
  const byRecent = helpers.panelSortHosts(snapshot(
    [{ id: 'a', name: 'A', lastOnlineAt: '2026-01-01T00:00:00Z' },
      { id: 'b', name: 'B', lastOnlineAt: '2026-01-03T00:00:00Z' },
      { id: 'c', name: 'C', lastOnlineAt: '2026-01-02T00:00:00Z' }]
  ), 'recent')
  assert.deepEqual(Array.from(byRecent, (row) => row.host.name), ['B', 'C', 'A'])
})

test('P.2-1: search matches name, address and project name/path', () => {
  const snap = snapshot(HOSTS, WORKSPACES)
  const alpha = helpers.panelHostOf(snap, 'a')
  assert.equal(helpers.panelMatchesQuery(alpha, WORKSPACES, ''), true)
  assert.equal(helpers.panelMatchesQuery(alpha, WORKSPACES, 'alpha'), true)
  assert.equal(helpers.panelMatchesQuery(alpha, WORKSPACES, 'ALPHA'), true)
  assert.equal(helpers.panelMatchesQuery(alpha, WORKSPACES, 'demo'), true)
  assert.equal(helpers.panelMatchesQuery(alpha, WORKSPACES, '/srv/demo'), true)
  assert.equal(helpers.panelMatchesQuery(alpha, WORKSPACES, 'nope'), false)
  // The store keeps search/sort/selection so returning from the detail page
  // does not drop the query (spec B.6.1).
  assert.match(STORE, /search: ''/u)
  assert.match(STORE, /setSearch\(value\)/u)
  assert.match(STORE, /setUi\(\{ sort: PANEL_SORT_KEYS\.includes\(value\) \? value : 'attention' \}\)/u)
})

test('P.2-2: detail anchors follow DeviceHeader -> health -> projects -> forwards -> service -> routes -> danger', () => {
  const order = [
    "h(DeviceHeader",
    "anchor('health'",
    "anchor('projects'",
    "anchor('forwards'",
    "anchor('service'",
    "anchor('routes'",
    "id: 'sshR-panel-section-danger'"
  ]
  let last = -1
  for (const marker of order) {
    const at = DETAIL.indexOf(marker)
    assert.ok(at > last, `anchor ${marker} out of order (at ${at}, previous ${last})`)
    last = at
  }
  // 返回 row comes before the device header; Esc/back is wired to showList.
  assert.ok(DETAIL.indexOf('sshR-panel-backrow') < DETAIL.indexOf('h(DeviceHeader'))
  assert.match(DETAIL, /onClick: \(\) => \(onBack \? onBack\(\) : panelStore\.showList\(\)\)/u)
  assert.match(DETAIL, /panel\.detail\.back/u)
  // Section anchors use the same scroll-target contract as navigatePanel.
  assert.match(DETAIL, /id: `sshR-panel-section-\$\{key\}`/u)
  assert.match(DETAIL, /scrollIntoView\(\{ block: 'start'/u)
})

test('P.2-2: returning from the detail page keeps the search query', () => {
  // Spec B.6.1: back keeps search (scroll is reported separately as a gap --
  // both pages are mounted exclusively and ScrollArea is a plain div, so no
  // scrollTop is saved or restored; see analysis/0.5.0-functional-report.md).
  const page = read('52-hosts-pane.js')
  assert.match(page, /ui\.view === 'detail' && ui\.selectedDeviceId\s*\?\s*h\(DeviceDetail/u)
  assert.match(page, /onBack: \(\) => panelStore\.showList\(\)/u)
  assert.match(STORE, /showList\(\) \{[\s\S]*?setUi\(\{ view: 'list', section: '', selectedDeviceId: '' \}\)/u)
})

test('P.2-1: both entry points are registered (settings section + sidebar panel)', () => {
  assert.match(APPLY, /slots\.inject\('settings\.section'[\s\S]*id: 'ssh-remote',[\s\S]*?order: 41/u)
  assert.match(APPLY, /slots\.inject\('sidebar\.panellist'[\s\S]*id: 'ssh-remote',[\s\S]*?order: 45/u)
  assert.match(APPLY, /slots\.inject\('main'[\s\S]*key: 'ssh-remote'/u)
  assert.match(APPLY, /surface: 'sidebar'/u)
  assert.match(APPLY, /PanelIcon/u)
  // Settings uses a thin alias so the pre-0.5.0 registration still works.
  assert.match(read('52-hosts-pane.js'), /function HostsPane\(props = \{\}\) \{\s*return h\(PanelRoot, \{ \.\.\.props, surface: props\.surface \|\| 'settings' \}\)/u)
})

test('P.2-4: progress lives only in the attention area - no pill, badge or footer entry', () => {
  // B.3 removed the floating background pill; the overlay list must not name it.
  assert.doesNotMatch(APPLY, /BackgroundPill|backgroundPill/u)
  assert.doesNotMatch(LIST, /BackgroundPill/u)
  assert.doesNotMatch(DETAIL, /BackgroundPill/u)
  const overlays = [...APPLY.matchAll(/slots\.inject\('shell\.overlay',[\s\S]*?id: '([^']+)'/gu)].map((match) => match[1])
  assert.deepEqual(overlays, ['ssh-remote-dialogs', 'ssh-remote-quick', 'ssh-remote-reconnect', 'ssh-remote-row-dialogs'])
  // No shell.status / shell.header / bottom-bar registration survives.
  assert.doesNotMatch(APPLY, /slots\.inject\('(?:shell\.status|shell\.header|shell\.footer|shell\.bottombar)'/u)
  // Progress is polled through /ssh-remote/jobs only while a job is active.
  assert.match(read('36-job-polling.js'), /\/ssh-remote\/jobs\?id=/u)
  assert.match(read('36-job-polling.js'), /data\.job\.state === 'succeeded' \|\| data\.job\.state === 'failed' \|\| data\.job\.state === 'cancelled'/u)
  // A device row cannot show a numeric badge count; the row menu is native (S.4).
  assert.doesNotMatch(LIST, /badge/iu)
})