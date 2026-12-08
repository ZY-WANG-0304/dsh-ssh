// 0.6.0 W5: an English UI must not show a Chinese failure sentence.
//
// The Host translates the actionable half of a catalogued failure (`hint` /
// `hintEn`) but sends the *message* exactly as the producer threw it, and most
// producers write the product language. `api()` therefore rewrites a Chinese
// message into English when — and only when — the plugin UI language is English,
// and keeps the original sentence on the failure as `rawMessage`.
//
// 0.6.0 W2 (i18n-02/i18n-03) and W7c U-06: the language decision is
// `12-i18n-lang.js` `isEnglishUi()`, i.e. the same language the rest of the
// client's copy uses — never a direct host-page branch in the consumer. Since
// W7c U-06 that language is: explicit plugin choice → DSH host UI language
// (`<html lang>`) → navigator.language. The table now covers EVERY code in
// `ERROR_CATALOG`; a code outside the catalog still gets one generic sentence.
//
// The contracts, all behavioural (both real parts run in a vm with a stubbed
// fetch, no DOM and no network):
//   * zh UI: byte-identical to before. Same message, same hint, and no
//     `rawMessage` field appears on the failure at all;
//   * en UI: a Chinese message becomes the code's own English line, or one
//     generic sentence when the code is not in the catalog — and the Chinese
//     original survives as `rawMessage`;
//   * a message that is already English is never rewritten, in either language,
//     so a producer's own wording cannot be silently dropped;
//   * an explicit plugin language choice beats the DSH host UI language, and a
//     missing/malformed host tag falls back to navigator.language (a consumer
//     must not read `documentElement.lang` on its own).
//
// This is presentation only: the response body is read, never changed. The wire
// shape stays pinned by `test/0.5.0-error-contract.test.mjs`, which this file
// does not touch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { ERROR_CATALOG } from '../lib/errors.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const API = readFileSync(join(CLIENT_DIR, '20-api.js'), 'utf8')
const LANG_PART = readFileSync(join(CLIENT_DIR, '12-i18n-lang.js'), 'utf8')

/** The part body without its `// part:` header line. */
const BODY = API.slice(API.indexOf('\n') + 1)
const LANG_BODY = LANG_PART.slice(LANG_PART.indexOf('\n') + 1)

/**
 * Run the real parts and expose the helpers under test. `navigatorLanguage` is
 * the browser tag `readLang()` sees last, `savedLang` an explicit earlier plugin
 * choice in localStorage, `documentLang` the DSH host UI tag in `<html lang>`
 * (W7c U-06: the default language source when the user never pinned one); all
 * three can be overridden per case.
 */
function harness({ navigatorLanguage = 'zh-CN', savedLang = '', documentLang = '', payload = {}, status = 500 } = {}) {
  const response = {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload
  }
  const storage = new Map()
  if (savedLang) storage.set('dsh-ssh-remote.lang', savedLang)
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, value)
  }
  const document = { documentElement: { lang: documentLang } }
  const context = {
    document,
    window: { location: { protocol: 'http:', reload: () => {} }, localStorage },
    navigator: { language: navigatorLanguage },
    DICT: { zh: {}, en: {} },
    fetch: async () => response,
    setTimeout,
    clearTimeout,
    AbortController,
    t: (key) => key,
    JSON,
    String,
    Error,
    console
  }
  return vm.runInNewContext(
    `(function () {\n${LANG_BODY}\n${BODY}\nreturn { api, apiFailureMessage, rawFailureMessage, FAILURE_EN, CJK_TEXT, FAILURE_EN_GENERIC, isEnglishUi, currentLang, t };\n})()`,
    context
  )
}

/** Run `api()` and return the failure it throws (asserting that it throws one). */
async function failureOf(options) {
  const { api } = harness(options)
  try {
    await api('GET', '/ssh-remote/test')
  } catch (error) {
    return error
  }
  assert.fail('api() must throw on a failed response')
}

const ZH_MESSAGE = '未检测到可用的 ssh-agent（SSH_AUTH_SOCK 未设置）：请先启动 ssh-agent 并加载私钥'

// ── the map itself ────────────────────────────────────────────────────────

test('英文表覆盖目录里的每个错误码，且每行都是英文', () => {
  const { FAILURE_EN, FAILURE_EN_GENERIC } = harness()
  const keys = Object.keys(FAILURE_EN)
  // i18n-03: "The request failed." for half the catalog is not a translation.
  assert.deepEqual(
    Object.keys(ERROR_CATALOG).filter((code) => !keys.includes(code)),
    [],
    'every ERROR_CATALOG code needs an English line'
  )
  for (const code of keys) {
    assert.ok(ERROR_CATALOG[code], `${code} is a real ERROR_CATALOG code`)
  }
  for (const [code, line] of Object.entries(FAILURE_EN)) {
    assert.equal(typeof line, 'string', `${code} maps to a string`)
    assert.ok(line.trim().length > 0, `${code} is not empty`)
    assert.doesNotMatch(line, /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u, `${code} is English`)
    // No code is silently mapped to the generic sentence.
    assert.notEqual(line, FAILURE_EN_GENERIC, `${code} has its own line`)
    // A user-facing sentence ends with punctuation and has no developer tone.
    assert.match(line, /[.!]$/u, `${code} is a sentence`)
    assert.doesNotMatch(line, /\(s\)|e\.g\.|TODO|undefined/iu, `${code} has no shorthand or placeholder`)
  }
})

test('中文表里没有英文表不认识的码：通用兜底句不含具体细节', () => {
  const { FAILURE_EN_GENERIC } = harness()
  assert.equal(typeof FAILURE_EN_GENERIC, 'string')
  assert.ok(FAILURE_EN_GENERIC.trim().length > 0)
  assert.doesNotMatch(FAILURE_EN_GENERIC, /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u)
  // A generic line names no device, code, path or port.
  assert.doesNotMatch(FAILURE_EN_GENERIC, /\d/u)
})

// ── zh path: byte-identical to before ─────────────────────────────────────

test('中文界面：消息原样透传，且失败对象上不出现 rawMessage', async () => {
  const payload = {
    ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable',
    hint: '先启动 ssh-agent', hintEn: 'Start ssh-agent first', retryable: false
  }
  const failure = await failureOf({ navigatorLanguage: 'zh-CN', payload, status: 400 })
  assert.equal(failure.message, ZH_MESSAGE, 'the Chinese sentence is untouched')
  assert.equal(failure.code, 'ssh-agent-unavailable')
  assert.equal(failure.hint, '先启动 ssh-agent', 'zh still prefers hint over hintEn')
  assert.equal(failure.retryable, false)
  assert.equal('rawMessage' in failure, false, 'no new field on the zh path')
})

test('中文界面：英文消息也不改写，任何消息都不加 rawMessage', async () => {
  const failure = await failureOf({
    navigatorLanguage: 'zh-CN',
    payload: { ok: false, error: 'Something already English', code: 'ssh-agent-unavailable' },
    status: 400
  })
  assert.equal(failure.message, 'Something already English')
  assert.equal('rawMessage' in failure, false)
})

test('中文界面：没有 error 字段时仍回落到 HTTP 状态码', async () => {
  const failure = await failureOf({ navigatorLanguage: 'zh-CN', payload: {}, status: 503 })
  assert.equal(failure.message, 'HTTP 503')
  assert.equal('rawMessage' in failure, false)
})

// ── en path: Chinese message replaced, original kept ──────────────────────

test('英文界面：中文消息换成该错误码的英文行，中文原文留在 rawMessage', async () => {
  const { FAILURE_EN } = harness()
  const payload = {
    ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable',
    hint: '先启动 ssh-agent', hintEn: 'Start ssh-agent, then retry.', retryable: false
  }
  const failure = await failureOf({ navigatorLanguage: 'en-US', payload, status: 400 })
  assert.equal(failure.message, FAILURE_EN['ssh-agent-unavailable'])
  assert.doesNotMatch(failure.message, /[\u3400-\u4dbf\u4e00-\u9fff]/u, 'the shown line has no CJK')
  assert.equal(failure.rawMessage, ZH_MESSAGE, 'the Host sentence survives')
  // Everything else is untouched: the same code, the English hint, retryable.
  assert.equal(failure.code, 'ssh-agent-unavailable')
  assert.equal(failure.hint, 'Start ssh-agent, then retry.')
  assert.equal(failure.retryable, false)
})

test('英文界面：新收录的文件码走自己的英文行，不再落到通用句', async () => {
  // i18n-03 added these three to ERROR_CATALOG and FAILURE_EN together.
  for (const [code, chinese] of [
    ['file-missing', '文件不存在：/home/u/a.txt'],
    ['file-is-directory', '该路径是目录，不能当作文件打开'],
    ['edit-not-found', '编辑会话不存在或已结束']
  ]) {
    const { FAILURE_EN, FAILURE_EN_GENERIC } = harness()
    assert.ok(ERROR_CATALOG[code], `${code} is in the catalog`)
    const failure = await failureOf({
      navigatorLanguage: 'en-US',
      payload: { ok: false, error: chinese, code },
      status: 404
    })
    assert.equal(failure.message, FAILURE_EN[code])
    assert.notEqual(failure.message, FAILURE_EN_GENERIC)
    assert.equal(failure.rawMessage, chinese)
  }
})

test('英文界面：码不在目录里时用一句通用英文，并保留 rawMessage', async () => {
  const { FAILURE_EN, FAILURE_EN_GENERIC } = harness()
  // `remote-channel-busy` is thrown by lib/ssh.js but is deliberately not a
  // catalog code, so it can never have a line here (fixture for "outside").
  assert.equal(ERROR_CATALOG['remote-channel-busy'], undefined, 'the fixture code is really outside the catalog')
  assert.equal(FAILURE_EN['remote-channel-busy'], undefined)
  const chinese = '远端通道已被另一个请求占用'
  const failure = await failureOf({
    navigatorLanguage: 'en-US',
    payload: { ok: false, error: chinese, code: 'remote-channel-busy' },
    status: 404
  })
  assert.equal(failure.message, FAILURE_EN_GENERIC)
  assert.equal(failure.rawMessage, chinese)
  // The generic line carries no detail from the original sentence.
  assert.doesNotMatch(failure.message, /通道|占用/u)
})

test('英文界面：没有 code 的中文消息也只换成通用英文', async () => {
  const { FAILURE_EN_GENERIC } = harness()
  const chinese = '未知的 mode：sync'
  const failure = await failureOf({ navigatorLanguage: 'en-US', payload: { ok: false, error: chinese }, status: 400 })
  assert.equal(failure.message, FAILURE_EN_GENERIC)
  assert.equal(failure.rawMessage, chinese)
})

test('英文界面：本来就是英文的消息不改写，也不加 rawMessage', async () => {
  const failure = await failureOf({
    navigatorLanguage: 'en-US',
    payload: { ok: false, error: 'Connection refused', code: 'remote-host-unreachable' },
    status: 502
  })
  assert.equal(failure.message, 'Connection refused', 'a producer sentence in English is kept')
  assert.equal('rawMessage' in failure, false)
})

test('英文界面：HTTP 状态码兜底不受影响', async () => {
  const failure = await failureOf({ navigatorLanguage: 'en-US', payload: {}, status: 500 })
  assert.equal(failure.message, 'HTTP 500')
  assert.equal('rawMessage' in failure, false)
})

// ── the detector ──────────────────────────────────────────────────────────

test('CJK 检测覆盖常用与扩展区，纯英文/数字/emoji 不命中', () => {
  const { CJK_TEXT } = harness()
  for (const text of ['连接失败', '錯誤', '漢字', '𠀀𠀁']) {
    assert.ok(CJK_TEXT.test(text), `${text} is detected as Chinese`)
  }
  for (const text of ['Connection failed', 'HTTP 503', '', 'ünïcode', '🙂', 'ok ✅']) {
    assert.equal(CJK_TEXT.test(text), false, `${JSON.stringify(text)} is not Chinese`)
  }
})

// ── language source: 12's isEnglishUi(), host-following since W7c U-06 ─────

test('没设插件覆盖时跟随 DSH 宿主语言：宿主 en 就按英文改写（navigator 是中文也不管）', async () => {
  const { FAILURE_EN } = harness({ documentLang: 'en-US', navigatorLanguage: 'zh-CN' })
  const failure = await failureOf({
    documentLang: 'en-US',
    navigatorLanguage: 'zh-CN',
    payload: { ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable' },
    status: 400
  })
  assert.equal(failure.message, FAILURE_EN['ssh-agent-unavailable'])
  assert.equal(failure.rawMessage, ZH_MESSAGE)
})

test('没设插件覆盖时跟随 DSH 宿主语言：宿主 zh 就保留中文原句（navigator 是英文也不管）', async () => {
  const failure = await failureOf({
    documentLang: 'zh-CN',
    navigatorLanguage: 'en-US',
    payload: { ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable' },
    status: 400
  })
  assert.equal(failure.message, ZH_MESSAGE, 'the host UI language decides, not navigator.language')
  assert.equal('rawMessage' in failure, false)
})

test('插件设置覆盖优先于宿主语言：宿主 en、用户固定 zh 时不改写', async () => {
  const failure = await failureOf({
    documentLang: 'en-US',
    navigatorLanguage: 'en-US',
    savedLang: 'zh',
    payload: { ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable' },
    status: 400
  })
  assert.equal(failure.message, ZH_MESSAGE, 'an explicit plugin choice wins over the host language')
  assert.equal('rawMessage' in failure, false)
})

test('宿主没有可读语言标签时看 navigator.language：非中文（ja-JP）落到英文界面，因此改写', async () => {
  // `normalizeLang()` maps anything not starting with "zh" to en, so a Japanese
  // browser is an English plugin UI (the supported set is zh/en only). The
  // host harness here has no `<html lang>` (W7c U-06 reads it when present).
  const { currentLang, isEnglishUi, FAILURE_EN } = harness({ navigatorLanguage: 'ja-JP' })
  assert.equal(currentLang(), 'en')
  assert.equal(isEnglishUi(), true)
  const failure = await failureOf({
    navigatorLanguage: 'ja-JP',
    payload: { ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable' },
    status: 400
  })
  assert.equal(failure.message, FAILURE_EN['ssh-agent-unavailable'])
  assert.equal(failure.rawMessage, ZH_MESSAGE)
})

test('用户显式选过的语言优先于 navigator.language', async () => {
  // saved zh, English browser → Chinese copy is untouched.
  const zh = await failureOf({
    navigatorLanguage: 'en-US',
    savedLang: 'zh',
    payload: { ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable' },
    status: 400
  })
  assert.equal(zh.message, ZH_MESSAGE)
  assert.equal('rawMessage' in zh, false)
  // saved en, Chinese browser → English rewrite.
  const { FAILURE_EN } = harness({ navigatorLanguage: 'zh-CN', savedLang: 'en' })
  const en = await failureOf({
    navigatorLanguage: 'zh-CN',
    savedLang: 'en',
    payload: { ok: false, error: ZH_MESSAGE, code: 'ssh-agent-unavailable' },
    status: 400
  })
  assert.equal(en.message, FAILURE_EN['ssh-agent-unavailable'])
  assert.equal(en.rawMessage, ZH_MESSAGE)
})

test('20-api 通过 12 的 isEnglishUi() 取语言，不再直接判断 documentElement.lang', () => {
  assert.match(BODY, /function failureUiIsEnglish\(\) \{/u)
  assert.match(BODY, /typeof isEnglishUi === 'function'/u)
  assert.match(BODY, /if \(!failureUiIsEnglish\(\)\) return raw/u)
  assert.match(BODY, /failure\.hint = failureUiIsEnglish\(\)/u)
  // No branch compares the host page tag directly anymore.
  assert.doesNotMatch(BODY, /document\.documentElement\.lang[^\n]*startsWith\('en'\)\)\s*\?/u)
})

// ── the rewrite is presentation-only ─────────────────────────────────────

test('20-api 不往请求或响应体里写字段：线上形状没变', () => {
  // The failure is built from the parsed body; nothing is written back into it.
  assert.doesNotMatch(BODY, /data\.(?:error|code|hint|hintEn|retryable)\s*=/u, 'no write into the payload')
  assert.doesNotMatch(BODY, /\berrorEn\b/u, 'no new wire field is invented')
  assert.doesNotMatch(BODY, /headers\[['"]?x-/u)
  // The request itself is still method + json body only.
  assert.match(BODY, /options\.headers\['content-type'\] = 'application\/json'/u)
})
