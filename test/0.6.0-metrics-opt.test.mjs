// 0.6.0 Wave 2 / opt-hostpoll2: the metrics amplification fix, the device-page
// log source contract, the localized uptime label and the two a11y leftovers.
//
// Server half (real modules):
//   * `MetricsCache.read(host, {fresh, minAgeMs})` shares a recent sample between
//     automatic pollers: a cache entry younger than `minAgeMs` is returned even
//     to a `fresh` request, while a bare `fresh` still forces a sample and the
//     15s TTL / in-flight join semantics stay untouched;
//   * GET /ssh-remote/hosts/metrics parses `minAgeMs` (invalid values fall back
//     to the old behaviour) and passes it through.
//
// Client half (source is a set of text fragments, so pure helpers are compiled
// out of the real part and the wiring is asserted against the same source):
//   * the health auto poll carries `minAgeMs=8000` and a manual refresh does not;
//   * the uptime card localizes its units (`2天3小时` / `2d 3h`);
//   * the English jump copy uses ASCII quotes (i18n-08);
//   * 53 reads the on-demand `/hosts/info` logs (top-level first) and shows a
//     disabled project action's reason as visible text with aria-describedby;
//   * 52 links every Field label to its control (UI-A11Y-01).
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import {
  METRICS_TTL_MS,
  MetricsCache,
  normalizeMinAgeMs,
  readMetrics
} from '../lib/host-metrics.js'
import { createMetricsRoutes } from '../lib/routes/metrics.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const readPart = (name) => readFileSync(join(CLIENT_DIR, name), 'utf8')

const LINUX_SAMPLE = `platform=Linux
uptimeSec=180000
load1=0.52
load5=0.61
load15=0.48
cpuCount=8
memTotalBytes=16777216000
memAvailableBytes=6291456000
diskMount=/
diskTotalBytes=53687091200
diskAvailableBytes=32212254720`

function fakePool(handler) {
  const calls = []
  return {
    calls,
    async exec(host, command, options) {
      calls.push({ host, command, options })
      return await handler({ host, command, options, call: calls.length })
    }
  }
}

function okPool() {
  return fakePool(async () => ({ code: 0, stdout: LINUX_SAMPLE, stderr: '' }))
}

function metricsHost() {
  return {
    id: 'h1',
    name: 'dev-1',
    host: '10.0.0.5',
    port: 22,
    username: 'deploy',
    os: 'Linux',
    routes: [{ id: 'r1', host: '10.0.0.5', port: 22, username: 'deploy' }],
    activeRouteId: 'r1'
  }
}

function fakeStore(hosts = []) {
  const byId = new Map(hosts.map((row) => [row.id, row]))
  return { host: (id) => byId.get(id) || null }
}

function getRequest(url) {
  const req = new EventEmitter()
  req.method = 'GET'
  req.url = url
  return req
}

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

/** Backdate the cache entry so tests do not sleep for the share window. */
function ageSample(cache, host, ms) {
  const entry = cache.samples.get(String(host.id))
  assert.ok(entry, 'expected a cached sample')
  entry.atMs = Date.now() - ms
  return entry
}

// ── server: the minAgeMs share window ─────────────────────────────────────

test('normalizeMinAgeMs: invalid values mean "no sharing", valid ones are floored/capped', () => {
  assert.equal(normalizeMinAgeMs(undefined), 0)
  assert.equal(normalizeMinAgeMs(null), 0)
  assert.equal(normalizeMinAgeMs(''), 0)
  assert.equal(normalizeMinAgeMs('abc'), 0)
  assert.equal(normalizeMinAgeMs(-5), 0)
  assert.equal(normalizeMinAgeMs(0), 0)
  assert.equal(normalizeMinAgeMs('8000'), 8000)
  assert.equal(normalizeMinAgeMs(8000.9), 8000)
  assert.equal(normalizeMinAgeMs(99999999), 60000, 'capped at one minute')
})

test('a cache sample younger than minAgeMs is shared even by a fresh request', async () => {
  const pool = okPool()
  const cache = new MetricsCache({ pool })
  const host = metricsHost()
  const first = await cache.read(host)
  assert.equal(pool.calls.length, 1)

  ageSample(cache, host, 1000)
  const shared = await cache.read(host, { fresh: true, minAgeMs: 8000 })
  assert.equal(pool.calls.length, 1, 'no second SSH sample inside the share window')
  assert.equal(shared.at, first.at)

  // 9s old > 8s share window: the fresh request goes back to a real sample.
  ageSample(cache, host, 9000)
  await cache.read(host, { fresh: true, minAgeMs: 8000 })
  assert.equal(pool.calls.length, 2)
})

test('a bare fresh request still forces a sample (manual refresh semantics)', async () => {
  const pool = okPool()
  const cache = new MetricsCache({ pool })
  const host = metricsHost()
  await cache.read(host)
  ageSample(cache, host, 100)
  await cache.read(host, { fresh: true })
  assert.equal(pool.calls.length, 2)
})

test('minAgeMs never extends the 15s TTL: an expired sample is re-collected', async () => {
  const pool = okPool()
  const cache = new MetricsCache({ pool })
  const host = metricsHost()
  await cache.read(host)
  assert.equal(cache.ttlMs, METRICS_TTL_MS)
  ageSample(cache, host, METRICS_TTL_MS + 1000)
  await cache.read(host, { fresh: true, minAgeMs: 60000 })
  assert.equal(pool.calls.length, 2, 'the share window only applies to an unexpired entry')
})

test('plain reads keep returning the cached sample and ignore minAgeMs', async () => {
  const pool = okPool()
  const cache = new MetricsCache({ pool })
  const host = metricsHost()
  const first = await cache.read(host)
  const second = await cache.read(host, { minAgeMs: 1 })
  assert.equal(pool.calls.length, 1)
  assert.equal(second.at, first.at)
})

test('readMetrics passes minAgeMs through to the injected cache', async () => {
  const pool = okPool()
  const cache = new MetricsCache({ pool })
  const host = metricsHost({ id: 'read-through' })
  await readMetrics(host, { pool, cache })
  ageSample(cache, host, 500)
  await readMetrics(host, { pool, cache, fresh: true, minAgeMs: 8000 })
  assert.equal(pool.calls.length, 1)
  await readMetrics(host, { pool, cache, fresh: true })
  assert.equal(pool.calls.length, 2)
})

test('fresh joins an in-flight request inside the share window unchanged', async () => {
  const pool = fakePool(async () => {
    await delay(20)
    return { code: 0, stdout: LINUX_SAMPLE, stderr: '' }
  })
  const cache = new MetricsCache({ pool })
  const host = metricsHost()
  const [a, b] = await Promise.all([
    cache.read(host),
    cache.read(host, { fresh: true, minAgeMs: 8000 })
  ])
  assert.equal(pool.calls.length, 1)
  assert.deepEqual(a, b)
})

// ── server: the route parses and forwards minAgeMs ────────────────────────

test('GET metrics: fresh+minAgeMs shares a young sample, an old one re-samples', async () => {
  const pool = okPool()
  const metrics = new MetricsCache({ pool })
  const routes = createMetricsRoutes({ store: fakeStore([metricsHost()]), metrics })
  const route = routes.find((row) => row.path === '/ssh-remote/hosts/metrics')
  const call = async (url) => {
    const res = fakeResponse()
    await route.handler(getRequest(url), res)
    assert.equal(res.statusCode, 200)
    return JSON.parse(res.body)
  }
  const first = await call('/ssh-remote/hosts/metrics?id=h1&fresh=1&minAgeMs=8000')
  assert.equal(pool.calls.length, 1)
  ageSample(metrics, metricsHost(), 1000)
  const shared = await call('/ssh-remote/hosts/metrics?id=h1&fresh=1&minAgeMs=8000')
  assert.equal(pool.calls.length, 1, 'the auto poll shares the sample')
  assert.equal(shared.at, first.at)
  ageSample(metrics, metricsHost(), 9000)
  await call('/ssh-remote/hosts/metrics?id=h1&fresh=1&minAgeMs=8000')
  assert.equal(pool.calls.length, 2)
})

test('GET metrics: invalid minAgeMs falls back to the old behaviour', async () => {
  const pool = okPool()
  const metrics = new MetricsCache({ pool })
  const routes = createMetricsRoutes({ store: fakeStore([metricsHost()]), metrics })
  const route = routes.find((row) => row.path === '/ssh-remote/hosts/metrics')
  const call = async (url) => {
    const res = fakeResponse()
    await route.handler(getRequest(url), res)
    assert.equal(res.statusCode, 200)
  }
  await call('/ssh-remote/hosts/metrics?id=h1')
  ageSample(metrics, metricsHost(), 100)
  // `abc` / negative normalize to 0, so fresh still forces a sample.
  await call('/ssh-remote/hosts/metrics?id=h1&fresh=1&minAgeMs=abc')
  assert.equal(pool.calls.length, 2)
  await call('/ssh-remote/hosts/metrics?id=h1&fresh=1&minAgeMs=-1')
  assert.equal(pool.calls.length, 3)
  // No fresh: the plain 15s cache still answers.
  await call('/ssh-remote/hosts/metrics?id=h1&minAgeMs=8000')
  assert.equal(pool.calls.length, 3)
})

// ── client source helpers ─────────────────────────────────────────────────

/** Returns the index after the quoted literal that starts at `index`. */
function skipQuoted(text, index) {
  const quote = text[index]
  let i = index + 1
  while (i < text.length) {
    const char = text[i]
    if (char === '\\') { i += 2; continue }
    if (quote === '`' && char === '$' && text[i + 1] === '{') {
      let depth = 1
      i += 2
      while (i < text.length && depth > 0) {
        const inner = text[i]
        if (inner === '\'' || inner === '"' || inner === '`') { i = skipQuoted(text, i); continue }
        if (inner === '{') depth += 1
        else if (inner === '}') depth -= 1
        i += 1
      }
      continue
    }
    if (char === quote) return i + 1
    i += 1
  }
  assert.fail(`unterminated ${quote} literal at ${index}`)
}

/** Returns the source of the balanced bracket group opening at `openIndex`. */
function balancedSource(source, openIndex) {
  assert.ok('([{'.includes(source[openIndex]), `expected a bracket at ${openIndex}`)
  let depth = 0
  let index = openIndex
  while (index < source.length) {
    const char = source[index]
    if (char === '\'' || char === '"' || char === '`') { index = skipQuoted(source, index); continue }
    if (char === '/' && source[index + 1] === '/') {
      const end = source.indexOf('\n', index)
      index = end < 0 ? source.length : end
      continue
    }
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index)
      index = end < 0 ? source.length : end + 2
      continue
    }
    if ('([{'.includes(char)) { depth += 1; index += 1; continue }
    if (')]}'.includes(char)) {
      depth -= 1
      index += 1
      if (depth === 0) return source.slice(openIndex, index)
      continue
    }
    index += 1
  }
  assert.fail(`unbalanced group starting at ${openIndex}`)
}

/** The source text of one top-level `function name(...) { ... }` declaration. */
function functionSource(source, name) {
  const match = new RegExp(`^[ \\t]*(?:async\\s+)?function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `no top-level function ${name}`)
  const body = balancedSource(source, match.index + match[0].length - 1)
  return source.slice(match.index, match.index + match[0].length - 1 + body.length)
}

/** One `Object.assign(DICT.<lang>, {...})` object literal from a part. */
function dictLiteral(source, lang) {
  const marker = `Object.assign(DICT.${lang}, {`
  const at = source.indexOf(marker)
  assert.ok(at >= 0, `missing DICT.${lang} block`)
  return balancedSource(source, source.indexOf('{', at + marker.length - 1))
}

/** Compile a plain helper declaration against a stubbed `t` / `isEnglishUi`. */
function evaluateHelper(source, name, globals = {}) {
  const names = Object.keys(globals)
  const args = names.join(', ')
  const values = names.map((key) => globals[key])
  const factory = new Function(...names, `${functionSource(source, name)}\nreturn ${name}`)
  return factory(...values)
}

/** Real part dictionaries rendered through the real interpolation rule. */
function dictionaries(source) {
  const zh = new Function(`return (${dictLiteral(source, 'zh')})`)() // eslint-disable-line no-new-func
  const en = new Function(`return (${dictLiteral(source, 'en')})`)() // eslint-disable-line no-new-func
  const makeT = (lang) => (key, vars) => {
    let text = (lang === 'zh' ? zh[key] : en[key]) ?? en[key] ?? key
    if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value))
    return text
  }
  return { zh, en, makeT }
}

const DEVICE_OPS = readPart('45-device-ops.js')
const DEVICE_DETAIL = readPart('53-device-detail.js')
const HOSTS_PANE = readPart('52-hosts-pane.js')

// ── client: the auto poll shares, the manual refresh forces ───────────────

test('45: the health auto poll carries minAgeMs=8000, the manual refresh does not', () => {
  assert.match(DEVICE_OPS, /const HEALTH_REFRESH_MS = 10000/u, 'the 10s cadence is unchanged')
  assert.match(DEVICE_OPS, /const HEALTH_SHARE_MS = 8000/u)
  // Mount load + interval tick are automatic pollers with the share window.
  assert.equal(
    [...DEVICE_OPS.matchAll(/void load\(\{ fresh: true, minAgeMs: HEALTH_SHARE_MS \}\)/gu)].length,
    2,
    'mount + tick share the sample'
  )
  assert.match(
    DEVICE_OPS,
    /void load\(\{ fresh: true, minAgeMs: HEALTH_SHARE_MS \}\)\.catch\(\(error\) => pollFailure\(error, 'health'\)\)/u,
    'the interval tick keeps its own rejection handler'
  )
  // The refresh button and the error row retry are manual: they force a sample.
  assert.equal(
    [...DEVICE_OPS.matchAll(/onClick: \(\) => \{ void load\(\{ fresh: true \}\) \}/gu)].length,
    1
  )
  assert.equal(
    [...DEVICE_OPS.matchAll(/onRetry: \(\) => \{ void load\(\{ fresh: true \}\) \}/gu)].length,
    1
  )
  // The URL helper is the only place that builds the query.
  assert.match(DEVICE_OPS, /deviceHealthMetricsUrl\(hostId, \{ fresh, minAgeMs \}\)/u)
})

test('45: the metrics URL puts minAgeMs only when asked to', () => {
  const url = evaluateHelper(DEVICE_OPS, 'deviceHealthMetricsUrl')
  assert.equal(url('h1', { fresh: true, minAgeMs: 8000 }), '/ssh-remote/hosts/metrics?id=h1&fresh=1&minAgeMs=8000')
  assert.equal(url('h1', { fresh: true }), '/ssh-remote/hosts/metrics?id=h1&fresh=1')
  assert.equal(url('h1', {}), '/ssh-remote/hosts/metrics?id=h1')
  assert.equal(url('h1', { minAgeMs: 0 }), '/ssh-remote/hosts/metrics?id=h1')
  assert.equal(url('h1', { minAgeMs: -1 }), '/ssh-remote/hosts/metrics?id=h1')
  assert.equal(url('a b', { minAgeMs: 8000 }), '/ssh-remote/hosts/metrics?id=a%20b&minAgeMs=8000')
})

// ── client: localized uptime (one implementation, in 35) ──────────────────

// Wave 4B F-04 removed 45's duplicate `deviceHealthUptime` and its duplicate
// `health.duration*` keys: the single implementation is 35's `fmtUptime` (the
// same function the 62 ETA uses). These two tests pin the wiring in 45 and run
// the zh/en behaviour matrix directly against 35, so the localisation contract
// is locked here even though the function lives in the design-system part.
const UI_PRIMITIVES = readPart('35-ui-primitives.js')
const { makeT: makeUiT } = dictionaries(UI_PRIMITIVES)

test('45: the uptime card calls 35 fmtUptime and carries no duplicate formatter/keys', () => {
  // Wiring: the health card renders the shared localizer, not a local copy.
  assert.match(DEVICE_OPS, /fmtUptime\(Number\(sample\.uptimeSec\)\)/u)
  assert.doesNotMatch(DEVICE_OPS, /deviceHealthUptime/u, 'the duplicate formatter must stay gone')
  assert.doesNotMatch(DEVICE_OPS, /'health\.duration/u, 'the duplicate health.duration* keys must stay gone')

  // 45's own dictionary must not shadow the shared unit keys.
  const ops = dictionaries(DEVICE_OPS)
  for (const key of ['health.durationDay', 'health.durationHour', 'health.durationMinute', 'health.durationSecond']) {
    assert.equal(ops.zh[key], undefined, `45 must not re-add zh ${key}`)
    assert.equal(ops.en[key], undefined, `45 must not re-add en ${key}`)
  }

  // Behaviour lock (zh/en) against the single implementation in 35.
  const zhUptime = evaluateHelper(UI_PRIMITIVES, 'fmtUptime', {
    t: makeUiT('zh'),
    isEnglishUi: () => false
  })
  const enUptime = evaluateHelper(UI_PRIMITIVES, 'fmtUptime', {
    t: makeUiT('en'),
    isEnglishUi: () => true
  })

  assert.equal(zhUptime(2 * 86400 + 3 * 3600), '2天3小时')
  assert.equal(zhUptime(5400), '1小时30分')
  assert.equal(zhUptime(125), '2分5秒')
  assert.equal(zhUptime(45), '45秒')
  assert.equal(zhUptime(0), '0秒')
  assert.equal(zhUptime(-1), '—')
  assert.equal(zhUptime(Number.NaN), '—')

  assert.equal(enUptime(2 * 86400 + 3 * 3600), '2d 3h')
  assert.equal(enUptime(5400), '1h 30m')
  assert.equal(enUptime(125), '2m 5s')
  assert.equal(enUptime(45), '45s')
  assert.equal(enUptime(0), '0s')
  assert.equal(enUptime(Number.NaN), '—')
})

test('35: the shared uptime unit keys are paired in zh/en', () => {
  const { zh, en } = dictionaries(UI_PRIMITIVES)
  for (const key of ['common.uptimeDays', 'common.uptimeHours', 'common.uptimeMinutes', 'common.uptimeSeconds']) {
    assert.ok(zh[key], `missing zh key ${key}`)
    assert.ok(en[key], `missing en key ${key}`)
  }
  assert.equal(zh['common.uptimeDays'], '{count}天')
  assert.equal(en['common.uptimeDays'], '{count}d')
})

// ── client: i18n-08 English quotes ────────────────────────────────────────

test('45: English copy has no Chinese quotation marks', () => {
  const { en } = dictionaries(DEVICE_OPS)
  const offenders = Object.entries(en).filter(([, value]) => /[「」]/u.test(String(value)))
  assert.deepEqual(offenders, [])
  assert.match(en['routes.jumpErrorTitle'], /^Problem with jump device "\{name\}"$/u)
})

// ── client: PERF-07 device-page log source ────────────────────────────────

test('53: /hosts/info top-level logs win, host.logs stays a compatibility fallback', () => {
  const collect = evaluateHelper(DEVICE_DETAIL, 'deviceInfoLogs')
  assert.deepEqual(collect({ logs: [{ message: 'top' }], host: { logs: [{ message: 'old' }] } }), [{ message: 'top' }])
  assert.deepEqual(collect({ host: { logs: [{ message: 'old' }] } }), [{ message: 'old' }])
  assert.deepEqual(collect({}), [])
  assert.deepEqual(collect(null), [])
  const many = Array.from({ length: 25 }, (_, index) => ({ message: `m${index}` }))
  const trimmed = collect({ logs: many })
  assert.equal(trimmed.length, 20)
  assert.equal(trimmed[0].message, 'm5')
})

test('53: the device page reads the on-demand info source, not an overview snapshot', () => {
  const detail = functionSource(DEVICE_DETAIL, 'DeviceDetail')
  assert.match(detail, /api\('GET', `\/ssh-remote\/hosts\/info\?id=\$\{encodeURIComponent\(hostId\)\}`\)/u)
  assert.match(detail, /logs: deviceInfoLogs\(data\)/u)
  // No polling of /hosts/info: the logs refresh only on mount/manual refresh.
  const effect = detail.slice(detail.indexOf("api('GET', `/ssh-remote/hosts/info"), detail.indexOf('logsTick]'))
  assert.doesNotMatch(effect, /setInterval/u)
})

// ── client: UI-A11Y-11 disabled reason is visible ─────────────────────────

test('53: a project without a native workspace explains the disabled action visibly', () => {
  const state = evaluateHelper(DEVICE_DETAIL, 'projectOpenHint')
  assert.deepEqual(state({ nativeWorkspaceId: 'ws-1' }, 3, 0), { canOpen: true, hintId: '' })
  assert.deepEqual(state({ nativeWorkspaceId: '' }, 3, 2), { canOpen: false, hintId: 'sshR-panel-project-open-hint-3-2' })
  assert.deepEqual(state(null, 3, 1).canOpen, false)

  const section = functionSource(DEVICE_DETAIL, 'ProjectsSection')
  assert.match(section, /const openState = projectOpenHint\(workspace, sectionUidRef\.current, index\)/u)
  assert.match(section, /disabled: !openState\.canOpen/u)
  assert.match(section, /'aria-describedby': openState\.hintId \|\| undefined/u)
  // The hint is rendered in the always-visible row body, before the hover-revealed
  // actions strip (which is opacity-hidden until hover/focus-within).
  assert.match(
    section,
    /openState\.hintId\s*\? h\('span', \{ id: openState\.hintId, className: 'sshR-caption' \}, t\('panel\.projects\.openUnavailable'\)\)/u
  )
  assert.ok(
    section.indexOf('openUnavailable') < section.indexOf("'sshR-panel-project-actions'"),
    'the disabled reason must not live inside the hover-revealed actions strip'
  )
  assert.doesNotMatch(section, /title: workspace\.nativeWorkspaceId \? t\('panel\.projects\.open'\) : t\('z\.openFailed'\)/u)
})

test('53: the visible-disabled-reason copy is paired', () => {
  const { zh, en } = dictionaries(DEVICE_DETAIL)
  assert.ok(zh['panel.projects.openUnavailable'])
  assert.ok(en['panel.projects.openUnavailable'])
})

// ── client: UI-A11Y-01 field labels are programmatic ──────────────────────

test('52: every host-form Field points at the id of its control', () => {
  const form = functionSource(HOSTS_PANE, 'PanelHostForm')
  const htmlFor = [...form.matchAll(/htmlFor: fieldId\('([a-z-]+)'\)/gu)].map((match) => match[1])
  const ids = [...form.matchAll(/\n\s+id: fieldId\('([a-z-]+)'\)/gu)].map((match) => match[1])
  assert.deepEqual(htmlFor, ids, 'each htmlFor has exactly its control id')
  assert.equal(htmlFor.length, 10, 'all Input/PasswordInput fields are associated')
  // The per-mount suffix keeps two mounted surfaces from sharing DOM ids.
  assert.match(form, /const uidRef = useRef\(0\)/u)
  assert.match(form, /const fieldId = \(name\) => `sshR-host-form-\$\{uidRef\.current\}-\$\{name\}`/u)
})

test('52: the label/control association survives the real primitive props', () => {
  // 0.6.0 design-system Field resolves the field id as: explicit `htmlFor` first
  // (the lane 52 uses), then the first control's own id, then a per-instance
  // generated id — so the label, the control and its hint always agree even when
  // the feature lane does not hand-write an id.
  const primitives = readPart('35-ui-primitives.js')
  const field = functionSource(primitives, 'Field')
  assert.match(field, /const fieldId = props\.htmlFor \|\| \(first && first\.props\.id\) \|\| generatedRef\.current/u,
    'explicit htmlFor wins, then the child id, then the generated one')
  assert.match(field, /const labelId = labelRef\.current/u)
  assert.match(field, /h\('label', \{ htmlFor: fieldId, id: labelId \}, props\.label\)/u,
    'the real <label> points at the resolved field id')
  assert.match(field, /if \(!next\.id\) next\.id = fieldId/u,
    'a control without an id gets the resolved id, so the label still targets it')
  assert.match(field, /const hintId = props\.hint \? `\$\{fieldId\}-hint` : null/u)
  assert.match(field, /props\.label && !next\['aria-labelledby'\]\) next\['aria-labelledby'\] = labelId/u,
    'non-native atoms are named by the label element too')
  // The feature lane hands the id down; both Input lanes and PasswordInput forward it.
  const input = functionSource(primitives, 'Input')
  const forwarded = (input.match(/id: props\.id/gu) || []).length
  assert.ok(forwarded >= 2, 'both Input lanes forward the id to the real <input>')
  assert.match(functionSource(primitives, 'PasswordInput'), /id: props\.id/u, 'PasswordInput forwards the id to Input')
})
