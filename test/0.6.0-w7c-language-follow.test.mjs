// 0.6.0 W7c U-06: the plugin UI language follows the DSH host UI language.
//
// W7a U-06 (P2) reproduced the defect in a real browser: DSH 0.2.2-rc.5 was
// switched to English in Settings → General → Language, the shell turned
// English, but the SSH remote panel stayed Chinese. The cause was
// `lib/client/12-i18n-lang.js`: `readLang()` only looked at the plugin's own
// localStorage key and `navigator.language`, never at the host. The fix makes
// the plugin follow the host by default and keeps the plugin's own override as
// an explicit second choice (with a visible control in the settings section).
//
// Host signal (investigated in the installed DSH 2.0.24-next / 0.2.2-rc.5 asar):
//   * the client locale plugin `@deepseek-ai/dsh-client-locale` registers as a
//     client MODULE (id `@deepseek-ai/dsh-client-locale`; `<id>/client` resolves
//     to the same exports). Its `require()` exports are the cordis client
//     plugin (`apply`, `inject`, `LocaleRuntime`, constants) — NOT the live
//     locale service, so a plugin cannot obtain the host language by requiring
//     the module;
//   * the live service is `ctx.locale` (a `LocaleRuntime`: `getSnapshot()` →
//     `{ active, locales, revision }`, `subscribe()`, bound `t`), provided on
//     the client cordis context and not in a seed table;
//   * the same plugin mirrors `snapshot.active` onto the standard public
//     `<html lang>` attribute through its `syncDocumentLanguage()` (`zh-CN` for
//     Chinese, the locale id otherwise), on activation and on every switch.
//     DSH's own client packages read that attribute for language decisions
//     (`dsh-client-ui-tool`, `dsh-experimental-liveshare.activeLanguage`).
//
// `12-i18n-lang.js` has no access to `ctx` (only `apply(ctx)` does, in
// `90-apply.js`, and the plugin's client `inject` list is `['slots']`), so the
// supported DOM signal is the correct seam for this file. The language is then
// resolved on every use: DSH re-renders slot outlets when its locale revision
// changes (`dsh-client-ui-renderer` `SlotOutlet` → `useLocaleRevision`), so a
// live read needs no subscription and no reload.
//
// Contracts (all behaviour, the real part runs in a vm with fake host objects):
//   * host `<html lang>` = en → English plugin UI; zh/zh-CN → Chinese UI;
//     another language (ja/s) → English (the plugin only ships zh/en);
//   * a host language switch is picked up by the very next lookup, without
//     reloading the module or the page;
//   * no readable host document / missing documentElement / malformed lang →
//     the old saved-choice → navigator.language fallback, no throw;
//   * an explicit plugin choice via `setLangMode('zh' | 'en')` beats the host;
//     `setLangMode('follow')` clears it and returns to the host language;
//   * 'follow' is the default when the plugin never stored a choice; a legacy
//     stored 'zh'/'en' counts as an explicit choice (the pre-fix behaviour);
//   * `normalizeLang` keeps its old semantics (any zh* tag → zh, else en).
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const LANG_PART = readFileSync(join(CLIENT_DIR, '12-i18n-lang.js'), 'utf8')
/** The part body without its `// part:` header line. */
const LANG_BODY = LANG_PART.slice(LANG_PART.indexOf('\n') + 1)

/** A two-language dictionary with one shared key, so `t()` shows the language. */
const DICT = Object.freeze({
  zh: Object.freeze({ greet: '你好' }),
  en: Object.freeze({ greet: 'Hello' })
})

/**
 * Run the real part in a vm with fake host objects.
 *
 * @param {object} [options]
 * @param {string} [options.navigatorLanguage] browser tag, the last fallback.
 * @param {string} [options.savedLang] legacy explicit plugin choice in localStorage.
 * @param {string|undefined} [options.documentLang] `<html lang>` of the host.
 * @param {object|null|undefined} [options.document] override the document object
 *   (`null` = no document at all, `undefined` = derived from `documentLang`).
 * @param {boolean} [options.storageThrows] make localStorage reads/writes fail.
 * @param {Record<string,string>} [options.storageEntries] raw localStorage contents.
 * @returns the exported helpers plus the fake storage / reload recorder.
 */
function harness(options = {}) {
  const {
    navigatorLanguage = 'zh-CN',
    savedLang = '',
    documentLang = 'zh-CN',
    document: documentOverride,
    storageThrows = false,
    storageEntries = {}
  } = options
  const storage = new Map(Object.entries(storageEntries))
  if (savedLang) storage.set('dsh-ssh-remote.lang', savedLang)
  const reloads = []
  const localStorage = {
    getItem(key) {
      if (storageThrows) throw new Error('storage is unavailable')
      return storage.has(key) ? storage.get(key) : null
    },
    setItem(key, value) {
      if (storageThrows) throw new Error('storage is unavailable')
      storage.set(key, value)
    },
    removeItem(key) {
      if (storageThrows) throw new Error('storage is unavailable')
      storage.delete(key)
    }
  }
  let document = documentOverride
  if (document === undefined) document = { documentElement: { lang: documentLang } }
  const context = {
    window: { localStorage, location: { reload: () => reloads.push('reload') } },
    navigator: { language: navigatorLanguage },
    DICT
  }
  if (document !== null) context.document = document
  const api = vm.runInNewContext(
    `(function () {\n${LANG_BODY}\nreturn { t, DICT, readLang, currentLang, isEnglishUi, langMode, setLangMode, normalizeLang, savedLang, LANG_KEY, getLang: () => LANG };\n})()`,
    context
  )
  return { ...api, DICT, storage, reloads, context }
}

// ── host language is the default ───────────────────────────────────────────

test('宿主 English → 插件英文：isEnglishUi() 为 true，t() 输出英文', () => {
  // The browser (navigator) is Chinese: only the host `<html lang>` can make
  // the plugin English, which is exactly the U-06 contract.
  const ui = harness({ navigatorLanguage: 'zh-CN', documentLang: 'en' })
  assert.equal(ui.currentLang(), 'en')
  assert.equal(ui.isEnglishUi(), true)
  assert.equal(ui.t('greet'), 'Hello')
})

test('宿主中文 → 插件中文：zh-CN 与 zh 都算中文', () => {
  // The browser (navigator) is English: the host tag wins.
  for (const documentLang of ['zh-CN', 'zh']) {
    const ui = harness({ navigatorLanguage: 'en-US', documentLang })
    assert.equal(ui.currentLang(), 'zh', `<html lang="${documentLang}"> is Chinese`)
    assert.equal(ui.isEnglishUi(), false)
    assert.equal(ui.t('greet'), '你好')
  }
})

test('宿主只支持 zh/en：ja 等其它宿主语言落到英文界面', () => {
  // DSH ships ja/es/fr/de/ru/pt too; this plugin has zh/en dictionaries only,
  // so a non-Chinese host language means the English UI (old normalizeLang rule).
  for (const documentLang of ['ja', 'de-DE', 'ja-JP']) {
    const ui = harness({ navigatorLanguage: 'zh-CN', documentLang })
    assert.equal(ui.currentLang(), 'en', `<html lang="${documentLang}"> is not Chinese`)
    assert.equal(ui.t('greet'), 'Hello')
  }
})

test('宿主语言切换后下一次取词立即生效（不重载模块/页面）', () => {
  const ui = harness({ navigatorLanguage: 'zh-CN', documentLang: 'zh-CN' })
  assert.equal(ui.t('greet'), '你好')
  assert.equal(ui.isEnglishUi(), false)
  // DSH updates <html lang> in place on a locale switch; slot outlets re-render,
  // and every t()/isEnglishUi() read must see the new language.
  ui.context.document.documentElement.lang = 'en'
  assert.equal(ui.currentLang(), 'en')
  assert.equal(ui.isEnglishUi(), true)
  assert.equal(ui.t('greet'), 'Hello')
  // ... and back.
  ui.context.document.documentElement.lang = 'zh-CN'
  assert.equal(ui.t('greet'), '你好')
  assert.equal(ui.reloads.length, 0, 'following the host never reloads the page')
})

// ── fallbacks: no host signal → the old navigator path ─────────────────────

test('没有宿主语言信号：回退 navigator.language，不抛', () => {
  // No document at all (non-browser runs / build harnesses).
  const noDocument = harness({ document: null, navigatorLanguage: 'en-US' })
  assert.equal(noDocument.currentLang(), 'en')
  assert.equal(noDocument.t('greet'), 'Hello')
  const noDocumentZh = harness({ document: null, navigatorLanguage: 'zh-CN' })
  assert.equal(noDocumentZh.currentLang(), 'zh')
  assert.equal(noDocumentZh.t('greet'), '你好')

  // A document without documentElement.
  const noElement = harness({ document: {}, navigatorLanguage: 'en-US' })
  assert.equal(noElement.currentLang(), 'en')

  // A malformed / empty lang attribute must not throw and must not decide.
  for (const document of [
    { documentElement: {} },
    { documentElement: { lang: '' } },
    { documentElement: { lang: '   ' } },
    { documentElement: { lang: 42 } },
    { documentElement: { lang: null } },
    { get documentElement() { throw new Error('host document blew up') } },
    { documentElement: { get lang() { throw new Error('host attribute blew up') } } }
  ]) {
    const ui = harness({ document, navigatorLanguage: 'en-US' })
    assert.equal(ui.currentLang(), 'en', 'a missing/malformed host tag falls back to navigator')
    assert.equal(ui.t('greet'), 'Hello')
  }
})

test('没设过插件覆盖时默认跟随 DSH：langMode() 为 follow', () => {
  const ui = harness({ documentLang: 'en' })
  assert.equal(ui.langMode(), 'follow')
  assert.equal(ui.LANG_KEY, 'dsh-ssh-remote.lang')
})

test('localStorage 里的非法值不算覆盖：按跟随宿主处理', () => {
  for (const stored of ['follow', 'EN', 'zh-CN', 'bogus', '']) {
    const ui = harness({
      documentLang: 'en',
      storageEntries: { 'dsh-ssh-remote.lang': stored }
    })
    assert.equal(ui.savedLang(), '', `${JSON.stringify(stored)} is not an explicit zh/en choice`)
    assert.equal(ui.langMode(), 'follow')
    assert.equal(ui.currentLang(), 'en', 'the host language decides')
  }
})

// ── the plugin override beats the host ─────────────────────────────────────

test('插件覆盖优先于宿主：存 en 即英文、存 zh 即中文（旧 localStorage 值照旧生效）', () => {
  const english = harness({ documentLang: 'zh-CN', navigatorLanguage: 'zh-CN', savedLang: 'en' })
  assert.equal(english.langMode(), 'en')
  assert.equal(english.isEnglishUi(), true)
  assert.equal(english.t('greet'), 'Hello')

  const chinese = harness({ documentLang: 'en', navigatorLanguage: 'en-US', savedLang: 'zh' })
  assert.equal(chinese.langMode(), 'zh')
  assert.equal(chinese.isEnglishUi(), false)
  assert.equal(chinese.t('greet'), '你好')
})

test('setLangMode：写覆盖、清覆盖，只在可见语言变化时重载页面', () => {
  // Host Chinese, no override: pinning Chinese changes nothing visible → no reload.
  const ui = harness({ documentLang: 'zh-CN' })
  assert.equal(ui.langMode(), 'follow')
  ui.setLangMode('zh')
  assert.equal(ui.storage.get('dsh-ssh-remote.lang'), 'zh')
  assert.equal(ui.langMode(), 'zh')
  assert.equal(ui.reloads.length, 0, 'the visible language did not change')

  // Pinning English on a Chinese host does change it → reload once.
  ui.setLangMode('en')
  assert.equal(ui.storage.get('dsh-ssh-remote.lang'), 'en')
  assert.equal(ui.t('greet'), 'Hello')
  assert.deepEqual(ui.reloads, ['reload'], 'a visible language change reloads the page')

  // Going back to "follow" clears the key and reloads because the visible
  // language changes from English back to the host Chinese.
  ui.setLangMode('follow')
  assert.equal(ui.storage.has('dsh-ssh-remote.lang'), false)
  assert.equal(ui.langMode(), 'follow')
  assert.equal(ui.currentLang(), 'zh')
  assert.deepEqual(ui.reloads, ['reload', 'reload'])

  // An unknown mode is treated as follow; nothing throws.
  ui.setLangMode('nonsense')
  assert.equal(ui.storage.has('dsh-ssh-remote.lang'), false)
  assert.equal(ui.langMode(), 'follow')
})

test('setLangMode：语言覆盖与宿主相同时不重载，后续宿主切换仍跟随宿主', () => {
  const ui = harness({ documentLang: 'zh-CN' })
  ui.setLangMode('zh') // explicit but identical to the host
  assert.equal(ui.reloads.length, 0)
  // The explicit choice is still stored: a later host switch must keep Chinese.
  ui.context.document.documentElement.lang = 'en'
  assert.equal(ui.currentLang(), 'zh', 'stored override keeps the plugin Chinese')
  assert.equal(ui.t('greet'), '你好')
  assert.equal(ui.reloads.length, 0)
})

test('localStorage 不可用：setLangMode 不抛，语言仍跟随宿主', () => {
  const ui = harness({ documentLang: 'zh-CN', storageThrows: true })
  assert.doesNotThrow(() => ui.setLangMode('en'))
  assert.equal(ui.langMode(), 'follow', 'a failed write is not reported as a stored override')
  assert.equal(ui.currentLang(), 'zh')
  assert.equal(ui.t('greet'), '你好')
  assert.equal(ui.reloads.length, 0, 'the visible language never changed')
})

// ── helpers keep their old semantics ───────────────────────────────────────

test('normalizeLang 语义不变：zh* → zh，其它（含空）→ en', () => {
  const ui = harness({ documentLang: 'en' })
  for (const tag of ['zh', 'zh-CN', 'zh-Hant', 'ZH-TW']) {
    assert.equal(ui.normalizeLang(tag), 'zh', `${tag} is Chinese`)
  }
  for (const tag of ['en', 'en-US', 'ja-JP', 'de-DE', 'fr', '', null, undefined, 123]) {
    assert.equal(ui.normalizeLang(tag), 'en', `${JSON.stringify(tag)} is not Chinese`)
  }
})

test('12 通过宿主公开的 <html lang> 取语言，不 require 客户端 locale 模块也拿不到 locale 服务', () => {
  // Research result pin (see the file header): the locale service lives on ctx,
  // so requiring the client module (which only exports the cordis plugin) is
  // not a language source. The document attribute is.
  assert.match(LANG_BODY, /document\.documentElement/)
  assert.match(LANG_BODY, /syncDocumentLanguage|<html lang>/u, 'the source says where the host tag comes from')
  assert.doesNotMatch(LANG_BODY, /require\(['"]@deepseek-ai\/dsh-client-locale/u)
})

// ── the settings surface exposes the plugin choice ─────────────────────────

/** Slice one function declaration out of a part (brace counter, as other tests do). */
function extractFunction(source, name) {
  const match = new RegExp(`^[ \\t]*(?:async\\s+)?function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `missing function ${name}`)
  let index = match.index + match[0].length - 1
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

/** Build the real `PanelPreferences` against fake hooks/controls and call it. */
function preferencesHarness() {
  const calls = []
  let mode = 'follow'
  let state = undefined
  const h = (type, props, ...children) => ({ type, props: props || {}, children })
  const useState = (initial) => {
    if (state === undefined) state = typeof initial === 'function' ? initial() : initial
    return [state, (next) => { state = next }]
  }
  const t = (key) => key
  const langMode = () => mode
  const setLangMode = (next) => {
    mode = next === 'follow' ? 'follow' : next
    calls.push(next)
  }
  const SegmentedControl = (props) => ({ type: 'SegmentedControl', props })
  const Switch = (props) => ({ type: 'Switch', props })
  const source = readFileSync(join(CLIENT_DIR, '51-panel-list.js'), 'utf8')
  const factory = new Function(
    'useState',
    'h',
    't',
    'langMode',
    'setLangMode',
    'SegmentedControl',
    'Switch',
    `${extractFunction(source, 'PanelPreferences')}\nreturn { PanelPreferences }`
  )
  const { PanelPreferences } = factory(useState, h, t, langMode, setLangMode, SegmentedControl, Switch)
  return { PanelPreferences, calls, setMode: (next) => { mode = next }, getMode: () => mode }
}

test('语言行真的渲染并接线：默认跟随，选 English 调 setLangMode，中英选项都在', () => {
  const ui = preferencesHarness()
  const first = ui.PanelPreferences({ settings: {}, onChange: () => {} })
  const languageSection = first.children[0]
  assert.equal(languageSection.props['aria-label'], 'panel.language', 'the language section is labelled')
  assert.equal(languageSection.children[0].children[0], 'panel.language', 'the section title is localised')
  const seg = languageSection.children[1].children[1]
  assert.equal(seg.type.name, 'SegmentedControl')
  assert.equal(seg.props.group, true, 'the pressed-button group flavour is used (no new CSS)')
  assert.deepEqual(seg.props.options, [
    { value: 'follow', label: 'panel.languageFollow' },
    { value: 'zh', label: '中文' },
    { value: 'en', label: 'English' }
  ])
  assert.equal(seg.props.value, 'follow', 'follow is the default mode')

  // Choosing English persists through setLangMode() and re-renders the row.
  seg.props.onChange('en')
  assert.deepEqual(ui.calls, ['en'])
  assert.equal(ui.getMode(), 'en')
  const second = ui.PanelPreferences({ settings: {}, onChange: () => {} })
  assert.equal(second.children[0].children[1].children[1].props.value, 'en')
})

test('设备页偏好两行保持不变：仍然接在 settings/onChange 上（语言行不抢它们的接线）', () => {
  const ui = preferencesHarness()
  const changes = []
  const tree = ui.PanelPreferences({ settings: { startupAutoReconnect: true }, onChange: (key, value) => changes.push([key, value]) })
  const prefsSection = tree.children[1]
  assert.equal(prefsSection.props['aria-label'], 'panel.prefsTitle')
  const switches = []
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (!node || typeof node !== 'object') return
    if (node.type && node.type.name === 'Switch') switches.push(node)
    for (const child of node.children || []) walk(child)
  }
  walk(prefsSection)
  assert.equal(switches.length, 2, 'both device-page preferences still render')
  const reconnect = switches.find((node) => node.props.label === 'device.startupAutoReconnect')
  assert.ok(reconnect)
  assert.equal(reconnect.props.checked, true)
  reconnect.props.onChange(false)
  assert.deepEqual(changes, [['startupAutoReconnect', false]], 'the existing preference wiring is untouched')
})

test('设置面板有语言选项：跟随 DSH / 中文 / English，接到 langMode/setLangMode', () => {
  const panel = readFileSync(join(CLIENT_DIR, '51-panel-list.js'), 'utf8')
  // Reuses the existing pressed-button segmented control group (group: true →
  // `.rem-seg`, already styled): no new CSS class, no new stylesheet rule.
  assert.match(
    panel,
    /group: true,\s*\n\s*options: \[\s*\n\s*\{ value: 'follow', label: t\('panel\.languageFollow'\) \},\s*\n\s*\{ value: 'zh', label: '中文' \},\s*\n\s*\{ value: 'en', label: 'English' \}/u,
    'the language row offers follow / 中文 / English'
  )
  assert.match(panel, /const \[language, setLanguage\] = useState\(\(\) => langMode\(\)\)/u)
  assert.match(
    panel,
    /const chooseLanguage = \(next\) => \{\s*\n\s*setLanguage\(next\)\s*\n\s*setLangMode\(next\)/u,
    'choosing a language persists it through setLangMode()'
  )
  assert.match(panel, /'aria-label': t\('panel\.language'\)/u, 'the group has an accessible name')
  // Paired copy in this feature part (10/11 stay frozen; 12 was restructured once by U-06).
  for (const key of ['panel.language', 'panel.languageDescription', 'panel.languageFollow']) {
    assert.equal(panel.split(`'${key}':`).length - 1, 2, `${key} must be paired in zh and en`)
  }
})

// ── W7d C2 residual: two later parts branched on the captured `LANG` ───────
//
// U-06 resolves the language inside `t()` and rewrites the module-level `LANG`
// only there. Two surfaces read `LANG` directly instead, so after an in-page
// host-language switch they could render the previous language until something
// else called `t()`: the diagnostics check rows (`56-diagnostics.js`
// `checkText`) and the preflight rows the wizard appends to its connect log
// (`67-dialog-flow.js`). Both now go through `isEnglishUi()` (12's single
// language decision). These tests drive the real functions against the real 12
// part with an in-place `<html lang>` switch and never call `t()`.

const DIAG_PART = readFileSync(join(CLIENT_DIR, '56-diagnostics.js'), 'utf8')
const FLOW_PART = readFileSync(join(CLIENT_DIR, '67-dialog-flow.js'), 'utf8')

/**
 * Evaluate the real 12 part plus functions sliced out of a later part in one
 * vm scope. The only language signal is the host `<html lang>`, which the test
 * flips in place exactly like the DSH locale plugin does.
 */
function languageSurface(partSource, names) {
  const context = {
    window: { localStorage: { getItem: () => null, setItem: () => {} }, location: { reload: () => {} } },
    navigator: { language: 'zh-CN' },
    document: { documentElement: { lang: 'zh-CN' } },
    DICT: Object.freeze({ zh: Object.freeze({}), en: Object.freeze({}) })
  }
  const slices = names.map((name) => extractFunction(partSource, name)).join('\n')
  const api = vm.runInNewContext(
    `(function () {\n${LANG_BODY}\n${slices}\nreturn { ${names.join(', ')} };\n})()`,
    context
  )
  const setHostLang = (lang) => { context.document.documentElement.lang = lang }
  return { ...api, setHostLang }
}

test('C2: 诊断检查行随宿主语言实时切换（不读缓存的 LANG）', () => {
  assert.doesNotMatch(DIAG_PART, /LANG === 'en'/u, 'the diagnostics panel must not branch on the captured LANG')
  const diag = languageSurface(DIAG_PART, ['checkText'])
  const row = {
    title: '操作系统',
    titleEn: 'Operating system',
    detail: '需要 Node ≥ 20',
    detailEn: 'Node 20 or newer is required'
  }
  assert.equal(diag.checkText(row, 'title'), '操作系统')
  // DSH switches the host language in place; no t() call follows, so a captured
  // LANG would still say zh here.
  diag.setHostLang('en')
  assert.equal(diag.checkText(row, 'title'), 'Operating system')
  assert.equal(diag.checkText(row, 'detail'), 'Node 20 or newer is required')
  diag.setHostLang('zh-CN')
  assert.equal(diag.checkText(row, 'title'), '操作系统')
  // The documented "whichever half exists" fallback stays.
  diag.setHostLang('en')
  assert.equal(diag.checkText({ title: '只有中文' }, 'title'), '只有中文')
  assert.equal(diag.checkText({ titleEn: 'English only' }, 'title'), 'English only')
})

test('C2: 向导连接日志的环境检查行随宿主语言实时切换（不直接读 LANG）', () => {
  // The old statement lived inline in the dialog's large closure; the row
  // formatter is now the seam under test. Pin the wiring so the connect log
  // cannot fall back to the captured variable.
  assert.doesNotMatch(FLOW_PART, /LANG === 'en'/u, 'the connect log must not branch on the captured LANG')
  assert.match(FLOW_PART, /\.map\(\(row\) => preflightCheckLine\(row\)\)/u, 'the preflight rows go through the language-aware formatter')

  const flow = languageSurface(FLOW_PART, ['preflightCheckLine'])
  const warn = { state: 'warn', title: '磁盘可用空间不足', titleEn: 'Not enough free disk space' }
  const ok = { state: 'ok', title: '操作系统', titleEn: 'Operating system' }
  assert.equal(flow.preflightCheckLine(ok), '✓ 操作系统')
  assert.equal(flow.preflightCheckLine(warn), '! 磁盘可用空间不足')
  flow.setHostLang('en')
  assert.equal(flow.preflightCheckLine(ok), '✓ Operating system')
  assert.equal(flow.preflightCheckLine(warn), '! Not enough free disk space')
  flow.setHostLang('zh-CN')
  assert.equal(flow.preflightCheckLine(warn), '! 磁盘可用空间不足')
  // Every row state keeps its symbol.
  const symbols = { ok: '✓', warn: '!', skip: '-', error: '✗' }
  flow.setHostLang('en')
  for (const [state, symbol] of Object.entries(symbols)) {
    assert.equal(flow.preflightCheckLine({ state, title: '状态', titleEn: 'State' }), `${symbol} State`, `${state} row`)
  }
})
