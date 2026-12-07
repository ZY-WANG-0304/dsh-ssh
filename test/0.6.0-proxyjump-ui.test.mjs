// 0.6.0 W3b-1 / B-02: the client half of ProxyJump — showing the hop, choosing
// the hop, and attributing a failure to the hop.
//
// The client is a set of text fragments, so the contract is asserted at the
// source level (same approach as 0.6.0-knownhost-pending-ui.test.mjs):
//   * a route row shows「经由 X」when `route.via.deviceId` resolves to a saved
//     device,「跳板已删除」when it does not, and nothing for a direct line;
//   * the route form offers the jump devices (SSH only, never the route's own
//     device) plus an explicit「直连」option, and always sends `via` — `null`
//     for a direct line, so "make it direct" cannot be read as "leave it as is";
//   * a `hop === 'jump'` failure is titled with the jump device's name and keeps
//     the underlying `causeCode` visible through the existing error chip;
//   * the new dictionary keys are paired in zh/en.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectDictionaries, dictionaryDiff } from './i18n-parity.test.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const SOURCE = readFileSync(join(CLIENT_DIR, '45-device-ops.js'), 'utf8')

/** The source text of one top-level `function name(...) { ... }` declaration. */
function functionSource(source, name) {
  const match = new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `45-device-ops.js has no function ${name}`)
  const start = match.index
  let index = start + match[0].lastIndexOf('{')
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
  return source.slice(start, index)
}

/** The text between the first `startMarker` and the next `endMarker`. */
function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker)
  assert.ok(start >= 0, `missing marker ${startMarker}`)
  const end = source.indexOf(endMarker, start + startMarker.length)
  assert.ok(end > start, `missing marker ${endMarker} after ${startMarker}`)
  return source.slice(start, end)
}

/** One `Object.assign(DICT.<lang>, {...})` block body from the part. */
function dictBlock(language) {
  const marker = `Object.assign(DICT.${language},`
  const index = SOURCE.indexOf(marker)
  assert.ok(index >= 0, `45-device-ops.js has no DICT.${language} block`)
  const rest = SOURCE.slice(index + marker.length)
  const end = rest.indexOf('\n    })')
  return end >= 0 ? rest.slice(0, end) : rest
}

/**
 * Evaluate one extracted pure helper declaration. The helpers are plain
 * functions in the part's factory scope; only `t` and the sibling helpers they
 * call have to be supplied, so the source under test stays unmodified.
 */
function evaluate(name) {
  const sibling = ['deviceJumpLabel', 'deviceRouteJumpDevice', 'deviceJumpCandidates', 'deviceJumpSelectOptions']
    .filter((other) => other !== name)
    .map((other) => `const ${other} = ${functionSource(SOURCE, other)};`)
    .join('\n')
  const body = `${sibling}\nconst t = (key) => key;\nreturn (${functionSource(SOURCE, name)})`
  return new Function(body)() // eslint-disable-line no-new-func
}

const VIA_KEYS = [
  'routes.viaThrough',
  'routes.viaMissing',
  'routes.via',
  'routes.viaDirect',
  'routes.viaHint'
]

// ── ① the row names the hop ───────────────────────────────────────────────

test('the route row resolves the hop device from the panel snapshot', () => {
  const section = functionSource(SOURCE, 'RoutesSection')
  // The device list comes from the shared factory scope, not from props: the
  // device page does not pass it down.
  assert.match(section, /usePanelSnapshot\(\)/u, 'the section subscribes to the panel snapshot')
  assert.match(section, /panelDataOf\(snapshot\)\.hosts/u, 'the device list is read from the snapshot data')

  const row = sliceBetween(section, 'const row = (route) =>', 'const formDialog')
  assert.match(row, /deviceRouteJumpDevice\(allHosts, route\)/u, 'the row resolves via.deviceId against the device list')
  assert.match(row, /route\.via\?\.deviceId/u, 'the render is guarded by the jump reference')
})

test('a route with a jump device renders 经由 X, a gone one renders 跳板已删除', () => {
  const row = sliceBetween(functionSource(SOURCE, 'RoutesSection'), 'const row = (route) =>', 'const formDialog')
  // Direct line: no hop node at all.
  assert.match(row, /const jumpNode = route\.via\?\.deviceId[\s\S]{0,400}?:\s*null/u, 'a direct line renders nothing')
  // Resolved hop: the readable label.
  assert.match(row, /t\('routes\.viaThrough', \{ name: deviceJumpLabel\(jumpDevice\) \}\)/u, 'the hop name is rendered')
  // Unresolved hop: says the device is gone and explains the fix in the title.
  assert.match(row, /t\('routes\.viaMissing'\)/u, 'a deleted jump device is named as such')
  assert.match(row, /title: jumpDevice\s*\n?\s*\?\s*deviceJumpLabel\(jumpDevice\)\s*\n?\s*:\s*t\('routes\.viaMissingHint'\)/u,
    'the missing-hop title explains the next step')
  // The hop sits in the existing meta block, after the last-error line.
  const meta = sliceBetween(row, "className: 'sshR-device-route-meta sshR-caption'", 'sshR-device-route-actions')
  assert.match(meta, /jumpNode/u, 'the hop rides in the existing meta row')
  assert.ok(meta.indexOf('routes.lastError') < meta.indexOf('jumpNode'), 'the hop comes after the last-error line')
})

test('the hop helpers only resolve saved SSH devices', () => {
  const label = evaluate('deviceJumpLabel')
  assert.equal(label(null), '')
  assert.equal(label({ name: 'bastion' }), 'bastion')
  assert.equal(label({ name: '  ', address: 'bob@jump:22' }), 'bob@jump:22')
  assert.equal(label({ address: '' }), '')
  assert.equal(label({ id: 'h-2' }), 'h-2')

  const jumpDevice = evaluate('deviceRouteJumpDevice')
  const hosts = [{ id: 'h-1', name: 'target' }, { id: 'h-2', name: 'bastion' }]
  assert.equal(jumpDevice(hosts, null), null, 'a direct line has no hop device')
  assert.equal(jumpDevice(hosts, { via: null }), null)
  assert.equal(jumpDevice(hosts, { via: { deviceId: '' } }), null)
  assert.equal(jumpDevice(hosts, { via: { deviceId: 'h-2' } }).name, 'bastion')
  assert.equal(jumpDevice(hosts, { via: { deviceId: 'h-9' } }), null, 'a deleted device resolves to nothing')
  assert.equal(jumpDevice(null, { via: { deviceId: 'h-2' } }), null, 'a missing device list cannot resolve')
})

// ── ② the form picks the hop ──────────────────────────────────────────────

test('the route form offers 直连 plus the eligible jump devices', () => {
  const form = functionSource(SOURCE, 'RouteFormDialog')
  // The picker only appears as a labelled Field with its own Select.
  assert.match(form, /h\(Field, \{ label: t\('routes\.via'\), hint: t\('routes\.viaHint'\) \}/u)
  assert.match(form, /h\(Select, \{/u)
  // The form initialises from the wire `via` reference, '' meaning direct.
  assert.match(form, /via: String\(route\?\.via\?\.deviceId \|\| ''\)/u)
  // Options come from the shared helper, which starts with 「直连」.
  assert.match(form, /deviceJumpSelectOptions\(allHosts, host\?\.id, form\.via\)/u)
  // The device list is read from the same snapshot the rows use.
  assert.match(form, /panelDataOf\(snapshot\)\.hosts/u, 'the form reads the device list directly')

  const options = evaluate('deviceJumpSelectOptions')
  const hosts = [
    { id: 'h-1', kind: 'ssh', name: 'target' },
    { id: 'h-2', kind: 'ssh', name: 'bastion', address: 'bob@jump:22' },
    { id: 'h-3', kind: 'ssh', address: '10.0.0.9' },
    { id: 'h-4', kind: 'wsl', name: 'wsl-box' },
    { id: 'h-5', kind: 'docker', name: 'container' }
  ]
  const plain = options(hosts, 'h-1', '')
  assert.equal(plain[0].value, '', 'the first option is direct')
  assert.ok(plain.some((option) => option.value === 'h-2'), 'an SSH device is offered')
  assert.ok(!plain.some((option) => option.value === 'h-1'), 'the route\'s own device is excluded')
  assert.ok(!plain.some((option) => option.value === 'h-4'), 'a wsl device cannot be a jump')
  assert.ok(!plain.some((option) => option.value === 'h-5'), 'a docker device cannot be a jump')
  assert.equal(plain.length, 3, 'direct + the two eligible SSH devices')
  // Label order: 「直连」first, then devices in list order; labels are readable.
  assert.deepEqual(plain.map((option) => option.value), ['', 'h-2', 'h-3'])
  assert.equal(plain[0].label, 'routes.viaDirect')
  assert.equal(plain[1].label, 'bastion')
  assert.equal(plain[2].label, '10.0.0.9')
})

test('an existing hop that is gone stays visible instead of reading as direct', () => {
  const options = evaluate('deviceJumpSelectOptions')
  const hosts = [{ id: 'h-1', kind: 'ssh', name: 'target' }]
  const stale = options(hosts, 'h-1', 'h-9')
  assert.equal(stale[0].value, '')
  assert.ok(stale.some((option) => option.value === 'h-9'), 'the deleted hop keeps its slot')
  const staleOption = stale.find((option) => option.value === 'h-9')
  assert.ok(staleOption.label.length > 0, 'the stale option still has a label')
  // A resolvable hop is not duplicated.
  const resolved = options([{ id: 'h-2', kind: 'ssh', name: 'bastion' }], 'h-1', 'h-2')
  assert.equal(resolved.filter((option) => option.value === 'h-2').length, 1)
})

test('candidates are only saved SSH devices and never the route\'s own device', () => {
  const candidates = evaluate('deviceJumpCandidates')
  const hosts = [
    { id: 'a', kind: 'ssh' },
    { id: 'b', kind: 'wsl' },
    { id: 'c', kind: 'docker' },
    { id: 'd' },
    null,
    'not-a-record'
  ]
  // The gate is the literal `kind === 'ssh'` the Host uses, so a record without
  // a kind is not treated as an SSH device by guesswork.
  assert.deepEqual(candidates(hosts, 'a').map((entry) => entry.id), [], 'only explicit ssh kinds survive')
  assert.deepEqual(candidates(hosts, 'b').map((entry) => entry.id), ['a'], 'only the ssh record is left')
  assert.deepEqual(candidates(hosts, 'a').length, 0)
  assert.deepEqual(candidates(hosts, 'x').map((entry) => entry.id), ['a'])
  assert.deepEqual(candidates(null, 'a'), [], 'a missing list yields no candidates')
})

test('the save payload always carries via, with null for a direct line', () => {
  const form = functionSource(SOURCE, 'RouteFormDialog')
  const payload = sliceBetween(form, 'const result = await onSave({', '})')
  assert.match(payload, /via: form\.via \? \{ deviceId: form\.via \} : null/u, 'direct sends an explicit null')
  // 0.6.0 doc: `via` is the only hop field the form may send.
  assert.doesNotMatch(payload, /routeId/u, 'the form never guesses a hop route id')
  assert.doesNotMatch(payload, /\bhost:\s*form\.via|deviceId:\s*form\.host/u, 'the jump reference is an id, not an address')
})

test('via is not re-validated on the client', () => {
  const validator = functionSource(SOURCE, 'deviceRouteFormError')
  assert.doesNotMatch(validator, /\bvia\b/u, 'the Host validates the jump graph; the dialog does not')
})
// ── ③ a hop failure is attributed to the hop ──────────────────────────────

test('deviceOpsFailure keeps the hop attribution instead of dropping it', () => {
  const failure = evaluate('deviceOpsFailure')
  const plain = failure({ code: 'route-none', message: 'no routes', hint: 'add one' })
  assert.deepEqual(plain, { code: 'route-none', message: 'no routes', hint: 'add one' }, 'a normal failure keeps its old shape')
  assert.equal(plain.hop, undefined, 'no hop fields on a non-hop failure')

  const hop = failure({
    code: 'proxy-hop-failed',
    message: '跳板连不上',
    hint: 'check the jump',
    hop: 'jump',
    hopDevice: { id: 'h-2', name: 'bastion', address: 'bob@jump:22', extra: 'dropped' },
    causeCode: 'remote-connection-timeout'
  })
  assert.equal(hop.code, 'proxy-hop-failed')
  assert.equal(hop.hop, 'jump')
  assert.deepEqual(hop.hopDevice, { id: 'h-2', name: 'bastion', address: 'bob@jump:22' }, 'the hop device travels, nothing else')
  assert.equal(hop.causeCode, 'remote-connection-timeout', 'the underlying code survives')

  // The wrapped cause is the other shape the transport uses.
  const wrapped = failure({ code: 'proxy-hop-failed', hop: 'jump', cause: { code: 'remote-connection-closed' } })
  assert.equal(wrapped.causeCode, 'remote-connection-closed')
  // A target-side hop marker is not a jump failure.
  const target = failure({ code: 'remote-connection-timeout', hop: 'target' })
  assert.equal(target.hop, undefined, 'hop === target renders like any other failure')
  assert.equal(target.causeCode, undefined)
})

test('a hop failure is titled with the jump device name', () => {
  const title = evaluate('deviceJumpFailureTitle')
  const hosts = [{ id: 'h-2', kind: 'ssh', name: 'bastion', host: '10.0.0.9' }]

  assert.equal(title({ code: 'proxy-hop-failed' }, null, hosts), '', 'a plain failure has no hop title')
  assert.equal(
    title({ hop: 'jump', hopDevice: { name: '堡垒机' } }, null, hosts),
    'routes.jumpErrorTitle',
    'the error\'s own hopDevice names the jump'
  )
  // Falls back to the device the failed route references when the error has no hopDevice.
  assert.equal(
    title({ hop: 'jump' }, { via: { deviceId: 'h-2' } }, hosts),
    'routes.jumpErrorTitle'
  )
  // Neither source resolves: still says it is the jump's problem, without a name.
  assert.equal(title({ hop: 'jump' }, { via: { deviceId: 'h-9' } }, hosts), 'routes.jumpErrorNoName')
  assert.equal(title({ hop: 'jump' }, null, []), 'routes.jumpErrorNoName')
})

test('the hop title interpolates the resolved name, not a placeholder', () => {
  // Re-evaluate with a `t` that interpolates, so the rendered title is checked.
  const siblings = ['deviceJumpLabel', 'deviceRouteJumpDevice']
    .map((name) => `const ${name} = ${functionSource(SOURCE, name)};`)
    .join('\n')
  const build = () => new Function(
    `${siblings}\nconst t = (key, vars) => key + (vars && vars.name ? ':' + vars.name : '');\n`
    + `const deviceJumpFailureTitle = ${functionSource(SOURCE, 'deviceJumpFailureTitle')};\n`
    + 'return deviceJumpFailureTitle'
  )() // eslint-disable-line no-new-func
  const title = build()
  const hosts = [{ id: 'h-2', kind: 'ssh', name: 'bastion' }]
  assert.equal(title({ hop: 'jump', hopDevice: { address: 'bob@jump:22' } }, null, hosts), 'routes.jumpErrorTitle:bob@jump:22')
  assert.equal(title({ hop: 'jump' }, { via: { deviceId: 'h-2' } }, hosts), 'routes.jumpErrorTitle:bastion')
  assert.equal(title({ hop: 'jump' }, null, hosts), 'routes.jumpErrorNoName')
})

test('a hop failure shows the hop\'s own cause code in the existing chip', () => {
  const code = evaluate('deviceJumpFailureCode')
  assert.equal(code({ code: 'proxy-hop-failed', hop: 'jump', causeCode: 'remote-connection-timeout' }), 'remote-connection-timeout')
  assert.equal(code({ code: 'proxy-hop-failed', hop: 'jump' }), 'proxy-hop-failed', 'no cause code falls back to the hop code')
  assert.equal(code({ code: 'route-none' }), 'route-none', 'a plain failure keeps its code')
  assert.equal(code(null), '')

  // The chip is ErrorRow's own `code` prop — no second chip component.
  const row = functionSource(SOURCE, 'deviceFailureRow')
  assert.match(row, /h\(ErrorRow, \{[^}]*code: deviceJumpFailureCode\(failure\)/su, 'the hop code reuses the existing chip')
  assert.doesNotMatch(row, /sshR-error-code|class.*chip/u, 'no bespoke chip markup')
})

test('the routes block renders hop failures through the shared row helper', () => {
  const section = functionSource(SOURCE, 'RoutesSection')
  // Load failure keeps its retry button.
  assert.match(section, /deviceFailureRow\(state\.error, \{[\s\S]{0,200}?onRetry: reloadBrand/su)
  // The list-level action error is hop-aware and remembers the failing line.
  assert.match(section, /deviceFailureRow\(actionError, \{[\s\S]{0,200}?hosts: allHosts/su)
  assert.match(section, /route: routes\.find\(\(entry\) => entry\.id === actionError\.routeId\)/u,
    'the action error remembers which line failed')
  // Both dialogs get the hop-aware row too.
  assert.equal((section.match(/deviceFailureRow\(actionError, \{ route: dialog\.route \|\| null, hosts: allHosts \}\)/gu) || []).length, 2,
    'the activate and remove dialogs both use it')
  // The form dialog renders its own failure through the same helper.
  assert.match(functionSource(SOURCE, 'RouteFormDialog'), /deviceFailureRow\(error, \{ route, hosts: allHosts \}\)/u)
  // runRoute records the line id so the fallback name can be resolved.
  assert.match(section, /setActionError\(\{ \.\.\.deviceOpsFailure\(failure\), routeId: String\(route\?\.id \|\| ''\) \}\)/u)
})

test('the jump-failure copy is paired and names the jump, not the target', () => {
  const zh = dictBlock('zh')
  const en = dictBlock('en')
  assert.match(zh, /'routes\.jumpErrorTitle': '跳板「\{name\}」的问题'/u)
  // i18n-08: English copy uses ASCII quotes, never the Chinese 「」.
  assert.match(en, /'routes\.jumpErrorTitle': 'Problem with jump device "\{name\}"'/u)
  assert.match(zh, /'routes\.jumpErrorNoName': '跳板的问题'/u)
  assert.match(en, /'routes\.jumpErrorNoName': 'Problem with the jump device'/u)
  // English copy must not read as a target-address problem.
  assert.doesNotMatch(en, /'routes\.jumpErrorTitle': '[^']*address/iu)
})

// ── i18n ──────────────────────────────────────────────────────────────────

test('the hop keys are paired in zh/en', () => {
  const zh = dictBlock('zh')
  const en = dictBlock('en')
  for (const key of VIA_KEYS) {
    assert.ok(zh.includes(`'${key}'`), `missing zh key ${key}`)
    assert.ok(en.includes(`'${key}'`), `missing en key ${key}`)
  }
  assert.match(zh, /'routes\.viaThrough': '经由 \{name\}'/u)
  assert.match(en, /'routes\.viaThrough': 'Via \{name\}'/u)
  assert.match(zh, /'routes\.viaDirect': '直连'/u)
  assert.match(en, /'routes\.viaDirect': 'Direct'/u)
  // The missing-hop copy names the fix, not only the problem.
  assert.match(zh, /'routes\.viaMissingHint': '[^']*直连/u)
  assert.match(en, /'routes\.viaMissingHint': '[^']*direct/iu)

  const dictionaries = collectDictionaries(CLIENT_DIR)
  const { missingEn, missingZh } = dictionaryDiff(dictionaries)
  assert.deepEqual({ missingEn, missingZh }, { missingEn: [], missingZh: [] })
})
