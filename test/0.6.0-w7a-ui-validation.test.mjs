// Wave 7B regression tests for U-05 (P2) of the Wave 7A UI audit:
//
//   The 新建连接 card (PanelHostForm in lib/client/52-hosts-pane.js) had no
//   client-side validation. Pressing 保存 on an empty form POSTed
//   /ssh-remote/hosts/save and the Host answered 400 `host is required`, which
//   the card rendered as the raw English sentence at the top of the dialog: no
//   field was marked invalid, nothing pointed at 主机, and a Chinese UI showed
//   English. The old wizard (67-dialog-flow) already had the localized checks
//   (`z.validation.*`), so the panel form must validate the same rules before
//   the request leaves the browser.
//
// Method: the client is a set of text shards concatenated into one classic
// script, so the parts cannot be imported by Node. This file slices the real
// functions out of lib/client/*.js and runs them against a tiny React-shaped
// harness in `new Function`:
//   * `h` is a plain element factory (the same (type, props, ...children) shape
//     as React.createElement);
//   * `useState`/`useRef` are real hook cells that re-render the component
//     synchronously, so clicking 保存 has the same control flow as the browser;
//   * the shared primitives (Modal/Btn/Field/Input/…) are marker components, so
//     assertions read the element tree the browser would render.
// Nothing under test is re-implemented: every function is the shipped source.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const readPart = (name) => readFileSync(join(CLIENT_DIR, name), 'utf8')

const ZH = readPart('10-i18n-zh.js')
const EN = readPart('11-i18n-en.js')
const LANG = readPart('12-i18n-lang.js')
const STORE = readPart('50-panel-store.js')
const SETTINGS = readPart('50-settings-section.js')
const BROWSER = readPart('62-remote-browser.js')
const PANE = readPart('52-hosts-pane.js')

// Marker component identities: the element tree keeps them as `type`, exactly
// like React would, so the tests can find the form area without rendering it.
const MARKERS = {
  Modal: 'Modal',
  Btn: 'Btn',
  Field: 'Field',
  Input: 'Input',
  SegmentedControl: 'SegmentedControl',
  PasswordInput: 'PasswordInput',
  ErrorRow: 'ErrorRow',
  Icon: 'Icon'
}

/** Source text of one top-level `function name(...) { ... }` declaration. */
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
  // The body starts after the parameter list, not at the first '{': a default
  // parameter may itself be an object (`{ isCreate = false } = {}`), and brace
  // counting from there would slice the parameters and lose the body.
  const bodyStart = source.indexOf(') {', match.index) + 2
  assert.ok(bodyStart > 1, `cannot find the body of ${name}`)
  let index = source.indexOf('{', bodyStart)
  let depth = 0
  for (; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) {
        index += 1
        break
      }
    }
  }
  return source.slice(match.index, index)
}

/** One single-line top-level declaration, e.g. `let hostFormUid = 0`. */
function extractLine(source, pattern, label) {
  const match = pattern.exec(source)
  assert.ok(match, `missing ${label}`)
  return match[0]
}

/**
 * Every `Object.assign(DICT.<lang>, { ... })` block of `source`, each kept as
 * the real lines (a brace counter cannot be used because dictionary values
 * legitimately contain braces such as `{count}`).
 */
function dictBlocks(source, lang) {
  const lines = source.split('\n')
  const marker = `Object.assign(DICT.${lang}, {`
  const blocks = []
  for (let start = 0; start < lines.length; start += 1) {
    if (!lines[start].includes(marker)) continue
    let end = start + 1
    for (; end < lines.length; end += 1) {
      if (/^\s*\}\)\s*$/u.test(lines[end])) break
    }
    assert.ok(end < lines.length, `unterminated ${marker} block at line ${start + 1}`)
    blocks.push(lines.slice(start, end + 1).join('\n'))
    start = end
  }
  return blocks
}

/** The real `t()` bound to one language, including 52's own DICT overrides. */
function getDictionary(language) {
  const source = [
    ZH,
    EN,
    LANG,
    ...dictBlocks(PANE, 'zh'),
    ...dictBlocks(PANE, 'en'),
    'return { t, DICT };'
  ].join('\n')
  const factory = new Function('window', 'navigator', source)
  return factory(
    { localStorage: { getItem: () => null, setItem: () => {} }, location: { reload: () => {} } },
    { language: language === 'zh' ? 'zh-CN' : 'en-US' }
  )
}

/** React.createElement shape: `h(type, props, ...children)`. */
function createElement(type, props, ...children) {
  const element = { type, props: { ...(props || {}) } }
  if (children.length === 1) element.props.children = children[0]
  else if (children.length > 1) element.props.children = children
  return element
}

/** Depth-first walk of an element tree; visits children and modal footers. */
function walk(node, visit) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (!node || typeof node !== 'object') return
  if (!('type' in node) || !('props' in node)) return
  visit(node)
  walk(node.props.children, visit)
  walk(node.props.footer, visit)
}

function elementsOf(tree, type) {
  const found = []
  walk(tree, (node) => {
    if (node.type === type) found.push(node)
  })
  return found
}

/** Real hook cells: setters update state and re-render the mounted component. */
function createHooks() {
  const states = []
  const refs = []
  let cursor = 0
  let rerender = () => {}
  const useState = (initial) => {
    const index = cursor
    cursor += 1
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
    const set = (next) => {
      const value = typeof next === 'function' ? next(states[index]) : next
      if (Object.is(value, states[index])) return
      states[index] = value
      rerender()
    }
    return [states[index], set]
  }
  const useRef = (initial) => {
    const index = cursor
    cursor += 1
    if (!(index in refs)) refs[index] = { current: initial }
    return refs[index]
  }
  return {
    begin() { cursor = 0 },
    setRerender(fn) { rerender = fn },
    useState,
    useRef
  }
}

/**
 * Runs the real PanelHostForm and the validation helpers it now calls, in one
 * function scope, against marker primitives and a document stub that records
 * which element id received focus.
 */
function loadFormModule({
  language = 'zh',
  fixtureForm = null,
  panelStore = { saveHost: async () => ({}) },
  documentObject = { getElementById: () => null },
  hooks
} = {}) {
  const emptyHostSource = extractFunction(SETTINGS, 'emptyHostForm')
    .replace('function emptyHostForm(', 'function realEmptyHostForm(')
  const source = [
    ZH,
    EN,
    LANG,
    ...dictBlocks(PANE, 'zh'),
    ...dictBlocks(PANE, 'en'),
    extractLine(PANE, /^[ \t]*let hostFormUid = 0[ \t]*$/mu, 'hostFormUid declaration'),
    emptyHostSource,
    extractFunction(SETTINGS, 'hostToForm'),
    extractFunction(BROWSER, 'isValidWslUserClient'),
    extractLine(STORE, /^[ \t]*const SSH_ERROR_STAGE_RE = .*$/mu, 'SSH_ERROR_STAGE_RE'),
    extractLine(STORE, /^[ \t]*const SSH_ERROR_ACTION_RE = .*$/mu, 'SSH_ERROR_ACTION_RE'),
    extractFunction(STORE, 'errorStageOf'),
    extractFunction(STORE, 'errorActionOf'),
    extractFunction(STORE, 'panelErrorOf'),
    extractFunction(PANE, 'panelHostFormValidation'),
    extractFunction(PANE, 'focusPanelHostFormError'),
    extractFunction(PANE, 'PanelFieldError'),
    extractFunction(PANE, 'panelHostServerFailure'),
    extractFunction(PANE, 'PanelHostForm'),
    'function emptyHostForm() { return Object.assign(realEmptyHostForm(), __fixtureForm || {}) }',
    'return { PanelHostForm, panelHostFormValidation, PanelFieldError, focusPanelHostFormError, panelHostServerFailure, emptyHostForm, t, DICT }'
  ].join('\n')
  const factory = new Function(
    'h', 'useState', 'useRef', 'supportsWsl', 'panelStore', 'document', 'window', 'navigator', '__fixtureForm',
    'Modal', 'Btn', 'Field', 'Input', 'SegmentedControl', 'PasswordInput', 'ErrorRow', 'Icon',
    source
  )
  return factory(
    createElement,
    hooks.useState,
    hooks.useRef,
    () => true,
    panelStore,
    documentObject,
    { localStorage: { getItem: () => null, setItem: () => {} }, location: { reload: () => {} } },
    { language: language === 'zh' ? 'zh-CN' : 'en-US' },
    fixtureForm,
    ...Object.values(MARKERS)
  )
}

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0) })

/** Mounts the real PanelHostForm in create mode and returns inspection helpers. */
function mountForm({
  language = 'zh',
  fixtureForm = null,
  saveHost = async () => ({}),
  onSaved = () => {},
  onClose = () => {}
} = {}) {
  const hooks = createHooks()
  const focusCalls = []
  const focusables = new Map()
  const documentObject = { getElementById: (id) => focusables.get(id) || null }
  const saveHostCalls = []
  const panelStore = {
    saveHost: async (payload) => {
      saveHostCalls.push(payload)
      return saveHost(payload)
    }
  }
  const module = loadFormModule({ language, fixtureForm, panelStore, documentObject, hooks })
  const onSavedCalls = []
  const onCloseCalls = []
  const props = {
    mode: 'create',
    host: null,
    onSaved: () => { onSavedCalls.push(true); onSaved() },
    onClose: () => { onCloseCalls.push(true); onClose() }
  }
  let tree = null
  const render = () => {
    hooks.begin()
    tree = module.PanelHostForm(props)
  }
  hooks.setRerender(render)
  render()
  // The browser focuses real DOM nodes by id; register one focus spy per input
  // id the card actually rendered.
  walk(tree, (node) => {
    if (node.type === MARKERS.Input && node.props.id) {
      focusables.set(node.props.id, { focus: () => { focusCalls.push(node.props.id) } })
    }
  })
  const input = (suffix) => elementsOf(tree, MARKERS.Input)
    .find((node) => String(node.props.id || '').endsWith(suffix)) || null
  return {
    module,
    get tree() { return tree },
    focusCalls,
    saveHostCalls,
    onSavedCalls,
    onCloseCalls,
    input,
    fieldErrors() {
      return elementsOf(tree, module.PanelFieldError)
    },
    errorRow() {
      return elementsOf(tree, MARKERS.ErrorRow)[0] || null
    },
    clickSave() {
      const button = elementsOf(tree, MARKERS.Btn).find((node) => node.props.key === 'save')
      assert.ok(button, 'the card footer renders a save button')
      button.props.onClick()
    }
  }
}

// ── the regression: an empty form must not reach the Host ─────────────────

test('U-05: 空表单点保存不发请求，host 标红并就近显示中文错误', async () => {
  const zh = getDictionary('zh')
  const harness = mountForm()
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 0, 'the empty form must not reach /hosts/save')
  const host = harness.input('-host')
  assert.ok(host, 'the host input is rendered')
  assert.equal(host.props.invalid, true, 'the host input must render the invalid style')
  assert.equal(host.props['aria-invalid'], 'true', 'assistive tech must see the invalid state')

  const hostError = harness.fieldErrors().find((node) => node.props.code === 'host-required')
  assert.ok(hostError, 'the host field has its own error line')
  assert.equal(hostError.props.message, zh.t('z.validation.host'), 'the message is the wizard copy')
  assert.match(hostError.props.message, /[\u4e00-\u9fff]/u, 'a Chinese UI must show Chinese')
  assert.equal(host.props['aria-describedby'], hostError.props.id, 'the error is wired to the input')
  assert.equal(harness.focusCalls[0], host.props.id, 'focus moves to the first invalid field')
})

test('U-05: 非法端口同样在客户端拦截，焦点落在端口字段', async () => {
  const zh = getDictionary('zh')
  const harness = mountForm({ fixtureForm: { host: 'example.com', port: '70000', password: 'secret' } })
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 0, 'an out-of-range port must not reach the Host')
  const port = harness.input('-port')
  assert.equal(port.props.invalid, true)
  assert.equal(port.props['aria-invalid'], 'true')
  const portError = harness.fieldErrors().find((node) => node.props.code === 'port-invalid')
  assert.ok(portError)
  assert.equal(portError.props.message, zh.t('z.validation.port'))
  assert.equal(harness.focusCalls[0], port.props.id, 'focus moves to the first invalid field')
})

test('U-05: 空端口按默认 22 通过校验', async () => {
  const harness = mountForm({ fixtureForm: { host: 'example.com', port: '', password: 'secret' } })
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 1, 'an empty port is the documented default')
  assert.equal(harness.saveHostCalls[0].port, 22, 'the payload keeps the default 22')
  assert.equal(harness.fieldErrors().length, 0, 'no field is marked invalid')
})

test('U-05: 合法表单发一次请求且没有错误', async () => {
  const harness = mountForm({
    fixtureForm: { host: 'example.com', port: '2222', username: 'alice', password: 'secret' }
  })
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 1)
  const payload = harness.saveHostCalls[0]
  assert.equal(payload.host, 'example.com')
  assert.equal(payload.port, 2222)
  assert.equal(payload.username, 'alice')
  assert.equal(payload.auth.kind, 'password')
  assert.equal(payload.auth.password, 'secret')
  assert.equal(harness.fieldErrors().length, 0, 'a valid form shows no field error')
  assert.equal(harness.errorRow(), null, 'a valid form shows no error row')
  assert.equal(harness.onSavedCalls.length, 1, 'the save callback runs')
  assert.equal(harness.onCloseCalls.length, 1, 'the card closes after saving')
})

// ── the server is still the authority: its errors must render ─────────────

test('U-05: 后端 400 仍渲染错误行与错误码（客户端校验只提前拦截）', async () => {
  const failure = new Error('远端目录不可写')
  failure.code = 'runtime-permission'
  failure.hint = '检查远端目录权限'
  const harness = mountForm({
    fixtureForm: { host: 'example.com', port: '22', password: 'secret' },
    saveHost: async () => { throw failure }
  })
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 1, 'a valid form still sends the request')
  const row = harness.errorRow()
  assert.ok(row, 'the Host failure is displayed, not swallowed')
  assert.equal(row.props.message, '远端目录不可写')
  assert.equal(row.props.detail, '检查远端目录权限')
  assert.equal(row.props.code, 'runtime-permission', 'the error-code chip keeps its code')
})

test('U-05: 后端裸英文校验消息映射回中文，不把英文原句摆给用户', async () => {
  const zh = getDictionary('zh')
  const harness = mountForm({
    fixtureForm: { host: 'example.com', port: '22', password: 'secret' },
    // What /hosts/save answers when the browser-side check is bypassed: a
    // code-less 400 whose body message is lib/targets.js' English sentence.
    saveHost: async () => { throw new Error('host is required') }
  })
  harness.clickSave()
  await flush()

  const row = harness.errorRow()
  assert.ok(row, 'the Host validation error is still displayed')
  assert.equal(row.props.message, zh.t('z.validation.host'), 'the raw English sentence is localized')
  assert.equal(row.props.code, 'host-required', 'the field-level code is kept for the chip')
  assert.doesNotMatch(JSON.stringify(harness.tree), /host is required/u, 'the raw sentence never reaches the tree')
  const host = harness.input('-host')
  assert.equal(host.props.invalid, true, 'the field is marked invalid as well')
  assert.equal(harness.focusCalls[0], host.props.id, 'focus moves to the field the Host named')
})

// ── B1 (Wave 7D): focus must reach the WSL-user / private-key controls ────
//
// The card's validation keys are the form keys (`wslUser`, `privateKey`), but
// those two controls render kebab-case DOM ids (`-wsl-user`, `-private-key`).
// focusPanelHostFormError used the raw key as the id suffix, so
// `getElementById` returned null and the promised "focus the first invalid
// field" silently did nothing for these two fields. These cases exercise the
// three ways the card reaches those errors: the WSL rule, the key-auth rule,
// and the Host's bare-English 400 mapped back to a field.

test('B1: WSL 用户名非法时焦点落在 Linux 用户输入框', async () => {
  const zh = getDictionary('zh')
  const harness = mountForm({ fixtureForm: { kind: 'wsl', distro: 'Ubuntu', wslUser: 'bad:user' } })
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 0, 'an invalid WSL user must not reach the Host')
  const wslUser = harness.input('-wsl-user')
  assert.ok(wslUser, 'the WSL user input is rendered')
  assert.equal(wslUser.props.invalid, true, 'the field is marked invalid')
  assert.equal(wslUser.props['aria-invalid'], 'true')
  const error = harness.fieldErrors().find((node) => node.props.code === 'wsl-user-invalid')
  assert.ok(error, 'the field has its own error line')
  assert.equal(error.props.message, zh.t('z.wslInvalidUser'), 'the localized copy is shown')
  assert.equal(wslUser.props['aria-describedby'], error.props.id, 'the error is wired to the input')
  assert.equal(harness.focusCalls[0], wslUser.props.id, 'focus moves to the first invalid field')
})

test('B1: 私钥认证但路径为空时焦点落在私钥路径输入框', async () => {
  const zh = getDictionary('zh')
  const harness = mountForm({ fixtureForm: { host: 'example.com', port: '22', authKind: 'key', privateKeyPath: '' } })
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 0, 'a missing key path must not reach the Host')
  const key = harness.input('-private-key')
  assert.ok(key, 'the private-key input is rendered')
  assert.equal(key.props.invalid, true)
  assert.equal(key.props['aria-invalid'], 'true')
  const error = harness.fieldErrors().find((node) => node.props.code === 'private-key-required')
  assert.ok(error)
  assert.equal(error.props.message, zh.t('z.validation.key'))
  assert.equal(key.props['aria-describedby'], error.props.id)
  assert.equal(harness.focusCalls[0], key.props.id, 'focus moves to the first invalid field')
})

test('B1: 后端裸英文私钥校验映射后焦点落在私钥路径输入框', async () => {
  const zh = getDictionary('zh')
  const harness = mountForm({
    fixtureForm: { host: 'example.com', port: '22', authKind: 'key', privateKeyPath: '~/.ssh/id_ed25519' },
    // What /hosts/save answers when the browser-side check is bypassed.
    saveHost: async () => { throw new Error('private key path is required') }
  })
  harness.clickSave()
  await flush()

  assert.equal(harness.saveHostCalls.length, 1, 'a valid form still sends the request')
  const row = harness.errorRow()
  assert.ok(row, 'the Host validation error is displayed')
  assert.equal(row.props.message, zh.t('z.validation.key'), 'the raw English sentence is localized')
  assert.equal(row.props.code, 'private-key-required')
  const key = harness.input('-private-key')
  assert.equal(key.props.invalid, true, 'the field the Host named is marked invalid')
  assert.equal(harness.focusCalls[0], key.props.id, 'focus moves to the field the Host named')
})

// ── the validation table (pure function, real dictionaries) ───────────────

test('U-05: 校验规则与旧向导一致（端口/用户名/认证/名称/WSL/Docker）', () => {
  const module = loadFormModule({ hooks: createHooks() })
  const validate = (patch, options = { isCreate: true }) => module.panelHostFormValidation(
    { ...module.emptyHostForm(), ...patch },
    options
  )
  const codes = (errors) => Object.fromEntries(Object.entries(errors).map(([key, value]) => [key, value.code]))

  // ssh create: host and password are required, the default port and username pass.
  assert.deepEqual(codes(validate({})), { host: 'host-required', password: 'password-required' })
  // Port: empty means "default 22"; a typed value must be a real TCP port.
  for (const port of ['', '   ', '22', '1', '65535', '  2222  ']) {
    assert.equal(validate({ host: 'example.com', password: 'x', port }).port, undefined, `port ${JSON.stringify(port)} is valid`)
  }
  for (const port of ['0', '65536', '1.5', '-1', 'abc', '22a']) {
    assert.equal(codes(validate({ host: 'example.com', password: 'x', port })).port, 'port-invalid', `port ${JSON.stringify(port)} is rejected`)
  }
  // Username: required, and a present value must be a legal ssh user name.
  assert.equal(codes(validate({ host: 'example.com', password: 'x', username: '' })).username, 'username-required')
  for (const username of ['a b', 'a@b', 'a:b', 'a/b', 'a\\b', 'x'.repeat(65)]) {
    assert.equal(codes(validate({ host: 'example.com', password: 'x', username })).username, 'username-invalid', `username ${JSON.stringify(username)} is rejected`)
  }
  assert.equal(validate({ host: 'example.com', password: 'x', username: 'x'.repeat(64), port: '' }).username, undefined)
  // Key auth needs the key path; password auth needs the password only on create.
  assert.equal(codes(validate({ host: 'example.com', authKind: 'key' })).privateKey, 'private-key-required')
  assert.equal(validate({ host: 'example.com', authKind: 'key', privateKeyPath: '~/.ssh/id_ed25519' }).privateKey, undefined)
  assert.equal(validate({ host: 'example.com', authKind: 'agent' }).password, undefined, 'agent auth needs no password')
  assert.equal(validate({ host: 'example.com', password: '' }, { isCreate: false }).password, undefined, 'an edit keeps the saved password')
  // The device name stays required on edit only (create falls back to the address).
  assert.equal(codes(validate({ id: 'h1', host: 'example.com', password: 'x' }, { isCreate: false })).name, 'device-name-required')
  assert.equal(validate({ name: '' }).name, undefined)
  // WSL: the user name is optional but must be legal when present.
  assert.equal(validate({ kind: 'wsl' }).wslUser, undefined)
  assert.equal(codes(validate({ kind: 'wsl', wslUser: 'bad:user' })).wslUser, 'wsl-user-invalid')
  // Docker: the container name is required.
  assert.equal(codes(validate({ kind: 'docker' })).container, 'container-required')
  assert.equal(validate({ kind: 'docker', container: 'app' }).container, undefined)

  // The user-facing messages are the wizard's own Chinese copy.
  const zh = getDictionary('zh')
  assert.equal(validate({}).host.message, zh.t('z.validation.host'))
  assert.match(validate({}).host.message, /[\u4e00-\u9fff]/u)
  assert.equal(validate({ kind: 'docker' }).container.message, zh.t('z.dockerRequired'))
})

test('U-05: 表单级错误行带错误码 chip，可复用组件样式', () => {
  const zh = getDictionary('zh')
  const module = loadFormModule({ hooks: createHooks() })
  const node = module.PanelFieldError({
    id: 'sshR-host-form-1-host-error',
    message: zh.t('z.validation.host'),
    code: 'host-required'
  })
  assert.ok(node, 'the error line renders when there is a message')
  assert.equal(node.props.className, 'rem-field-err', 'the wizard field-error style is reused')
  assert.equal(node.props.role, 'alert')
  const children = Array.isArray(node.props.children) ? node.props.children : [node.props.children]
  assert.ok(children.some((child) => child && child.props && child.props.className === 'rem-pillchip'), 'the code chip uses the shared pill style')
  const chip = children.find((child) => child && child.props && child.props.className === 'rem-pillchip')
  assert.equal(chip.props.title, 'host-required', 'hovering the chip shows the full code')
  assert.equal(chip.props.children, 'host-required')
})

test('U-05: 新文案在功能 part 内中英成对', () => {
  const zh = getDictionary('zh')
  const en = getDictionary('en')
  const key = 'panel.hostForm.usernameInvalid'
  assert.notEqual(zh.t(key), key, 'zh dictionary defines the username format copy')
  assert.notEqual(en.t(key), key, 'en dictionary defines the username format copy')
  assert.match(zh.t(key), /[\u4e00-\u9fff]/u)
  assert.doesNotMatch(en.t(key), /[\u4e00-\u9fff]/u)
  assert.doesNotMatch(PANE, /'panel\.hostForm\.usernameInvalid': '[^']*\$/mu, 'the zh block ends cleanly')
  // Pairing is enforced globally by test/i18n-parity.test.mjs; this pin keeps
  // the key in the feature part (10/11-i18n-* are frozen).
  assert.match(PANE, /Object\.assign\(DICT\.zh, \{[^}]*'panel\.hostForm\.usernameInvalid'/u)
  assert.match(PANE, /Object\.assign\(DICT\.en, \{[^}]*'panel\.hostForm\.usernameInvalid'/u)
})
