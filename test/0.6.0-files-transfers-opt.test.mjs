// 0.6.0 deep-optimization W1 (opt-files): contracts for the four client files
// this task owns. Each optimisation is pinned by a behaviour test evaluated
// from the real part source (never a re-implementation) plus the source-shape
// assertions that keep the surrounding contracts intact:
//
//   * C4  an idle queue reads once per 5 s instead of every 900 ms, a live queue
//         keeps 900 ms, hidden pages still pause, and an unchanged snapshot does
//         not hand React a new task array (or new row objects);
//   * C2  a folder is capped at REMOTE_TREE_PAGE_SIZE rows + one "show more" row,
//         and the walk is memoized on the level/page data only (a preview click
//         never re-walks the tree);
//   * PERF-03 a preview open makes two data requests (preview + hosts), not three:
//         size/mtime come from the preview answer;
//   * UI-A11Y-03 the transfer bar is a real progressbar with a text alternative,
//         and the queue carries a polite status live region;
//   * UI-A11Y-05 the tree is role=tree/treeitem with a roving tabindex and arrow
//         navigation;
//   * UI-A11Y-08 stopping a conflicted/failed edit asks before discarding.
//
// It also keeps the hand-maintained package copies verbatim in sync with the
// aggregate parts (the split package cannot import ../lib/client).
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectDictionaries, dictionaryDiff } from './i18n-parity.test.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const CLIENT_DIR = join(ROOT, 'lib', 'client')
const PACKAGE_DIR = join(ROOT, 'packages', 'files', 'client')
const TRANSFERS = readFileSync(join(CLIENT_DIR, '83-transfers.js'), 'utf8')
const FILES = readFileSync(join(CLIENT_DIR, '84-remote-files.js'), 'utf8')
const PACKAGE_TRANSFERS = readFileSync(join(PACKAGE_DIR, '83-transfers.js'), 'utf8')
const PACKAGE_FILES = readFileSync(join(PACKAGE_DIR, '84-remote-files.js'), 'utf8')

const PACKAGE_HEADER_MARKER = '// ---- verbatim copy below ----'
/** A top-level `function name(...) { ... }` source text (brace-matched). */
function functionSource(source, name) {
  const match = new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `${name} is not a top-level function declaration`)
  const start = match.index
  let index = start + match[0].length - 1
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

/** Everything after the package header marker (the verbatim body). */
function packageBody(source, file) {
  const at = source.indexOf(PACKAGE_HEADER_MARKER)
  assert.ok(at >= 0, `${file} lost its "verbatim copy below" header marker`)
  return source.slice(at + PACKAGE_HEADER_MARKER.length + 1)
}

// `83-transfers.js` pure helpers, evaluated with the real source text.
const PURE_TRANSFERS = [
  'transferStateKey',
  'transferPercent',
  'transferBytesText',
  'transferRateText',
  'transferEtaText',
  'transferBaseName',
  'transferTaskName',
  'transferHasActiveTasks',
  'transferPollDue',
  'transferTaskSignature',
  'transferMergeTasks',
  'transferLiveSummary',
  'transferLiveText',
  'transferProgressLabel'
]
function stubT(key, vars) {
  const table = {
    'transfers.taskFiles': '{done}/{total} files',
    'transfers.taskUnnamed': 'Transfer',
    'transfers.live': 'Transfers: {running} running, {failed} failed',
    'transfers.progressText': '{name}: {percent}% ({done} / {total})'
  }
  let text = table[key] ?? key
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.split(`{${name}}`).join(String(value))
  return text
}
const transfersPure = new Function(
  't',
  `const TRANSFER_IDLE_POLL_MS = ${/const TRANSFER_IDLE_POLL_MS = (\d+)/u.exec(TRANSFERS)?.[1] ?? 'NaN'}
${PURE_TRANSFERS.map((name) => functionSource(TRANSFERS, name)).join('\n')}
return { ${PURE_TRANSFERS.join(', ')} }`
)(stubT) // eslint-disable-line no-new-func

// `84-remote-files.js` pure helpers.
const PURE_FILES = [
  'remoteEntryName',
  'remoteJoinPath',
  'remoteEntryPath',
  'remoteTreeRows',
  'remoteTreeTabStop',
  'remoteTreeFocusIndex',
  'previewToolbarStat',
  'editorStopNeedsConfirm'
]
const REMOTE_TREE_PAGE_SIZE = Number(/const REMOTE_TREE_PAGE_SIZE = (\d+)/u.exec(FILES)?.[1] ?? 'NaN')
const filesPure = new Function(
  `const REMOTE_TREE_PAGE_SIZE = ${REMOTE_TREE_PAGE_SIZE}
${PURE_FILES.map((name) => functionSource(FILES, name)).join('\n')}
return { ${PURE_FILES.join(', ')} }`
)() // eslint-disable-line no-new-func

// ── C4: adaptive poll cadence ─────────────────────────────────────────────

test('C4: 空闲队列 60s 内只读约 12 次（900ms tick + 5s 请求），有任务时每个 tick 都读', () => {
  assert.equal(transfersPure.transferHasActiveTasks([{ state: 'running' }]), true)
  assert.equal(transfersPure.transferHasActiveTasks([{ state: 'queued' }]), true)
  assert.equal(transfersPure.transferHasActiveTasks([{ state: 'done' }, { state: 'failed' }]), false)
  assert.equal(transfersPure.transferHasActiveTasks([]), false)
  assert.equal(transfersPure.transferHasActiveTasks(null), false)

  // Idle: the interval wakes every 900 ms but a read is only due every 5 s.
  let reads = 1 // the mount read
  let lastPollAt = 0
  for (let now = 900; now <= 60_000; now += 900) {
    if (transfersPure.transferPollDue({ active: false, now, lastPollAt })) {
      reads += 1
      lastPollAt = now
    }
  }
  assert.ok(reads >= 11 && reads <= 12, `an idle minute is ~12 reads, got ${reads}`)

  // Active: every tick is due (progress must move every 900 ms).
  for (let now = 900; now <= 60_000; now += 900) {
    assert.equal(transfersPure.transferPollDue({ active: true, now, lastPollAt: 0 }), true)
  }
  // Missing clock input never stalls the queue.
  assert.equal(transfersPure.transferPollDue({ active: false }), true)
  assert.equal(transfersPure.transferPollDue({ active: false, now: 10_000, lastPollAt: 4_000 }), true)
  assert.equal(transfersPure.transferPollDue({ active: false, now: 10_000, lastPollAt: 9_000 }), false)
})

test('C4: 轮询保持 setInterval(tick, TRANSFER_POLL_MS) 形态与 disposer，隐藏页仍暂停', () => {
  assert.match(TRANSFERS, /const TRANSFER_POLL_MS = 900/u)
  assert.match(TRANSFERS, /const TRANSFER_IDLE_POLL_MS = 5000/u)
  assert.match(TRANSFERS, /setInterval\(tick, TRANSFER_POLL_MS\)/u)
  // Exactly one interval in this part, and it is cleared on unmount.
  assert.equal((TRANSFERS.match(/setInterval\(/gu) || []).length, 1)
  assert.match(TRANSFERS, /clearInterval\(timerRef\.current\)/u)
  assert.match(TRANSFERS, /document\.visibilityState !== 'visible'/u)
  // The tick consults the cadence helper instead of polling unconditionally.
  const tick = functionSource(TRANSFERS, 'TransferQueue')
  assert.match(tick, /transferPollDue\(\{ active: activeRef\.current, now: Date\.now\(\), lastPollAt: lastPollAtRef\.current \}\)/u)
  // The background-failure convention is untouched: still exactly two sites.
  assert.equal((TRANSFERS.match(/pollFailure\(/gu) || []).length, 2)
})

test('C4: 同一快照保留原数组引用；变化的行只替换自己，未变行对象复用', () => {
  const a = { id: 't1', state: 'running', files: { total: 1, done: 0 }, progress: { totalBytes: 100, transferredBytes: 10, bytesPerSec: 5, etaSec: 18, currentFile: '/x/a.txt' } }
  const b = { id: 't2', state: 'queued', files: { total: 2, done: 0 }, progress: {} }
  const first = [a, b]
  // Same payload (a fresh JSON copy, like a new /transfer/list response).
  const same = JSON.parse(JSON.stringify(first))
  assert.equal(transfersPure.transferMergeTasks(first, same), first, 'unchanged payload keeps the array reference')
})

test('C4: merge 语义（引用、顺序、空列表、脏输入）', () => {
  const a = { id: 't1', state: 'running', progress: { totalBytes: 100, transferredBytes: 10 } }
  const b = { id: 't2', state: 'queued', progress: {} }
  const first = [a, b]

  const same = JSON.parse(JSON.stringify(first))
  assert.equal(transfersPure.transferMergeTasks(first, same), first)

  // One row moved on: new array, untouched row keeps its object identity.
  const moved = [a, { ...b, state: 'running', progress: { totalBytes: 10, transferredBytes: 1 } }]
  const merged = transfersPure.transferMergeTasks(first, moved)
  assert.notEqual(merged, first)
  assert.equal(merged[0], a, 'the unchanged row object is reused')
  assert.notEqual(merged[1], b, 'the changed row is replaced')
  assert.equal(merged[1].progress.transferredBytes, 1)

  // Order change is a rendered change even when every row object is equal.
  const reordered = transfersPure.transferMergeTasks([a, b], [b, a])
  assert.deepEqual(reordered.map((row) => row.id), ['t2', 't1'])

  // An empty answer returns the (stable) empty array; dirty input is tolerated.
  const empty = transfersPure.transferMergeTasks([], [])
  assert.deepEqual(empty, [])
  assert.equal(transfersPure.transferMergeTasks(empty, []), empty)
  assert.deepEqual(transfersPure.transferMergeTasks(undefined, []), [])
  assert.deepEqual(transfersPure.transferMergeTasks(null, [{ id: 'n' }]).length, 1)

  // The signature covers everything a row paints.
  const base = { id: 'x', state: 'running', attempts: 0, files: { total: 1, done: 0 }, progress: { totalBytes: 10, transferredBytes: 1, bytesPerSec: 2, etaSec: 3, currentFile: '/a', filesDone: 0, filesTotal: 1 }, error: { code: '', message: '' } }
  const changed = { ...base, progress: { ...base.progress, transferredBytes: 2 } }
  assert.notEqual(transfersPure.transferTaskSignature(base), transfersPure.transferTaskSignature(changed))
  assert.equal(transfersPure.transferTaskSignature(base), transfersPure.transferTaskSignature(JSON.parse(JSON.stringify(base))))
})

test('C4: 队列读列表走 merge，渲染用 memo 包装，且合并后立即 setState', () => {
  assert.match(TRANSFERS, /applyTasks\(transferMergeTasks\(tasksRef\.current, list\)\)/u)
  assert.match(TRANSFERS, /const applyTasks = useCallback\(\(next\) => \{/u)
  assert.match(TRANSFERS, /tasksRef\.current = next/u)
  // React.memo is guarded so the vm harnesses without memo still evaluate the part.
  assert.match(TRANSFERS, /const TRANSFER_ROW_MEMO = typeof React\.memo === 'function' \? React\.memo : function \(component\) \{ return component \}/u)
  assert.match(TRANSFERS, /const TransferRowMemo = TRANSFER_ROW_MEMO\(TransferRow\)/u)
  assert.match(TRANSFERS, /h\(TransferRowMemo, \{/u)
})

// ── C2: capped tree + memoized walk ───────────────────────────────────────

test('C2: 10000 条目录只输出 500 行 + 1 行 show more，不随条目数线性膨胀', () => {
  const entries = Array.from({ length: 10_000 }, (_, index) => ({
    name: `f${index}`,
    path: `/srv/f${index}`,
    dir: false
  }))
  const levels = { '/srv': { status: 'ready', entries } }
  const rows = filesPure.remoteTreeRows('/srv', levels, new Set(['/srv']), {})
  assert.equal(REMOTE_TREE_PAGE_SIZE, 500)
  assert.equal(rows.length, REMOTE_TREE_PAGE_SIZE + 1)
  assert.equal(rows.filter((row) => row.kind === 'entry').length, 500)
  const more = rows[rows.length - 1]
  assert.equal(more.kind, 'more')
  assert.equal(more.remaining, 9_500)
  // Rendering the list is bounded by the cap, not by the folder size.
  assert.ok(rows.length <= REMOTE_TREE_PAGE_SIZE + 1)

  // "show more" requests one more page; the cap doubles, never unbounded.
  const paged = filesPure.remoteTreeRows('/srv', levels, new Set(['/srv']), { '/srv': 1_000 })
  assert.equal(paged.filter((row) => row.kind === 'entry').length, 1_000)
  assert.equal(paged[paged.length - 1].remaining, 9_000)
})

test('C2: 树的 loading/failed/empty/more 行都是数据描述，嵌套目录按展开态递归', () => {
  const levels = {
    '/srv': {
      status: 'ready',
      entries: [
        { name: 'a', path: '/srv/a', dir: true },
        { name: 'b.txt', path: '/srv/b.txt', dir: false }
      ]
    },
    '/srv/a': { status: 'ready', entries: [{ name: 'c', path: '/srv/a/c', dir: false }] },
    '/srv/a-c': { status: 'failed', error: 'boom' },
    '/srv/empty': { status: 'ready', entries: [] }
  }
  const collapsed = filesPure.remoteTreeRows('/srv', levels, new Set(), {})
  assert.deepEqual(collapsed.map((row) => row.kind), ['entry', 'entry'])

  const expanded = filesPure.remoteTreeRows('/srv', levels, new Set(['/srv', '/srv/a']), {})
  assert.deepEqual(expanded.map((row) => row.kind), ['entry', 'entry', 'entry'])
  assert.equal(expanded[0].expanded, true)
  assert.equal(expanded[1].depth, 1)
  assert.equal(expanded[2].depth, 0)

  assert.deepEqual(filesPure.remoteTreeRows('/srv/a-c', levels, new Set(), {}).map((row) => row.kind), ['failed'])
  assert.deepEqual(filesPure.remoteTreeRows('/srv/empty', levels, new Set(), {}).map((row) => row.kind), ['empty'])
  assert.deepEqual(filesPure.remoteTreeRows('/nope', levels, new Set(), {}).map((row) => row.kind), ['loading'])
})

test('C2: walk 被 useMemo 包住（依赖 levels/expanded/分页），activePath 不参与重算', () => {
  assert.match(FILES, /const REMOTE_TREE_PAGE_SIZE = 500/u)
  assert.match(FILES, /const treeRows = useMemo\(\n\s+\(\) => \(hostId && root \? remoteTreeRows\(root, levels, expanded, treeLimits\) : \[\]\),\n\s+\[hostId, root, levels, expanded, treeLimits\]\n\s+\)/u)
  const body = functionSource(FILES, 'RemoteFilesBody')
  const memoCall = /const treeRows = useMemo\([\s\S]*?\[hostId, root, levels, expanded, treeLimits\]/u.exec(body)
  assert.ok(memoCall, 'the walk result is memoized on the data, not on activePath')
  assert.doesNotMatch(memoCall[0], /activePath/u, 'activePath never recomputes the walk')
  // The walk itself keeps its original shape and the root is still walked.
  const tree = functionSource(FILES, 'remoteTreeRows')
  assert.match(tree, /walk\(String\(root \|\| ''\), 0\)/u)
  // The "show more" button appends one page, not everything.
  assert.match(body, /REMOTE_TREE_PAGE_SIZE\) \+ REMOTE_TREE_PAGE_SIZE/u)
})

// ── PERF-03: two requests per preview open ────────────────────────────────

test('PERF-03: 预览只发 preview + hosts 两个请求，size/mtime 复用 preview 答案', () => {
  const preview = functionSource(FILES, 'RemoteFilePreviewBody')
  assert.doesNotMatch(preview, /api\('GET', `\/ssh-remote\/files\/stat/u, 'the redundant stat request is gone')
  assert.match(preview, /api\('GET', `\/ssh-remote\/files\/preview/u)
  assert.match(preview, /api\('GET', '\/ssh-remote\/hosts'\)/u)
  assert.match(preview, /const statFields = previewToolbarStat\(data\)/u)
  assert.match(preview, /stat: state\.status === 'ready' \? \{ size: state\.size, mtime: state\.mtime \} : null/u)
  // There is exactly one preview read and no stat read in the whole part.
  assert.equal((preview.match(/api\('GET', `\/ssh-remote\/files\/preview/gu) || []).length, 1)
  assert.equal((preview.match(/\/ssh-remote\/files\/stat/gu) || []).length, 0)

  assert.deepEqual(filesPure.previewToolbarStat({ size: 1234, mtime: '2026-01-02T03:04:05.000Z' }), {
    size: 1234,
    mtime: '2026-01-02T03:04:05.000Z'
  })
  assert.deepEqual(filesPure.previewToolbarStat({ size: 0, mtime: '' }), { size: 0, mtime: '' })
  // A truncated WSL/Docker prefix has no full size: the byte count is only the
  // capped prefix, so the toolbar must not pretend it is the file size.
  assert.deepEqual(filesPure.previewToolbarStat({ size: null, bytes: 4096, truncated: true }), { size: null, mtime: '' })
  assert.deepEqual(filesPure.previewToolbarStat({ size: null, bytes: 4096 }), { size: 4096, mtime: '' })
  assert.deepEqual(filesPure.previewToolbarStat(null), { size: null, mtime: '' })
})

// ── UI-A11Y-03: progressbar + live region ────────────────────────────────

test('A11Y-03: 进度条是 role=progressbar 并带 min/max/now/valuetext', () => {
  assert.match(TRANSFERS, /role: 'progressbar'/u)
  assert.match(TRANSFERS, /'aria-valuemin': 0/u)
  assert.match(TRANSFERS, /'aria-valuemax': 100/u)
  assert.match(TRANSFERS, /'aria-valuenow': percent === null \? undefined : percent/u)
  assert.match(TRANSFERS, /'aria-valuetext': progressLabel \|\| undefined/u)
  // Indeterminate keeps its existing attribute (no fake 0 %).
  assert.match(TRANSFERS, /'data-indeterminate': percent === null \? 'true' : 'false'/u)

  const label = transfersPure.transferProgressLabel({
    files: { total: 1, done: 0 },
    progress: { totalBytes: 2048, transferredBytes: 1024, currentFile: '/var/log/a.log' }
  })
  assert.ok(label.includes('a.log'), `valuetext names the file: ${label}`)
  assert.ok(label.includes('50%'), `valuetext carries the percentage: ${label}`)
  assert.ok(label.includes('1.0 KiB') && label.includes('2.0 KiB'), `valuetext carries done/total: ${label}`)
  assert.equal(transfersPure.transferProgressLabel({ progress: { totalBytes: 0 } }), '')
})

test('A11Y-03: 队列有常驻的 polite 状态区，只在计数变化时换文本', () => {
  assert.match(TRANSFERS, /className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite'/u)
  assert.match(TRANSFERS, /transferLiveText\(tasks\)/u)
  assert.deepEqual(transfersPure.transferLiveSummary([{ state: 'running' }, { state: 'queued' }, { state: 'failed' }, { state: 'done' }]), { running: 2, failed: 1 })
  assert.equal(transfersPure.transferLiveText([{ state: 'done' }]), '')
  assert.equal(transfersPure.transferLiveText([{ state: 'running' }, { state: 'failed' }]), 'Transfers: 1 running, 1 failed')
})

// ── UI-A11Y-05: tree semantics + roving tabindex ─────────────────────────

test('A11Y-05: 树容器 role=tree，行 role=treeitem，仅一个 Tab 停靠点', () => {
  assert.match(FILES, /role: 'tree',\n\s+'aria-label': t\('files\.title'\),\n\s+'aria-busy': treeBusy \? 'true' : undefined,\n\s+onKeyDown: onTreeKeyDown/u)
  assert.match(FILES, /role: 'treeitem'/u)
  assert.match(FILES, /'aria-level': depth \+ 1/u)
  assert.match(FILES, /'aria-expanded': row\.expanded \? 'true' : 'false'/u)
  assert.match(FILES, /tabIndex: tabStop/u)
  assert.match(FILES, /const RemoteFileRowMemo = REMOTE_FILE_ROW_MEMO\(RemoteFileRow\)/u)
  assert.match(functionSource(FILES, 'RemoteFilesBody'), /h\(RemoteFileRowMemo, \{/u)

  assert.equal(filesPure.remoteTreeTabStop('a', 'a', 'b'), 0)
  assert.equal(filesPure.remoteTreeTabStop('b', 'a', 'b'), -1)
  assert.equal(filesPure.remoteTreeTabStop('a', '', 'a'), 0, 'without focus history the first row is the stop')
  assert.equal(filesPure.remoteTreeTabStop('b', '', 'a'), -1)
})

test('A11Y-05: 方向键移动焦点，Home/End/上下与左右展开折叠都在', () => {
  assert.match(FILES, /function remoteTreeFocusIndex\(key, current, count\) \{/u)
  assert.match(FILES, /querySelectorAll\('\[role="treeitem"\]'\)/u)
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
    assert.ok(FILES.includes(`'${key}'`), `the tree handles ${key}`)
  }
  assert.equal(filesPure.remoteTreeFocusIndex('Home', 3, 10), 0)
  assert.equal(filesPure.remoteTreeFocusIndex('End', 3, 10), 9)
  assert.equal(filesPure.remoteTreeFocusIndex('ArrowDown', 3, 10), 4)
  assert.equal(filesPure.remoteTreeFocusIndex('ArrowDown', 9, 10), 9, 'ArrowDown clamps at the last row')
  assert.equal(filesPure.remoteTreeFocusIndex('ArrowUp', 0, 10), 0, 'ArrowUp clamps at the first row')
  assert.equal(filesPure.remoteTreeFocusIndex('ArrowUp', 4, 10), 3)
  assert.equal(filesPure.remoteTreeFocusIndex('Enter', 4, 10), -1)
  assert.equal(filesPure.remoteTreeFocusIndex('ArrowDown', 0, 0), -1)
})

// ── UI-A11Y-08: stop-editing confirmation ────────────────────────────────

test('A11Y-08: 停止编辑按状态决定是否二次确认，且确认框按钮成对', () => {
  assert.equal(filesPure.editorStopNeedsConfirm({ state: 'conflict' }), true)
  assert.equal(filesPure.editorStopNeedsConfirm({ state: 'error' }), true)
  assert.equal(filesPure.editorStopNeedsConfirm({ state: 'clean' }), false)
  assert.equal(filesPure.editorStopNeedsConfirm({ state: 'saved' }), false)
  assert.equal(filesPure.editorStopNeedsConfirm(null), false)

  const body = functionSource(FILES, 'RemoteFilePreviewBody')
  assert.match(body, /if \(editorStopNeedsConfirm\(status\)\) \{/u)
  assert.match(body, /onStop: \(\) => requestStop\(\)/u)
  assert.match(body, /open: stopConfirmOpen/u)
  assert.match(body, /t\('editor\.stopConfirmTitle'\)/u)
  assert.match(body, /t\('editor\.stopConfirmBody'\)/u)
  assert.match(body, /t\('editor\.stopConfirmKeep'\)/u)
  assert.match(body, /t\('editor\.stopConfirmStop'\)/u)
})

// ── mirrored package copies ──────────────────────────────────────────────

test('packages/files/client 的 83/84 与聚合分片逐字同步（只差分包头与重复声明）', () => {
  const transfersBody = TRANSFERS.slice(TRANSFERS.indexOf('\n') + 1)
  assert.equal(packageBody(PACKAGE_TRANSFERS, '83-transfers.js'), transfersBody)

  const filesBody = FILES.slice(FILES.indexOf('\n') + 1).split('    let remoteFilesTabReady = false\n').join('')
  assert.equal(packageBody(PACKAGE_FILES, '84-remote-files.js'), filesBody)
})

// ── i18n ─────────────────────────────────────────────────────────────────

test('i18n：本轮新增的 key 在 zh/en 成对且被真实使用', () => {
  const dictionaries = collectDictionaries(CLIENT_DIR)
  const { missingEn, missingZh } = dictionaryDiff(dictionaries)
  assert.deepEqual({ missingEn, missingZh }, { missingEn: [], missingZh: [] })
  const keys = [
    'transfers.progressText',
    'transfers.live',
    'files.showMore',
    'editor.stopConfirmTitle',
    'editor.stopConfirmBody',
    'editor.stopConfirmKeep',
    'editor.stopConfirmStop'
  ]
  for (const key of keys) {
    assert.ok(dictionaries.zh.has(key), `missing zh key ${key}`)
    assert.ok(dictionaries.en.has(key), `missing en key ${key}`)
  }
})
