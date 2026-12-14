// 0.5.0 C: SSH-config deep parse/import + known-hosts routes.
//
// Fixtures live in a temporary home so tests never read the real ~/.ssh/config.
// Route tests use an in-memory store fake that mirrors the public store API
// (upsertHost/patchHost/removeHost/save) without touching disk.

import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import {
  ADDRESS_CHANGED,
  computeAliasStatus,
  DUPLICATE,
  IMPORTABLE,
  IMPORTED,
  isLiteralHostPattern,
  matchConfigGlob,
  normalizeKeyPath,
  parseConfigDirective,
  parseConfigText,
  parseProxyJump,
  parseSshConfig,
  splitConfigWords,
  stripConfigComment,
  UNSUPPORTED
} from '../lib/sshd-config.js'
import {
  applySshConfig,
  buildSshConfigReport,
  normalizeApplyRequest,
  registerSshConfigRoutes
} from '../lib/routes/ssh-config-routes.js'
import {
  buildKnownHostsReport,
  parseKnownHostKey,
  registerKnownHostsRoutes
} from '../lib/routes/known-hosts.js'
import { registerHostExtraRoutes } from '../lib/routes/hosts-extra.js'

const ISO = '2026-01-01T00:00:00.000Z'

async function fixture(t, files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ssh-config-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content, 'utf8')
  }
  return root
}

async function parseHome(t, files, options = {}) {
  const root = await fixture(t, files)
  const home = join(root, '.ssh')
  const result = await parseSshConfig({
    configPath: join(home, 'config'),
    home,
    existing: options.existing || [],
    osUser: options.osUser || 'tester',
    maxDepth: options.maxDepth,
    maxFiles: options.maxFiles,
    maxBytes: options.maxBytes
  })
  return { root, home, result }
}

function routeHarness() {
  const routes = new Map()
  return { routes, route: (path, handler) => routes.set(path, handler) }
}

function getRequest(method = 'GET') {
  return {
    method,
    url: '/',
    async *[Symbol.asyncIterator]() {}
  }
}

function postRequest(body) {
  return {
    method: 'POST',
    url: '/',
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
}

function responseSink() {
  const out = { status: 0, body: null, headers: {} }
  return {
    out,
    res: {
      set statusCode(value) { out.status = value },
      get statusCode() { return out.status },
      setHeader(key, value) { out.headers[key] = value },
      end(text) { out.body = JSON.parse(text) }
    }
  }
}

async function call(routes, path, req) {
  const { out, res } = responseSink()
  await routes.get(path)(req, res)
  return out
}

function authOf(overrides = {}) {
  return { kind: 'password', password: '', privateKeyPath: '', passphrase: '', ...overrides }
}

const ROUTE_BASE = {
  priority: 0,
  lastOkAt: '',
  lastErrorAt: '',
  failCount: 0,
  source: 'manual',
  sourceAlias: ''
}

function line(overrides = {}) {
  return { id: 'r1', name: '默认', ...ROUTE_BASE, ...overrides }
}

function savedHost(overrides = {}) {
  const host = String(overrides.host || 'a.example')
  const port = Number(overrides.port) || 22
  const username = String(overrides.username || 'root')
  const base = {
    id: 'h1',
    kind: 'ssh',
    name: '设备',
    host,
    port,
    username,
    auth: authOf(overrides.auth),
    defaultPath: '~',
    hostKeyMode: 'accept-new',
    routes: [line({ host, port, username })],
    activeRouteId: 'r1',
    forwards: [],
    createdAt: ISO,
    updatedAt: ISO
  }
  return { ...base, ...overrides, auth: authOf(overrides.auth), routes: overrides.routes || base.routes }
}

/** In-memory mirror of RemoteStore's public host API. */
function fakeStore(hosts = []) {
  const store = {
    hosts: [...hosts],
    saves: 0,
    saveError: null,
    host(id) {
      return store.hosts.find((row) => row.id === id) || null
    },
    async save() {
      if (store.saveError) throw store.saveError
      store.saves += 1
    },
    async upsertHost(input) {
      const host = String(input.host || '').trim()
      if (!host) throw new Error('host is required')
      const id = input.id || `host_${store.hosts.length + 1}`
      const port = Number(input.port) || 22
      const username = String(input.username || 'root').trim()
      const record = {
        id,
        kind: input.kind || 'ssh',
        name: String(input.name || host || id).trim(),
        host,
        port,
        username,
        auth: authOf(input.auth),
        hostKeyMode: input.hostKeyMode || 'accept-new',
        defaultPath: input.defaultPath || '~',
        routes: [line({ host, port, username })],
        activeRouteId: 'r1',
        forwards: [],
        createdAt: ISO,
        updatedAt: ISO
      }
      store.hosts.push(record)
      await store.save()
      return record
    },
    async patchHost(id, patch) {
      const record = store.host(id)
      if (!record) return null
      Object.assign(record, patch, { updatedAt: ISO })
      await store.save()
      return record
    },
    async removeHost(id) {
      store.hosts = store.hosts.filter((row) => row.id !== id)
      await store.save()
      return []
    }
  }
  return store
}

// ---------------------------------------------------------------------------
// Pure line/block parsing
// ---------------------------------------------------------------------------

test('line parsing: comments, quotes, Key=Value, malformed lines', () => {
  assert.equal(stripConfigComment('  User deploy # trailing note'), 'User deploy')
  assert.equal(stripConfigComment('# nothing'), '')
  // A # only starts a comment at token start and never inside quotes.
  assert.equal(stripConfigComment('HostName a#b'), 'HostName a#b')
  assert.equal(stripConfigComment('HostName "quoted # value"'), 'HostName "quoted # value"')
  // An escaped # belongs to the value; it must not start a comment.
  assert.equal(stripConfigComment('IdentityFile ~/.ssh/id\\#rsa'), 'IdentityFile ~/.ssh/id#rsa')

  assert.deepEqual(parseConfigDirective('Host alpha beta'), { key: 'host', value: 'alpha beta', words: ['alpha', 'beta'] })
  assert.deepEqual(parseConfigDirective('Port=2222'), { key: 'port', value: '2222', words: ['2222'] })
  assert.equal(parseConfigDirective('User = deploy').key, 'user')
  assert.deepEqual(parseConfigDirective('HostName "quoted.example"').words, ['quoted.example'])
  assert.equal(parseConfigDirective('   # only a comment'), null)
  assert.equal(parseConfigDirective(''), null)
  assert.deepEqual(parseConfigDirective('=oops'), { malformed: true, text: '=oops' })

  assert.deepEqual(splitConfigWords('a "b c" d'), ['a', 'b c', 'd'])
  assert.equal(isLiteralHostPattern('literal-host'), true)
  assert.equal(isLiteralHostPattern('*.example'), false)
  assert.equal(isLiteralHostPattern('host?'), false)
  assert.equal(isLiteralHostPattern('!negated'), false)
  assert.equal(matchConfigGlob('*.conf', 'a.conf'), true)
  assert.equal(matchConfigGlob('*.conf', 'a.conf.bak'), false)
  assert.equal(matchConfigGlob('host-?.conf', 'host-1.conf'), true)
})

test('block parsing: multi-alias Host, wildcards, Match, ProxyJump/ProxyCommand', () => {
  const text = `# leading comment
Host alpha beta
  HostName 10.0.0.10    # trailing comment
  Port=2222
  User deploy
  IdentityFile ~/.ssh/id_alpha
  IdentityFile ~/.ssh/id_ignored
Host *.wild !negated only-?-host
  HostName wild.example
Host plain
  ProxyJump none
Host jumpy
  ProxyJump bastion.example
Host proxied
  ProxyCommand ssh -W %h:%p bastion
Host both
  ProxyJump bastion.example
  ProxyCommand ssh -W %h:%p bastion
Match user root
  User root
Host after-match
  HostName after.example
Include extra.d/*.conf
`
  const parsed = parseConfigText(text, '/fixture/.ssh/config')
  assert.deepEqual(parsed.aliases.map((row) => row.alias), ['alpha', 'beta', 'plain', 'jumpy', 'proxied', 'both', 'after-match'])

  const alpha = parsed.aliases.find((row) => row.alias === 'alpha')
  const beta = parsed.aliases.find((row) => row.alias === 'beta')
  assert.equal(alpha.host, '10.0.0.10')
  assert.equal(alpha.port, 2222)
  assert.equal(alpha.user, 'deploy')
  assert.deepEqual(alpha.identityFiles, ['~/.ssh/id_alpha', '~/.ssh/id_ignored'])
  assert.equal(alpha.sourceLine, 2)
  assert.equal(alpha.sourceFile, '/fixture/.ssh/config')
  assert.equal(alpha.supported, true)
  assert.equal(beta.host, '10.0.0.10', 'one Host line creates one row per literal pattern')
  assert.equal(parsed.aliases.some((row) => row.alias.includes('*') || row.alias.startsWith('!')), false)

  const plain = parsed.aliases.find((row) => row.alias === 'plain')
  assert.equal(plain.supported, true, 'ProxyJump none is a direct connection')
  const jumpy = parsed.aliases.find((row) => row.alias === 'jumpy')
  assert.equal(jumpy.supported, true, 'ProxyJump imports: each hop becomes a device and the line points at the last one')
  assert.equal(jumpy.reason, '')
  assert.equal(jumpy.proxyJump, 'bastion.example')
  const proxied = parsed.aliases.find((row) => row.alias === 'proxied')
  assert.match(proxied.reason, /ProxyCommand/u)
  const both = parsed.aliases.find((row) => row.alias === 'both')
  assert.equal(both.unsupportedKind, 'proxy-command')
  assert.match(both.reason, /ProxyCommand/u)
  // Match options are ignored; a Host line after the block starts a new block.
  assert.equal(parsed.aliases.find((row) => row.alias === 'after-match').user, '')

  assert.equal(parsed.includes.length, 1)
  assert.deepEqual(parsed.includes[0].words, ['extra.d/*.conf'])
  assert.equal(parsed.includes[0].sourceLine, text.split('\n').indexOf('Include extra.d/*.conf') + 1)
  assert.deepEqual(parsed.errors, [])
})

test('block parsing: invalid Port and unparseable lines are recorded, not fatal', () => {
  const parsed = parseConfigText('Host ok\n  Port not-a-number\n  HostName first.example\n  HostName second.example\n=broken\nHost later\n', '/fixture/config')
  assert.deepEqual(parsed.aliases.map((row) => row.alias), ['ok', 'later'])
  assert.equal(parsed.aliases[0].port, 22)
  assert.equal(parsed.aliases[0].host, 'first.example', 'OpenSSH keeps the first value of a scalar option')
  assert.equal(parsed.errors.length, 2)
  assert.equal(parsed.errors[0].line, 2)
  assert.match(parsed.errors[0].message, /Port/)
  assert.equal(parsed.errors[1].line, 5)
  assert.match(parsed.errors[1].message, /无法解析/)
})

// ---------------------------------------------------------------------------
// parseSshConfig: files, IdentityFile existence, Include recursion
// ---------------------------------------------------------------------------

test('parseSshConfig: IdentityFile picks the first existing file, else stays empty', async (t) => {
  const { home, result } = await parseHome(t, {
    '.ssh/config': `Host with-key
  HostName key.example
  IdentityFile id_missing
  IdentityFile id_present
  IdentityFile ~/.ssh/id_also-missing
Host no-key
  HostName plain.example
  IdentityFile id_missing
`,
    '.ssh/id_present': 'KEY'
  })
  assert.deepEqual(result.aliases.map((row) => row.alias), ['with-key', 'no-key'])
  assert.equal(result.aliases[0].identityFile, join(home, 'id_present'))
  assert.equal(result.aliases[1].identityFile, '')
  assert.equal(normalizeKeyPath(join(home, 'id_present')), normalizeKeyPath(join(home, 'id_present')))
})

test('parseSshConfig: Include globs, relative paths, cycles, missing files and duplicate aliases', async (t) => {
  const { result } = await parseHome(t, {
    '.ssh/config': ['Include conf.d/*.conf', 'Include missing.conf', 'Include loop.conf', 'Host main-alias', '  HostName main.example', ''].join('\n'),
    '.ssh/conf.d/a.conf': 'Host from-a\n  HostName a.example\n  Port 2200\n',
    '.ssh/conf.d/b.conf': 'Host from-b\n  User bob\n',
    '.ssh/conf.d/note.txt': 'not a config',
    '.ssh/conf.d/dup.conf': 'Host from-a\n  HostName duplicated.example\n',
    '.ssh/loop.conf': ['Include config', 'Host loop-only', '  HostName loop.example', ''].join('\n')
  })
  assert.deepEqual(result.aliases.map((row) => row.alias), ['from-a', 'from-b', 'loop-only', 'main-alias'])
  assert.equal(result.aliases[0].host, 'a.example')
  assert.equal(result.aliases[0].port, 2200)
  assert.equal(result.aliases[1].host, 'from-b', 'HostName defaults to the alias')
  assert.equal(result.aliases.filter((row) => row.alias === 'from-a').length, 1, 'first definition wins')
  assert.equal(result.files.length, 5, 'main + a.conf + b.conf + dup.conf + loop.conf; note.txt is not matched')
  assert.equal(result.files.some((file) => file.endsWith('note.txt')), false)
  assert.equal(result.errors.length, 1, 'the missing explicit Include is the only error')
  assert.match(result.errors[0].file, /missing\.conf$/u)
  assert.match(result.errors[0].message, /Include 文件不存在/u)
})

test('parseSshConfig: Include depth (5) and file count (32) limits are enforced', async (t) => {
  const files = { '.ssh/config': 'Include d1.conf\n' }
  for (let index = 1; index <= 6; index += 1) {
    files[`.ssh/d${index}.conf`] = `Host depth-${index}\n${index < 6 ? `Include d${index + 1}.conf\n` : ''}`
  }
  const { result } = await parseHome(t, files)
  assert.deepEqual(result.aliases.map((row) => row.alias), ['depth-1', 'depth-2', 'depth-3', 'depth-4', 'depth-5'])
  assert.ok(result.errors.some((row) => /嵌套超过 5 层/u.test(row.message)))
  assert.equal(result.files.length, 6, 'main + d1..d5')

  const many = { '.ssh/config': 'Include many/*.conf\n' }
  for (let index = 1; index <= 4; index += 1) many[`.ssh/many/${index}.conf`] = `Host many-${index}\n`
  const { result: capped } = await parseHome(t, many, { maxFiles: 2 })
  assert.equal(capped.files.length, 2, 'main + the first include')
  assert.deepEqual(capped.aliases.map((row) => row.alias), ['many-1'])
  assert.ok(capped.errors.some((row) => /上限/u.test(row.message)))
})

test('parseSshConfig: includes escaping ~/.ssh are ignored with an error', async (t) => {
  const { root, result } = await parseHome(t, {
    '.ssh/config': ['Include ../outside.conf', 'Host inside', '  HostName inside.example', ''].join('\n'),
    'outside.conf': 'Host outside\n  HostName outside.example\n'
  })
  assert.deepEqual(result.aliases.map((row) => row.alias), ['inside'])
  assert.equal(result.files.length, 1)
  assert.ok(result.errors.some((row) => /越出/u.test(row.message)))
  assert.equal(join(root, 'outside.conf').length > 0, true)
})

test('parseSshConfig: a >1 MB config is truncated with an error, and a missing main config is silent', async (t) => {
  const huge = ['# ', 'x'.repeat(1024 * 1024 + 10), '\nHost after\n  HostName after.example\n'].join('')
  const { result } = await parseHome(t, { '.ssh/config': huge })
  assert.deepEqual(result.aliases, [], 'the Host line lives past the byte cap')
  assert.equal(result.files.length, 1)
  assert.ok(result.errors.some((row) => /1 MB/u.test(row.message)))

  const { result: missing } = await parseHome(t, {})
  assert.deepEqual(missing, { aliases: [], files: [], errors: [] })
})

test('parseSshConfig: an unreadable main config is fatal for the routes (400 config-parse-failed)', async (t) => {
  // A directory named `config` stands in for any config the process cannot read:
  // stat succeeds, but it is not a regular file (spec C.2: fatal read -> 400).
  const root = await fixture(t, {})
  const home = join(root, '.ssh')
  await mkdir(join(home, 'config'), { recursive: true })
  await assert.rejects(
    parseSshConfig({ configPath: join(home, 'config'), home }),
    (error) => error.code === 'config-parse-failed'
  )

  const harness = routeHarness()
  registerHostExtraRoutes({
    route: harness.route,
    ctx: {}, store: fakeStore(), pool: {}, manager: {}, jobs: {}, bridge: {}, log: () => {},
    homeDir: root
  })
  const read = await call(harness.routes, '/ssh-remote/ssh-config', getRequest())
  assert.equal(read.status, 400)
  assert.equal(read.body.ok, false)
  assert.equal(read.body.code, 'config-parse-failed')
  assert.equal(typeof read.body.hint, 'string')

  const applyHarness = routeHarness()
  registerSshConfigRoutes({ route: applyHarness.route, store: fakeStore(), homeDir: root })
  const applied = await call(applyHarness.routes, '/ssh-remote/ssh-config/apply', postRequest({ mode: 'add', aliases: ['any'] }))
  assert.equal(applied.status, 400)
  assert.equal(applied.body.ok, false)
  assert.equal(applied.body.code, 'config-parse-failed')
})

// ---------------------------------------------------------------------------
// Status annotation against the saved device list
// ---------------------------------------------------------------------------

function statusFixture(t) {
  return parseHome(t, {
    '.ssh/config': `Host alpha
  HostName alpha.example
  User deploy
  IdentityFile id_alpha
Host beta
  HostName beta.example
  Port 2200
  User bob
  IdentityFile id_beta
Host gamma
  HostName dup.example
  User dupuser
Host jumpy
  HostName jump.example
  ProxyJump bastion.example
Host proxied
  HostName proxied.example
  ProxyCommand ssh -W %h:%p bastion
Host delta
  HostName delta.example
`,
    '.ssh/id_alpha': 'A',
    '.ssh/id_beta': 'B'
  })
}

test('computeAliasStatus: imported / address-changed / duplicate / unsupported / importable', async (t) => {
  const { home, result } = await statusFixture(t)
  const key = (name) => join(home, name)
  const existing = [
    savedHost({
      id: 'h1', name: '已导入', source: 'ssh-config', sourceAlias: 'alpha',
      host: 'alpha.example', port: 22, username: 'deploy',
      auth: { kind: 'key', privateKeyPath: key('id_alpha') },
      routes: [line({ id: 'r1', source: 'ssh-config', sourceAlias: 'alpha', host: 'alpha.example', port: 22, username: 'deploy' })]
    }),
    savedHost({
      id: 'h2', name: '地址变了', source: 'ssh-config', sourceAlias: 'beta',
      host: 'old.example', port: 22, username: 'bob',
      auth: { kind: 'key', privateKeyPath: '/old/id_beta' },
      routes: [line({ id: 'r1', source: 'ssh-config', sourceAlias: 'beta', host: 'old.example', port: 22, username: 'bob' })]
    }),
    savedHost({
      id: 'h3', name: '手工设备', host: 'device.local', port: 22, username: 'root',
      routes: [line({ id: 'r1', host: 'dup.example', port: 22, username: 'dupuser' })]
    })
  ]
  const byAlias = Object.fromEntries(result.aliases.map((row) => [row.alias, row]))
  // Status needs the saved devices, so parse again against the same fixture.
  const annotated = await parseSshConfig({
    configPath: join(home, 'config'),
    home,
    existing,
    osUser: 'tester'
  })
  void byAlias
  const status = Object.fromEntries(annotated.aliases.map((row) => [row.alias, row]))
  assert.equal(status.alpha.status, IMPORTED)
  assert.equal(status.beta.status, ADDRESS_CHANGED)
  assert.match(status.beta.reason, /同步/u)
  assert.equal(status.gamma.status, DUPLICATE, 'a route on another device has the same address+user')
  assert.match(status.gamma.reason, /可能重复/u)
  assert.equal(status.jumpy.status, IMPORTABLE, 'ProxyJump is importable now; ProxyCommand is the unsupported one')
  assert.equal(status.jumpy.reason, '')
  assert.equal(status.delta.status, IMPORTABLE)

  // Recompute against a changed address: same sourceAlias, different host.
  assert.equal(computeAliasStatus({ ...status.alpha, host: 'other.example' }, { existing }).status, ADDRESS_CHANGED)
  // No User line means the local account name is used for comparisons.
  assert.equal(computeAliasStatus({ ...status.delta, user: '' }, { existing, osUser: 'tester' }).status, IMPORTABLE)
})

// ---------------------------------------------------------------------------
// GET /ssh-remote/ssh-config (hosts-extra delegates, old fields preserved)
// ---------------------------------------------------------------------------

test('GET ssh-config: hosts-extra delegates to the deep parser and keeps legacy fields', async (t) => {
  const { home, result } = await statusFixture(t)
  const store = fakeStore([
    savedHost({
      id: 'h1', name: '已导入', source: 'ssh-config', sourceAlias: 'alpha',
      host: 'alpha.example', port: 22, username: 'deploy',
      auth: { kind: 'key', privateKeyPath: join(home, 'id_alpha') },
      routes: [line({ id: 'r1', source: 'ssh-config', sourceAlias: 'alpha', host: 'alpha.example', port: 22, username: 'deploy' })]
    })
  ])
  const harness = routeHarness()
  registerHostExtraRoutes({
    route: harness.route,
    ctx: {}, store, pool: {}, manager: {}, jobs: {}, bridge: {}, log: () => {},
    homeDir: dirname(home)
  })
  const out = await call(harness.routes, '/ssh-remote/ssh-config', getRequest())
  assert.equal(out.status, 200)
  assert.equal(out.body.ok, true)
  assert.equal(out.body.files.length, 1)
  assert.ok(out.body.files[0].startsWith('~/.ssh/') && /\/config$/u.test(out.body.files[0]))
  // 0.6.0 (W7-3): the success body is a UI payload, so no row carries this
  // machine's absolute spelling -- neither the parse home nor the real OS home.
  const bodyText = JSON.stringify(out.body)
  assert.equal(bodyText.includes(dirname(home)), false, bodyText)
  assert.equal(bodyText.includes(homedir()), false, bodyText)
  assert.equal(/[A-Za-z]:[\\/]/u.test(bodyText), false, bodyText)
  assert.deepEqual(out.body.errors, [])
  const byAlias = Object.fromEntries(out.body.aliases.map((row) => [row.alias, row]))
  assert.equal(byAlias.alpha.status, IMPORTED)
  assert.equal(byAlias.alpha.user, 'deploy')
  // W7-3: the key under home is shown `~`-relative -- the transport expands
  // `~/` again (`lib/ssh/helpers.js` expandLocalPath), so nothing breaks.
  assert.equal(byAlias.alpha.identityFile, '~/.ssh/id_alpha')
  assert.equal(byAlias.alpha.supported, true)
  assert.equal(byAlias.alpha.sourceLine, 1)
  assert.ok(byAlias.alpha.sourceFile.startsWith('~/.ssh/') && /\/config$/u.test(byAlias.alpha.sourceFile))
  // 0.4.x floating import menu reads these two legacy names.
  assert.equal(byAlias.alpha.username, 'deploy')
  assert.equal(byAlias.alpha.privateKeyPath, '~/.ssh/id_alpha')
  assert.equal(typeof byAlias.alpha.reason, 'string')

  const wrongMethod = await call(harness.routes, '/ssh-remote/ssh-config', getRequest('POST'))
  assert.equal(wrongMethod.status, 405)

  // Direct report helper is the same data without HTTP.
  const report = await buildSshConfigReport({ store, homeDir: dirname(home), osUser: 'tester' })
  assert.deepEqual(report.aliases.map((row) => row.alias), result.aliases.map((row) => row.alias))
})

test('registerSshConfigRoutes registers POST only unless includeRead is set', () => {
  const harness = routeHarness()
  registerSshConfigRoutes({ route: harness.route, store: fakeStore(), osUser: 'tester' })
  assert.equal(harness.routes.has('/ssh-remote/ssh-config'), false)
  assert.equal(harness.routes.has('/ssh-remote/ssh-config/apply'), true)

  const withRead = routeHarness()
  registerSshConfigRoutes({ route: withRead.route, store: fakeStore(), osUser: 'tester', includeRead: true })
  assert.equal(withRead.routes.has('/ssh-remote/ssh-config'), true)
})

// ---------------------------------------------------------------------------
// POST /ssh-remote/ssh-config/apply
// ---------------------------------------------------------------------------

async function applyEnv(t, { hosts = [], osUser = 'tester', storeHook, config } = {}) {
  // `config` replaces the shared fixture when a case needs its own Host blocks.
  const root = config === undefined ? null : await fixture(t, { '.ssh/config': config })
  const { root: fixtureRoot, home } = root === null
    ? await statusFixture(t)
    : { root, home: join(root, '.ssh') }
  const dir = root === null ? fixtureRoot : root
  // `hosts` may be a builder so a saved device can point at this fixture's
  // IdentityFile paths (status comparison is path-sensitive).
  const store = fakeStore(typeof hosts === 'function' ? hosts(home) : hosts)
  if (storeHook) await storeHook(store)
  const harness = routeHarness()
  registerSshConfigRoutes({ route: harness.route, store, homeDir: dir, osUser })
  return { root: dir, home, store, harness, apply: (body) => call(harness.routes, '/ssh-remote/ssh-config/apply', postRequest(body)) }
}

function appliedHost(store, alias) {
  return store.hosts.find((row) => row.source === 'ssh-config' && row.sourceAlias === alias)
}

test('apply add: creates devices with spec fields, no passwords, then skips idempotently', async (t) => {
  const env = await applyEnv(t)
  const out = await env.apply({ mode: 'add', aliases: ['alpha', 'gamma', 'delta'] })
  assert.equal(out.status, 200)
  assert.equal(out.body.ok, true)
  assert.deepEqual(out.body.added.map((row) => row.alias), ['alpha', 'gamma', 'delta'])
  assert.equal(out.body.added.every((row) => typeof row.id === 'string' && row.id.length > 0), true)
  assert.deepEqual(out.body.skipped, [])
  assert.deepEqual(out.body.errors, [])
  assert.equal(env.store.hosts.length, 3)

  const alpha = appliedHost(env.store, 'alpha')
  assert.equal(alpha.name, 'alpha')
  assert.equal(alpha.host, 'alpha.example')
  assert.equal(alpha.port, 22)
  assert.equal(alpha.username, 'deploy')
  assert.equal(alpha.auth.kind, 'key')
  assert.equal(alpha.auth.privateKeyPath, join(env.home, 'id_alpha'))
  assert.equal(alpha.auth.password, '', 'nothing secret is copied from the config')
  assert.equal(alpha.hostKeyMode, 'accept-new')
  assert.equal(alpha.defaultPath, '~')
  assert.equal(alpha.source, 'ssh-config')
  assert.equal(alpha.sourceAlias, 'alpha')
  assert.equal(alpha.routes.length, 1)
  assert.equal(alpha.activeRouteId, alpha.routes[0].id)
  assert.equal(alpha.routes[0].source, 'ssh-config')
  assert.equal(alpha.routes[0].sourceAlias, 'alpha')
  assert.equal(alpha.routes[0].host, 'alpha.example')

  const gamma = appliedHost(env.store, 'gamma')
  assert.equal(gamma.auth.kind, 'password')
  assert.equal(gamma.username, 'dupuser')
  const delta = appliedHost(env.store, 'delta')
  assert.equal(delta.username, 'tester', 'a missing User uses the local user name')
  assert.equal(delta.auth.kind, 'password')

  const again = await env.apply({ mode: 'add', aliases: ['alpha', 'gamma', 'delta'] })
  assert.deepEqual(again.body.added, [])
  assert.deepEqual(again.body.skipped.map((row) => row.alias), ['alpha', 'gamma', 'delta'])
  assert.equal(again.body.skipped.every((row) => row.reason === 'imported'), true)
  assert.equal(env.store.hosts.length, 3, 'a second apply never creates a second device')
})

test('apply add: address-changed and ProxyCommand aliases are skipped, not imported', async (t) => {
  const env = await applyEnv(t, {
    hosts: (home) => [
      savedHost({
        id: 'hb', name: '旧地址', source: 'ssh-config', sourceAlias: 'beta',
        host: 'old.example', port: 22, username: 'bob',
        auth: { kind: 'key', privateKeyPath: join(home, 'id_beta') },
        routes: [line({ id: 'r1', source: 'ssh-config', sourceAlias: 'beta', host: 'old.example', port: 22, username: 'bob' })]
      })
    ]
  })
  const out = await env.apply({ mode: 'add', aliases: ['beta', 'proxied'] })
  assert.deepEqual(out.body.added, [])
  assert.deepEqual(out.body.updated, [])
  assert.deepEqual(out.body.skipped, [
    { alias: 'beta', reason: ADDRESS_CHANGED },
    { alias: 'proxied', reason: UNSUPPORTED }
  ])
  assert.equal(env.store.host('hb').host, 'old.example', 'add mode never touches an existing address')
})

test('parseProxyJump: none/empty, alias names, user@host:port, IPv6 and hop order', () => {
  assert.deepEqual(parseProxyJump(''), [])
  assert.deepEqual(parseProxyJump('none'), [])
  assert.deepEqual(parseProxyJump(' NONE '), [])
  assert.deepEqual(parseProxyJump('bastion'), [{ user: '', host: 'bastion', port: 0 }])
  assert.deepEqual(parseProxyJump('root@10.0.0.5:2222'), [{ user: 'root', host: '10.0.0.5', port: 2222 }])
  assert.deepEqual(parseProxyJump('a,b@h:22'), [
    { user: '', host: 'a', port: 0 },
    { user: 'b', host: 'h', port: 22 }
  ])
  assert.deepEqual(parseProxyJump('[::1]:2200'), [{ user: '', host: '::1', port: 2200 }])
  assert.deepEqual(parseProxyJump('a, ,b'), [
    { user: '', host: 'a', port: 0 },
    { user: '', host: 'b', port: 0 }
  ])
})

test('apply add: a ProxyJump alias imports its hop as a device and points the line at it', async (t) => {
  const env = await applyEnv(t, {
    config: `Host bastion
  HostName 10.0.0.5
  User jump
  IdentityFile id_jump
Host target
  HostName 10.0.0.9
  ProxyJump bastion
`
  })
  const out = await env.apply({ mode: 'add', aliases: ['target'] })
  assert.deepEqual(out.body.added.map((row) => row.alias), ['target'])
  assert.equal(env.store.hosts.length, 2, 'the hop becomes a device of its own')
  const bastion = appliedHost(env.store, 'bastion')
  const target = appliedHost(env.store, 'target')
  assert.equal(bastion.host, '10.0.0.5')
  assert.equal(bastion.username, 'jump')
  assert.equal(bastion.auth.kind, 'password', 'the IdentityFile does not exist here, so the user fills the password in')
  assert.equal(target.host, '10.0.0.9')
  assert.deepEqual(target.routes[0].via, { deviceId: bastion.id })
  assert.equal(bastion.routes[0].via, undefined, 'the first hop dials directly')
})

test('apply add: a multi-hop ProxyJump chain links the hops in connect order', async (t) => {
  const env = await applyEnv(t, {
    config: `Host j1
  HostName 10.0.0.1
Host j2
  HostName 10.0.0.2
Host target
  HostName 10.0.0.3
  ProxyJump j1,j2
`
  })
  const out = await env.apply({ mode: 'add', aliases: ['target'] })
  assert.deepEqual(out.body.added.map((row) => row.alias), ['target'])
  const j1 = appliedHost(env.store, 'j1')
  const j2 = appliedHost(env.store, 'j2')
  const target = appliedHost(env.store, 'target')
  assert.deepEqual(j2.routes[0].via, { deviceId: j1.id })
  assert.deepEqual(target.routes[0].via, { deviceId: j2.id })
  assert.equal(j1.routes[0].via, undefined)
})

test('apply add: a chain past the transport depth cap is skipped with a readable reason', async (t) => {
  const env = await applyEnv(t, {
    config: `Host target
  HostName 10.0.0.9
  ProxyJump a,b,c,d
`
  })
  const out = await env.apply({ mode: 'add', aliases: ['target'] })
  assert.deepEqual(out.body.added, [])
  assert.equal(out.body.skipped.length, 1)
  assert.match(out.body.skipped[0].reason, /超过 3 跳/u)
  assert.equal(env.store.hosts.length, 0, 'nothing half-created')
})

test('apply add: a ProxyCommand hop blocks the import instead of building a dead device', async (t) => {
  const env = await applyEnv(t, {
    config: `Host pc
  HostName 10.0.0.4
  ProxyCommand ssh -W %h:%p bastion
Host target
  HostName 10.0.0.6
  ProxyJump pc
`
  })
  const out = await env.apply({ mode: 'add', aliases: ['target'] })
  assert.deepEqual(out.body.added, [])
  assert.equal(out.body.skipped.length, 1)
  assert.match(out.body.skipped[0].reason, /不支持/u)
  assert.equal(appliedHost(env.store, 'target'), undefined)
})

test('apply sync: updates only address/user/key, keeps name/password/other lines', async (t) => {
  const device = savedHost({
    id: 'hb',
    name: '生产机',
    source: 'ssh-config',
    sourceAlias: 'beta',
    host: 'old.example',
    port: 22,
    username: 'alice',
    auth: { kind: 'key', privateKeyPath: '/old/id_beta', passphrase: 'pp' },
    routes: [
      line({ id: 'r1', name: '默认', source: 'ssh-config', sourceAlias: 'beta', host: 'old.example', port: 22, username: 'alice' }),
      line({ id: 'r2', name: '备用线路', source: 'manual', sourceAlias: '', host: 'backup.example', port: 22, username: 'alice' })
    ],
    activeRouteId: 'r1'
  })
  const env = await applyEnv(t, { hosts: [device] })
  const out = await env.apply({ mode: 'sync', aliases: ['beta'] })
  assert.deepEqual(out.body.added, [])
  assert.deepEqual(out.body.updated.map((row) => row.alias), ['beta'])
  assert.equal(out.body.updated[0].id, 'hb')
  assert.deepEqual(out.body.skipped, [])

  const saved = env.store.host('hb')
  assert.equal(saved.name, '生产机', 'a sync never renames the device')
  assert.equal(saved.host, 'beta.example')
  assert.equal(saved.port, 2200)
  assert.equal(saved.username, 'bob')
  assert.equal(saved.auth.kind, 'key')
  assert.equal(saved.auth.privateKeyPath, join(env.home, 'id_beta'))
  assert.equal(saved.auth.passphrase, 'pp', 'passphrase is never touched')
  assert.equal(saved.defaultPath, '~')
  // The line that belongs to the alias follows the device; the user's fallback
  // line is a deliberate setup and stays untouched.
  assert.equal(saved.routes[0].host, 'beta.example')
  assert.equal(saved.routes[0].port, 2200)
  assert.equal(saved.routes[0].username, 'bob')
  assert.equal(saved.routes[1].host, 'backup.example')
  assert.equal(saved.routes[1].username, 'alice')
  assert.equal(saved.activeRouteId, 'r1')

  const again = await env.apply({ mode: 'sync', aliases: ['beta'] })
  assert.deepEqual(again.body.updated, [])
  assert.deepEqual(again.body.skipped, [{ alias: 'beta', reason: 'imported' }])
})

test('apply sync: no aliases processes every actionable row (importable/address-changed/duplicate)', async (t) => {
  const env = await applyEnv(t, {
    hosts: (home) => [
      savedHost({
        id: 'h1', name: '已导入', source: 'ssh-config', sourceAlias: 'alpha',
        host: 'alpha.example', port: 22, username: 'deploy',
        auth: { kind: 'key', privateKeyPath: join(home, 'id_alpha') },
        routes: [line({ id: 'r1', source: 'ssh-config', sourceAlias: 'alpha', host: 'alpha.example', port: 22, username: 'deploy' })]
      }),
      savedHost({
        id: 'h2', name: '地址变了', source: 'ssh-config', sourceAlias: 'beta',
        host: 'old.example', port: 22, username: 'bob',
        auth: { kind: 'key', privateKeyPath: '/old/id_beta' },
        routes: [line({ id: 'r1', source: 'ssh-config', sourceAlias: 'beta', host: 'old.example', port: 22, username: 'bob' })]
      }),
      savedHost({
        id: 'h3', name: '手工设备', host: 'device.local', port: 22, username: 'root',
        routes: [line({ id: 'r1', host: 'dup.example', port: 22, username: 'dupuser' })]
      })
    ]
  })
  const out = await env.apply({ mode: 'sync' })
  assert.equal(out.status, 200)
  assert.deepEqual(out.body.added.map((row) => row.alias).sort(), ['delta', 'gamma', 'jumpy'])
  assert.deepEqual(out.body.updated.map((row) => row.alias), ['beta'])
  // Without an explicit alias list only actionable rows are attempted, so the
  // already-imported and ProxyCommand rows are not reported as skipped.
  assert.deepEqual(out.body.skipped, [])
  assert.deepEqual(out.body.errors, [])
})

test('apply: per-alias failures stay in errors; bad requests are 400', async (t) => {
  const env = await applyEnv(t)
  const out = await env.apply({ mode: 'add', aliases: ['does-not-exist'] })
  assert.equal(out.status, 200)
  assert.equal(out.body.ok, true)
  assert.equal(out.body.errors.length, 1)
  assert.equal(out.body.errors[0].alias, 'does-not-exist')
  assert.match(out.body.errors[0].reason, /找不到/u)

  const badMode = await env.apply({ mode: 'merge', aliases: ['alpha'] })
  assert.equal(badMode.status, 400)
  assert.equal(badMode.body.ok, false)
  assert.equal(badMode.body.code, 'config-parse-failed')

  const wrongMethod = await call(env.harness.routes, '/ssh-remote/ssh-config/apply', getRequest())
  assert.equal(wrongMethod.status, 405)

  assert.deepEqual(normalizeApplyRequest({ mode: 'sync' }), { mode: 'sync', aliases: [] })
  assert.deepEqual(normalizeApplyRequest({ aliases: ['a', 'a', { alias: 'b' }] }), { mode: 'add', aliases: ['a', 'b'] })
  assert.throws(() => normalizeApplyRequest({ mode: 'nope' }), (error) => error.code === 'config-parse-failed')
})

test('apply: a store write failure answers 400 config-write-failed and rolls the device back', async (t) => {
  const env = await applyEnv(t, {
    storeHook: (store) => {
      store.saveError = new Error('disk full')
    }
  })
  const out = await env.apply({ mode: 'add', aliases: ['alpha'] })
  assert.equal(out.status, 400)
  assert.equal(out.body.ok, false)
  assert.equal(out.body.code, 'config-write-failed')
  assert.match(out.body.error, /disk full/u)
  assert.equal(env.store.hosts.length, 0, 'the half-created record is removed again')
})

// ---------------------------------------------------------------------------
// Known hosts
// ---------------------------------------------------------------------------

function fakePool({ knownHosts = {}, forgetError = null } = {}) {
  const forgotten = []
  const closed = []
  const pool = {
    knownHosts,
    forgotten,
    closed,
    async forgetHostKey(host) {
      forgotten.push(host)
      if (forgetError) throw forgetError
      const key = `${host.host}:${host.port || 22}`
      if (!knownHosts[key]) return false
      delete knownHosts[key]
      return true
    },
    closeHost(hostId) {
      closed.push(hostId)
    }
  }
  return pool
}

test('known-hosts: GET returns spec entries sorted by lastSeen and associates devices by line address', async () => {
  const knownHosts = {
    'a.example:2222': { algo: 'ssh-ed25519', fingerprint: 'SHA256:abc', firstSeen: '2026-01-01T00:00:00.000Z', lastSeen: '2026-01-02T00:00:00.000Z' },
    'b.example:22': { algo: 'rsa-sha2-512', fingerprint: 'SHA256:def', firstSeen: '2025-12-01T00:00:00.000Z' }
  }
  const store = fakeStore([
    savedHost({
      id: 'h1',
      name: '构建机',
      host: 'device.local',
      port: 22,
      routes: [line({ id: 'r1', host: 'a.example', port: 2222, username: 'deploy' })]
    })
  ])
  const harness = routeHarness()
  registerKnownHostsRoutes({ route: harness.route, store, pool: fakePool({ knownHosts }), log: () => {} })
  const out = await call(harness.routes, '/ssh-remote/known-hosts', getRequest())
  assert.equal(out.status, 200)
  assert.equal(out.body.ok, true)
  assert.equal(out.body.entries.length, 2)

  const first = out.body.entries[0]
  assert.deepEqual(first, {
    hostKey: 'a.example:2222',
    address: 'a.example:2222',
    host: 'a.example',
    port: 2222,
    algorithm: 'ssh-ed25519',
    fingerprint: 'SHA256:abc',
    firstSeen: '2026-01-01T00:00:00.000Z',
    lastSeen: '2026-01-02T00:00:00.000Z',
    hosts: [{ id: 'h1', name: '构建机' }]
  })
  // The legacy-spelled second entry is projected too (algo/algorithm alias).
  assert.equal(out.body.entries[1].hostKey, 'b.example:22')
  assert.equal(out.body.entries[1].algorithm, 'rsa-sha2-512')
  assert.deepEqual(out.body.entries[1].hosts, [])

  const report = await buildKnownHostsReport({ store, pool: fakePool({ knownHosts: {} }) })
  assert.deepEqual(report.entries, [])
  const seeded = await buildKnownHostsReport({ store: fakeStore(), pool: fakePool({ knownHosts: { 'c.example:22': { fingerprint: 'SHA256:c', lastSeen: ISO } } }) })
  assert.equal(seeded.entries[0].lastSeen, ISO)
})

test('known-hosts: forget answers affected devices and 404 for unknown keys', async () => {
  const knownHosts = {
    'a.example:2222': { fingerprint: 'SHA256:abc', firstSeen: ISO },
    'b.example:22': { fingerprint: 'SHA256:def', firstSeen: ISO }
  }
  const store = fakeStore([
    savedHost({ id: 'h1', name: '构建机', host: 'a.example', port: 2222 }),
    savedHost({
      id: 'h2',
      name: '另一条线路',
      host: 'device.local',
      routes: [
        line({ id: 'r1', host: 'a.example', port: 2222 }),
        line({ id: 'r2', host: 'b.example', port: 22 })
      ]
    })
  ])
  const pool = fakePool({ knownHosts })
  const harness = routeHarness()
  registerKnownHostsRoutes({ route: harness.route, store, pool, log: () => {} })

  const out = await call(harness.routes, '/ssh-remote/known-hosts/forget', postRequest({ hostKey: 'a.example:2222' }))
  assert.equal(out.status, 200)
  assert.deepEqual(out.body, { ok: true, forgotten: true, affectedHosts: ['h1', 'h2'] })
  // Spec C.4: forget the key, then close every matched device's connection so
  // the next connect re-confirms the fingerprint.
  assert.deepEqual(pool.forgotten, [{ host: 'a.example', port: 2222 }])
  assert.deepEqual(pool.closed, ['h1', 'h2'])
  assert.equal(knownHosts['a.example:2222'], undefined)

  // Behind a TargetPool facade the same call uses pool.ssh for both steps.
  const facade = routeHarness()
  const ssh = fakePool({ knownHosts })
  registerKnownHostsRoutes({ route: facade.route, store, pool: { ssh }, log: () => {} })
  const viaFacade = await call(facade.routes, '/ssh-remote/known-hosts/forget', postRequest({ hostKey: 'b.example:22' }))
  assert.equal(viaFacade.status, 200)
  assert.deepEqual(viaFacade.body.affectedHosts, ['h2'])
  assert.deepEqual(ssh.forgotten, [{ host: 'b.example', port: 22 }])
  assert.deepEqual(ssh.closed, ['h2'])

  const missing = await call(harness.routes, '/ssh-remote/known-hosts/forget', postRequest({ hostKey: 'nope.example:22' }))
  assert.equal(missing.status, 404)
  assert.equal(missing.body.ok, false)
  assert.equal(missing.body.code, 'known-host-not-found')

  const bad = await call(harness.routes, '/ssh-remote/known-hosts/forget', postRequest({}))
  assert.equal(bad.status, 400)
  const wrongMethod = await call(harness.routes, '/ssh-remote/known-hosts/forget', getRequest())
  assert.equal(wrongMethod.status, 405)

  assert.deepEqual(parseKnownHostKey('a.example:2222'), { host: 'a.example', port: 2222 })
  assert.deepEqual(parseKnownHostKey('::1:22'), { host: '::1', port: 22 })
  assert.deepEqual(parseKnownHostKey('bare.example'), { host: 'bare.example', port: 22 })
  assert.equal(parseKnownHostKey(''), null)
})