// Domain-level gate: no anchor path, `anchors/` segment, `nativePath` spelling
// or bare `ws-<id>` may reach a user-visible surface (spec S.8, AGENTS.md §11).
//
// 修订前这门禁是字符串黑名单：`0.5.0-native-health.test.mjs` 的
// `assertNoLocalPath` 只把一份 JSON 串成文本再 `!text.includes(root)`，
// `0.5.0-feature-files.test.mjs` 的 `path-zero-leak` 只对文件路由的答案与
// 日志查 `/anchors/`、`/nativePath/`、`/ws-abc123/` 三个字面量。它们能证明
// 「某个词不在某个字符串里」，证明不了领域级边界：换个字段名、换个分隔符、
// 换成本机绝对路径、或把 id 换成另一个形状，就都漏过去了；而且两条都没有
// 正例——把整个字段删掉同样能过，那是假绿。本文件把门禁做成领域级：
//
//   1. 真的跑产品函数（`lib/native.js` 的投影与展示、`lib/health.js`、
//      `lib/errors.js`、`lib/routes/{misc,hosts,hosts-extra,workspaces}.js`
//      的真实路由处理器），对着一个合成 store 根，扫它们的真实输出；
//   2. 同时断言**正例**：远端路径 `/opt/linuxdo`、设备名 `dev-1`、展示标题
//      `dev-1 · linuxdo`、日志行、`anchorPath` 对应的 `displayPath` 必须照常
//      出现在该出现的地方——「全删掉」过不了；
//   3. 带一条对照用例（T1）证明这组规则不是恒真：喂已知带锚点路径的假响应，
//      断言它确实判失败。
//
// 规则（`scanPayload` 的四条，任一命中即判泄漏）：
//   R1 本机绝对路径：合成 store 根的任一种拼写（realpath / 短名 / `anchors`
//      子目录 / 每条锚点路径）、`homedir()`、`tmpdir()`；
//   R2 `anchors` 路径段：`anchors/` 或 `anchors\` 作为整段出现（不只是词）。这一
//      条独立于 R1，因为**相对**拼写（`~/.dsh/ssh-remote/anchors/ws-x`）不在
//      任何绝对根里，只有段规则抓得到；
//   R3 `nativePath` 拼写（值**和**字段名都算：字段名本身就是内部拼写上了线）；
//   R4 `ws-<base36>-<hex>` id 形状 —— 只在**非身份字段**上判失败。id 形状允许
//      作为身份字段的值出现（`id`/`workspaceId`/`nativeWorkspaceId`/`*Ids`/
//      `*Key`/`code`/`stage`/`action`），因为 `/health` 的 `anchors[].workspaceId`
//      与 `/overview` 的 `workspaces[].id` 是身份，不是给用户读的文案；出现在
//      标题、日志行、`detail`、`name` 这类文案里才是泄漏。这一层是必须的：
//      少了它，正例里的 `workspaceId` 会把门禁变成永久红。
//
// Windows 与 POSIX 两种形态都覆盖：R1/R2 对当前平台用真实临时根，另有一个
// 纯 POSIX 上下文（`/home/u/.dsh/ssh-remote/...`）喂给同一组规则，所以本机是
// Windows 也能证明 POSIX 锚点形态会被抓到（T1/T2）。
//
// 已知豁免（写在代码里，不是静默跳过）：
//   - `/ssh-remote/overview` 的 `workspaces[].anchorPath`：规格 L1845 明确
//     保留，只给客户端行匹配用（M2 会用 workspaceId 匹配取代它）；
//   - `POST /ssh-remote/native/sync` 的 `rows[].nativePath`：规格 L103 冻结的
//     内部路由（"不要改返回形状"），不在 S.8 的用户可见清单里，且全仓库没有
//     客户端调用方（`lib/client/*.js` 里对 `native/sync` 零引用）；T9 用
//     「允许清单 + 包含性断言」把它框住：非 `nativePath` 字段必须干净，且这份
//     原始输出**确实**带着锚点路径（否则包含性断言会因为扫描为空而变假绿）。
//   - `lib/native.js` 的 `log(...)` 行（L350/L386/L487 会把锚点路径写进插件
//     控制台）与失败行 `rows[].error` 的原始 `error.message` 透传（deep
//     `/health`、`describeError`）：都是非 UI 通道，本文件只把它们钉成有名字的
//     残留风险，不当成通过。T10 里有一条 `expectLeak` 把「原始 fs 报错带本机
//     路径」固定为已知残留，改动那条断言必须同时改产品行为。
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import {
  ERROR_CATALOG,
  enrichFailure,
  describeError
} from '../lib/errors.js'
import { buildHealth } from '../lib/health.js'
import {
  anchorPath,
  canonicalLocalPath,
  reconcileNativeWorkspaces,
  workspaceDisplayFields,
  workspaceDisplayTitle
} from '../lib/native.js'
import { registerHostExtraRoutes } from '../lib/routes/hosts-extra.js'
import { registerHostRoutes } from '../lib/routes/hosts.js'
import { registerMiscRoutes } from '../lib/routes/misc.js'
import { publicSettings, publicWorkspace, sendError } from '../lib/routes/support.js'
import { registerWorkspaceRoutes } from '../lib/routes/workspaces.js'
import { safeId } from '../lib/util.js'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')
const clientDir = join(repo, 'lib', 'client')

// ---------------------------------------------------------------------------
// the detector
// ---------------------------------------------------------------------------

/** Field names whose value is an identity, not user-facing copy. */
const IDENTITY_KEY = /^(?:id|.*Ids?|.*Key|code|stage|action)$/u
/** `ws-<base36>-<hex>`: the internal workspace id shape (`lib/util.js`). */
const WS_ID_SHAPE = /\bws-[a-z0-9]{1,20}-[a-z0-9]{1,12}\b/u
const NATIVE_PATH_WORD = /nativePath/u
/**
 * `anchors` as a whole path segment, either separator, any case. The leading
 * class covers every way a path can be introduced in real copy: start of
 * string, whitespace, quote, bracket, `=`, `:`, and -- importantly -- another
 * separator. The last one is what makes a *relative* spelling such as
 * `~/.dsh/ssh-remote/anchors/` or a bare `.../anchors/ws-x` fail: those never
 * match the absolute roots in the context, so the segment rule is the only
 * thing that can catch them.
 */
const ANCHORS_SEGMENT = /(?:^|[\s"'`(=:,[\]{}\\\/])anchors[\\/]/iu

function normalizeSpelling(text) {
  const slashed = String(text).replace(/\\/gu, '/')
  return process.platform === 'win32' ? slashed.toLowerCase() : slashed
}

/**
 * A scan context: the forbidden local spellings plus the platform the rules are
 * read on. `absolute` is what R1 matches against, so both real Windows temp
 * roots (`C:\Users\ADMINI~1\...` and its realpath) and a pure POSIX root
 * (`/home/u/.dsh/ssh-remote`) can be expressed with one shape.
 *
 * `scope: 'posix'` skips `realpathSync` entirely: a synthetic `/home/u` is not a
 * directory on this machine, and resolving it would only ever throw.
 */
function makeLeakContext({ storeRoot, anchorPaths = [], home = homedir(), temp = tmpdir(), scope = 'local' }) {
  const variants = new Set()
  const add = (value) => {
    const text = String(value || '')
    if (!text) return
    const trimmed = text.replace(/[\\/]+$/u, '')
    if (trimmed.length > 3) variants.add(normalizeSpelling(trimmed))
    if (scope === 'posix') return
    try {
      const real = realpathSync.native(text)
      if (String(real).length > 3) variants.add(normalizeSpelling(real))
    } catch {
      // A root that does not exist yet (a synthetic Windows spelling) keeps its
      // literal only, which is exactly the string a leak would carry.
    }
  }
  add(storeRoot)
  add(join(storeRoot, 'anchors'))
  for (const path of anchorPaths) add(path)
  add(home)
  add(temp)
  const absolute = [...variants].sort((a, b) => b.length - a.length)
  return { storeRoot, absolute, anchorPaths: anchorPaths.map((path) => String(path)), scope }
}

/**
 * Walk any JSON-ish value (or a raw string) and collect every violation.
 * Returns `[{ at, rule, excerpt }]`; empty means clean.
 */
function scanPayload(value, ctx, { allow = [], path = [] } = {}) {
  const findings = []
  const allowed = (segments) => allow.some((pattern) => {
    const parts = Array.isArray(pattern) ? pattern : String(pattern).split('.')
    if (parts.length !== segments.length) return false
    return parts.every((part, index) => part === '*' || part === String(segments[index]))
  })

  const check = (text, segments) => {
    if (allowed(segments)) return
    const haystack = normalizeSpelling(text)
    const forbidden = ctx.absolute.find((candidate) => haystack.includes(candidate))
    if (forbidden !== undefined) {
      findings.push({ at: segments, rule: 'R1 local absolute path', excerpt: excerptAround(text, forbidden) })
      return
    }
    if (ANCHORS_SEGMENT.test(text)) {
      findings.push({ at: segments, rule: 'R2 anchors path segment', excerpt: excerptOf(text) })
      return
    }
    if (NATIVE_PATH_WORD.test(text)) {
      findings.push({ at: segments, rule: 'R3 nativePath spelling', excerpt: excerptOf(text) })
      return
    }
    // An id shape is a leak only when it is *display text*. A value inside an
    // identity container (an array of ids under `anchorWorkspaceIds`, a row
    // under `id`) is an identity, so any identity-shaped *ancestor key* clears
    // it -- the immediate parent of an array element is its index, not its key.
    const identityAncestor = segments.some((segment) => typeof segment === 'string' && IDENTITY_KEY.test(segment))
    if (WS_ID_SHAPE.test(text) && !identityAncestor) {
      findings.push({ at: segments, rule: 'R4 ws- id shape in display text', excerpt: excerptOf(text) })
    }
  }

  const walk = (node, segments) => {
    if (node === null || node === undefined) return
    if (typeof node === 'string') {
      check(node, segments)
      return
    }
    if (typeof node === 'number' || typeof node === 'boolean') return
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, [...segments, index]))
      return
    }
    if (typeof node === 'object') {
      for (const [key, item] of Object.entries(node)) {
        // R3 also reads field *names*: a payload key called `nativePath` is the
        // internal spelling reaching the wire even when its value is harmless.
        if (NATIVE_PATH_WORD.test(key) && !allowed([...segments, key])) {
          findings.push({ at: [...segments, key], rule: 'R3 nativePath spelling', excerpt: `key ${key}` })
        }
        walk(item, [...segments, key])
      }
    }
  }
  walk(value, path)
  return findings
}

function excerptOf(text) {
  const flat = String(text).replace(/\s+/gu, ' ')
  return flat.length > 160 ? `${flat.slice(0, 157)}…` : flat
}

/** A short excerpt centred on the forbidden spelling, for the failure message. */
function excerptAround(text, forbidden) {
  const flat = String(text).replace(/\s+/gu, ' ')
  const hit = normalizeSpelling(flat).indexOf(forbidden)
  if (hit === -1) return excerptOf(flat)
  const start = Math.max(0, hit - 40)
  const end = Math.min(flat.length, hit + forbidden.length + 40)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < flat.length ? '…' : ''
  return `${prefix}${flat.slice(start, end)}${suffix}`
}

/** Assert a payload carries no leak; the failure names the exact JSON path. */
function assertClean(label, value, ctx, options = {}) {
  const findings = scanPayload(value, ctx, options)
  const detail = findings
    .map((finding) => `  ${finding.rule} at ${formatAt(finding.at)} :: ${finding.excerpt}`)
    .join('\n')
  assert.equal(findings.length, 0, `${label} must not leak an anchor path, an \`anchors\` segment, \`nativePath\` or a bare \`ws-\` id:\n${detail}`)
}

/** The control negative: this template MUST be reported as a leak. */
function expectLeak(label, value, ctx, options = {}) {
  const findings = scanPayload(value, ctx, options)
  assert.ok(
    findings.length > 0,
    `${label} is a planted leak and the detector must fail on it (rule set is tautological otherwise)`
  )
  return findings
}

function formatAt(segments) {
  if (!segments.length) return '<root>'
  return segments
    .map((part) => (typeof part === 'number' ? `[${part}]` : `.${part}`))
    .join('')
    .replace(/^\./u, '')
}

function formatFindings(findings) {
  return findings.map((finding) => `${finding.rule} at ${formatAt(finding.at)}`).join('; ')
}

// ---------------------------------------------------------------------------
// fixture: a real synthetic store root + a real projection registry
// ---------------------------------------------------------------------------

const HOSTS = [
  { id: 'host-1', kind: 'ssh', name: 'dev-1', host: '10.0.0.5', port: 22, username: 'ops', defaultPath: '~' },
  { id: 'host-2', kind: 'ssh', name: 'dev-win', host: '10.0.0.6', port: 22, username: 'ops', defaultPath: 'C:\\work' }
]

const WORKSPACES = [
  { id: 'ws-linux-4f2a', hostId: 'host-1', remotePath: '/opt/linuxdo', name: 'dev-1 · linuxdo' },
  { id: 'ws-windemo-9bf21d', hostId: 'host-2', remotePath: 'D:\\work\\demo', name: '我的项目' }
]

/** Minimal model of `@deepseek-ai/dsh-workspace` (canonicalising `create`). */
function makeRegistry() {
  const rows = new Map()
  let nextId = 0
  const canonical = (value) => {
    try {
      return realpathSync.native(String(value))
    } catch {
      return String(value)
    }
  }
  return {
    get(id) {
      return rows.get(String(id))
    },
    list() {
      return [...rows.values()]
    },
    async create(path, title) {
      const target = canonical(path)
      const existing = [...rows.values()].find((row) => row.path === target)
      if (existing) return existing
      nextId += 1
      const record = { id: `native-${nextId}`, path: target, title, sessionIds: [] }
      const item = {
        get id() { return record.id },
        get path() { return record.path },
        get title() { return record.title },
        get sessionIds() { return record.sessionIds },
        async setTitle(value) { record.title = String(value) },
        async attachSession() {}
      }
      rows.set(item.id, item)
      return item
    },
    async delete(id) {
      return rows.delete(String(id))
    },
    async resolveByPath(path) {
      const target = canonical(path)
      return [...rows.values()].find((row) => row.path === target) || null
    },
    async listStoredHeaders() {
      return []
    },
    async indexHeaders() {}
  }
}

/**
 * A store stub over a real temp root. Both anchors are really created, so
 * `buildHealth`'s `exists()` and the projection's `mkdir` see real directories.
 */
async function makeFixture(t) {
  const rawRoot = await mkdtemp(join(tmpdir(), 'dsh-ssh-no-anchor-leak-'))
  t.after(() => rm(rawRoot, { recursive: true, force: true }))
  const storeRoot = realpathSync.native(rawRoot)

  const hosts = HOSTS.map((host) => ({ ...host }))
  const rows = WORKSPACES.map((workspace) => ({ ...workspace }))
  const anchorPaths = rows.map((workspace) => anchorPath({ root: storeRoot }, workspace))
  for (const path of anchorPaths) await mkdir(path, { recursive: true })

  const store = {
    root: storeRoot,
    hosts,
    get workspaces() {
      return rows
    },
    settings: {},
    host: (id) => hosts.find((host) => host.id === id) || null,
    workspace: (id) => rows.find((row) => row.id === id) || null,
    async patchWorkspace(id, patch) {
      const row = rows.find((item) => item.id === id)
      if (row) Object.assign(row, patch)
      return row || null
    },
    async save() {},
    appendHostLog() {},
    async secretStatusAsync() {
      return { backend: 'dpapi', keychain: 2, plaintext: 0 }
    }
  }

  const registry = makeRegistry()
  const ctx = { get: (name) => (name === 'workspaceRegistry' ? registry : undefined) }
  return { storeRoot, store, rows, hosts, anchorPaths, registry, ctx }
}

/** The real local path spellings this run must treat as forbidden. */
function contextOf(fixture) {
  return makeLeakContext({ storeRoot: fixture.storeRoot, anchorPaths: fixture.anchorPaths })
}

/** A synthetic POSIX-local context: the anchor shape a Linux host would hold. */
const POSIX_STORE_ROOT = '/home/u/.dsh/ssh-remote'
const POSIX_ANCHOR = `${POSIX_STORE_ROOT}/anchors/ws-linux-4f2a`
const POSIX_CTX = makeLeakContext({
  storeRoot: POSIX_STORE_ROOT,
  anchorPaths: [POSIX_ANCHOR],
  home: '/home/u',
  temp: '/tmp',
  scope: 'posix'
})

const WINDOWS_ANCHOR = 'C:\\Users\\Administrator\\.dsh\\ssh-remote\\anchors\\ws-windemo-9bf21d'
const WINDOWS_STORE_ROOT = 'C:\\Users\\Administrator\\.dsh\\ssh-remote'
const WINDOWS_CTX = makeLeakContext({
  storeRoot: WINDOWS_STORE_ROOT,
  anchorPaths: [WINDOWS_ANCHOR],
  home: 'C:\\Users\\Administrator',
  temp: 'C:\\Users\\Administrator\\AppData\\Local\\Temp',
  scope: 'posix'
})

// ---------------------------------------------------------------------------
// routes harness (fake req/res, the same shape the other 0.5.0 tests use)
// ---------------------------------------------------------------------------

function makeRouteTable(extra = {}) {
  const routes = new Map()
  const common = {
    route: (path, handler) => routes.set(path, handler),
    ctx: {},
    jobs: {},
    bridge: null,
    log: () => {},
    ...extra
  }
  return { routes, common }
}

async function callRoute(routes, path, { method = 'GET', body = null } = {}) {
  const handler = routes.get(path.split('?')[0])
  assert.equal(typeof handler, 'function', `route ${path} must stay registered`)
  const res = {
    statusCode: 0,
    headers: {},
    setHeader(key, value) {
      this.headers[key] = value
    },
    end(text) {
      this.text = text
      if (this.done) this.done(text)
    }
  }
  const text = await new Promise((resolve, reject) => {
    res.done = resolve
    const req = {
      method,
      url: path,
      async *[Symbol.asyncIterator]() {
        if (body !== null) yield Buffer.from(JSON.stringify(body), 'utf8')
      }
    }
    Promise.resolve(handler(req, res)).then(() => resolve(res.text), reject)
  })
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { status: res.statusCode, headers: res.headers, text, json }
}

function managerStub(settings = {}) {
  return {
    installing: new Map(),
    store: { settings },
    async preflight() {
      return {
        ok: true,
        degraded: false,
        checks: [{ id: 'node', label: 'Node.js', state: 'ok', detail: 'v24.22.3' }]
      }
    },
    async status() {
      return { state: 'running', httpStatus: 200, pid: 4242 }
    },
    async statusMany() {
      return { ok: true }
    },
    async logs() {
      return '[remote] dsh service running\n[remote] workdir /opt/linuxdo'
    },
    async create() {
      return { ok: true }
    },
    async ensureRuntime() {
      return { dshVersion: '0.2.2-rc.5', nodeBin: '/usr/bin/node', dshBin: '/usr/bin/dsh' }
    }
  }
}

const poolStub = {
  ssh: { entries: new Map() },
  hostKeyFor: () => 'SHA256:abc123'
}

// ---------------------------------------------------------------------------
// T1: the control negatives -- the rule set is not tautological
// ---------------------------------------------------------------------------

test('S.8 gate: the detector fails on every planted leak it is built to catch', () => {
  const ctx = POSIX_CTX
  const planted = [
    ['an anchor absolute path in a title', { workspace: { name: POSIX_ANCHOR } }],
    ['an anchor path inside a log line', { diagnostics: { logs: [`[remote] workdir ${POSIX_ANCHOR}`] } }],
    ['the store root in a hint', { ok: false, error: 'failed', hint: `check ${POSIX_STORE_ROOT}` }],
    ['an anchors/ segment alone (no absolute path)', { detail: 'anchors/ws-linux-4f2a missing' }],
    ['a nativePath spelling', { rows: [{ path: 'hidden', nativePath: '/somewhere/else' }] }],
    ['a bare ws- id inside display copy', { checks: [{ id: 'anchor', detail: 'ws-linux-4f2a 已隐藏' }] }]
  ]
  for (const [label, payload] of planted) {
    const findings = expectLeak(label, payload, ctx)
    assert.ok(findings.length > 0, `${label}: ${formatFindings(findings)}`)
  }

  // Windows shapes are caught by the same rules through a Windows context.
  expectLeak('a Windows anchor path', { name: WINDOWS_ANCHOR }, WINDOWS_CTX)
  expectLeak('a Windows anchors/ segment', { detail: 'anchors\\ws-windemo-9bf21d' }, WINDOWS_CTX)
  expectLeak('a Windows store-root absolute path', { logs: [`see ${WINDOWS_STORE_ROOT}\\state.json`] }, WINDOWS_CTX)
})

test('S.8 gate: the detector fails on a raw string surface with no JSON keys', () => {
  // Log lines and clipboard text reach the scan as a bare string, so the
  // identity-key exemption above cannot apply to them.
  expectLeak('a raw log line', `re-attached anchor session s-1 to ${POSIX_ANCHOR}`, POSIX_CTX)
  expectLeak('a raw clipboard payload', `anchors/ws-linux-4f2a`, POSIX_CTX)
  expectLeak('a raw nativePath line', 'row.nativePath = "/home/u/.dsh"', POSIX_CTX)
  // A *relative* anchor spelling is not one of the absolute roots in the
  // context, so only the `anchors` segment rule can catch it. Both spellings of
  // the home shorthand must fail, and so must a mid-path occurrence.
  expectLeak('a tilde anchor path', { detail: '~/.dsh/ssh-remote/anchors/ws-linux-4f2a' }, POSIX_CTX)
  expectLeak('a relative anchor path', { detail: 'state/anchors/ws-linux-4f2a' }, POSIX_CTX)
  expectLeak('a backslash relative anchor path', { detail: 'state\\anchors\\ws-linux-4f2a' }, WINDOWS_CTX)
})

// ---------------------------------------------------------------------------
// T2: control positives -- deleting the field must NOT be a way to pass
// ---------------------------------------------------------------------------

test('S.8 gate: the detector passes a clean payload that carries the real remote path', () => {
  assertClean('a clean overview row', {
    id: 'ws-linux-4f2a',
    name: 'dev-1 · linuxdo',
    remotePath: '/opt/linuxdo',
    displayPath: '/opt/linuxdo',
    displayCwd: '/opt/linuxdo',
    deviceLabel: 'dev-1',
    nativeWorkspaceId: 'native-1',
    status: { state: 'running' }
  }, POSIX_CTX)

  // Identity-field values may be an id: that is what keeps the identity rule
  // from turning every legitimate payload red.
  assertClean('identity fields', {
    id: 'ws-linux-4f2a',
    workspaceId: 'ws-linux-4f2a',
    anchorWorkspaceIds: ['ws-linux-4f2a'],
    nativeWorkspaceId: 'native-1',
    code: 'remote-authentication-failed',
    stage: 'workspace/anchor-missing',
    action: 'edit-credentials'
  }, POSIX_CTX)
})

test('S.8 gate: the detector passes a Windows remote path (a remote path is not a local leak)', () => {
  assertClean('a Windows remote path row', {
    name: '我的项目',
    remotePath: 'D:\\work\\demo',
    displayPath: 'D:\\work\\demo',
    deviceLabel: 'dev-win'
  }, WINDOWS_CTX)
  // ...while the very same shape under the local store root is still a leak,
  // so the rule really distinguishes "remote" from "this machine".
  expectLeak('a local path that looks like a remote one', {
    remotePath: `${WINDOWS_STORE_ROOT}\\projects\\demo`
  }, WINDOWS_CTX)
})

test('S.8 gate: a POSIX remote path is not a leak, the local store root is', () => {
  // A remote workspace on a Linux server commonly lives under `/srv`, `/opt` or
  // `/home/<user>`; all of those are *remote* paths and must pass. What may
  // never appear is this machine's local store root or one of its anchors.
  assertClean('a Linux remote path', { remotePath: '/srv/app/demo', displayPath: '/srv/app/demo' }, POSIX_CTX)
  assertClean('a Linux opt remote path', { remotePath: '/opt/linuxdo', displayPath: '/opt/linuxdo' }, POSIX_CTX)
  // The synthetic context's home is `/home/u`, so a *local* home path is a leak
  // there while the same string is clean under a Windows context -- which is
  // exactly the "this machine vs the other machine" distinction.
  expectLeak('the local home directory', { detail: 'saved under /home/u/docs' }, POSIX_CTX)
  assertClean('the same spelling under a Windows-local context', { remotePath: '/home/u/projects/demo' }, WINDOWS_CTX)
  expectLeak('the local store root in a row', { remotePath: `${POSIX_STORE_ROOT}/projects/demo` }, POSIX_CTX)
  expectLeak('the local anchor path in a row', { remotePath: POSIX_ANCHOR }, POSIX_CTX)
})

// ---------------------------------------------------------------------------
// T3: lib/native.js display identity
// ---------------------------------------------------------------------------

test('S.8: workspaceDisplayFields/Title never fall back to an anchor path', () => {
  const ctx = POSIX_CTX
  const host = { id: 'host-1', name: 'dev-1' }
  const linux = { id: 'ws-linux-4f2a', hostId: 'host-1', remotePath: '/opt/linuxdo', name: 'dev-1 · linuxdo' }
  const win = { id: 'ws-windemo-9bf21d', hostId: 'host-2', remotePath: 'D:\\work\\demo', name: '我的项目' }

  const linuxFields = workspaceDisplayFields(host, linux)
  const winFields = workspaceDisplayFields({ id: 'host-2', name: 'dev-win' }, win)
  assertClean('workspaceDisplayFields(linux)', linuxFields, ctx)
  assertClean('workspaceDisplayFields(windows)', winFields, ctx)
  // positive: the real identity is still there
  assert.deepEqual(linuxFields, { deviceName: 'dev-1', remotePath: '/opt/linuxdo', displayName: 'dev-1 · linuxdo' })
  assert.deepEqual(winFields, { deviceName: 'dev-win', remotePath: 'D:\\work\\demo', displayName: 'dev-win · demo' })

  for (const workspace of [linux, win]) {
    for (const title of [
      workspaceDisplayTitle(workspace, workspace.hostId === 'host-1' ? host : { id: 'host-2', name: 'dev-win' }),
      workspaceDisplayTitle({ ...workspace, name: `remote-${safeId(workspace.remotePath)}` }, host),
      workspaceDisplayTitle({ ...workspace, name: '' }, host)
    ]) {
      assertClean(`workspaceDisplayTitle(${workspace.id})`, title, ctx)
      assert.ok(title.length > 0, 'a projected row title is never empty')
    }
  }

  // The legacy auto name is rewritten to the display identity, never kept as
  // the derived handle (which carries no anchor path either, but is not a
  // user-readable name).
  assert.equal(
    workspaceDisplayTitle({ ...linux, name: `remote-${safeId(linux.remotePath)}` }, host),
    'dev-1 · linuxdo'
  )

  // Degenerate record: no host, no directory, no name. The reference
  // implementation falls back to the record id, which is an identity field on
  // a native row (`id`), so the detector accepts it there -- pinning it here so
  // a future change that puts the id into a *title* is caught by T4/T5 instead
  // of silently passing this unit.
  assert.equal(workspaceDisplayTitle({ id: 'ws-linux-4f2a', remotePath: ' ' }, null), 'ws-linux-4f2a')
  assertClean('a degenerate native row', { id: workspaceDisplayTitle({ id: 'ws-linux-4f2a', remotePath: ' ' }, null) }, ctx)
  expectLeak('the same fallback as a title', { checks: [{ id: 'anchor', detail: workspaceDisplayTitle({ id: 'ws-linux-4f2a', remotePath: ' ' }, null) }] }, ctx)

  // The realistic post-projection shape: `reconcileNativeWorkspaces` writes
  // `nativePath` back onto the store row (spec S.2), so a later store load hands
  // these fields a record that *carries* the anchor path. The display fields
  // must never reach for it as a fallback when the visible identity is missing.
  const projected = {
    id: 'ws-linux-4f2a',
    hostId: 'host-1',
    remotePath: '',
    name: '',
    nativePath: POSIX_ANCHOR,
    nativeWorkspaceId: 'abc123'
  }
  const projectedFields = workspaceDisplayFields(host, projected)
  assertClean('workspaceDisplayFields(a projected record with nativePath)', projectedFields, ctx)
  assert.equal(
    normalizeSpelling(projectedFields.displayName).includes(normalizeSpelling(POSIX_ANCHOR)),
    false,
    'a display name must never be derived from nativePath'
  )
  // The tightest shape: *no* visible identity at all (no device name, no remote
  // directory, no user title, no id) on a record that still carries nativePath.
  // The only correct answer is an empty display name -- reaching into
  // `nativePath` here is the exact leak this gate exists to stop.
  const bare = { remotePath: '', name: '', id: '', nativePath: POSIX_ANCHOR }
  assertClean('workspaceDisplayFields(a record with only nativePath)', workspaceDisplayFields(null, bare), ctx)
  assert.equal(workspaceDisplayFields(null, bare).displayName, '', 'nativePath is never a name fallback')
  assertClean('workspaceDisplayTitle(a record with only nativePath)', { title: workspaceDisplayTitle(bare, null) }, ctx)
  assert.equal(workspaceDisplayTitle(bare, null), '', 'nativePath is never a title fallback')
  // Same record, but with the identity fields present: still no anchor in the
  // output, and the real identity survives (the positive case).
  const projectedNamed = { ...projected, name: 'dev-1 · linuxdo', remotePath: '/opt/linuxdo' }
  assert.deepEqual(workspaceDisplayFields(host, projectedNamed), {
    deviceName: 'dev-1',
    remotePath: '/opt/linuxdo',
    displayName: 'dev-1 · linuxdo'
  })
  for (const title of [
    workspaceDisplayTitle(projected, host),
    workspaceDisplayTitle(projectedNamed, host),
    workspaceDisplayFields({ id: 'host-2', name: 'dev-win' }, { ...projected, id: 'ws-windemo-9bf21d', nativePath: WINDOWS_ANCHOR } ).displayName
  ]) {
    assertClean('a title of a projected record', { title }, ctx)
    assert.equal(normalizeSpelling(String(title)).includes('nativepath'), false)
  }
})

// ---------------------------------------------------------------------------
// T4: the real projection (lib/native.js reconcileNativeWorkspaces)
// ---------------------------------------------------------------------------

test('S.8: the real projection keeps anchor paths out of every display field', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  const result = await reconcileNativeWorkspaces({ ctx: fixture.ctx, store: fixture.store, log: () => {} })

  assert.equal(result.available, true)
  assert.equal(result.rows.length, 2)
  // positive: the projected rows really were created, with the display title
  assert.deepEqual(result.rows.map((row) => row.displayName).sort(), ['dev-1 · linuxdo', '我的项目'].sort())
  assert.deepEqual(result.rows.map((row) => row.id).sort(), ['ws-linux-4f2a', 'ws-windemo-9bf21d'].sort())

  // The scan must not be empty of *findings* by accident: pin down that this
  // payload really does carry the anchor path (a check that would go vacuous if
  // a future refactor dropped the field).
  const raw = scanPayload(result.rows, ctx)
  assert.ok(raw.length > 0, 'the projection rows are expected to carry nativePath; if that changed, update this gate deliberately')
  // A field named `nativePath` is reported twice (once for the name, once for
  // the local value it holds), so the containment assertion counts *fields*.
  assert.deepEqual(
    [...new Set(raw.map((finding) => formatAt(finding.at)))].sort(),
    ['[0].nativePath', '[1].nativePath'],
    'the anchor path may only appear in the raw rows[].nativePath field'
  )
  assert.ok(
    raw.some((finding) => finding.rule === 'R1 local absolute path'),
    'the exempt field really does hold the anchor path, so the exemption is doing work'
  )

  // ...and every other field of those rows is clean (the containment rule).
  assertClean('projection rows (nativePath exempt)', result.rows, ctx, {
    allow: [['0', 'nativePath'], ['1', 'nativePath']]
  })

  // The store was patched with the id and the path (internal fields, never copy)
  const patched = fixture.rows.map((row) => ({
    id: row.id,
    name: row.name,
    displayName: row.displayName,
    nativeWorkspaceId: row.nativeWorkspaceId,
    nativePath: row.nativePath,
    remotePath: row.remotePath
  }))
  const patchedFindings = scanPayload(patched, ctx, { allow: [['0', 'nativePath'], ['1', 'nativePath']] })
  assert.deepEqual(patchedFindings, [], `store display fields must stay clean: ${formatFindings(patchedFindings)}`)
  for (const row of fixture.rows) {
    assert.equal(row.nativePath, fixture.anchorPaths.find((path) => path.endsWith(safeId(row.id))), 'nativePath stays the anchor (internal)')
  }
})

// ---------------------------------------------------------------------------
// T5: GET /ssh-remote/overview -- the user-visible sidebar payload
// ---------------------------------------------------------------------------

test('S.8: /overview leaks nothing but the documented anchorPath field', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  const { routes, common } = makeRouteTable({
    ctx: fixture.ctx,
    store: fixture.store,
    pool: poolStub,
    manager: managerStub()
  })
  registerHostRoutes(common)

  const answer = await callRoute(routes, '/ssh-remote/overview')
  assert.equal(answer.status, 200)
  const body = answer.json

  // positive: the display identity and the remote path ARE there
  const row = body.workspaces.find((item) => item.id === 'ws-linux-4f2a')
  assert.ok(row, 'the projected row must be in /overview')
  assert.equal(row.displayPath, '/opt/linuxdo')
  assert.equal(row.displayCwd, '/opt/linuxdo')
  assert.equal(row.deviceLabel, 'dev-1')
  assert.equal(row.remotePath, '/opt/linuxdo')
  assert.equal(row.name, 'dev-1 · linuxdo')
  assert.equal(body.hosts[0].name, 'dev-1')

  // the exemption is exactly one field, on each row
  const findings = scanPayload(body, ctx, { allow: [['workspaces', '*', 'anchorPath']] })
  assert.deepEqual(findings, [], `/overview must be clean apart from workspaces[].anchorPath:\n${formatFindings(findings)}`)
  // and the raw (no-exemption) scan still sees that field, so the exemption is
  // doing real work rather than hiding an empty surface
  const rawFindings = scanPayload(body, ctx)
  assert.deepEqual(
    [...new Set(rawFindings.map((finding) => formatAt(finding.at)))].sort(),
    ['workspaces[0].anchorPath', 'workspaces[1].anchorPath'],
    'only the client-matching anchorPath field may carry the anchor'
  )
  // The client-matching path is present and correct (spec L1845), and the row
  // never carries the internal `nativePath` spelling.
  for (const item of body.workspaces) {
    assert.equal(typeof item.anchorPath, 'string')
    assert.ok(item.anchorPath.includes('anchors'))
    assert.equal(Object.hasOwn(item, 'nativePath'), false, '/overview must not spread store fields')
  }
})

// ---------------------------------------------------------------------------
// T6: /ssh-remote/health, plain and deep
// ---------------------------------------------------------------------------

test('S.8: /ssh-remote/health and the deep report never name the anchor', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  const { routes, common } = makeRouteTable({
    ctx: fixture.ctx,
    store: fixture.store,
    pool: poolStub,
    manager: managerStub()
  })
  registerMiscRoutes(common)

  const plain = await callRoute(routes, '/ssh-remote/health')
  assert.equal(plain.status, 200)
  assertClean('/health payload', plain.json, ctx)
  // positive: the payload still answers the operational question
  assert.equal(plain.json.counts.workspaces, 2)
  assert.ok(plain.json.checks.some((check) => check.id === 'anchor' && check.state === 'ok'))
  assert.equal(plain.json.anchors.length, 2)
  assert.ok(plain.json.anchors.every((row) => row.present === true))
  assert.ok(plain.json.anchors.some((row) => row.name === 'dev-1 · linuxdo'))
  assert.equal(Object.hasOwn(plain.json.anchors[0], 'path'), false)
  assert.equal(Object.hasOwn(plain.json, 'root'), false)

  const deep = await callRoute(routes, '/ssh-remote/health?deep=1')
  assert.equal(deep.status, 200)
  assertClean('/health?deep=1 payload', deep.json, ctx)
  const runtime = deep.json.checks.find((check) => check.id === 'runtime')
  assert.ok(runtime, 'deep=1 must still produce the runtime check')
  assert.ok(runtime.workspaces.every((row) => row.state === 'running'))

  // A failing probe carries a message; the message must stay clean too.
  const failing = await buildHealth({
    store: fixture.store,
    ctx: fixture.ctx,
    pool: poolStub,
    manager: {
      ...managerStub(),
      async status() {
        throw new Error('probe timeout 50ms')
      }
    },
    deep: true,
    deepTimeoutMs: 50
  })
  assertClean('buildHealth(deep) with a failing probe', failing, ctx)
  assert.ok(failing.checks.some((check) => check.id === 'runtime' && check.workspaces.every((row) => row.error === 'probe timeout 50ms')))
})

test('S.8: buildHealth reports a missing anchor without saying where it is', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  // Remove one anchor directory: the report must say "missing", not the path.
  await rm(fixture.anchorPaths[0], { recursive: true, force: true })
  const report = await buildHealth({ store: fixture.store, ctx: fixture.ctx, pool: poolStub, manager: managerStub() })
  assertClean('buildHealth with a missing anchor', report, ctx)
  const anchorCheck = report.checks.find((check) => check.id === 'anchor')
  assert.equal(anchorCheck.state, 'warn')
  assert.match(anchorCheck.detail, /1\/2/u)
  assert.equal(report.anchors.find((row) => row.workspaceId === 'ws-linux-4f2a').present, false)
})

// ---------------------------------------------------------------------------
// T7: /ssh-remote/diagnostics + the clipboard payload the client copies
// ---------------------------------------------------------------------------

test('S.8: /ssh-remote/diagnostics (and the text the client copies) is clean', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  const { routes, common } = makeRouteTable({
    ctx: fixture.ctx,
    store: fixture.store,
    pool: poolStub,
    manager: managerStub(),
    homeDir: tmpdir()
  })
  registerHostExtraRoutes(common)

  const answer = await callRoute(routes, '/ssh-remote/diagnostics?id=host-1')
  assert.equal(answer.status, 200)
  assertClean('/diagnostics payload', answer.json, ctx)

  // positive: the report still carries the operational evidence
  const report = answer.json.diagnostics
  assert.equal(report.host.name, 'dev-1')
  assert.equal(report.workspace.remotePath, '/opt/linuxdo')
  assert.equal(report.hostKey, 'SHA256:abc123')
  assert.deepEqual(report.logs, ['[remote] dsh service running', '[remote] workdir /opt/linuxdo'])
  assert.ok(report.preflight.checks.some((check) => check.id === 'node'))

  // 56-diagnostics.js copies `JSON.stringify([state.data], null, 2)`; that text
  // is the exact surface a user pastes into a bug report. Scanned *parsed*, so
  // the identity-field rule reads real keys instead of one flat string.
  const clipboardValue = [answer.json]
  assertClean('the clipboard payload built from /diagnostics', clipboardValue, ctx)
  const clipboard = JSON.stringify(clipboardValue, null, 2)
  assert.ok(clipboard.includes('/opt/linuxdo'), 'the clipboard text must still carry the remote path')
  // ...and as raw text it carries no local path, no `anchors/` segment and no
  // `nativePath` spelling either (the field-name rule is the only one that
  // needs the structured walk; these three are spelling rules).
  assert.doesNotMatch(clipboard, /anchors[\\/]/iu, 'the copied text must not mention the anchor directory')
  assert.doesNotMatch(clipboard, /nativePath/u, 'the copied text must not name the internal field')
  for (const path of ctx.absolute) {
    assert.equal(normalizeSpelling(clipboard).includes(path), false, `the copied text must not carry ${path}`)
  }
})

test('S.8: a degraded diagnostics answer (preflight threw) stays clean', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  const { routes, common } = makeRouteTable({
    ctx: fixture.ctx,
    store: fixture.store,
    pool: poolStub,
    manager: {
      ...managerStub(),
      async preflight() {
        throw new Error('ssh handshake failed')
      },
      async logs() {
        throw new Error('remote log unavailable')
      }
    },
    homeDir: tmpdir()
  })
  registerHostExtraRoutes(common)

  const answer = await callRoute(routes, '/ssh-remote/diagnostics?id=host-1')
  assert.equal(answer.status, 200)
  assertClean('degraded /diagnostics payload', answer.json, ctx)
  assert.equal(answer.json.diagnostics.preflight.degraded, true)
  assert.equal(answer.json.diagnostics.preflight.error, 'ssh handshake failed')
})

// ---------------------------------------------------------------------------
// T8: the remaining user-visible lists (hosts / workspaces / settings / errors)
// ---------------------------------------------------------------------------

test('S.8: /hosts, /workspaces and the settings payload carry no anchor evidence', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  const { routes, common } = makeRouteTable({
    ctx: fixture.ctx,
    store: fixture.store,
    pool: poolStub,
    manager: managerStub()
  })
  registerHostRoutes(common)
  registerWorkspaceRoutes(common)
  registerMiscRoutes(common)

  const hosts = await callRoute(routes, '/ssh-remote/hosts')
  assert.equal(hosts.status, 200)
  assertClean('/hosts payload', hosts.json, ctx)
  assert.equal(hosts.json.hosts[0].name, 'dev-1')

  const workspaces = await callRoute(routes, '/ssh-remote/workspaces')
  assert.equal(workspaces.status, 200)
  assertClean('/workspaces payload', workspaces.json, ctx)
  const row = workspaces.json.workspaces.find((item) => item.id === 'ws-linux-4f2a')
  assert.equal(row.remotePath, '/opt/linuxdo')
  assert.equal(row.name, 'dev-1 · linuxdo')
  // `nativeWorkspaceId` is an identity field: present, and allowed by the rule.
  assert.equal(Object.hasOwn(row, 'nativePath'), false)
  assert.equal(Object.hasOwn(row, 'anchorPath'), false)

  const status = await callRoute(routes, '/ssh-remote/workspaces/status?id=ws-linux-4f2a')
  assert.equal(status.status, 200)
  assertClean('/workspaces/status payload', status.json, ctx)

  const logs = await callRoute(routes, '/ssh-remote/workspaces/logs?id=ws-linux-4f2a')
  assert.equal(logs.status, 200)
  assertClean('/workspaces/logs payload', logs.json, ctx)
  assert.ok(logs.json.lines.includes('/opt/linuxdo'), 'the remote service log still shows the remote path')

  const settings = await callRoute(routes, '/ssh-remote/settings')
  if (settings.status === 200) assertClean('/settings payload', settings.json, ctx)
  assertClean('publicSettings()', publicSettings(fixture.store.settings), ctx)

  // `publicWorkspace` is the one projector every list/detail route shares, so it
  // gets its own positive + negative pair. The realistic input is a *projected*
  // store row: `reconcileNativeWorkspaces` writes `nativePath` (and
  // `nativeWorkspaceId`/`nativeTitle`) back onto the record, so every later
  // request hands this function an object that already carries the anchor path
  // -- and it must drop it rather than spread the record.
  const projected = { ...fixture.rows[0], nativePath: fixture.anchorPaths[0] }
  const publicProjected = publicWorkspace(projected)
  assertClean('publicWorkspace(a projected record)', publicProjected, ctx)
  assert.equal(Object.hasOwn(publicProjected, 'nativePath'), false, 'publicWorkspace must drop nativePath')
  // positive: the user-visible identity is still complete
  assert.equal(publicProjected.id, 'ws-linux-4f2a')
  assert.equal(publicProjected.remotePath, '/opt/linuxdo')
  assert.equal(publicProjected.name, 'dev-1 · linuxdo')
  // the raw record really does carry the anchor, so the check above is not vacuous
  expectLeak('the same record before projection', { row: projected }, ctx)
  assertClean('publicWorkspace()', publicWorkspace(fixture.rows[0]), ctx)
})

// ---------------------------------------------------------------------------
// T9: the frozen internal route POST /ssh-remote/native/sync
// ---------------------------------------------------------------------------

test('S.8: /native/sync keeps the anchor inside its documented internal field', async (t) => {
  const fixture = await makeFixture(t)
  const ctx = contextOf(fixture)
  // `lib/native.js` keeps a module-level `projected` map, so a second
  // reconciliation in the same process can read a re-used id as "the user
  // deleted this row". Give this test its own workspace ids so it exercises a
  // first projection, the way a fresh plugin process does.
  fixture.rows.forEach((row, index) => {
    row.id = `ws-sync${index}-c0ffee`
  })
  const syncAnchors = fixture.rows.map((row) => anchorPath({ root: fixture.storeRoot }, row))
  for (const path of syncAnchors) await mkdir(path, { recursive: true })
  const syncCtx = makeLeakContext({ storeRoot: fixture.storeRoot, anchorPaths: syncAnchors })

  const { routes, common } = makeRouteTable({
    ctx: fixture.ctx,
    store: fixture.store,
    pool: poolStub,
    manager: managerStub()
  })
  registerMiscRoutes(common)

  const answer = await callRoute(routes, '/ssh-remote/native/sync', { method: 'POST' })
  assert.equal(answer.status, 200)
  assert.equal(answer.json.ok, true)
  assert.equal(answer.json.rows.length, 2, `rows: ${JSON.stringify(answer.json.rows)}`)

  // The route is a frozen internal contract (spec L103) and has no client
  // caller, so `rows[].nativePath` is exempt -- but only that field.
  const findings = scanPayload(answer.json, syncCtx, {
    allow: [['rows', '*', 'nativePath']]
  })
  assert.deepEqual(findings, [], `only rows[].nativePath may carry the anchor:\n${formatFindings(findings)}`)
  // Containment: the exemption is real, not an empty surface.
  const rawFindings = scanPayload(answer.json, syncCtx)
  assert.deepEqual(
    [...new Set(rawFindings.map((finding) => formatAt(finding.at)))].sort(),
    ['rows[0].nativePath', 'rows[1].nativePath'],
    'the raw scan must see exactly the two exempt fields and nothing else'
  )

  // positive: the rows still carry the display identity the caller reads.
  assert.deepEqual(answer.json.rows.map((row) => row.displayName).sort(), ['dev-1 · linuxdo', '我的项目'].sort())
  assert.ok(answer.json.rows.every((row) => Object.hasOwn(row, 'nativeId')))
  assert.equal(answer.json.revision, '2026-11-25 native-hidden')

  // The exemption is only defensible while nothing in the client calls this
  // route: assert that, so a future client caller fails this gate loudly.
  const shards = readFileSync(join(clientDir, '..', 'client.js'), 'utf8')
  assert.equal(
    /native\/sync/u.test(shards),
    false,
    'lib/client.js must not call the frozen internal native/sync route; if it now does, rows[].nativePath is a real leak and this exemption must be removed'
  )
})

// ---------------------------------------------------------------------------
// T10: the error half (lib/errors.js + sendError)
// ---------------------------------------------------------------------------

test('S.8: the error catalog copy and every failure body stay clean', async (t) => {
  // `process.cwd()` is the repo root here, so the context also forbids the
  // checkout path: an error hint must never name the local install directory.
  const ctx = makeLeakContext({ storeRoot: process.cwd(), anchorPaths: [] })

  // Every hint the user can read, in both languages.
  for (const [code, entry] of Object.entries(ERROR_CATALOG)) {
    assertClean(`ERROR_CATALOG['${code}'].hint`, entry.hint, ctx)
    assertClean(`ERROR_CATALOG['${code}'].hintEn`, entry.hintEn, ctx)
  }

  // The catalog's stage vocabulary legitimately names the *condition*
  // (`workspace/anchor-missing`), which is a stage token, never a path.
  assertClean('stage workspace/anchor-missing', 'workspace/anchor-missing', ctx)

  // `describeError` on an anchor-shaped failure: the producer's stage survives
  // and the message is whatever the producer wrote.
  const described = describeError({ code: 'workspace-anchor-missing', stage: 'workspace/anchor-missing', message: '工作区目录不存在' })
  assertClean('describeError(...)', described, ctx)
  assert.equal(described.stage, 'workspace/anchor-missing')

  // A failure body produced by sendError.
  let captured = null
  sendError({ statusCode: 0, setHeader() {}, end(text) { captured = text } }, 400, {
    code: 'remote-authentication-failed',
    message: 'Permission denied (publickey).'
  })
  assert.ok(captured)
  const failure = JSON.parse(captured)
  assertClean('sendError body', failure, ctx)
  assert.equal(failure.code, 'remote-authentication-failed')
  assert.ok(failure.hint.length > 0, 'a catalogued failure still carries its hint')

  // enrichFailure adds the same evidence to a route that only set `error`.
  const enriched = enrichFailure({ ok: false, error: 'Permission denied (publickey).' })
  assertClean('enrichFailure payload', enriched, ctx)

  // A failure that carries the *remote* path as its message passes through
  // (positive): the remote path is what the user needs to see.
  let remoteCaptured = null
  sendError({ statusCode: 0, setHeader() {}, end(text) { remoteCaptured = text } }, 400, {
    code: 'remote-connection-unknown',
    message: 'ssh: /opt/linuxdo is not a directory'
  })
  const remoteFailure = JSON.parse(remoteCaptured)
  assertClean('sendError body for a remote-path failure', remoteFailure, ctx)
  assert.ok(remoteFailure.error.includes('/opt/linuxdo'))

  // Documented residual risk: a *raw* producer message is passed through
  // verbatim, so an fs error raised against the anchor would carry the local
  // path into the failure body. This is asserted as a known leak, not as clean.
  const rawLeak = enrichFailure({ ok: false, error: `ENOENT: no such file or directory, mkdir '${POSIX_ANCHOR}'` })
  expectLeak('a raw fs error message raised against the anchor', rawLeak, POSIX_CTX)
})

// ---------------------------------------------------------------------------
// T11: the client parts -- a scannable rule over the shipped shards
// ---------------------------------------------------------------------------

/** Strip `//` and `/* *​/` comments so a comment cannot pass as clean code. */
function stripComments(source) {
  let out = ''
  let index = 0
  let mode = 'code'
  while (index < source.length) {
    const two = source.slice(index, index + 2)
    if (mode === 'code') {
      if (two === '//') {
        mode = 'line'
        index += 2
        continue
      }
      if (two === '/*') {
        mode = 'block'
        index += 2
        continue
      }
      if (source[index] === '"' || source[index] === "'" || source[index] === '`') {
        const quote = source[index]
        out += quote
        index += 1
        while (index < source.length) {
          if (source[index] === '\\') {
            out += source[index] + (source[index + 1] || '')
            index += 2
            continue
          }
          out += source[index]
          if (source[index] === quote) {
            index += 1
            break
          }
          index += 1
        }
        continue
      }
      out += source[index]
      index += 1
      continue
    }
    if (mode === 'line') {
      if (source[index] === '\n') {
        mode = 'code'
        out += '\n'
      }
      index += 1
      continue
    }
    if (two === '*/') {
      mode = 'code'
      index += 2
    } else {
      index += 1
    }
  }
  return out
}

function shards() {
  return readdirSync(clientDir).filter((name) => name.endsWith('.js'))
}

test('S.8: the client shards hold no anchor path, nativePath spelling or ws- id matcher outside the documented spots', () => {
  const names = shards()
  assert.ok(names.length > 40, 'the client must still be split into parts')

  // a) `nativePath` is a host-side store field; no shard may mention it at all.
  const nativePathOffenders = []
  // b) `anchors` as a path segment may only appear in 87-hover-patch.js, which
  //    matches the anchor in DOM text/attributes in order to *replace* it with
  //    the remote path. Anywhere else it would be a rendered literal.
  const anchorsOffenders = []
  // c) the `anchors[\\/]` segment literal counts as a rendered literal unless
  //    the line is a matcher/selector (a RegExp literal or a CSS selector).
  const anchorsLiteralOffenders = []
  const ANCHORS_MATCHER_LINE = /(?:\/ssh-remote\[|\[aria-label\*="anchors"|\[title\*="anchors")/u

  for (const name of names) {
    const raw = readFileSync(join(clientDir, name), 'utf8')
    const code = stripComments(raw)
    if (code.includes('nativePath')) nativePathOffenders.push(name)
    if (/anchors[\\/]/iu.test(code) && !ANCHORS_MATCHER_LINE.test(code)) anchorsOffenders.push(name)
    for (const line of code.split('\n')) {
      if (!/anchors[\\/]/iu.test(line)) continue
      if (ANCHORS_MATCHER_LINE.test(line)) continue
      anchorsLiteralOffenders.push(`${name}: ${line.trim()}`)
    }
  }

  assert.deepEqual(nativePathOffenders, [], 'no client part may mention the internal nativePath field')
  assert.deepEqual(anchorsOffenders, [], 'only 87-hover-patch.js may hold the anchors path segment, and only as a matcher')
  assert.deepEqual(anchorsLiteralOffenders, [], 'no client part may render an anchors/ path segment')

  // The exemption itself must stay real: 87 really does carry the matcher the
  // patch needs (otherwise the rule above is vacuous).
  const hover = stripComments(readFileSync(join(clientDir, '87-hover-patch.js'), 'utf8'))
  assert.match(hover, /anchors\[\\\\\/\]/u, '87 must keep its anchor matcher')

  // d) the `ws-<shape>` matcher may live only in 87 (HOVER_WS_ID), where it
  //    detects an id leaking into DOM text so it can be masked.
  const wsMatcherOffenders = []
  for (const name of names) {
    const code = stripComments(readFileSync(join(clientDir, name), 'utf8'))
    if (!/ws-\[a-z0-9\]/u.test(code)) continue
    if (name !== '87-hover-patch.js') wsMatcherOffenders.push(name)
  }
  assert.deepEqual(wsMatcherOffenders, [], 'only 87-hover-patch.js may hold the ws- id matcher')

  // e) no user-facing copy string may carry the anchor vocabulary, in either
  //    language. This is the "no `anchors`/`nativePath` literal in t(...) copy"
  //    rule the task asked for; the reason it is scoped to the DICT blocks is
  //    that the matcher literals above are deliberately *not* copy.
  //
  //    Scope note: a bare `C:\...` is NOT part of this rule. A copy string may
  //    legitimately show a local executable path (`editor.settingsPlaceholder`
  //    is `code 或 C:\Program Files\...\cursor.exe`, a machine the user owns).
  //    The anchor rule is about the plugin's own local state dir, so the copy
  //    check looks for the anchor vocabulary only: `anchors` as a segment, the
  //    `nativePath` spelling, a `ws-<id>` shape, or a `ssh-remote` state path.
  const COPY_RULES = [
    [/anchors[\\/]/iu, 'an `anchors/` path segment'],
    [/\bnativePath\b/u, 'the `nativePath` spelling'],
    [/\bws-[a-z0-9]{1,20}-[a-z0-9]{1,12}\b/u, 'a bare `ws-<id>`'],
    [/ssh-remote[\\/]/iu, 'a local `ssh-remote/` state path']
  ]
  const copyOffenders = []
  let blocks = 0
  for (const name of names) {
    const raw = readFileSync(join(clientDir, name), 'utf8')
    // Read each DICT block by its balanced body. A `[\s\S]*?\n\s*\})\)` pattern
    // would swallow the statement after a one-line block (86-row-decoration has
    // `Object.assign(DICT.zh, { 'k': 'v' })`), so the braces are matched.
    for (const match of raw.matchAll(/Object\.assign\(DICT\.(?:zh|en),\s*\{/gu)) {
      const start = raw.indexOf('{', match.index)
      let depth = 0
      let end = start
      for (; end < raw.length; end += 1) {
        if (raw[end] === '{') depth += 1
        else if (raw[end] === '}') {
          depth -= 1
          if (depth === 0) break
        }
      }
      blocks += 1
      const body = raw.slice(start, end + 1)
      for (const [rule, label] of COPY_RULES) {
        if (rule.test(body)) copyOffenders.push(`${name} (${label}): ${body.replace(/\s+/gu, ' ').slice(0, 140)}`)
      }
    }
  }
  assert.ok(blocks > 20, 'the DICT blocks must still be where this rule expects them')
  assert.deepEqual(copyOffenders, [], 'no user-facing copy string may carry an anchor path, nativePath or a ws- id')
})

test('S.8: client shards never build a user-visible string out of workspace.anchorPath', () => {
  // 86-row-decoration.js compares `nativeMenuPathKey(workspace.anchorPath)`
  // against a native menu target path -- an equality key, never a label.
  // 87-hover-patch.js turns the same field into matchers and masks. Any other
  // read of `anchorPath`, and any read of `nativePath`, is a new surface that
  // must be reviewed here rather than pass silently.
  const ALLOWED = new Map([
    ['86-row-decoration.js', [/nativeMenuPathKey\(workspace\.anchorPath\)/u]],
    ['87-hover-patch.js', [/workspace\.anchorPath/u]]
  ])
  const offenders = []
  for (const name of shards()) {
    const code = stripComments(readFileSync(join(clientDir, name), 'utf8'))
    for (const match of code.matchAll(/[A-Za-z_$][\w$]*\s*\.\s*(?:anchorPath|nativePath)\b/gu)) {
      const line = code.slice(0, match.index).split('\n').length
      const sourceLine = code.split('\n')[line - 1].trim()
      const allowed = (ALLOWED.get(name) || []).some((rule) => rule.test(sourceLine))
      if (!allowed) offenders.push(`${name}:${line}: ${sourceLine}`)
    }
    // A direct `.displayPath`/`remotePath` read is the supported route.
  }
  assert.deepEqual(offenders, [], 'a new anchor field read needs an explicit review here')
})

// ---------------------------------------------------------------------------
// T12: the client's own masking helpers, run for real
// ---------------------------------------------------------------------------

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

const HOVER_NAMES = [
  'hoverEscapeRegExp',
  'hoverSafeId',
  'hoverAnchorRegex',
  'hoverAnchorRegexes',
  'hoverDisplayRemotePath',
  'hoverRemoteCopyPath',
  'hoverResolvePickerSuffix',
  'hoverResolveValue',
  'hoverLooksLikeAnchor',
  'hoverMaskValue'
]

const hoverApi = (() => {
  const source = readFileSync(join(clientDir, '87-hover-patch.js'), 'utf8')
  return vm.runInNewContext([
    '(function () {',
    "const HOVER_ANCHOR_MARK = /ssh-remote[\\\\/]+anchors[\\\\/]/iu;",
    "const HOVER_BARE_ID = /^[a-z0-9._-]{1,40}$/u;",
    'const HOVER_MAX_TEXT = 4096;',
    "const HOVER_MASK = '…';",
    ...HOVER_NAMES.map((name) => extractFunction(source, name)),
    `return { ${HOVER_NAMES.join(', ')} };`,
    '})()'
  ].join('\n\n'), {})
})()

function mapsFrom(rows) {
  const maps = { byId: new Map(), workspaces: [], regexes: [] }
  for (const workspace of rows) {
    maps.workspaces.push(workspace)
    maps.byId.set(hoverApi.hoverSafeId(workspace.id), workspace)
    const anchor = String(workspace.anchorPath || '').trim()
    if (!anchor) continue
    const tail = anchor.split(/[\\/]+/u).filter(Boolean).pop()
    if (tail) maps.byId.set(String(tail).toLowerCase(), workspace)
    for (const regex of hoverApi.hoverAnchorRegexes(anchor)) maps.regexes.push({ workspace, regex })
  }
  return maps
}

test('S.8: the client masks a raw anchor path instead of letting it reach the DOM', () => {
  const workspaces = [
    { id: 'ws-linux-4f2a', name: 'dev-1 · linuxdo', remotePath: '/opt/linuxdo', anchorPath: POSIX_ANCHOR },
    { id: 'ws-windemo-9bf21d', name: '我的项目', remotePath: 'D:\\work\\demo', anchorPath: WINDOWS_ANCHOR }
  ]
  const maps = mapsFrom(workspaces)

  // positive: the remote path is shown and copied verbatim
  assert.equal(hoverApi.hoverDisplayRemotePath(workspaces[0]), '/opt/linuxdo')
  assert.equal(hoverApi.hoverRemoteCopyPath(workspaces[0], '/opt/linuxdo'), '/opt/linuxdo')
  assert.equal(hoverApi.hoverDisplayRemotePath(workspaces[1]), 'D:\\work\\demo')

  // the anchor itself resolves to the workspace (so it can be replaced) ...
  const resolved = hoverApi.hoverResolveValue(POSIX_ANCHOR, maps, false)
  assert.equal(resolved?.workspace?.id, 'ws-linux-4f2a')
  assert.equal(resolved?.display, '/opt/linuxdo')

  // ... a *stale* anchor (no mapping left) is masked, never rendered
  const stale = `${POSIX_STORE_ROOT}/anchors/ws-gone-1234`
  assert.equal(hoverApi.hoverLooksLikeAnchor(stale), true)
  assert.equal(hoverApi.hoverResolveValue(stale, maps, false)?.unresolved, true)
  assertClean('a masked stale anchor', hoverApi.hoverMaskValue(stale), POSIX_CTX)
  assert.equal(hoverApi.hoverMaskValue(stale), '…')
  assertClean('a masked Windows anchor', hoverApi.hoverMaskValue(WINDOWS_ANCHOR, true), WINDOWS_CTX)

  // a local path that merely *contains* "anchors" is not the anchor and is
  // neither masked nor matched (no over-masking of a legitimate folder).
  assert.equal(hoverApi.hoverLooksLikeAnchor('/home/u/anchors/ws-gone-1234'), false)
  assert.equal(hoverApi.hoverResolveValue('/home/u/anchors/ws-gone-1234', maps, false), null)

  // every string the helpers can hand to the DOM is clean of the anchor path
  for (const value of [
    hoverApi.hoverDisplayRemotePath(workspaces[0]),
    hoverApi.hoverDisplayRemotePath(workspaces[1]),
    hoverApi.hoverRemoteCopyPath(workspaces[0], '/opt/linuxdo'),
    hoverApi.hoverMaskValue(stale, true),
    hoverApi.hoverMaskValue(`${workspaces[0].name} ${POSIX_ANCHOR}`, true)
  ]) {
    assertClean('a hover/patch output string', value, POSIX_CTX)
  }
})

// ---------------------------------------------------------------------------
// T-last: the S.8 surface is derived from the full route registry (SEC-09)
// ---------------------------------------------------------------------------
//
// 修 SEC-09 前，本文件只实例化 4 个路由模块（hosts / hosts-extra / misc /
// workspaces）外加 ssh-config 的两个处理函数；其余 9 个模块的路由永远不被
// 动态扫描，新模块也不会自动进来。这条覆盖度门禁把「扫哪些模块」从手写清单
// 改成从 `lib/routes.js` 的注册清单推导：
//   - 每个模块要么在本文件里被真实实例化并扫描（S8_DYNAMIC_MODULES，且本文件
//     确实 import 了它的 register 函数，防止只写名字不接线）；
//   - 要么明确登记为 S8_STATIC_ONLY 并写明理由——这些模块的响应里不含
//     workspace/锚点字段（只有远端路径或已文档化的本机路径），失败体与日志的
//     本机路径由 `test/0.6.0-security-static-gate.test.mjs` 自动扫描全部模块来
//     覆盖；
//   - 清单与注册表双向对齐：新模块没分类会红，从注册表删掉模块却留着分类也会红。

/** 本文件真正实例化并扫描输出的路由模块（模块 → 注册函数）。 */
const S8_DYNAMIC_MODULES = new Map([
  ['routes/hosts.js', 'registerHostRoutes'],
  ['routes/hosts-extra.js', 'registerHostExtraRoutes'],
  ['routes/misc.js', 'registerMiscRoutes'],
  ['routes/workspaces.js', 'registerWorkspaceRoutes']
])

/** 响应里不承载 workspace/锚点字段的模块：交给 SEC-09 静态失败体内核。 */
const S8_STATIC_ONLY = {
  'routes/files.js': '文件路由返回远端路径/文档化的本机路径，不含 workspace 锚点字段',
  'routes/files-extra.js': '同上（下载/编辑会话），本机临时路径由 client 使用而非用户可见文案',
  'routes/forwards.js': '只回转发规则（端口/地址）与运行时错误',
  'routes/known-hosts.js': '只回 known_hosts 条目与主机指纹',
  'routes/metrics.js': '只回设备采样数值',
  'routes/plugins.js': '只回插件同步结果',
  'routes/route-routes.js': '只回线路配置行',
  'routes/ssh-config-routes.js': '只读写本机 SSH config 文本；失败体脱敏由 test/0.6.0-redaction-gaps.test.mjs 动态覆盖',
  'routes/terminal.js': '只回终端尺寸/快照文本',
  'routes/transfer.js': '只回传输任务状态'
}

test('S.8: every route module of the full registry is classified for scanning', () => {
  const registry = readFileSync(join(repo, 'lib', 'routes.js'), 'utf8')
  const modules = []
  const matcher = /^import \{ register\w+Routes \} from '(\.\/routes\/[\w-]+\.js)'$/gmu
  let match
  while ((match = matcher.exec(registry)) !== null) modules.push(match[1].replace(/^\.\//u, ''))
  assert.equal(modules.length, 14, `expected 14 route modules, found ${modules.length}`)

  const here = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  for (const module of modules) {
    const dynamic = S8_DYNAMIC_MODULES.has(module)
    const staticOnly = Object.hasOwn(S8_STATIC_ONLY, module)
    assert.ok(
      dynamic || staticOnly,
      `route module ${module} is neither dynamically scanned here nor classified in S8_STATIC_ONLY`
    )
    assert.ok(!(dynamic && staticOnly), `${module} is classified twice`)
    if (!dynamic) continue
    // A name in the map is not coverage: the module must really be imported and
    // its register function really be called in this file.
    const symbol = S8_DYNAMIC_MODULES.get(module)
    const escaped = module.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    assert.match(here, new RegExp(`import \\{ ${symbol} \\} from '\\.\\./lib/${escaped}'`, 'u'), `${module}: missing import of ${symbol}`)
    assert.match(here, new RegExp(`^\\s*${symbol}\\(common\\)`, 'mu'), `${module}: ${symbol} is never instantiated here`)
  }

  // Ratchet: the classification must not name modules the registry dropped.
  for (const module of [...S8_DYNAMIC_MODULES.keys(), ...Object.keys(S8_STATIC_ONLY)]) {
    assert.ok(modules.includes(module), `stale S.8 coverage entry: ${module} is not in lib/routes.js`)
  }
  // The static half of the coverage is real only if that gate derives the same
  // registry instead of a frozen list.
  const staticGate = readFileSync(join(repo, 'test', '0.6.0-security-static-gate.test.mjs'), 'utf8')
  assert.match(staticGate, /read\('lib\/routes\.js'\)/u, 'the SEC-09 static gate must derive lib/routes.js')
})
