// 0.6.0 W4b-2: the upload panel (`TransferUploadPanel`) and the transfer queue
// (`TransferQueue`) wired into the remote-files tab (`RemoteFilesBody`).
//
// Three layers of contract, all read from the real part sources:
//   * wiring: the tab renders one action row with the upload button, mounts the
//     queue under the tree and opens the panel from both the button and the
//     queue's empty state -- without touching the existing tree rendering;
//   * the enqueue contract: the body carries paths and metadata only
//     (`hostId`, `op`, `localPaths`, `remoteDir`, `conflict`), because the route
//     rejects any body that spells file content and the bytes stream on the Host
//     side (plan §九 "不进 JSON/base64 通道");
//   * the reuse / i18n / style / privacy rules: the local folder comes from 80's
//     `LocalBrowser` plus `GET /ssh-remote/local/list-files` (no second picker),
//     every new key is paired zh/en and declared only in 83, every new class has
//     a rule in `39-styles-transfers.js`, no local path reaches `console`, and the
//     parts open no interval they do not clear.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectDictionaries, dictionaryDiff } from './i18n-parity.test.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const TRANSFERS = readFileSync(join(CLIENT_DIR, '83-transfers.js'), 'utf8')
const FILES = readFileSync(join(CLIENT_DIR, '84-remote-files.js'), 'utf8')
const STYLE = readFileSync(join(CLIENT_DIR, '39-styles-transfers.js'), 'utf8')
const LOCAL_BROWSER = readFileSync(join(CLIENT_DIR, '80-local-folder-browser.js'), 'utf8')

/** The source text of one top-level `function name(...) { ... }` declaration. */
function functionSource(source, name) {
  const match = new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `no top-level function ${name} in this part`)
  const start = match.index
  let index = start + match[0].length - 1 // the body's opening brace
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

const UPLOAD = functionSource(TRANSFERS, 'TransferUploadPanel')
const BODY = functionSource(FILES, 'RemoteFilesBody')
const BODY_FLAT = BODY.replace(/\s+/gu, '')

/** The `submit` arrow function of the panel (from its declaration to `head`). */
function submitSource() {
  const start = UPLOAD.indexOf('const submit = async () => {')
  assert.ok(start > 0, 'the panel declares a submit handler')
  const end = UPLOAD.indexOf('\n      const head =', start)
  assert.ok(end > start, 'the submit handler is bounded by the next declaration')
  return UPLOAD.slice(start, end)
}

/** The object literal passed to `api('POST', '/ssh-remote/transfer/enqueue', …)`. */
function enqueueLiteral() {
  const marker = "api('POST', '/ssh-remote/transfer/enqueue',"
  const at = TRANSFERS.indexOf(marker)
  assert.ok(at >= 0, 'the upload panel posts to /ssh-remote/transfer/enqueue')
  const open = TRANSFERS.indexOf('{', at + marker.length)
  assert.ok(open > 0, 'the enqueue call passes an object literal')
  let depth = 0
  for (let index = open; index < TRANSFERS.length; index += 1) {
    const char = TRANSFERS[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return TRANSFERS.slice(open, index + 1)
    }
  }
  assert.fail('unterminated enqueue body literal')
}

/** Top-level keys of one flat object literal, `key: value` and shorthand alike. */
function objectKeys(literal) {
  const inner = literal.slice(literal.indexOf('{') + 1, literal.lastIndexOf('}'))
  const parts = []
  let depth = 0
  let current = ''
  for (const char of inner) {
    if (char === '{' || char === '[' || char === '(') depth += 1
    else if (char === '}' || char === ']' || char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  parts.push(current)
  return parts
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const explicit = /^([A-Za-z_$][\w$]*)\s*:/u.exec(entry)
      if (explicit) return explicit[1]
      const shorthand = /^([A-Za-z_$][\w$]*)$/u.exec(entry)
      assert.ok(shorthand, `unexpected enqueue body entry ${JSON.stringify(entry)}`)
      return shorthand[1]
    })
}

// ── the panel component ───────────────────────────────────────────────────

test('TransferUploadPanel 是顶层函数声明，props 只有 hostId / remoteDir / onClose', () => {
  assert.match(TRANSFERS, /^ {4}function TransferUploadPanel\(props\) \{/mu)
  assert.match(UPLOAD, /const hostId = String\(\(props && props\.hostId\) \|\| ''\)/u)
  assert.match(UPLOAD, /const remoteDir = String\(\(props && props\.remoteDir\) \|\| ''\)/u)
  assert.match(UPLOAD, /typeof props\.onClose === 'function'/u)
  assert.match(UPLOAD, /'data-testid': 'transfer-upload-panel'/u)
  // No import/export/require: every part shares one factory scope.
  assert.doesNotMatch(UPLOAD, /\b(?:import|export|require)\b/u)
})

test('第一步复用 80 的 LocalBrowser，第二步读 GET /ssh-remote/local/list-files', () => {
  // One local picker only: the panel mounts the existing component.
  assert.match(UPLOAD, /h\(LocalBrowser, \{ value: localDir, onChange: setLocalDir \}\)/u)
  assert.match(LOCAL_BROWSER, /function LocalBrowser\(\{ value, onChange \}\)/u, 'part 80 still owns the picker')
  assert.ok(
    UPLOAD.includes("api('GET', `/ssh-remote/local/list-files?path=${encodeURIComponent(target)}`)"),
    'the file list comes from the list-files route, filtered by the picked folder'
  )
  assert.match(UPLOAD, /Array\.isArray\(data && data\.entries\)/u, 'the response shape is { ok, path, entries }')
  // 84 lists remote folders only; a second local-folder implementation would be here.
  assert.doesNotMatch(FILES, /ssh-remote\/local\//u, '84 must not call the local routes itself')
  assert.doesNotMatch(BODY, /local\/(?:list|list-files)/u)
})

test('冲突策略三项 rename|overwrite|skip，默认 rename，走 35 的包装控件', () => {
  assert.match(TRANSFERS, /const TRANSFER_CONFLICT_VALUES = \['rename', 'overwrite', 'skip'\]/u)
  const optionsSource = functionSource(TRANSFERS, 'transferConflictOptions')
  const options = new Function('t', `${optionsSource}\nreturn transferConflictOptions()`)((key) => key) // eslint-disable-line no-new-func
  assert.deepEqual(options.map((option) => option.value), ['rename', 'overwrite', 'skip'])
  assert.deepEqual(
    options.map((option) => option.label),
    [
      'transfers.upload.conflict.rename',
      'transfers.upload.conflict.overwrite',
      'transfers.upload.conflict.skip'
    ],
    'every label goes through t(), never a literal'
  )
  assert.match(UPLOAD, /const \[conflict, setConflict\] = useState\('rename'\)/u, 'default strategy is rename')
  assert.match(UPLOAD, /h\(SegmentedControl, \{/u, 'the strategy uses the frozen control wrapper')
  assert.match(UPLOAD, /TRANSFER_CONFLICT_VALUES\.includes\(value\) \? value : 'rename'/u, 'an unknown value falls back')
})

test('空目录 / 加载中 / 失败 / 提交中都有态，提交按钮防双击', () => {
  assert.match(UPLOAD, /t\('transfers\.upload\.loading'\)/u, 'listing has a loading state')
  assert.match(UPLOAD, /t\('transfers\.upload\.empty'\)/u, 'an empty folder has a state')
  assert.match(UPLOAD, /t\('transfers\.upload\.loadFailed'\)/u, 'a failed listing has a state')
  assert.match(UPLOAD, /onRetry: \(\) => void listFiles\(localDir\)/u, 'a failed listing can be retried')
  assert.match(UPLOAD, /if \(busy\) return/u, 'a second submit is a no-op')
  assert.match(UPLOAD, /disabled: busy \|\| chosen\.length === 0 \|\| !hostId \|\| !remoteDir/u)
  assert.match(UPLOAD, /t\('transfers\.upload\.submitting'\)/u)
})

test('失败保留已选文件，只展示 Host 的 message + 语言化 hint', () => {
  const submit = submitSource()
  const catchAt = submit.indexOf('} catch (error) {')
  assert.ok(catchAt > 0, 'the submit path has a failure branch')
  const failureBranch = submit.slice(catchAt)
  assert.match(failureBranch, /setFailure\(\{ message: errorMessage\(error\)/u)
  assert.match(failureBranch, /error && error\.hint/u, 'the hint is the Host-provided one (api() picks the language)')
  assert.match(failureBranch, /t\('transfers\.upload\.failedHint'\)/u, 'there is a localized fallback hint')
  assert.doesNotMatch(failureBranch, /setChosen\(/u, 'a failed enqueue must not clear the selection')
  assert.match(UPLOAD, /detail: failure\.hint \|\| undefined/u)
})

test('成功只提示已入队并关闭面板，不伪造进度', () => {
  const submit = submitSource()
  const catchAt = submit.indexOf('} catch (error) {')
  const success = submit.slice(0, catchAt)
  assert.match(success, /showFilesNotice\(t\('transfers\.upload\.queued'\)\)/u)
  assert.match(success, /if \(onClose\) onClose\(\)/u)
  assert.doesNotMatch(success, /setInterval|setTimeout/iu, 'the queue polls for the truth; this panel does not poll')
  assert.doesNotMatch(success, /transferredBytes|percent|progress/iu, 'no progress is invented on the client side')
})

// ── the enqueue body ──────────────────────────────────────────────────────

test('enqueue 的 body 键恰好是 hostId / op / localPaths / remoteDir / conflict', () => {
  const literal = enqueueLiteral()
  assert.deepEqual(objectKeys(literal), ['hostId', 'op', 'localPaths', 'remoteDir', 'conflict'])
  assert.match(literal, /op: 'upload'/u, 'the only direction this panel enqueues')
  assert.match(literal, /localPaths,/u, 'the selected absolute paths are sent as paths')
})

test('enqueue 附近没有文件内容字段，83 全篇不拼 content/base64/buffer', () => {
  const literal = enqueueLiteral()
  for (const forbidden of ['content', 'contents', 'body', 'data', 'base64', 'buffer', 'text']) {
    assert.ok(!objectKeys(literal).includes(forbidden), `the enqueue body must not carry ${forbidden}`)
  }
  assert.doesNotMatch(TRANSFERS, /\bbase64\b/u)
  assert.doesNotMatch(TRANSFERS, /(?:^|[\s,{])(?:content|contents|base64|buffer)\s*:/u)
  assert.doesNotMatch(TRANSFERS, /\bFormData\b|\bBlob\b|\breadAsDataURL\b/u, 'no browser file reading path')
})

// ── the wiring in 84 ──────────────────────────────────────────────────────

test('RemoteFilesBody 新增 uploadOpen state，树上方有上传按钮', () => {
  assert.match(BODY, /const \[uploadOpen, setUploadOpen\] = useState\(false\)/u)
  assert.ok(BODY_FLAT.includes("className:'sshR-files-actions'"), 'one action row above the tree')
  assert.ok(BODY_FLAT.includes("'data-testid':'remote-files-upload'"), 'the button carries the stable test id')
  assert.ok(BODY_FLAT.includes('disabled:!hostId||!root'), 'the button is disabled without a host or a folder')
  assert.ok(BODY_FLAT.includes('onClick:()=>setUploadOpen(true)'), 'the button opens the panel')
})

test('面板拿当前远端目录，队列的空态也能开面板', () => {
  assert.ok(
    BODY_FLAT.includes('h(TransferUploadPanel,{hostId,remoteDir:root,onClose:()=>setUploadOpen(false)})'),
    'the panel gets hostId + the listed folder and can close itself'
  )
  assert.ok(
    BODY_FLAT.includes('h(TransferQueue,{hostId,onOpenFiles:()=>setUploadOpen(true)})'),
    'the queue is mounted under the tree and its empty state opens the same panel'
  )
  assert.match(TRANSFERS, /'data-testid': 'transfer-queue'/u, 'the queue exposes its own test id')
})

test('既有树渲染与加载行为没被改写', () => {
  // The walk still starts at the tab's root, one level deep; C2 moved it into the
  // pure, memoized helper so a preview click cannot re-walk the tree.
  assert.match(FILES, /walk\(String\(root \|\| ''\), 0\)/u)
  assert.match(BODY, /h\(RemoteFileRowMemo, \{/u)
  assert.match(BODY, /const load = useCallback\(async \(path\) => \{/u)
  assert.match(BODY, /'data-dsh-ssh-files': root/u)
  assert.match(BODY, /if \(!hostId \|\| !root\) \{/u, 'the invalid-coordinates guard stays')
})

// ── i18n ──────────────────────────────────────────────────────────────────

const UPLOAD_KEYS = [
  'transfers.upload.title',
  'transfers.upload.to',
  'transfers.upload.noTarget',
  'transfers.upload.localDir',
  'transfers.upload.files',
  'transfers.upload.loading',
  'transfers.upload.loadFailed',
  'transfers.upload.empty',
  'transfers.upload.emptyHint',
  'transfers.upload.selectAll',
  'transfers.upload.clearAll',
  'transfers.upload.selected',
  'transfers.upload.conflict',
  'transfers.upload.conflict.rename',
  'transfers.upload.conflict.overwrite',
  'transfers.upload.conflict.skip',
  'transfers.upload.submit',
  'transfers.upload.submitting',
  'transfers.upload.queued',
  'transfers.upload.failedHint'
]

test('i18n：新增 transfers.upload.* 在 zh/en 成对，且只声明在 83', () => {
  const dictionaries = collectDictionaries(CLIENT_DIR)
  assert.deepEqual(dictionaryDiff(dictionaries), { missingEn: [], missingZh: [] })
  for (const key of UPLOAD_KEYS) {
    for (const lang of ['zh', 'en']) {
      const where = dictionaries[lang].get(key)
      assert.ok(where, `missing ${lang} key ${key}`)
      assert.equal(where.file, '83-transfers.js', `${key} (${lang}) is declared in ${where.file}, expected 83`)
    }
  }
  for (const source of [TRANSFERS, FILES]) {
    for (const match of source.matchAll(/t\('(transfers\.[a-zA-Z0-9_.]+)'/gu)) {
      const key = match[1]
      assert.ok(dictionaries.zh.has(key) && dictionaries.en.has(key), `used-but-unpaired key ${key}`)
    }
  }
})

// ── styles ────────────────────────────────────────────────────────────────

const NEW_CLASSES = {
  '84-remote-files.js': ['sshR-files-actions', 'sshR-files-upload-btn', 'sshR-files-upload-label'],
  '83-transfers.js': [
    'sshR-upload-panel',
    'sshR-upload-head',
    'sshR-upload-head-main',
    'sshR-upload-title',
    'sshR-upload-target',
    'sshR-upload-head-actions',
    'sshR-upload-browse',
    'sshR-upload-label',
    'sshR-upload-files',
    'sshR-upload-bar',
    'sshR-upload-count',
    'sshR-upload-list',
    'sshR-upload-row',
    'sshR-upload-size',
    'sshR-upload-state',
    'sshR-upload-error',
    'sshR-upload-foot',
    'sshR-upload-conflict',
    'sshR-upload-actions'
  ]
}

test('新类名都出现在对应 part，并在 39-styles-transfers.js 有一条规则', () => {
  for (const [file, names] of Object.entries(NEW_CLASSES)) {
    const source = file === '83-transfers.js' ? TRANSFERS : FILES
    for (const name of names) {
      assert.ok(source.includes(name), `${file} does not use ${name}`)
      assert.ok(STYLE.includes(`.${name}{`), `39-styles-transfers.js has no rule for .${name}`)
    }
  }
  // No literal colour sneaks in with the new rules.
  assert.doesNotMatch(STYLE, /#[0-9a-fA-F]{3,8}\b/u)
  assert.doesNotMatch(STYLE, /\boklch\s*\(/iu)
})

// ── privacy + timers ──────────────────────────────────────────────────────

test('本机绝对路径不进 console：上传面板零 console，84 的日志行不带路径变量', () => {
  assert.doesNotMatch(TRANSFERS, /console\./u, 'nothing in the transfer part logs')
  assert.doesNotMatch(UPLOAD, /console\./u)
  for (const line of FILES.split('\n').filter((text) => text.includes('console.'))) {
    assert.doesNotMatch(
      line,
      /localDir|localPaths|local\/list|transfer\/enqueue|file\.path/iu,
      `a console line must not carry a local path: ${line.trim()}`
    )
  }
  // The one local path the panel renders is a documented exception (plan §九):
  // it may be text/DOM, never a failure hint built by this part.
  assert.doesNotMatch(UPLOAD, /hint[^\n]*localDir/u)
})

test('没有裸 setInterval：83 每个 interval 都有 clearInterval，files body 不新开 interval', () => {
  const opened = (TRANSFERS.match(/setInterval\(/gu) || []).length
  const cleared = (TRANSFERS.match(/clearInterval\(/gu) || []).length
  assert.ok(opened >= 1, 'the queue still polls')
  assert.ok(cleared >= opened, `every setInterval is cleared (${opened} opened, ${cleared} cleared)`)
  assert.doesNotMatch(BODY, /setInterval\(/u, 'the files body adds no interval of its own')
  assert.doesNotMatch(UPLOAD, /setInterval\(|setTimeout\(/u, 'the panel schedules nothing')
  assert.doesNotMatch(TRANSFERS, /addEventListener\('keydown'/u, 'no global keyboard listener')
})