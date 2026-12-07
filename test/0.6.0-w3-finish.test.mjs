// 0.6.0 W3 / w3-finish: 收尾项的行为与静态回归。
//
// 覆盖：
//  - i18n-05：67 的连接日志用 `z.hostKeySeen` 展示主机密钥指纹；10/11 是冻结的
//    基础字典，值由 50 的术语覆盖块给出（主机密钥指纹 / host key fingerprint）。
//  - i18n-02：63 的终端提示按插件语言（12 的 isEnglishUi）分支，不看宿主页面的
//    documentElement.lang。
//  - i18n-08：去掉英文 dev 腔文案、删掉与基础字典逐字相同的 `panel.refresh` 覆盖。
//  - F-05：确认没有引用的顶层声明已从 50/50-settings-section/82 删除，仍有调用点
//    的保留（删除依据是当时的全仓引用计数，报告里附命令）。
//  - PERF-12：save/delete 需要调用的远端 $HOME 缓存失效钩子存在并已混入 RemoteManager
//    （本用例只锁“存在性 + 已混入”，不锁行为：真正的“保存/删除后缓存被清、改用户名后
//    重新解析 $HOME”由 test/0.6.0-security-boundaries.test.mjs 的 PERF-12 用例覆盖，
//    见 w4a-tests FG-5；路由接线归 lib/routes/hosts.js 的 owner，见报告）。
//
// 客户端分片不能 import，字典/纯函数用 vm 从真实源码求值（同 0.5.0-panel 系列）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const readPart = (name) => readFileSync(join(CLIENT_DIR, name), 'utf8')
const readMain = (path) => readFileSync(join(HERE, '..', path), 'utf8')

const ZH = readPart('10-i18n-zh.js')
const EN = readPart('11-i18n-en.js')
const LANG = readPart('12-i18n-lang.js')
const STORE = readPart('50-panel-store.js')
const SETTINGS_SECTION = readPart('50-settings-section.js')
const TERMINAL = readPart('63-terminal-view.js')
const DIALOG = readPart('67-dialog-flow.js')
const ROW_PROJECTION = readPart('82-row-projection.js')

/** 取 50 里某个语言的 `Object.assign(DICT.<lang>, { … })` 覆盖块（逐行到 `})` 结束）。 */
function dictBlocks(source, lang) {
  const lines = source.split('\n')
  const blocks = []
  const marker = `Object.assign(DICT.${lang}, {`
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].includes(marker)) continue
    let end = i + 1
    for (; end < lines.length; end += 1) {
      if (/^\s*\}\)\s*$/u.test(lines[end])) break
    }
    blocks.push(lines.slice(i, end + 1).join('\n'))
    i = end
  }
  return blocks
}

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

/** 拼接 10 + 11 + 12 + 50 的四块覆盖，再问 t()，得到真正上屏的值。 */
function loadDictionary(navigatorLanguage) {
  const overrides = ['zh', 'en'].flatMap((lang) => dictBlocks(STORE, lang)).join('\n')
  const code = [
    ZH,
    EN,
    LANG,
    overrides,
    'return { t, DICT, isEnglishUi, currentLang };'
  ].join('\n')
  return vm.runInNewContext(`(function () {\n${code}\n})()`, {
    window: { localStorage: { getItem: () => null, setItem: () => {} }, location: { reload: () => {} } },
    navigator: { language: navigatorLanguage }
  })
}

// ── i18n-05 ────────────────────────────────────────────────────────────────

test('i18n-05：主机密钥提示用「主机密钥指纹 / host key fingerprint」完整术语', () => {
  const zh = loadDictionary('zh-CN')
  const en = loadDictionary('en-US')
  assert.equal(zh.isEnglishUi(), false)
  assert.equal(en.isEnglishUi(), true)

  const zhPrompt = zh.t('z.hostKeySeen', { fingerprint: 'SHA256:abc' })
  assert.equal(zhPrompt, '主机密钥指纹 SHA256:abc')
  assert.doesNotMatch(zhPrompt, /主机指纹/u, '不能退回术语表里已废弃的「主机指纹」')
  assert.equal(en.t('z.hostKeySeen', { fingerprint: 'SHA256:abc' }), 'Host key fingerprint SHA256:abc')

  // 10/11 冻结，值只能来自 50 的成对覆盖；67 读的就是这个 key。
  assert.match(STORE, /'z\.hostKeySeen': '主机密钥指纹 \{fingerprint\}'/u)
  assert.match(STORE, /'z\.hostKeySeen': 'Host key fingerprint \{fingerprint\}'/u)
  assert.match(DIALOG, /t\('z\.hostKeySeen', \{ fingerprint: probe\.fingerprint \}\)/u)
})

// ── i18n-02 ────────────────────────────────────────────────────────────────

test('i18n-02：终端提示跟插件语言走，不读宿主页面的 documentElement.lang', () => {
  const hint = vm.runInNewContext(
    `(function () {
      let english = false
      const isEnglishUi = () => english
      ${extractFunction(TERMINAL, 'terminalHintText')}
      return { useEnglish: (value) => { english = value }, text: terminalHintText };
    })()`,
    {}
  )
  const data = { hint: '需要确认主机密钥', hintEn: 'Host key must be confirmed' }
  hint.useEnglish(false)
  assert.equal(hint.text(data), '需要确认主机密钥')
  hint.useEnglish(true)
  assert.equal(hint.text(data), 'Host key must be confirmed')
  // 中文界面缺中文时退回英文（沿用原兜底），英文界面缺英文时为空（不再回读中文）。
  hint.useEnglish(false)
  assert.equal(hint.text({ hintEn: 'only en' }), 'only en')
  hint.useEnglish(true)
  assert.equal(hint.text({ hint: 'only zh' }), '')
  assert.equal(hint.text({}), '')

  const source = extractFunction(TERMINAL, 'terminalHintText')
  assert.match(source, /isEnglishUi\(\)/u)
  // 注释里说明“不要看 documentElement.lang”是允许的；代码行里不能再出现。
  const codeOnly = source.split('\n').filter((line) => !/^\s*\/\//u.test(line)).join('\n')
  assert.doesNotMatch(codeOnly, /documentElement|document\.documentElement/u)
  assert.doesNotMatch(TERMINAL, /document\?\.documentElement\?\.lang/u, '旧的语言判断必须整条删除')
})

// ── i18n-08 ────────────────────────────────────────────────────────────────

test('i18n-08：去掉 dev 腔文案与冗余的 panel.refresh 覆盖，DSH 保持大写', () => {
  const zh = loadDictionary('zh-CN')
  const en = loadDictionary('en-US')

  assert.equal(en.t('panel.knownHostsUnavailable'), 'The known hosts list is not ready yet; try again later.')
  assert.equal(zh.t('panel.knownHostsUnavailable'), '已知主机列表尚未就绪，稍后再试')
  assert.doesNotMatch(
    STORE,
    /will be available once the (?:dialog|feature|panel) lands|once the [^'\n]{0,30} lands/iu,
    '面向用户的文案不能描述开发计划'
  )

  // `panel.refresh` 的覆盖和基础字典逐字相同，是纯冗余；删掉覆盖后上屏值不变。
  assert.doesNotMatch(STORE, /'panel\.refresh':/u, '覆盖已删，不应再有该 key 的定义')
  assert.equal(zh.t('panel.refresh'), '刷新')
  assert.equal(en.t('panel.refresh'), 'Refresh')

  // DSH 产品名保持大写（zh/en 成对）。
  assert.match(STORE, /'DSH \{version\} will be reinstalled on \{source\}\./u)
  assert.doesNotMatch(STORE, /'dsh \{version\} will be reinstalled/u)
})

// ── F-05 ───────────────────────────────────────────────────────────────────

test('F-05：无引用的顶层声明已删除，仍有调用点的声明保留', () => {
  // 删除依据：改前对 lib/ + packages/ + test/ 的逐名引用计数（只命中定义本身）。
  for (const name of ['hostStatusFor', 'withVersionStatus', 'formatRelativeDeviceTime', 'formatDeviceTime', 'deviceTileIcon']) {
    assert.doesNotMatch(SETTINGS_SECTION, new RegExp(`function ${name}\\(`, 'u'), `${name} 已无引用，应已删除`)
  }
  for (const name of ['emptyHostForm', 'hostToForm', 'formatLogClock', 'DeviceSwitch']) {
    assert.match(SETTINGS_SECTION, new RegExp(`function ${name}\\(`, 'u'), `${name} 仍有调用点，不能删`)
  }

  assert.doesNotMatch(STORE, /function panelWorkspaceOf\(/u, '单数版没有调用点，已删除')
  assert.match(STORE, /function panelWorkspacesOf\(/u, 'test/0.5.0-panel.test.mjs 会 extractFunction，保留')

  for (const name of ['rowDisplayPath', 'rowDisplayCwd', 'rowDeviceLabel', 'rowDisplayTitle']) {
    assert.doesNotMatch(ROW_PROJECTION, new RegExp(`function ${name}\\(`, 'u'), `${name} 已无引用，应已删除`)
  }
  assert.match(ROW_PROJECTION, /function applyRowMeta\(data\)/u, '50 的 refresh 还会调用 applyRowMeta')
})

// ── 文档漂移 / 旧总线 ──────────────────────────────────────────────────────

test('50 的注释里不再描述已删除的 panel-nav 订阅总线', () => {
  assert.doesNotMatch(STORE, /subscribePanelNav|emitPanelNav|panelNavListeners/u)
})

// ── PERF-12 钩子（路由接线由 hosts.js owner 完成） ─────────────────────────

test('PERF-12：save/delete 要调用的远端 $HOME 缓存失效钩子存在且已混入 RemoteManager（只锁存在性/混入；行为覆盖见 0.6.0-security-boundaries）', () => {
  const runtime = readMain('lib/remote/runtime.js')
  assert.match(runtime, /invalidateHostHome\(hostId\) \{/u, '钩子必须按设备 id 清缓存')
  assert.match(runtime, /const key = this\.hostHomeKey\(host\)/u, '缓存键是 id + 目标身份')
  const remote = readMain('lib/remote.js')
  assert.match(remote, /Object\.assign\(RemoteManager\.prototype, runtimeMethods/u, '钩子要能被 manager.invalidateHostHome 调用')
  // 行为本身（save/delete 后 invalidation 被调用、改用户名后重新探测）由
  // test/0.6.0-security-boundaries.test.mjs 的 PERF-12 用例执行级覆盖（w4a-tests
  // FG-5：把 invalidateHostHome 的 body 改坏时，本文件保持绿、那个文件变红）。
  // 路由里的两处调用归 lib/routes/hosts.js 的 owner（w3-security2）接线，见报告。
})
