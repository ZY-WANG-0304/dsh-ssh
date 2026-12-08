// 0.6.0 W7-2: the jump attribution survives `api()`, and an agent device stops
// being reported as a password device in the two client surfaces that offered no
// agent entry point.
//
// Three contracts, all read from the real part sources (no DOM):
//   * `api()` keeps `hop` / `hopDevice` / `causeCode` on the failure it throws,
//     because 45-device-ops rewrites「目标连不上」into「跳板「名」的问题」from
//     exactly those three fields (and rethrows them from the route dialog). The
//     copy is optional and whitelisted: no `cause`, no `stack`, no arbitrary Host
//     field, and a plain failure keeps the old `code/reason/hint/retryable`
//     shape plus the spec T `stage`/`action` evidence added in W7C-02;
//   * the HostPicker meta line names ssh-agent devices honestly instead of
//     calling every non-key device「密码」;
//   * the new/edit-device dialog offers the third auth choice that 67's
//     `hostPayload()` and store v3 already accept, and hides the password/key
//     inputs while it is selected (evaluated, not just read, by running the real
//     conditional with a stub `h`).
//
// Knowledge constraint: parts carry no `export`, so they cannot be `node --check`ed
// on their own; the whole-part syntax gate is `npm run build:client` plus
// `node --check lib/client.js`.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectDictionaries, dictionaryDiff } from './i18n-parity.test.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const API = readFileSync(join(CLIENT_DIR, '20-api.js'), 'utf8')
const PRIMITIVES = readFileSync(join(CLIENT_DIR, '35-ui-primitives.js'), 'utf8')
const DEVICE_OPS = readFileSync(join(CLIENT_DIR, '45-device-ops.js'), 'utf8')
const SETTINGS_SECTION = readFileSync(join(CLIENT_DIR, '50-settings-section.js'), 'utf8')
const DIALOG_FLOW = readFileSync(join(CLIENT_DIR, '67-dialog-flow.js'), 'utf8')
const DIALOG_BODY = readFileSync(join(CLIENT_DIR, '69-dialog-body.js'), 'utf8')

// ── tiny source scanners (string/comment aware) ───────────────────────────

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
    if (char === '/' && (source[index + 1] === '/' || source[index + 1] === '*')) {
      index = source[index + 1] === '/' ? source.indexOf('\n', index) : source.indexOf('*/', index) + 2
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
  assert.ok(match, `no top-level function ${name} in this part`)
  return balancedSource(source, match.index + match[0].length - 1)
}

/** The source of the balanced `{ ... }` that follows `needle`. */
function blockSource(source, needle) {
  const at = source.indexOf(needle)
  assert.ok(at >= 0, `missing source marker: ${needle}`)
  return balancedSource(source, source.indexOf('{', at + needle.length - 1))
}

/** The balanced call `('div', …)` whose head starts at `needle`. */
function callSource(source, needle) {
  const at = source.indexOf(needle)
  assert.ok(at >= 0, `missing call: ${needle}`)
  return balancedSource(source, source.indexOf('(', at))
}

/** Top-level keys of one flat object literal (`key: value` and shorthand). */
function objectKeys(literal) {
  const inner = literal.slice(literal.indexOf('{') + 1, literal.lastIndexOf('}'))
  const parts = []
  let depth = 0
  let current = ''
  for (const char of inner) {
    if (char === '{' || char === '[' || char === '(') depth += 1
    else if (char === '}' || char === ']' || char === ')') depth -= 1
    if (char === ',' && depth === 0) { parts.push(current); current = ''; continue }
    current += char
  }
  parts.push(current)
  return parts.map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const explicit = /^([A-Za-z_$][\w$]*)\s*:/u.exec(entry)
    assert.ok(explicit, `unexpected object entry ${JSON.stringify(entry)}`)
    return explicit[1]
  })
}

// ── defect 1: api() keeps the hop attribution ─────────────────────────────

const API_FN = functionSource(API, 'api')
const HOP_BLOCK = blockSource(API_FN, "if (data?.hop === 'jump') {")

test('api() 的失败形状没变：code / reason / hint / retryable 照旧', () => {
  assert.match(API_FN, /failure\.code = data\?\.code \|\| ''/u)
  assert.match(API_FN, /failure\.reason = data\?\.reason \|\| ''/u)
  // 0.6.0 W2 i18n-02: the hint's language now follows the plugin language
  // (12-i18n-lang's `isEnglishUi()`, wrapped by this part's
  // `failureUiIsEnglish`), not the host page's `documentElement.lang`. What the
  // old line really pinned stays pinned: the hint is still the failure's own
  // step, and an English UI still prefers `hintEn` over the Chinese `hint`.
  assert.match(API_FN, /failure\.hint = failureUiIsEnglish\(\)/u)
  assert.match(API_FN, /\? \(data\?\.hintEn \|\| data\?\.hint \|\| ''\)/u, 'an English UI takes hintEn first')
  assert.match(API_FN, /: \(data\?\.hint \|\| data\?\.hintEn \|\| ''\)/u, 'a Chinese UI takes hint first')
  assert.match(API, /function failureUiIsEnglish\(\) \{/u)
  assert.match(API, /if \(typeof isEnglishUi === 'function'\) return isEnglishUi\(\)/u)
  assert.doesNotMatch(API_FN, /document\.documentElement\.lang/u, 'the failure shape must not branch on the host page')
  assert.match(API_FN, /failure\.retryable = data\?\.retryable/u)
  // 0.6.0 W7C-02: spec T evidence (`stage`/`action`) is copied too. The Host
  // sends both on every catalogued failure and the panel error rows render
  //「阶段 + 下一步」, so leaving them off the failure made that whole surface
  // dead code. They are bounded plain strings (specTField), nothing else.
  assert.match(API_FN, /failure\.stage = specTField\(data\?\.stage\)/u)
  assert.match(API_FN, /failure\.action = specTField\(data\?\.action\)/u)
  // The whitelist is complete: nothing else is copied onto the failure.
  // `rawMessage` is the one addition (0.6.0 W5): the message may be rewritten
  // into English for an English UI, so the sentence the Host actually sent is
  // kept beside it. It is set only when that rewrite happened.
  const assigned = [...API_FN.matchAll(/failure\.([A-Za-z_$][\w$]*)\s*=/gu)].map((match) => match[1])
  assert.deepEqual(
    [...new Set(assigned)].sort(),
    ['action', 'causeCode', 'code', 'hint', 'hop', 'hopDevice', 'rawMessage', 'reason', 'retryable', 'stage'],
    'api() copies only the documented failure fields'
  )
})

test('失败分支按 hop:jump 拷贝 hop / hopDevice / causeCode', () => {
  assert.match(API_FN, /if \(data\?\.hop === 'jump'\) \{/u, 'only a hop failure gets attribution')
  assert.match(HOP_BLOCK, /failure\.hop = 'jump'/u)
  assert.match(HOP_BLOCK, /const hopDevice = data\?\.hopDevice/u)
  assert.match(HOP_BLOCK, /typeof hopDevice === 'object'/u)
  assert.match(HOP_BLOCK, /const causeCode = data\?\.causeCode \|\| data\?\.cause\?\.code/u)
  assert.match(HOP_BLOCK, /typeof causeCode === 'string' && causeCode/u, 'causeCode stays a non-empty string')
})

test('hopDevice 只拷 id/name/address 三个字符串，不透传整对象', () => {
  const literal = blockSource(HOP_BLOCK, 'failure.hopDevice = {')
  assert.deepEqual(objectKeys(literal), ['id', 'name', 'address'])
  for (const field of ['id', 'name', 'address']) {
    assert.match(literal, new RegExp(`String\\(hopDevice\\.${field} \\|\\| ''\\)`, 'u'), `${field} is coerced to a string`)
  }
  assert.doesNotMatch(HOP_BLOCK, /\.\.\.hopDevice|Object\.assign\([^)]*hopDevice/u, 'no wholesale spread')
})

test('api() 不透传 cause / stack / 任意其它 Host 字段', () => {
  assert.doesNotMatch(API_FN, /failure\.(?:cause|stack|data|body|headers)\s*=/u)
  assert.doesNotMatch(API_FN, /Object\.assign\(failure, data\)/u)
  assert.doesNotMatch(API_FN, /failure\[[^\]]+\]/u, 'no computed field copy')
})

test('45 的消费方读的正是这三个字段（链路闭合，含 956 的 rethrow）', () => {
  const normalize = functionSource(DEVICE_OPS, 'deviceOpsFailure')
  assert.match(normalize, /String\(source\.hop \|\| ''\) === 'jump'/u)
  assert.match(normalize, /source\.hopDevice/u)
  assert.match(normalize, /source\.causeCode \|\| source\.cause\?\.code/u, 'the same fallback api() now uses')
  const saveRoute = blockSource(DEVICE_OPS, 'const saveRoute = async (payload) => {')
  assert.match(saveRoute, /hop: info\.hop, hopDevice: info\.hopDevice, causeCode: info\.causeCode/u)
})

// ── defect 2: HostPicker names agent devices honestly ─────────────────────

const HOST_PICKER = functionSource(PRIMITIVES, 'HostPicker')
const HOST_AUTH_LABEL = functionSource(PRIMITIVES, 'hostAuthLabel')

test('HostPicker 的 meta 把 agent / key / password 分成三支', () => {
  assert.match(HOST_PICKER, /className: 'sshR-hostMeta' \}, hostAuthLabel\(host\)\)/u)
  assert.match(HOST_AUTH_LABEL, /const kind = host && host\.auth \? host\.auth\.kind : ''/u)
  assert.match(HOST_AUTH_LABEL, /if \(kind === 'agent'\) return t\('z\.authAgent'\)/u)
  assert.match(HOST_AUTH_LABEL, /if \(kind === 'key'\) return t\('z\.authKey'\)/u)
  assert.match(HOST_AUTH_LABEL, /return t\('z\.authPassword'\)/u)
  // The agent test is asked first, so a key device still reads「私钥」and only
  // an agent device reaches the new label.
  assert.ok(
    HOST_AUTH_LABEL.indexOf("kind === 'agent'") < HOST_AUTH_LABEL.indexOf("kind === 'key'"),
    'the agent branch precedes the key/password pair'
  )
  // The label helper sits after the `copied` flash timer so the part's timer
  // whitelist line (audit-timers) keeps pointing at the same call site.
  assert.ok(PRIMITIVES.indexOf('function hostAuthLabel(') > PRIMITIVES.indexOf('function errorMessage('))
})

test('z.authAgent / z.authAgentHint 只在 50 声明一次，35 和 69 直接复用', () => {
  const dictionaries = collectDictionaries(CLIENT_DIR)
  assert.deepEqual(dictionaryDiff(dictionaries), { missingEn: [], missingZh: [] })
  for (const key of ['z.authAgent', 'z.authAgentHint']) {
    for (const lang of ['zh', 'en']) {
      const where = dictionaries[lang].get(key)
      assert.ok(where, `missing ${lang} key ${key}`)
      assert.equal(where.file, '50-settings-section.js', `${key} (${lang}) is declared in ${where.file}`)
    }
  }
  // One declaration only: a second copy in 35 would be dead weight (50 assigns later).
  for (const part of [PRIMITIVES, DIALOG_BODY]) {
    assert.doesNotMatch(part, /'z\.authAgent(?:Hint)?'\s*:/u, 'do not re-declare a key that 50 already owns')
  }
  assert.match(SETTINGS_SECTION, /'z\.authAgentHint': '使用本机 ssh-agent/u, 'the shared hint is the 50 wording')
})

// ── defect 3: the device dialog offers the agent choice ───────────────────

/** The auth fragment (`form.authKind === 'password' ? … : …`) of 69. */
function authFragment() {
  const at = DIALOG_BODY.search(/form\.authKind === 'password'\s*\n\s*\? h\('div', null,/u)
  assert.ok(at > 0, '69 renders the auth inputs from an authKind conditional')
  let depth = 0
  let index = at
  while (index < DIALOG_BODY.length) {
    const char = DIALOG_BODY[index]
    if (char === '\'' || char === '"' || char === '`') { index = skipQuoted(DIALOG_BODY, index); continue }
    if ('([{'.includes(char)) depth += 1
    else if (')]}'.includes(char)) {
      if (depth === 0) break // the parent h(...) closes here
      depth -= 1
    }
    index += 1
  }
  return DIALOG_BODY.slice(at, index)
}

/** Every rendered node of the auth fragment for one `authKind`. */
function authNodes(authKind) {
  const fragment = authFragment()
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter((child) => child != null && child !== false && child !== true) })
  const t = (key) => key
  const noop = () => {}
  // eslint-disable-next-line no-new-func
  const render = new Function('h', 't', 'form', 'errors', 'showPassword', 'update', 'setShowPassword',
    'EyeIcon', 'FieldError', 'Icon', 'keyFileRef', `return (${fragment})`)
  const root = render(h, t, { authKind, password: '', privateKeyPath: '', passphrase: '' }, {}, false,
    noop, noop, 'EyeIcon', 'FieldError', 'Icon', { current: null })
  const nodes = []
  const walk = (node) => {
    if (node == null || node === false || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (node.children) node.children.forEach(walk)
    nodes.push(node)
  }
  walk(root)
  return nodes
}

const textOf = (nodes) => nodes.flatMap((node) => node.children || []).filter((child) => typeof child === 'string')
const inputs = (nodes) => nodes.filter((node) => node.type === 'input')

test('认证方式有三个按钮，agent 用 aria-pressed 同款写法', () => {
  const segment = callSource(DIALOG_BODY, "h('div', { className: 'rem-seg' },")
  for (const kind of ['password', 'key', 'agent']) {
    assert.match(segment, new RegExp(`'aria-pressed': form\\.authKind === '${kind}' \\? 'true' : 'false'`, 'u'))
    assert.match(segment, new RegExp(`onClick: \\(\\) => update\\(\\{ authKind: '${kind}' \\}\\)`, 'u'))
  }
  assert.match(segment, /t\('z\.authAgent'\)/u, 'the third button reuses the shared label')
})

test('选中 agent 时不渲染密码/私钥输入，只给一行说明', () => {
  const nodes = authNodes('agent')
  assert.deepEqual(
    inputs(nodes).map((node) => node.props['aria-label'] || node.props.type),
    [],
    'an agent device asks for no password, no key path and no key file'
  )
  assert.ok(textOf(nodes).includes('z.authAgentHint'), 'the agent branch explains where the key comes from')
  assert.doesNotMatch(JSON.stringify(nodes), /z\.(?:password|privateKey|passphrase)/u, 'no hidden secret field remains')
})

test('password / key 两支保持原样（没有为了加 agent 而回归）', () => {
  const password = inputs(authNodes('password'))
  assert.deepEqual(password.map((node) => node.props['aria-label']), ['z.password'])
  assert.deepEqual(password.map((node) => node.props.placeholder), ['z.passwordPlaceholder'])

  const key = authNodes('key')
  const labels = inputs(key).map((node) => node.props['aria-label'] || `type:${node.props.type}`)
  assert.match(labels.join(','), /z\.privateKey/u)
  assert.ok(labels.includes('type:file'), 'the key-file picker is still there')
  assert.ok(textOf(key).includes('z.passphrase'))
  assert.ok(!textOf(key).includes('z.authAgentHint'))
})

test('67 的流程本来就支持 agent，只读确认，不顺手改', () => {
  const hostPayload = blockSource(DIALOG_FLOW, 'const hostPayload = () => {')
  assert.match(hostPayload, /const auth = form\.authKind === 'agent'/u)
  assert.match(hostPayload, /\? \{ kind: 'agent' \}/u)
  assert.match(DIALOG_FLOW, /if \(form\.authKind === 'key'\) \{\s*\n\s*if \(!form\.privateKeyPath\.trim\(\)\) next\.privateKey/u)
  assert.match(DIALOG_FLOW, /\} else if \(form\.authKind === 'password' && !editingId && !form\.password\)/u)
  assert.doesNotMatch(DIALOG_FLOW, /authKind === 'agent'[^\n]*next\.(?:privateKey|password)/u, 'agent needs no field')
  // Editing an existing agent device lands on the same third choice: the form is
  // built by 50's hostToForm, which already maps auth.kind 'agent'.
  assert.match(DIALOG_FLOW, /setForm\(hostToForm\(host\)\)/u)
  assert.match(SETTINGS_SECTION, /authKind: host\.auth\?\.kind === 'agent' \? 'agent'/u)
})

// ── the three parts stay quiet ────────────────────────────────────────────

test('改动的三处没有新增定时器或全局监听', () => {
  assert.doesNotMatch(HOST_PICKER, /setInterval\(|setTimeout\(|addEventListener\(/u)
  assert.doesNotMatch(HOST_AUTH_LABEL, /setInterval\(|setTimeout\(|addEventListener\(/u)
  assert.doesNotMatch(authFragment(), /setInterval\(|setTimeout\(|addEventListener\(/u)
  assert.doesNotMatch(HOP_BLOCK, /setInterval\(|setTimeout\(|addEventListener\(/u)
})