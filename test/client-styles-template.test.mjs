// `node --test test/client-styles-template.test.mjs`
//
// P0 回归门禁：CSS 注释里的未转义反引号会提前结束模板。
//
// 历史事故：`lib/client/30-styles.js` 的 `const CSS`、`lib/client/39-styles-transfers.js`
// 的 `const TRANSFERS_CSS` 的 CSS 注释里出现过**未转义的反引号**。JS 允许「模板 + 成员
// 访问 + 减法 + 标签模板」混着解析，所以 `node --check` 不报语法错，但运行到该 const
// 求值时会抛 `ReferenceError: panel is not defined`，整个 SSH 客户端模块加载失败（用户
// 0.6.0-next.6 的 DSH 日志里真实发生多天多次）。
//
// 0.6.0 Wave 3 起，构建期会把 CSS 注释与空行压掉（`scripts/build-client.mjs` 的
// `compactCssPart`），所以「bundle 里必须留着注释原文」不能再当防护 —— 换成三层，
// 每一层都能单独抓住这个 bug，任何一层都不许弱化：
//
//   1) 静态扫描源分片（用例一，和构建无关、事故第一现场）：模板内的 CSS 注释里出现
//      未转义反引号就报 `文件:行号` 与修法。这是最直接的防护。
//   2) 构建期断言（用例三 + `test/0.6.0-buildcss-opt.test.mjs`）：未转义反引号会把
//      模板截断，于是 CSS 注释永不闭合；`compactCssPart` 必须抛错，build 随之中断、
//      不会发坏包；build 写完前还会用 `vm.Script` 把整个产物再解析一遍。
//   3) 运行时证明（用例二）：两个 build 产物的 CSS 常量在空 vm 里求值不抛、返回字符串；
//      根 bundle（`lib/client.js`，本波重构过构建）的样式里不再有 `/*` 注释，但源分片
//      的全部规则头/选择器一个不少（压缩只删注释和空行，没删规则）；第三方 xterm
//      样式表的版权注释必须原样保留（vendored CSS 不参与压缩）。
//
// 用例二还保留了旧断言里真正有价值的部分：两块最大样式的常量求值不抛、含真实规则；
// 旧断言里「CSS 注释原文必须留在 bundle 里」（`.sshR-panel-page` 评论文本、字面反引号）
// 已随构建期压缩移除，语义改由用例一/三承担（见 `analysis/optimize/reports/w3-build2.md`
// 的新旧断言映射）。
//
// 只读文件，不写盘、不联网、不引入新依赖。
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { compactCssPart } from '../scripts/build-client.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_DIR = join(ROOT, 'lib', 'client')
const BACKTICK = '`'
const ESCAPED_BACKTICK = '\\`'

/**
 * 逐文件扫 CSS 模板字面量：只把 `const <名字含 CSS> = \`` 这种声明的模板当成候选
 * （本仓库的样式分片全用这个形状；其它地方的裸反引号都在 `//` 行注释里，安全）。
 * 模板体里跑一个小状态机：`\\` 转义整体跳过、`/* … *\/` 记录 CSS 注释状态；
 * 若**收尾反引号**出现在 CSS 注释内部，说明作者把注释文本里的反引号写漏了反斜杠，
 * 模板被提前结束 → 记一条 `文件:行号`。修复后 `\`` 是转义序列，不会被误判。
 */
function scanStyleTemplates(name, source) {
  const violations = []
  const lines = source.split('\n')
  const declaration = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*`\s*$/u
  for (let index = 0; index < lines.length; index += 1) {
    const match = declaration.exec(lines[index])
    if (!match || !/CSS/u.test(match[1])) continue
    let cssComment = false
    let commentLine = 0
    let closed = false
    for (let lineIndex = index + 1; lineIndex < lines.length && !closed; lineIndex += 1) {
      const text = lines[lineIndex]
      for (let at = 0; at < text.length; at += 1) {
        const ch = text[at]
        if (ch === '\\') { at += 1; continue } // 转义序列（含 \`）整体跳过
        if (ch === BACKTICK) {
          if (cssComment) {
            violations.push({
              file: name,
              line: lineIndex + 1,
              openedAt: commentLine,
              fix: `模板内的 CSS 注释里出现未转义反引号，把它转义成 ${ESCAPED_BACKTICK}`
            })
          }
          closed = true
          break
        }
        if (!cssComment && ch === '/' && text[at + 1] === '*') { cssComment = true; commentLine = lineIndex + 1; at += 1; continue }
        if (cssComment && ch === '*' && text[at + 1] === '/') { cssComment = false; at += 1; continue }
      }
    }
    assert.ok(closed, `${name}:${index + 1} 的 ${match[1]} 模板没有收尾反引号（文件被截断？）`)
  }
  return violations
}

/** 从一段 JS 源码里按「样式声明形状」收集 CSS 模板：`const [X_|X]CSS = [String.raw]` → 模板`。 */
function readCssSheets(source, label) {
  const sheets = []
  const pattern = /const\s+([A-Za-z_$][\w$]*CSS|CSS)\s*=\s*(String\.raw\s*)?`|addCss\(\s*(String\.raw\s*)?`/gu
  let match
  while ((match = pattern.exec(source)) !== null) {
    const raw = Boolean(match[2] ?? match[3])
    const open = match.index + match[0].length - 1
    const close = findTemplateEnd(source, open, label)
    const span = source.slice(open, close + 1)
    const css = new vm.Script(`(${raw ? 'String.raw' : ''}${span})`, { filename: label }).runInNewContext({})
    sheets.push({ variable: match[1] ?? '<inline>', raw, css })
    pattern.lastIndex = close + 1
  }
  return sheets
}

/** 找到从 `open`（开引号）开始的模板字面量的收尾反引号位置（转义整体跳过）。 */
function findTemplateEnd(source, open, label) {
  let at = open + 1
  while (at < source.length) {
    const char = source[at]
    if (char === '\\') { at += 2; continue }
    if (char === '${') assert.fail(`${label}: 预期的静态 CSS 模板里出现了 \${...} 插值`)
    if (char === BACKTICK) return at
    at += 1
  }
  assert.fail(`${label}: CSS 模板没有收尾反引号`)
}

/** CSS 规则头（`{` 之前的整段）按出现顺序；注释、字符串跳过，空白折叠后比较。 */
function cssPreludes(css) {
  const preludes = []
  let at = 0
  let boundary = 0
  const normalize = (text) =>
    text
      .replace(/\/\*[\s\S]*?\*\//gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
  while (at < css.length) {
    const char = css[at]
    if (char === '/' && css[at + 1] === '*') {
      const end = css.indexOf('*/', at + 2)
      at = end === -1 ? css.length : end + 2
      continue
    }
    if (char === '"' || char === "'") {
      let end = at + 1
      while (end < css.length) {
        if (css[end] === '\\') { end += 2; continue }
        if (css[end] === char) { end += 1; break }
        end += 1
      }
      at = end
      continue
    }
    if (char === '{') {
      const prelude = normalize(css.slice(boundary, at))
      if (prelude.length > 0) preludes.push(prelude)
      boundary = at + 1
    } else if (char === '}' || char === ';') {
      boundary = at + 1
    }
    at += 1
  }
  return preludes
}

/** 从 build 产物里截出 [首个 marker, 结束 marker) 之间的源码片段。 */
function sliceBetween(source, startMarker, endMarker, file) {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `${file} 里找不到起始标记 ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `${file} 里找不到结束标记 ${endMarker}`)
  return source.slice(start, end)
}

/** 把一段「const X = 模板 + 若干声明」在空 vm 里求值，返回 X。 */
function evaluateCssConstant(snippet, variable, file) {
  const script = `(() => {\n${snippet}\nreturn ${variable}\n})()`
  return { script, run: () => new vm.Script(script, { filename: `${file}:${variable}` }).runInNewContext({}) }
}

test('静态扫描：模板内的 CSS 注释里没有未转义反引号（P0 回归第一道防线）', () => {
  const files = readdirSync(CLIENT_DIR).filter((name) => name.endsWith('.js')).sort()
  assert.ok(files.length > 50, `lib/client 分片数量可疑：${files.length}`)
  const violations = []
  for (const name of files) {
    violations.push(...scanStyleTemplates(name, readFileSync(join(CLIENT_DIR, name), 'utf8')))
  }
  assert.deepEqual(
    violations.map((entry) => `${entry.file}:${entry.line}（注释开于 L${entry.openedAt}）→ ${entry.fix}`),
    [],
    `发现 ${violations.length} 处未转义反引号；修复方式：只加反斜杠，例如 ${ESCAPED_BACKTICK}`
  )
})

test('运行时证明：两个产物的 CSS 求值不抛；根 bundle 压掉注释但选择器一个不少、vendor 版权注释保留', () => {
  // 源分片的真值：所有样式声明模板（含 31-styles-panel 的 addCss 内联样式）。
  const sourceSheets = []
  for (const name of readdirSync(CLIENT_DIR).filter((entry) => entry.endsWith('.js')).sort()) {
    sourceSheets.push(...readCssSheets(readFileSync(join(CLIENT_DIR, name), 'utf8'), `lib/client/${name}`))
  }
  const ownedSource = sourceSheets.filter((sheet) => sheet.variable !== 'VENDOR_CSS')
  const inlineSource = ownedSource.filter((sheet) => sheet.variable === '<inline>')
  assert.ok(ownedSource.length >= 10, `源分片里的样式模板数量可疑：${ownedSource.length}`)
  assert.equal(inlineSource.length, 1, '31-styles-panel 的 addCss(String.raw`…`) 内联样式应当只有一处')

  for (const bundleFile of ['lib/client.js', 'packages/client/client.js']) {
    const source = readFileSync(join(ROOT, bundleFile), 'utf8')

    // ── 旧断言保留：两块最大样式的常量求值不抛、返回字符串、含真实规则 ──
    const cssSnippet = sliceBetween(source, 'const CSS = ' + BACKTICK, 'function ensureCss()', bundleFile)
    const transfersSnippet = sliceBetween(source, 'const TRANSFERS_CSS = ' + BACKTICK, 'addCss(TRANSFERS_CSS', bundleFile)
    const css = evaluateCssConstant(cssSnippet, 'CSS', bundleFile).run()
    assert.equal(typeof css, 'string', `${bundleFile}: CSS 求值结果不是字符串`)
    assert.ok(css.length > 40_000, `${bundleFile}: CSS 太短（${css.length}）`)
    for (const needle of ['.dsh-ssh-files{', '.sshR-panel{', '.sshR-btn{', '.sshR-root']) {
      assert.ok(css.includes(needle), `${bundleFile}: CSS 里缺少 ${needle}`)
    }
    const transfers = evaluateCssConstant(transfersSnippet, 'TRANSFERS_CSS', bundleFile).run()
    assert.equal(typeof transfers, 'string', `${bundleFile}: TRANSFERS_CSS 求值结果不是字符串`)
    assert.ok(transfers.length > 1_000, `${bundleFile}: TRANSFERS_CSS 太短（${transfers.length}）`)
    for (const needle of ['.sshR-transfer-row{', '.sshR-transfers{', '.sshR-transfer-bar{', '.sshR-upload-panel{']) {
      assert.ok(transfers.includes(needle), `${bundleFile}: TRANSFERS_CSS 里缺少 ${needle}`)
    }

    // ── 新断言：bundle 里的每个自制样式模板都保留源分片的全部规则头（选择器/at-rule）
    const bundleSheets = readCssSheets(source, bundleFile)
    const ownedBundle = bundleSheets.filter((sheet) => sheet.variable !== 'VENDOR_CSS')
    const inlineBundle = ownedBundle.filter((sheet) => sheet.variable === '<inline>')
    assert.equal(inlineBundle.length, inlineSource.length, `${bundleFile}: 内联样式模板数量变了`)
    for (const sheet of ownedSource) {
      if (sheet.variable === '<inline>') continue
      const built = ownedBundle.find((entry) => entry.variable === sheet.variable)
      assert.ok(built, `${bundleFile}: 产物里找不到样式常量 ${sheet.variable}`)
      assert.deepEqual(
        cssPreludes(built.css),
        cssPreludes(sheet.css),
        `${bundleFile}: ${sheet.variable} 的规则头与源分片不一致（压缩只能删注释/空行）`
      )
    }
    for (let index = 0; index < inlineSource.length; index += 1) {
      assert.deepEqual(
        cssPreludes(inlineBundle[index].css),
        cssPreludes(inlineSource[index].css),
        `${bundleFile}: 第 ${index + 1} 个 addCss 内联样式的规则头与源分片不一致`
      )
    }

    // ── 第三方样式表：vendored xterm CSS 不参与压缩，版权注释必须原样保留 ──
    const vendorCss = sliceBetween(source, 'const VENDOR_CSS = String.raw' + BACKTICK, 'typeof addCss === ', bundleFile)
    assert.match(vendorCss, /Copyright \(c\) 2014 The xterm\.js authors/u, `${bundleFile}: vendored xterm CSS 的版权注释丢了`)
    assert.ok(vendorCss.includes('/*'), `${bundleFile}: vendored xterm CSS 的注释被压掉了`)

    // ── 新断言（只对根 bundle）：本波构建过的产物里，自制 CSS 不再含注释 ──
    if (bundleFile === 'lib/client.js') {
      for (const sheet of ownedBundle) {
        assert.equal(
          sheet.css.includes('/*'),
          false,
          `${bundleFile}: ${sheet.variable} 里仍有 CSS 注释（构建期压缩没生效？）`
        )
      }
      // 注释文本没了，但 .sshR-panel-page 作为真实规则还在（31-styles-panel 的选择器）。
      const panelCss = ownedBundle.find((sheet) => sheet.variable === '<inline>').css
      assert.ok(panelCss.includes('.sshR-panel-page{'), `${bundleFile}: .sshR-panel-page 规则丢了`)
      assert.equal(css.includes(BACKTICK), false, `${bundleFile}: 自制 CSS 里不该再有字面反引号（注释已压掉）`)
    }
  }
})

test('构建期防线：CSS 注释里未转义反引号会截断模板，压缩必须抛错（不发坏包）', () => {
  // 事故复现：注释里的 `.b` 没有转义，模板在反引号处提前结束 → 注释永不闭合。
  const truncated = ['const CSS = `', '.a{color:red}', '/* the `.b` class */', '.c{color:blue}', '`', ''].join('\n')
  assert.throws(
    () => compactCssPart(truncated, 'p0-fixture.js'),
    /never closed|truncated|CSS comment/u,
    '截断的 CSS 模板必须让构建失败，而不是产出运行时报 ReferenceError 的坏包'
  )

  // 对照：转义后的版本能正常压缩，注释消失、规则保留。
  const escaped = truncated.replace('`.b`', `${ESCAPED_BACKTICK}.b${ESCAPED_BACKTICK}`)
  const compacted = compactCssPart(escaped, 'p0-fixture.js')
  assert.equal(compacted.templates, 1)
  assert.equal(compacted.comments, 1)
  assert.ok(!compacted.text.includes('/*'), 'CSS 注释应当被压掉')
  assert.ok(compacted.text.includes('.a{color:red}') && compacted.text.includes('.c{color:blue}'), '规则必须保留')
  assert.ok(compacted.text.includes(`${ESCAPED_BACKTICK}.b${ESCAPED_BACKTICK}`) === false, '注释文本不应残留')
})
