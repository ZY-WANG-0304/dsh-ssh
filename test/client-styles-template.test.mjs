// `node --test test/client-styles-template.test.mjs`
//
// P0 回归门禁：聚合客户端的两块 CSS 模板（`lib/client/30-styles.js` 的 `const CSS`、
// `lib/client/39-styles-transfers.js` 的 `const TRANSFERS_CSS`）里，CSS 注释中出现过
// **未转义的反引号**。JS 允许「模板 + 成员访问 + 减法 + 标签模板」混着解析，所以
// `node --check` 不报语法错，但运行到该 const 求值时会抛
// `ReferenceError: panel is not defined`，整个 SSH 客户端模块加载失败（用户
// 0.6.0-next.6 的 DSH 日志里已经真实发生多天多次）。
//
// 两条断言：
// 1) 静态状态机扫描 `lib/client/*.js`：模板内的 CSS 块注释里不允许出现未转义反引号；
//    失败信息给到 `文件:行号` 与修法。
// 2) 运行时证明：从两个 build 产物（`lib/client.js` 与 `packages/client/client.js`）
//    里截出两段 CSS 常量求值，断言不抛、返回字符串、且仍含真实 CSS 规则与注释文本
//    （`\`` 求值后仍是字面反引号 → 运行时 CSS 文本不变）。
//
// 只读文件，不写盘、不联网、不引入新依赖。
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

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

test('静态扫描：模板内的 CSS 注释里没有未转义反引号（P0 回归）', () => {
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

test('运行时证明：两个 build 产物的 CSS 常量求值不抛，CSS 文本仍含真实规则与注释原文', () => {
  for (const bundleFile of ['lib/client.js', 'packages/client/client.js']) {
    const source = readFileSync(join(ROOT, bundleFile), 'utf8')
    // 第一段：30-styles.js 的 const CSS（到 function ensureCss() 之前）。
    // 第二段：39-styles-transfers.js 的 const TRANSFERS_CSS（到 addCss 调用之前）。
    const cssSnippet = sliceBetween(source, 'const CSS = ' + BACKTICK, 'function ensureCss()', bundleFile)
    const transfersSnippet = sliceBetween(source, 'const TRANSFERS_CSS = ' + BACKTICK, 'addCss(TRANSFERS_CSS', bundleFile)

    const css = evaluateCssConstant(cssSnippet, 'CSS', bundleFile).run()
    assert.equal(typeof css, 'string', `${bundleFile}: CSS 求值结果不是字符串`)
    assert.ok(css.length > 50_000, `${bundleFile}: CSS 太短（${css.length}）`)
    for (const needle of ['.dsh-ssh-files{', '.sshR-panel{', '.sshR-root']) {
      assert.ok(css.includes(needle), `${bundleFile}: CSS 里缺少 ${needle}`)
    }
    // 修复前后的区别只在源码转义：运行时 CSS 注释里的反引号必须仍然是字面反引号。
    assert.ok(css.includes('.sshR-panel-page'), `${bundleFile}: CSS 注释原文丢失（.sshR-panel-page）`)
    assert.ok(css.includes(BACKTICK), `${bundleFile}: CSS 注释里的字面反引号丢失（escape 后应与修复前运行时文本一致）`)

    const transfers = evaluateCssConstant(transfersSnippet, 'TRANSFERS_CSS', bundleFile).run()
    assert.equal(typeof transfers, 'string', `${bundleFile}: TRANSFERS_CSS 求值结果不是字符串`)
    assert.ok(transfers.length > 1_000, `${bundleFile}: TRANSFERS_CSS 太短（${transfers.length}）`)
    for (const needle of ['.sshR-transfer-row{', '.sshR-transfers{', '.rem-progress-bar']) {
      assert.ok(transfers.includes(needle), `${bundleFile}: TRANSFERS_CSS 里缺少 ${needle}`)
    }
    assert.ok(transfers.includes(BACKTICK), `${bundleFile}: TRANSFERS_CSS 注释里的字面反引号丢失`)
  }
})
