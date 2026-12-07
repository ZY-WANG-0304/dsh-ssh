// 0.6.0 W4c-2b: the per-row «Retry» entry of the transfer queue
// (`lib/client/83-transfers.js` + `lib/client/39-styles-transfers.js`).
//
// Static contract, read from the real part sources (this repo has no DOM test
// environment and adds no dependency for one):
//   * which rows get the entry: only `failed` and `cancelled`, never a `queued`
//     / `running` / `done` row (a running row already owns the cancel action);
//   * the click: one guarded handler, the button is disabled while the request
//     is in flight (`retrying`) and resets on both outcomes;
//   * the request: `POST /ssh-remote/transfer/retry` with the body literal
//     `{ id }` -- no local path, no file name, no hostId (the Host already knows
//     the task; the bytes resume from the `.part` on its side);
//   * the answer: the snapshot under `task` is merged into the rows already on
//     screen (replace by id, otherwise prepend), never a full list repaint;
//   * a rejection reuses the queue's existing ErrorRow: the headline is picked by
//     the stable code (`transfer-busy` = queue full / still running, everything
//     else = the task may have expired) and the Host hint explains it -- no new
//     global toast, no new timer, no new listener;
//   * i18n: the three keys are paired zh/en and declared in 83 only;
//   * styles: the new class has a rule (with disabled/hover/focus states) and
//     every colour in it is a --dsw-* token.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectDictionaries, dictionaryDiff } from './i18n-parity.test.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const TRANSFERS = readFileSync(join(CLIENT_DIR, '83-transfers.js'), 'utf8')
const STYLE = readFileSync(join(CLIENT_DIR, '39-styles-transfers.js'), 'utf8')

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

const ROW = functionSource(TRANSFERS, 'TransferRow')
const QUEUE = functionSource(TRANSFERS, 'TransferQueue')

/** The `retryTask` arrow function of the queue (from its declaration to `head`). */
function retrySource() {
  const start = QUEUE.indexOf('const retryTask = useCallback(async (task) => {')
  assert.ok(start > 0, 'the queue declares a retryTask handler')
  const end = QUEUE.indexOf('\n      const head =', start)
  assert.ok(end > start, 'the retry handler is bounded by the next declaration')
  return QUEUE.slice(start, end)
}

/** The object literal passed to `api('POST', '/ssh-remote/transfer/retry', …)`. */
function retryLiteral() {
  const marker = "api('POST', '/ssh-remote/transfer/retry',"
  const at = TRANSFERS.indexOf(marker)
  assert.ok(at >= 0, 'the queue posts to /ssh-remote/transfer/retry')
  const open = TRANSFERS.indexOf('{', at + marker.length)
  assert.ok(open > 0, 'the retry call passes an object literal')
  let depth = 0
  for (let index = open; index < TRANSFERS.length; index += 1) {
    const char = TRANSFERS[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return TRANSFERS.slice(open, index + 1)
    }
  }
  assert.fail('unterminated retry body literal')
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
      assert.ok(shorthand, `unexpected retry body entry ${JSON.stringify(entry)}`)
      return shorthand[1]
    })
}

/** The declarations of one `.class{ … }` rule in the stylesheet. */
function cssRule(name) {
  const at = STYLE.indexOf(`.${name}{`)
  assert.ok(at >= 0, `39-styles-transfers.js has no rule for .${name}`)
  const open = STYLE.indexOf('{', at)
  const close = STYLE.indexOf('}', open)
  assert.ok(close > open, `unterminated rule for .${name}`)
  return STYLE.slice(open + 1, close)
}

/** The inner text of the at-rule block that starts at `at` (brace-balanced). */
function atRuleBody(at) {
  let index = STYLE.indexOf('{', at)
  assert.ok(index > 0, 'the at-rule has a body')
  const start = index + 1
  let depth = 1
  for (index = start; index < STYLE.length; index += 1) {
    const char = STYLE[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return STYLE.slice(start, index)
    }
  }
  assert.fail('unterminated at-rule body')
}

// ── which rows get the entry ──────────────────────────────────────────────

test('TransferRow 只在 failed / cancelled 行渲染重试，带稳定 testid 与类名', () => {
  assert.match(TRANSFERS, /^ {4}function TransferRow\(props\) \{/mu)
  assert.match(ROW, /typeof props\.onRetry === 'function'/u, 'onRetry is an optional prop')
  assert.match(
    ROW,
    /const retryable = \(state === 'failed' \|\| state === 'cancelled'\) && typeof props\.onRetry === 'function'/u,
    'only the two stopped-and-retryable states qualify'
  )
  assert.match(ROW, /retryable \? h\('button', \{/u, 'the entry is gated by that one flag')
  assert.ok(ROW.includes("'data-testid': 'transfer-retry'"), 'the entry carries the stable test id')
  assert.ok(ROW.includes('sshR-transfer-retry'), 'the entry carries the stylesheet class')
  assert.match(ROW, /retrying \? t\('transfers\.retrying'\) : t\('transfers\.retry'\)/u, 'both labels go through t()')
  // A queued/running row keeps cancel only, a done row has no action at all.
  assert.doesNotMatch(ROW, /retryable = [^\n]*state === 'queued'/u)
  assert.doesNotMatch(ROW, /retryable = [^\n]*state === 'running'/u)
  assert.doesNotMatch(ROW, /retryable = [^\n]*state === 'done'/u)
})

test('点击走 props.onRetry(task)，进行中 disabled，成功/失败都复位', () => {
  assert.match(ROW, /const \[retrying, setRetrying\] = useState\(false\)/u, 'a local in-flight flag')
  assert.match(ROW, /if \(retrying\) return/u, 'a click that lands twice is a no-op')
  assert.match(ROW, /setRetrying\(true\)/u)
  assert.match(ROW, /await props\.onRetry\(task\)/u, 'the row never calls the route itself')
  assert.match(ROW, /try \{\s*await props\.onRetry\(task\)\s*\} finally \{\s*setRetrying\(false\)/u,
    'the flag resets on success and on failure')
  assert.match(ROW, /disabled: retrying/u, 'the button is disabled while in flight')
  assert.match(ROW, /'aria-busy': retrying \? 'true' : undefined/u)
  assert.match(ROW, /onClick: \(\) => \{ void doRetry\(\) \}/u)
})

// ── one retry per row ─────────────────────────────────────────────────────

test('重试成功后原失败行不再给第二次重试（retried 参与 retryable）', () => {
  assert.match(
    ROW,
    /const retryable = \(state === 'failed' \|\| state === 'cancelled'\) && typeof props\.onRetry === 'function' && props\.retried !== true/u,
    'a row that already spawned a retry shows no second entry'
  )
  assert.match(QUEUE, /const \[retriedFrom, setRetriedFrom\] = useState\(\(\) => new Set\(\)\)/u)
  assert.match(
    QUEUE,
    /retried: retriedFrom\.has\(String\(task\.id \|\| ''\)\)/u,
    'the queue flags the row by the id it was retried from'
  )
})

test('成功后记住旧 id（函数式更新），被回收时清理，换 hostId 时清空', () => {
  const retry = retrySource()
  assert.match(
    retry,
    /setRetriedFrom\(\(prev\) => \{\s*const next = new Set\(prev\)\s*next\.add\(id\)\s*return next\s*\}\)/u,
    'the old id is recorded functionally, never by mutating the current set'
  )
  assert.doesNotMatch(retry, /retriedFrom\.add\(|retriedFromRef|new Set\(retriedFrom\)/u, 'no in-place mutation of the state')
  // The forget path rides the foreground read, which is the only read that can
  // observe a recycled row; the 900ms silent poll must not clear it.
  assert.match(QUEUE, /if \(!silent\) \{\s*setRetryError\(null\)/u)
  assert.match(
    QUEUE,
    /const live = new Set\(list\.map\(\(row\) => String\(\(row && row\.id\) \|\| ''\)\)\)/u,
    'the ids still present in the freshly read list are what survives'
  )
  assert.match(QUEUE, /for \(const oldId of prev\) if \(live\.has\(oldId\)\) next\.add\(oldId\)/u)
  assert.match(QUEUE, /return next\.size === prev\.size \? prev : next/u, 'an unchanged set keeps its identity')
  assert.match(QUEUE, /setRetriedFrom\(new Set\(\)\)/u, 'switching hostId clears the set')
})

test('隐藏旧行的重试只靠状态，不为它加文案；transfers.retry* 恰为四项', () => {
  const dictionaries = collectDictionaries(CLIENT_DIR)
  const expected = ['transfers.retry', 'transfers.retryBusy', 'transfers.retryFailed', 'transfers.retrying']
  for (const lang of ['zh', 'en']) {
    const own = [...dictionaries[lang].keys()].filter((key) => key.startsWith('transfers.retry')).sort()
    assert.deepEqual(own, expected, `${lang} carries exactly the three retry keys`)
  }
})

// ── the request ───────────────────────────────────────────────────────────

test('只发 POST /ssh-remote/transfer/retry，body 恰好是 { id }', () => {
  const literal = retryLiteral()
  assert.ok(
    TRANSFERS.includes("api('POST', '/ssh-remote/transfer/retry', { id })"),
    'the call site spells out the whole body'
  )
  assert.deepEqual(objectKeys(literal), ['id'], 'the body carries the task id and nothing else')
  assert.equal(
    (TRANSFERS.match(/api\('POST', '\/ssh-remote\/transfer\/retry'/gu) || []).length,
    1,
    'one call site only'
  )
  assert.ok(retrySource().includes("api('POST', '/ssh-remote/transfer/retry', { id })"), 'the call lives in the queue')
  for (const forbidden of ['hostId', 'op', 'localPaths', 'remoteDir', 'conflict', 'path', 'paths', 'dir', 'name', 'fileName']) {
    assert.ok(!objectKeys(literal).includes(forbidden), `the retry body must not carry ${forbidden}`)
  }
  // The handler is id-only: no row caption, no rendered path is echoed back.
  assert.doesNotMatch(retrySource(), /localDir|currentFile|remoteDir|transferTaskName/iu)
})

// ── the answer ────────────────────────────────────────────────────────────

test('成功把返回的 task 并入现有列表（同 id 替换 / 否则前插），不整表重刷', () => {
  const retry = retrySource()
  assert.match(retry, /const snapshot = data && data\.task/u, 'the snapshot key is `task`, as with enqueue')
  assert.match(retry, /applyTasks\(/u, 'the rows update from the previous list through the queue merge funnel')
  assert.match(retry, /const rows = Array\.isArray\(tasksRef\.current\) \? tasksRef\.current : \[\]/u)
  assert.match(retry, /applyTasks\(\[snapshot, \.\.\.rows\]\)/u, 'an unknown id is prepended')
  assert.match(retry, /next\[at\] = snapshot/u, 'a known id is replaced in place')
  assert.match(retry, /applyTasks\(next\)/u, 'a known id is replaced in place without a full-list repaint')
  assert.doesNotMatch(retry, /setTasks\(Array\.isArray\(data/u, 'no full-list repaint on success')
  assert.doesNotMatch(retry, /data\.job\b/u, 'the contract key is data.task, never data.job')
})

test('失败复用队列既有 ErrorRow；按 code 选文案（busy ≠ 过期），不新造全局 toast', () => {
  const retry = retrySource()
  assert.match(retry, /setRetryError\(\{/u, 'the rejection is kept as state')
  assert.match(
    retry,
    /const busy = String\(\(failure && failure\.code\) \|\| ''\) === 'transfer-busy'/u,
    'the headline is chosen by the stable error code'
  )
  assert.match(
    retry,
    /message: t\(busy \? 'transfers\.retryBusy' : 'transfers\.retryFailed'\)/u,
    '409 says "queue full / still running", everything else says "may have expired"'
  )
  assert.match(retry, /detail: String\(\(failure && failure\.hint\) \|\| ''\) \|\| errorMessage\(failure\)/u,
    'the Host hint leads (it already splits the two 409 causes), its redacted message is the fallback')
  assert.match(QUEUE, /message: retryError\.message/u, 'the queue renders it through its ErrorRow')
  assert.match(QUEUE, /detail: retryError\.detail \|\| undefined/u)
  // No second notice surface and no invented copy in the retry path.
  assert.doesNotMatch(QUEUE, /showFilesNotice|createElement|document\.body/u)
  assert.ok(!retry.includes('transfers.failedFallback'), 'the retry path does not reuse the row-failure line')
  // The busy line never claims the task expired.
  assert.ok(!/transfers\.retryBusy[^,}]*过期/u.test(TRANSFERS), 'the busy copy carries no expiry claim')
})

test('不新开 timer / 监听器：沿用 900ms 轮询，失败只是静默补真值', () => {
  const retry = retrySource()
  assert.doesNotMatch(retry, /setInterval\(|setTimeout\(/u, 'the retry path schedules nothing')
  assert.match(retry, /void refresh\(\{ silent: true \}\)/u, 'the existing poll refetches the truth')
  assert.equal((TRANSFERS.match(/setInterval\(/gu) || []).length, 1, 'still the one queue interval')
  const opened = (TRANSFERS.match(/setInterval\(/gu) || []).length
  const cleared = (TRANSFERS.match(/clearInterval\(/gu) || []).length
  assert.ok(cleared >= opened, `every setInterval is cleared (${opened} opened, ${cleared} cleared)`)
  assert.equal(
    (TRANSFERS.match(/addEventListener\(/gu) || []).length,
    (TRANSFERS.match(/removeEventListener\(/gu) || []).length,
    'every listener added is removed on unmount'
  )
  assert.doesNotMatch(TRANSFERS, /addEventListener\('keydown'/u, 'no global keyboard listener')
  assert.doesNotMatch(TRANSFERS, /console\./u, 'nothing in the transfer part logs')
})

// ── i18n ──────────────────────────────────────────────────────────────────

const RETRY_KEYS = ['transfers.retry', 'transfers.retrying', 'transfers.retryFailed', 'transfers.retryBusy']

test('i18n：transfers.retry / retrying / retryFailed / retryBusy 在 zh/en 成对，且只声明在 83', () => {
  const dictionaries = collectDictionaries(CLIENT_DIR)
  assert.deepEqual(dictionaryDiff(dictionaries), { missingEn: [], missingZh: [] })
  for (const key of RETRY_KEYS) {
    for (const lang of ['zh', 'en']) {
      const where = dictionaries[lang].get(key)
      assert.ok(where, `missing ${lang} key ${key}`)
      assert.equal(where.file, '83-transfers.js', `${key} (${lang}) is declared in ${where.file}, expected 83`)
    }
  }
  assert.ok(TRANSFERS.includes("'transfers.retry': '重试',"), 'zh label is 重试')
  assert.ok(TRANSFERS.includes("'transfers.retry': 'Retry',"), 'en label is Retry')
  assert.ok(TRANSFERS.includes("'transfers.retrying': '重试中…',"))
  assert.ok(TRANSFERS.includes("'transfers.retrying': 'Retrying…',"))
  assert.ok(TRANSFERS.includes("'transfers.retryBusy': '队列已满或任务还在跑，稍后再试。',"), 'zh 409 copy')
  assert.ok(
    TRANSFERS.includes("'transfers.retryBusy': 'The queue is full or the task is still running; try again shortly.',"),
    'en 409 copy'
  )
  for (const key of RETRY_KEYS) {
    assert.equal(
      (TRANSFERS.match(new RegExp(`'${key.replace(/\./gu, '\\.')}':`, 'gu')) || []).length,
      2,
      `${key} is declared once per language`
    )
  }
  // Every one of them is actually rendered through t(), not just defined.
  assert.match(ROW, /t\('transfers\.retry'\)/u)
  assert.match(ROW, /t\('transfers\.retrying'\)/u)
  assert.match(QUEUE, /t\(busy \? 'transfers\.retryBusy' : 'transfers\.retryFailed'\)/u)
})

// ── styles ────────────────────────────────────────────────────────────────

test('sshR-transfer-retry 有规则（含 disabled / hover / focus），颜色只用 --dsw-* token', () => {
  const base = cssRule('sshR-transfer-retry')
  for (const state of [':disabled{', ':hover{', ':focus-visible{']) {
    assert.ok(STYLE.includes(`.sshR-transfer-retry${state}`), `no ${state} rule for the retry entry`)
  }
  assert.match(base, /cursor:pointer/u)
  assert.match(STYLE, /\.sshR-transfer-retry:disabled\{[^}]*cursor:default/u)
  assert.match(STYLE, /\.sshR-transfer-retry:focus-visible\{[^}]*outline:2px solid var\(--dsw-alias-/u,
    'focus keeps a visible ring instead of outline:none')
  assert.doesNotMatch(base, /outline:\s*none/u)
  // Every custom property the new rules read is a DSH token of the allowed kinds.
  const rules = [`sshR-transfer-retry`, `sshR-transfer-retry:hover`, `sshR-transfer-retry:disabled`, `sshR-transfer-retry:focus-visible`]
    .map((selector) => {
      const at = STYLE.indexOf(`.${selector}{`)
      assert.ok(at >= 0, `missing rule .${selector}`)
      const open = STYLE.indexOf('{', at)
      return STYLE.slice(open + 1, STYLE.indexOf('}', open))
    })
    .join('\n')
  const tokens = [...rules.matchAll(/var\((--[a-z0-9-]+)/gu)].map((match) => match[1])
  assert.ok(tokens.length > 0, 'the retry rule reads DSH tokens')
  for (const token of tokens) {
    assert.match(token, /^--dsw-(?:alias|radius|font)-/u, `token ${token} is not an allowed --dsw-* token`)
  }
  // No literal colour anywhere in the sheet, not only in the new rules.
  assert.doesNotMatch(STYLE, /#[0-9a-fA-F]{3,8}\b/u)
  assert.doesNotMatch(STYLE, /\boklch\s*\(|\brgba?\s*\(|\bhsla?\s*\(/iu)
  assert.doesNotMatch(STYLE, /var\(--dsw-[a-z0-9-]+,[^)]*\)/u, 'no hardcoded fallback inside var()')
})

test('窄面板下重试入口与取消同样换行，不与行内容挤压', () => {
  for (const block of ['@media (max-width:560px)', '@container (max-width:560px)']) {
    const at = STYLE.indexOf(block)
    assert.ok(at >= 0, `missing ${block} block`)
    assert.match(atRuleBody(at), /\.sshR-transfer-retry\{margin-left:34px\}/u, `${block} stacks the retry entry`)
  }
})