// 0.6.0 deep-optimization W2 (opt-files-client): the second files/quick-connect
// pass. Behaviour asserts are evaluated from the real part source (never a
// re-implementation); shape assertions pin the contracts around them:
//
//   * C9      the palette makes no /forwards request on open; the first non-empty
//             query starts one GET per host, and the module-level 30 s cache (host
//             set key) answers reopens/re-queries. The inventory memo depends on
//             host/workspace content signatures, not on the 5 s snapshot object.
//   * PERF-06 /remote/list rows keep only the relative name (`relPath`, or a
//             basename fallback for old Hosts); the absolute path is rebuilt from
//             the parent directory for the rows that render.
//   * C2      the tree row model + row elements are memoized, so a preview click
//             or the upload panel toggle does not rebuild a 500-row list.
//   * i18n-02/-03 the files/transfer helpers speak the same language as `t()`
//             (isEnglishUi with a document fallback) and a failed transfer row
//             never shows a raw Chinese sentence on an English UI.
//   * i18n-08 the two "(s)" strings in the quick palette are gone.
//   * 86      waitForJob polls incrementally (since=cursor) and keeps the whole
//             package contract for old Hosts, with the 400 ms x 600 attempts
//             cadence unchanged.
//   * A11Y-05 an expanded folder's ArrowRight enters the first child, and the
//             tree is aria-busy while the root level loads.
//   * the hand-maintained package copies (83/84) stay byte-identical to the
//             aggregate parts and the committed package bundle was rebuilt.
import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const CLIENT = join(ROOT, 'lib', 'client')
const PACKAGE_CLIENT = join(ROOT, 'packages', 'files', 'client')
const read = (path) => readFileSync(join(ROOT, path), 'utf8')

const QUICK = read('lib/client/71-quick-connect.js')
const TRANSFERS = read('lib/client/83-transfers.js')
const FILES = read('lib/client/84-remote-files.js')
const ROW = read('lib/client/86-row-decoration.js')
const JOB_POLL = read('lib/client/36-job-polling.js')
const LANG_PART = read('lib/client/12-i18n-lang.js')
const PACKAGE_TRANSFERS = readFileSync(join(PACKAGE_CLIENT, '83-transfers.js'), 'utf8')
const PACKAGE_FILES = readFileSync(join(PACKAGE_CLIENT, '84-remote-files.js'), 'utf8')
const PACKAGE_BUNDLE = readFileSync(join(ROOT, 'packages', 'files', 'client.js'), 'utf8')

const flush = () => new Promise((resolve) => setImmediate(resolve))

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return []
  return [tree, ...(tree.children || []).flatMap(nodes)]
}

// ── quick palette harness (same fake-React shape as test/0.5.0-quick-ux) ────

/**
 * Renders the real QuickConnectPanel with a minimal fake React. `api` is a
 * mutable indirection so a test can count/label /forwards reads per host while
 * every other request still answers with the same snapshot.
 */
function paletteHarness(initial, forwards = [], options = {}) {
  let snapshot = initial
  let listener
  let refreshImpl = options.refresh || (() => Promise.resolve(snapshot))
  const calls = []
  const apiCalls = []
  const forwardCalls = []
  let apiImpl = async (method, url) => {
    if (method === 'GET' && String(url).startsWith('/ssh-remote/forwards?hostId=')) {
      forwardCalls.push(decodeURIComponent(String(url).slice('/ssh-remote/forwards?hostId='.length)))
    }
    return { forwards }
  }
  const api = (...args) => {
    apiCalls.push(args)
    return apiImpl(...args)
  }
  const states = []
  const deps = []
  const cleanups = []
  let cursor = 0
  let effects = []
  const window = {
    setTimeout: (fn) => { fn(); return 1 },
    clearTimeout() {},
    addEventListener() {},
    removeEventListener() {},
    open: (...args) => calls.push(['open', ...args]),
    localStorage: { getItem: () => null, setItem() {} }
  }
  const document = { activeElement: null, addEventListener() {}, removeEventListener() {}, getElementById() { return null } }
  const panelStore = {
    getSnapshot: () => snapshot,
    subscribe: (fn) => { listener = fn; return () => {} },
    refresh: (opts) => refreshImpl(opts),
    openFiles: (item) => calls.push(['files', item.id])
  }
  const useState = (initialValue) => {
    const index = cursor++
    if (!(index in states)) states[index] = typeof initialValue === 'function' ? initialValue() : initialValue
    return [states[index], (value) => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
  }
  const useRef = () => {
    const [ref] = useState({ current: null })
    return ref
  }
  const useEffect = (fn, next) => {
    const index = cursor++
    if (!deps[index] || next.some((value, i) => value !== deps[index][i])) {
      deps[index] = next.slice()
      effects.push(() => { if (cleanups[index]) cleanups[index](); cleanups[index] = fn() })
    }
  }
  const useMemo = (fn) => fn()
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(Boolean) })
  const context = {
    window,
    document,
    panelStore,
    useState,
    useRef,
    useEffect,
    useMemo,
    h,
    DICT: { zh: {}, en: {} },
    exports: {},
    t: (key) => key,
    sshDialogStack: [],
    sshModalScrollLock() {},
    Spinner: 'spinner',
    Input: 'input',
    Icon: 'icon',
    StateDot: 'dot',
    Btn: 'btn',
    EmptyState: 'empty',
    openPanel() {},
    copyText: (address) => { calls.push(['copy', address]); return true },
    api,
    console: { warn() {}, info() {} }
  }
  const names = Object.keys(context)
  const module = new Function(...names, `${QUICK}
return {
  panel: QuickConnectPanel,
  palette: quickPalette,
  dict: DICT,
  quickLoadForwards,
  quickForwardsNeeded,
  quickForwardsCacheHit,
  quickForwardsHostKey,
  quickHostSignature,
  quickWorkspaceSignature
}`)(...names.map((name) => context[name]))
  const attachRefs = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.props && node.props.ref) {
      node.props.ref.current = node
      node.querySelector = (selector) => selector === 'input'
        ? nodes(node).find((child) => child.type === 'input') || null
        : null
    }
    if (node.type === 'input') {
      node.focus = () => { document.activeElement = node }
      node.select = () => {}
    }
    for (const child of node.children || []) attachRefs(child)
  }
  const render = () => {
    cursor = 0
    effects = []
    const tree = module.panel()
    const pending = effects
    effects = []
    pending.forEach((fn) => fn())
    attachRefs(tree)
    return tree
  }
  return {
    module,
    render,
    calls,
    apiCalls,
    forwardCalls,
    dict: module.dict,
    get apiImpl() { return apiImpl },
    set apiImpl(fn) { apiImpl = fn },
    update: (value) => { snapshot = value; listener() }
  }
}

// ── C9: lazy forwards + content-keyed palette index ────────────────────────

test('C9: 首开与空查询 0 次 /forwards，第一次查询才按设备拉，且每台设备一次', async () => {
  const app = paletteHarness({
    status: 'ready',
    data: {
      hosts: [{ id: 'h1', name: 'Alpha' }, { id: 'h2', name: 'Beta' }],
      workspaces: []
    }
  }, [{ id: 'f1', state: 'listening', direction: 'local', boundPort: 39400, remotePort: 5432 }])

  // Opens (and a couple of poll-style re-renders) must not touch /forwards.
  app.render()
  app.render()
  app.render()
  assert.deepEqual(app.forwardCalls, [], 'opening the palette must not fetch forwards')

  // A new snapshot object with identical content must not change anything
  // either: the index is keyed by content signatures, not the snapshot object.
  app.update({
    status: 'ready',
    data: {
      hosts: [{ id: 'h1', name: 'Alpha' }, { id: 'h2', name: 'Beta' }],
      workspaces: []
    }
  })
  app.render()
  app.render()
  assert.deepEqual(app.forwardCalls, [], 'an unchanged 5 s snapshot must not refetch')

  // The first query is the trigger: exactly one GET per device.
  const input = nodes(app.render()).find((node) => node.type === 'input')
  input.props.onChange('39400')
  app.render()
  await flush()
  app.render()
  assert.deepEqual(app.forwardCalls, ['h1', 'h2'])
  assert.equal(app.forwardCalls.length, 2)

  // A later poll still does not re-read (same host set, effect deps unchanged).
  app.update({
    status: 'ready',
    data: {
      hosts: [{ id: 'h1', name: 'Alpha' }, { id: 'h2', name: 'Beta' }],
      workspaces: []
    }
  })
  app.render()
  app.render()
  assert.equal(app.forwardCalls.length, 2)

  // Clearing the query and typing again reuses the cache: no new GET.
  input.props.onChange('')
  app.render()
  input.props.onChange('39400')
  app.render()
  await flush()
  assert.equal(app.forwardCalls.length, 2, 'a fresh cache hit must not call the Host again')
})

test('C9: TTL 缓存 30s 内复用、过期或换设备集合才重新按设备拉', async () => {
  const app = paletteHarness({
    status: 'ready',
    data: { hosts: [{ id: 'h1', name: 'Alpha' }, { id: 'h2', name: 'Beta' }], workspaces: [] }
  }, [{ id: 'f1', state: 'listening', direction: 'local', boundPort: 39001, remotePort: 5432 }])
  const { quickLoadForwards, quickForwardsNeeded, quickForwardsCacheHit, quickForwardsHostKey } = app.module

  // Pure predicates: an empty/blank query never needs the ports group.
  assert.equal(quickForwardsNeeded('', 2), false)
  assert.equal(quickForwardsNeeded('   ', 2), false)
  assert.equal(quickForwardsNeeded('3940', 2), true)
  assert.equal(quickForwardsNeeded('3940', 0), false, 'no devices means no forward group')
  assert.equal(quickForwardsHostKey([{ id: 'b' }, { id: 'a' }]), 'a|b', 'the host key is order-insensitive')
  assert.equal(quickForwardsCacheHit({ key: 'a|b', at: 100 }, 'a|b', 200, 30_000), true)
  assert.equal(quickForwardsCacheHit({ key: 'a|b', at: 100 }, 'a|b', 100 + 30_000, 30_000), false)
  assert.equal(quickForwardsCacheHit({ key: 'a|b', at: 100 }, 'a|c', 200, 30_000), false)
  assert.equal(quickForwardsCacheHit(null, 'a|b', 200, 30_000), false)

  const realNow = Date.now
  let clock = 1_000_000
  Date.now = () => clock
  const requests = []
  app.apiImpl = async (method, url) => {
    requests.push(String(url))
    return { forwards: [{ id: 'f', state: 'listening', direction: 'local', boundPort: 29400, remotePort: 22 }] }
  }
  try {
    const hosts = [{ id: 'h1' }, { id: 'h2' }]
    const first = await quickLoadForwards(hosts)
    assert.equal(first.length, 2, 'one listening row per host')
    assert.equal(requests.length, 2, 'one GET per host')

    // Same host set inside the TTL: cached rows, no request.
    const second = await quickLoadForwards(hosts)
    assert.equal(second, first, 'the cached row array is reused')
    assert.equal(requests.length, 2)

    // A different host set is a new key even while the TTL is fresh.
    await quickLoadForwards([{ id: 'h1' }, { id: 'h3' }])
    assert.equal(requests.length, 4)

    // Past the TTL the same set reads again.
    clock += 30_000
    await quickLoadForwards(hosts)
    assert.equal(requests.length, 6, 'an expired cache re-reads')
  } finally {
    Date.now = realNow
  }
})

test('C9: 索引 memo 只依赖内容签名（hostKey/workspaceKey），不依赖 snapshot 对象', () => {
  assert.match(QUICK, /const dataRef = useRef\(\{ hosts: \[\], workspaces: \[\] \}\)/u)
  assert.match(QUICK, /const hostKey = hosts\.map\(quickHostSignature\)\.join\('\|'\)/u)
  assert.match(QUICK, /const workspaceKey = workspaces\.map\(quickWorkspaceSignature\)\.join\('\|'\)/u)
  assert.match(QUICK, /const inventory = useMemo\(\(\) => \{\n\s+const current = dataRef\.current/u)
  assert.match(QUICK, /\}, \[hostKey, workspaceKey, forwardRows, ready, failed\]\)/u)
  // The old dependency on the raw snapshot object is gone.
  assert.doesNotMatch(QUICK, /const inventory = useMemo\(\(\) => \{[\s\S]*?\}, \[snapshot,/u)
  assert.doesNotMatch(QUICK, /data\.hosts\.map\(\(host\) => \(host && host\.id\) \|\| ''\)/u)

  // Same content → same signature; any rendered field change → different one.
  const app = paletteHarness({ status: 'ready', data: { hosts: [], workspaces: [] } })
  const { quickHostSignature, quickWorkspaceSignature } = app.module
  assert.equal(
    quickHostSignature({ id: 'h', name: 'A', connState: 'up' }),
    quickHostSignature({ id: 'h', name: 'A', connState: 'up' })
  )
  assert.notEqual(
    quickHostSignature({ id: 'h', name: 'A', connState: 'up' }),
    quickHostSignature({ id: 'h', name: 'A', connState: 'down' })
  )
  const workspace = { id: 'w', name: 'P', hostId: 'h', remotePath: '/srv', nativeWorkspaceId: 'n1' }
  assert.equal(quickWorkspaceSignature(workspace), quickWorkspaceSignature({ ...workspace }))
  assert.notEqual(quickWorkspaceSignature(workspace), quickWorkspaceSignature({ ...workspace, nativeWorkspaceId: 'n2' }))
})

test('i18n-08: quick 面板英文文案不再出现 "(s)"', () => {
  const app = paletteHarness({ status: 'ready', data: { hosts: [], workspaces: [] } })
  for (const [key, text] of Object.entries(app.dict.en)) {
    assert.doesNotMatch(String(text), /\(s\)/u, `${key} still uses "(s)": ${text}`)
  }
  assert.equal(app.dict.en['quick.reconnectStarted'], 'Reconnecting devices: {count}')
  assert.equal(app.dict.en['quick.reconnectFailed'], 'Devices that failed to reconnect: {count}')
  assert.ok(app.dict.zh['quick.reconnectStarted'])
  assert.ok(app.dict.zh['quick.reconnectFailed'])
})

// ── PERF-06: relative list entries, path rebuilt per row ───────────────────

function filesModule(lang = 'zh-CN') {
  const sandbox = {
    DICT: { zh: {}, en: {} },
    React: {},
    document: { documentElement: { lang } }
  }
  const exported = vm.runInNewContext(`${FILES}
;({
  remoteEntryName, remoteJoinPath, remoteEntryPath, remoteListEntries, remoteTreeRows,
  localizedHint, filesUiIsEnglish
})`, sandbox, { filename: '84-remote-files.js' })
  return { sandbox, exported }
}

test('PERF-06: /remote/list 条目只留相对名，绝对路径按父目录重建（旧 Host 退回落 name/path）', () => {
  const { exported } = filesModule()
  const { remoteEntryName, remoteJoinPath, remoteEntryPath, remoteListEntries, remoteTreeRows } = exported

  const newHostEntry = { name: 'a.txt', relPath: 'a.txt', path: '/home/very/long/project/a.txt', dir: false, size: 12 }
  assert.equal(remoteEntryName(newHostEntry), 'a.txt')
  // The drawn path is the parent directory + the short name, not the Host's
  // absolute copy: the retained entry never stores it.
  assert.equal(remoteEntryPath('/home/very/long/project', newHostEntry), '/home/very/long/project/a.txt')

  // Old Hosts keep working: `name` wins, a lone `path` is reduced to its basename.
  assert.equal(remoteEntryName({ name: 'b.txt', path: '/srv/b.txt' }), 'b.txt')
  assert.equal(remoteEntryName({ path: '/srv/c.txt' }), 'c.txt')
  assert.equal(remoteEntryName({ path: 'C:\\work\\d.txt' }), 'd.txt')
  assert.equal(remoteEntryName(undefined), '')
  assert.equal(remoteEntryPath('/srv', { name: 'b.txt' }), '/srv/b.txt')

  // Join: POSIX and Windows flavours, trailing slash, absolute names.
  assert.equal(remoteJoinPath('/srv/', 'x'), '/srv/x')
  assert.equal(remoteJoinPath('/', 'x'), '/x')
  assert.equal(remoteJoinPath('C:\\work', 'x'), 'C:\\work\\x')
  assert.equal(remoteJoinPath('/srv', '/abs/x'), '/abs/x')
  assert.equal(remoteJoinPath('', 'x'), 'x')

  const retained = remoteListEntries({
    path: '/srv',
    entries: [newHostEntry, { name: 'dir', relPath: 'dir', path: '/srv/dir', dir: true }]
  }, '/srv')
  // Spread into this realm's objects: vm objects have a different prototype.
  assert.deepEqual(retained.map((entry) => ({ ...entry })), [{ name: 'a.txt', dir: false }, { name: 'dir', dir: true }])

  const rows = remoteTreeRows('/srv', { '/srv': { status: 'ready', entries: retained } }, new Set(), {})
  // Array.from keeps the host realm's Array prototype for deepStrictEqual.
  assert.deepEqual(Array.from(rows, (row) => row.path), ['/srv/a.txt', '/srv/dir'])
  assert.equal(rows[0].entry.path, undefined, 'the retained entry must not carry the absolute path')

  // Shape: the load path maps through the helper and rows render the derived path.
  assert.match(FILES, /setLevels\(\(prev\) => \(\{ \.\.\.prev, \[path\]: \{ status: 'ready', entries: remoteListEntries\(data, path\) \} \}\)\)/u)
  assert.match(FILES, /const rowPath = String\(row\.path \|\| ''\)/u)
  assert.match(FILES, /title: rowPath,/u)
  assert.doesNotMatch(FILES, /\bentry\.path\b/u)
})

// ── C2 residual + A11Y-05 gap fills in the tree body ──────────────────────

test('C2: 行模型与行元素都被 memo 住，activePath/上传面板开关不重建整棵树', () => {
  assert.match(FILES, /const treeModel = useMemo\(\(\) => \{/u)
  assert.match(FILES, /const tabTarget = focusPath && treeModel\.actionable\.has\(focusPath\) \? focusPath : treeModel\.first/u)
  assert.match(FILES, /const rows = useMemo\(\(\) => treeRows\.map\(\(row\) => \{/u)
  assert.match(FILES, /\[treeRows, activePath, tabTarget, treeModel, focusRow, toggle, openFile, retryLevel, showMore\]/u)
  // The row callbacks are stable (useCallback), so the element memo holds.
  for (const name of ['focusRow', 'toggle', 'openFile', 'retryLevel', 'showMore']) {
    assert.match(FILES, new RegExp(`const ${name} = useCallback\\(`, 'u'), `${name} must stay a useCallback`)
  }
})

test('A11Y-05 补漏：已展开目录的右箭头进入第一个子项，根目录加载中时树 aria-busy', () => {
  assert.match(FILES, /const child = items\[current \+ 1\]/u)
  assert.match(FILES, /if \(child && \(Number\(child\.getAttribute\('aria-level'\)\) \|\| 1\) > level\) \{/u)
  assert.match(FILES, /if \(typeof child\.focus === 'function'\) child\.focus\(\)/u)
  assert.match(FILES, /'aria-busy': treeBusy \? 'true' : undefined/u)
  assert.match(FILES, /const treeBusy = Boolean\(root\) && \(!rootLevel \|\| rootLevel\.status === 'loading'\)/u)
})

// ── 86: incremental waitForJob ────────────────────────────────────────────

function rowJobModule() {
  const urls = []
  const answers = []
  const sandbox = {
    DICT: { zh: {}, en: {} },
    t: (key) => key,
    api: async (method, url) => {
      urls.push(String(url))
      const next = answers.shift()
      if (!next) throw new Error(`unexpected request ${method} ${url}`)
      return next
    },
    setTimeout: (fn) => { fn(); return 0 },
    clearTimeout() {}
  }
  const exported = vm.runInNewContext(`${JOB_POLL}\n${ROW}
;({ waitForJob, jobPollUrl })`, sandbox, { filename: '36+86-row-decoration.js' })
  return {
    ...exported,
    urls,
    answer: (value) => answers.push(value)
  }
}

test('86 waitForJob: 首包整包、其后按 cursor 增量（since=…），状态变化才结束', async () => {
  const mod = rowJobModule()
  mod.answer({ job: { state: 'running', incremental: true, cursor: 10 } })
  mod.answer({ job: { state: 'succeeded', incremental: true, cursor: 12 } })
  const job = await mod.waitForJob('job-1')
  assert.equal(job.state, 'succeeded')
  assert.deepEqual(mod.urls, [
    '/ssh-remote/jobs?id=job-1',
    '/ssh-remote/jobs?id=job-1&since=10'
  ])
})

test('86 waitForJob: 旧 Host 没有 incremental/cursor 时继续整包读取（绝不带 since）', async () => {
  const mod = rowJobModule()
  mod.answer({ job: { state: 'running' } })
  mod.answer({ job: { state: 'running' } })
  mod.answer({ job: { state: 'succeeded' } })
  const job = await mod.waitForJob('job-2')
  assert.equal(job.state, 'succeeded')
  assert.deepEqual(mod.urls, [
    '/ssh-remote/jobs?id=job-2',
    '/ssh-remote/jobs?id=job-2',
    '/ssh-remote/jobs?id=job-2'
  ])
})

test('86 waitForJob: 失败任务抛出 Host 的错误，节奏仍是 400ms × 600 次', async () => {
  const mod = rowJobModule()
  mod.answer({ job: { state: 'failed', error: 'boom' } })
  await assert.rejects(() => mod.waitForJob('job-3'), /boom/u)

  // Cadence contract stays untouched while the body shrinks.
  const body = /async function waitForJob\(jobId\) \{[\s\S]*?\n    \}/u.exec(ROW)?.[0] ?? ''
  assert.match(body, /attempt < 600/u)
  assert.match(body, /setTimeout\(resolvePromise, 400\)/u)
  assert.match(body, /jobPollUrl\(jobId, cursor\)/u)
  assert.doesNotMatch(body, /`\/ssh-remote\/jobs\?id=\$\{encodeURIComponent\(jobId\)\}`/u)
})

// ── i18n-02/03: the language source is isEnglishUi(), and failed rows speak it ─

function transfersModule(options = {}) {
  const state = { lang: options.lang || 'en' }
  const sandbox = {
    DICT: { zh: {}, en: {} },
    React: {},
    document: { documentElement: { lang: options.lang || 'en' } },
    isEnglishUi: options.withoutIsEnglishUi ? undefined : () => state.lang === 'en',
    t: (key, vars) => {
      let text = String((sandbox.DICT[state.lang] || {})[key] ?? key)
      if (vars) for (const [name, value] of Object.entries(vars)) text = text.split(`{${name}}`).join(String(value))
      return text
    }
  }
  const exported = vm.runInNewContext(`${TRANSFERS}
;({ transferErrorText, transferErrorHint, transferUiIsEnglish })`, sandbox, { filename: '83-transfers.js' })
  return { state, sandbox, exported }
}

test('i18n-02: 12 的 isEnglishUi 是语言来源，84/83 用它且带拆分包文档语言退路', () => {
  assert.match(LANG_PART, /function isEnglishUi\(\) \{/u)
  // W7c U-06: the answer is resolved at call time (explicit choice → DSH host
  // UI language → navigator.language), not read from a load-time constant.
  assert.match(LANG_PART, /return currentLang\(\) === 'en'/u)
  for (const source of [TRANSFERS, FILES]) {
    assert.match(source, /typeof isEnglishUi === 'function'/u)
  }
  assert.match(FILES, /function filesUiIsEnglish\(\) \{/u)
  assert.match(TRANSFERS, /function transferUiIsEnglish\(\) \{/u)

  // 84: localizedHint follows the UI language and flips on a language switch.
  const files = filesModule('en')
  const pair = { hint: '中文提示', hintEn: 'English hint' }
  assert.equal(files.exported.localizedHint(pair), 'English hint')
  files.sandbox.document.documentElement.lang = 'zh-CN'
  assert.equal(files.exported.localizedHint(pair), '中文提示')
  // The guard takes isEnglishUi() when it exists (12 is loaded before 84).
  files.sandbox.isEnglishUi = () => true
  files.sandbox.document.documentElement.lang = 'zh-CN'
  assert.equal(files.exported.localizedHint(pair), 'English hint', 'isEnglishUi() wins over the document')
})

test('i18n-03: 英文界面下失败的传输行不再显示生产者中文整句，切回中文仍显示原文', () => {
  const mod = transfersModule({ lang: 'en' })
  const { transferErrorText, transferErrorHint } = mod.exported
  const error = {
    code: 'transfer-remote-disk-full',
    message: '远端磁盘空间不足',
    hint: '清理远端空间后重试',
    hintEn: 'Free some space on the remote and retry.'
  }
  assert.equal(transferErrorText(error), 'Not enough space on the remote device.')
  assert.equal(transferErrorHint(error), 'Free some space on the remote and retry.')

  // Switch to Chinese: the same row renders the producer message again.
  mod.state.lang = 'zh'
  assert.equal(transferErrorText(error), '远端磁盘空间不足')
  assert.equal(transferErrorHint(error), '清理远端空间后重试')

  // English UI: an unknown code falls back to the localised generic line, an
  // already-English producer message is kept as-is.
  mod.state.lang = 'en'
  assert.equal(transferErrorText({ code: 'odd-ball-code', message: '奇怪的失败' }), 'Transfer failed')
  assert.equal(transferErrorText({ code: 'odd-ball-code', message: 'Something odd happened' }), 'Something odd happened')
  assert.equal(transferErrorText({ message: '' }), 'Transfer failed')

  // A build without 12 falls back to the document language (split package).
  const fallback = transfersModule({ withoutIsEnglishUi: true, lang: 'en' })
  assert.equal(fallback.exported.transferErrorText({ code: 'transfer-busy', message: '传输队列已满' }), 'Another transfer is still running.')
  fallback.sandbox.document.documentElement.lang = 'zh-CN'
  assert.equal(fallback.exported.transferErrorText({ code: 'transfer-busy', message: '传输队列已满' }), '传输队列已满')

  // Every transfer code the Host can send has an English line.
  for (const code of [
    'transfer-busy', 'transfer-cancelled', 'transfer-connection-lost', 'transfer-local-disk-full',
    'transfer-not-found', 'transfer-permission-denied', 'transfer-remote-disk-full',
    'transfer-source-missing', 'transfer-target-changed', 'transfer-verify-failed'
  ]) {
    const text = transferErrorText({ code, message: '中文原因' })
    assert.ok(text && text !== 'Transfer failed', `${code} needs its own English line`)
    assert.doesNotMatch(text, /[\u4e00-\u9fff]/u)
  }
})

// ── package mirrors ───────────────────────────────────────────────────────

const PACKAGE_HEADER_MARKER = '// ---- verbatim copy below ----'
function packageBody(source, file) {
  const at = source.indexOf(PACKAGE_HEADER_MARKER)
  assert.ok(at >= 0, `${file} lost its "verbatim copy below" header marker`)
  return source.slice(at + PACKAGE_HEADER_MARKER.length + 1)
}

test('packages/files 的 83/84 与聚合分片逐字同步，且包产物已重建', () => {
  assert.equal(packageBody(PACKAGE_TRANSFERS, '83-transfers.js'), TRANSFERS.slice(TRANSFERS.indexOf('\n') + 1))
  const filesBody = FILES.slice(FILES.indexOf('\n') + 1).split('    let remoteFilesTabReady = false\n').join('')
  assert.equal(packageBody(PACKAGE_FILES, '84-remote-files.js'), filesBody)

  // The committed bundle must contain this round's code, not a stale copy.
  assert.match(PACKAGE_BUNDLE, /function remoteListEntries\(/u)
  assert.match(PACKAGE_BUNDLE, /function transferErrorText\(/u)
  assert.match(PACKAGE_BUNDLE, /'transfer-remote-disk-full': 'Not enough space on the remote device\.'/u)
  assert.ok(PACKAGE_BUNDLE.length > 150_000, `package bundle looks too small: ${PACKAGE_BUNDLE.length} B`)
  // The package copy has no 12-i18n part, so the guards must be local.
  assert.match(PACKAGE_BUNDLE, /typeof isEnglishUi === 'function'/u)
})
