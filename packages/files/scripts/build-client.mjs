// `node packages/files/scripts/build-client.mjs`: regenerate
// `packages/files/client.js` from `packages/files/client/*.js`.
//
// This is the package-local twin of `packages/terminal/scripts/build-client.mjs`
// (itself the twin of the repository root build): the browser bundle is a classic
// script with no bundler and no ES modules, so the hand-written source lives in
// `client/` as ordered text slices of that one file and this "build" is a
// deterministic concat in filename order.
//
// Differences from the terminal twin, all deliberate:
//   * no vendored dependency: the files UI ships no third-party code, so the
//     `@vendor:` / `@vendor-css:` marker pipeline is absent;
//   * the loader id is already the package id in 00-header.js, so there is no id
//     rewrite -- a stray aggregate id would be a bug, so it is asserted instead.
//
// Everything else matches the root build: the `// part:` header is build metadata
// and is dropped, whole-line comments are stripped from non-vendor parts, leading
// indentation is stripped from code lines (never from `*styles*` parts, whose
// template payload is data), and the bundle must be a classic script.
//
// F-01 (0.6.0): `31-styles-atoms.js` and `32-styles-system.js` are verbatim
// copies of the aggregate design-system sheets, and most of those rules style
// classes this package never builds (the files UI is a subset of the aggregate).
// The source shards stay byte-identical so the next aggregate sync is mechanical;
// the *bundle* only embeds the rules the package can apply. Evidence is the class
// token scan of the functional parts (the same scan test/files-client.test.mjs
// uses for its class coverage, plus `dsh-ssh-*`); a rule is kept when it has no
// class selector, only reserved surfaces (`sshR-root`/`sshR-page`/`sshR-panel`),
// carries CSS custom-property definitions, or any selector class is referenced.
// `@keyframes` always stay, and a multi-line `@media` block survives only while
// one of its rules does. The trim is deterministic and reported in the build log.
// W4 B1 (0.6.0): the decision is made per *rule*, not per line -- a selector list
// may span lines (and carry comments), so a whole rule is kept or dropped with its
// prelude. See `trimPayload`/`trimCssLines` below.
//
// Run it from anywhere; it resolves its own paths.
//
// `build({ output })` writes somewhere else than the committed
// `packages/files/client.js`; the artifact-freshness gate builds into a temp dir
// and byte-compares, so a test can prove the bundle is up to date without ever
// writing the tracked file (0.6.0 test-writes-repo fix). `build({ dir })` reads
// another parts directory (fixture tests); `buildStylesheet()` returns the CSS the
// bundle mounts, so tests can compare against the real filtered sheet.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { stripCodeIndent, stripWholeLineComments } from '../../../scripts/build-client.mjs'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(packageDir, '../..')
const partsDir = path.join(packageDir, 'client')
const outputFile = path.join(packageDir, 'client.js')
const packageManifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const packageId = packageManifest.name
const HEADER = /^\/\/ part:\s*\S/u

// ── F-01：被复制的聚合样式分片（源文件保持逐字，只在产物里裁剪） ──────────
const TRIMMED_STYLE_PARTS = new Map([
  ['31-styles-atoms.js', 'CSS_ATOMS'],
  ['32-styles-system.js', 'CSS_SYSTEM']
])

// `installFilesStyles()`（30-styles.js）按这个顺序拼四块 CSS。
const STYLESHEET_PARTS = [
  ['32-styles-system.js', 'CSS_SYSTEM'],
  ['31-styles-atoms.js', 'CSS_ATOMS'],
  ['35-styles-files.js', 'CSS_FILES'],
  ['36-styles-transfers.js', 'CSS_TRANSFERS']
]

// 类名证据：与 files-client.test.mjs 的类名覆盖扫描同一口径（`//` 整行注释不算），
// 另加本包用到的 dsh-ssh-* 类；只匹配字面量，本包没有动态拼类名。
const EVIDENCE_TOKEN = /(?<![-\w$])((?:rem|sshR|dsh-ssh)-[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)/gu
const RULE_CLASS = /\.((?:rem|sshR|dsh-ssh)-[A-Za-z0-9-]+)/gu
// 规则体里定义自定义属性的规则必须保留：`{` 之后的第一条声明没有 `;`/`^` 前缀，
// 所以前缀集合要包含 `{`，否则「首条就是 --prop」的规则会被当成死规则删掉（w5a
// buildstrip B3，真树当前 0 触发）。
const CUSTOM_PROPERTY = /(?:^|[;{])\s*--[A-Za-z][\w-]*\s*:/u
// 宿主 surface 保留类：由模板根节点应用，客户端代码里不一定出现。
const RESERVED_CLASSES = new Set(['sshR-root', 'sshR-page', 'sshR-panel'])

/** 分片文件名（排序后即拼接顺序）。 */
function listParts(dir = partsDir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => entry.name)
    .sort()
}

/** 读一个分片并剥掉首行 `// part:` 头；头缺失说明分片不对，直接报错。 */
function readSourcePart(dir, name) {
  const input = readFileSync(path.join(dir, name), 'utf8')
  const newline = input.indexOf('\n')
  const firstLine = newline < 0 ? input : input.slice(0, newline)
  if (!HEADER.test(firstLine)) throw new Error(`${name}: missing // part: header`)
  return newline < 0 ? '' : input.slice(newline + 1)
}

/** 本包功能分片里出现过的样式类名（不含样式分片自身）。 */
export function collectClassEvidence(dir = partsDir) {
  const evidence = new Set()
  for (const name of listParts(dir)) {
    if (/styles/u.test(name)) continue
    for (const line of readFileSync(path.join(dir, name), 'utf8').split('\n')) {
      if (/^\s*\/\//u.test(line)) continue
      for (const match of line.matchAll(EVIDENCE_TOKEN)) evidence.add(match[1])
    }
  }
  return evidence
}

/** 在源码里定位 `const SYMBOL = `<template>` 并返回三段位置（含转义处理）。 */
function extractTemplate(source, symbol, name) {
  const marker = `const ${symbol} = \``
  const start = source.indexOf(marker)
  if (start < 0) throw new Error(`${name}: ${marker} declaration not found`)
  if (source.indexOf(marker, start + 1) >= 0) throw new Error(`${name}: ${symbol} is declared twice`)
  let close = -1
  for (let index = start + marker.length; index < source.length; index += 1) {
    const char = source[index]
    if (char === '\\') { index += 1; continue } // 转义序列整体跳过（含 \`）
    if (char === '`') { close = index; break }
  }
  if (close < 0) throw new Error(`${name}: ${symbol} template literal is not closed`)
  return { start, open: start + marker.length - 1, close, payload: source.slice(start + marker.length, close) }
}

// ── F-01：规则级 CSS 裁剪（W4 B1 修复） ─────────────────────────────────
//
// CSS 不是「一行一条规则」：选择器列表可以跨行，注释可以出现在选择器列表
// 中间，规则体也可以跨行。第一版按行判定（含 `{` 的行才算一条规则），在多行
// 选择器列表上把「带 `{` 的最后一行」当整条规则删掉，前面的选择器续行却留在
// 产物里——它们会和下一条规则拼成一条「合法」选择器列表，把声明静默应用到
// 本不该命中的表面（W4A B1）。现在先把块注释与字符串掩码成空格，再按花括号
// 配平把样式切成一条条语句，对整条规则做一次保留判定：保留就整组字节原样
// 输出，删除就整组删除（含选择器续行）。选择器列表中间夹的注释跟随所属规则
// 输出、不单独删除，因此不会留下悬挂选择器，也不会破坏 prelude 的合法性。

/**
 * 样式判定用的掩码器：块注释与字符串内容掩成空格，只留结构字符。
 * 跨行注释状态由同一个实例延续，所以按行 map 一遍即可拿到与原文逐行对齐的
 * 结构文本。只用于判定，写进产物的永远是原始行。
 */
function createCssMasker() {
  let inComment = false
  return (line) => {
    let masked = ''
    let at = 0
    while (at < line.length) {
      if (inComment) {
        const end = line.indexOf('*/', at)
        if (end < 0) {
          masked += ' '.repeat(line.length - at)
          break
        }
        masked += ' '.repeat(end + 2 - at)
        at = end + 2
        inComment = false
        continue
      }
      const char = line[at]
      if (char === '/' && line[at + 1] === '*') { inComment = true; at += 2; continue }
      if (char === '\\') { masked += '  '; at += 2; continue }
      if (char === '"' || char === "'") {
        let end = at + 1
        while (end < line.length) {
          if (line[end] === '\\') { end += 2; continue }
          if (line[end] === char) { end += 1; break }
          end += 1
        }
        masked += ' '.repeat(Math.min(end, line.length) - at)
        at = Math.min(end, line.length)
        continue
      }
      masked += char
      at += 1
    }
    return masked
  }
}

/** 从 `start` 行起收集一条语句（一条规则或一个 at-rule 块），返回其最后一行。 */
function gatherCssStatement(maskedLines, start, name) {
  let depth = 0
  let opened = false
  for (let at = start; at < maskedLines.length; at += 1) {
    const masked = maskedLines[at]
    for (let pos = 0; pos < masked.length; pos += 1) {
      const char = masked[pos]
      if (char === '{') { opened = true; depth += 1; continue }
      if (char === '}') {
        depth -= 1
        if (depth < 0) throw new Error(`${name}: CSS has an unmatched } on line ${at + 1}`)
        if (opened && depth === 0) return { end: at, opened, leftover: masked.slice(pos + 1).trim() !== '' }
        continue
      }
      if (!opened && depth === 0 && char === ';') {
        return { end: at, opened: false, leftover: masked.slice(pos + 1).trim() !== '' }
      }
    }
  }
  throw new Error(`${name}: CSS statement starting on line ${start + 1} is not closed`)
}

/**
 * 保留判定（规则级与行内判断共用，语义统一为「任一保留理由成立即保留整条」）：
 *   * 选择器里没有本包证据的类（:root、宿主类、元素选择器、at-rule 头）时无法证
 *     明是死规则，保留；
 *   * 选择器列表里出现任意一个宿主保留类（RESERVED_CLASSES）——宿主会在根节点直
 *     接挂这些类，任意一个就能命中整条规则，所以用 some，与行内判定一致（w5a
 *     buildstrip B4：规则级原本要求所有类都是保留类，混合选择器会被误删）；
 *   * 规则体定义了自定义属性（本包向宿主暴露 token 的契约，见 CUSTOM_PROPERTY）；
 *   * 任意一个选择器类在本包产物里有证据。
 */
function keepClasses(classes, ruleText, evidence) {
  if (classes.length === 0) return true
  if (classes.some((candidate) => RESERVED_CLASSES.has(candidate))) return true
  if (CUSTOM_PROPERTY.test(ruleText)) return true
  if (classes.some((candidate) => evidence.has(candidate))) return true
  // 走到这里，整条规则的每个插件类都不在本包产物里：永远匹配不到，可删。
  return false
}

/** 保留判定：选择器（可跨行）里没有本包证据的类才允许整条删除。 */
function keepRule(selector, ruleText, evidence) {
  return keepClasses([...selector.matchAll(RULE_CLASS)].map((match) => match[1]), ruleText, evidence)
}

/** 一行式 @media/@keyframes：整行保留或整行丢弃（容器内一律保守保留）。 */
function keepInlineRule(line, evidence) {
  if (/^@keyframes/u.test(line.trim())) return true
  return keepClasses([...line.matchAll(RULE_CLASS)].map((match) => match[1]), line, evidence)
}

/** 逐条语句裁剪一段样式行（payload 顶层，或一个 @media 块体）。 */
function trimCssLines(lines, maskedLines, evidence, name, { insideContainer = false } = {}) {
  const out = []
  const stats = { droppedRules: 0, droppedContainers: 0, keptRules: 0 }
  let next = 0
  while (next < lines.length) {
    // 空行与注释行（含跨行注释的中间行）原样保留，不属于任何一条规则的 prelude 起点。
    if (maskedLines[next].trim() === '') {
      out.push(lines[next])
      next += 1
      continue
    }
    const start = next
    const statement = gatherCssStatement(maskedLines, start, name)
    const statementLines = lines.slice(start, statement.end + 1)
    const maskedText = maskedLines.slice(start, statement.end + 1).join('\n')
    const head = maskedText.trimStart()
    next = statement.end + 1

    // 无花括号的语句（@import 一类）或同一行里还有第二条语句：没有干净的
    // 规则级边界，整段原样保留（保守方向，只会少删、不会拆坏）。
    if (!statement.opened || statement.leftover) {
      if (statement.opened || head.startsWith('@')) {
        out.push(...statementLines)
        stats.keptRules += 1
        continue
      }
      throw new Error(`${name}: CSS declaration without a block on line ${start + 1}`)
    }

    if (head.startsWith('@keyframes') || (head.startsWith('@') && !/^@(?:media|supports)\b/u.test(head))) {
      // 关键帧与其他 at-rule：过去也是整条保留，内容不参与裁剪。
      out.push(...statementLines)
      stats.keptRules += 1
      continue
    }

    if (/^@(?:media|supports)\b/u.test(head)) {
      // 单行式 @media：沿用原来的整行判定；块内的单行 at-rule 保守保留。
      if (statement.end === start) {
        if (insideContainer || keepInlineRule(lines[start], evidence)) out.push(lines[start])
        else stats.droppedRules += 1
        continue
      }
      // 多行 @media/@supports 块：头行、规则体、收尾行必须各自独立成行，
      // 否则退化为整段保留（结构不清楚时不做删除决定）。
      const openAt = maskedText.indexOf('{')
      const headerLine = maskedText.slice(0, openAt).split('\n').length - 1
      const headerMasked = maskedLines[start + headerLine]
      const closeMasked = maskedLines[statement.end].trim()
      const headerSplit = headerMasked.indexOf('{')
      const headIsOpen = headerSplit >= 0 && headerMasked.slice(headerSplit + 1).trim() === ''
      if (!headIsOpen || closeMasked !== '}') {
        out.push(...statementLines)
        stats.keptRules += 1
        continue
      }
      const bodyLines = lines.slice(start + headerLine + 1, statement.end)
      const bodyMasked = maskedLines.slice(start + headerLine + 1, statement.end)
      const inner = trimCssLines(bodyLines, bodyMasked, evidence, name, { insideContainer: true })
      stats.droppedRules += inner.droppedRules
      stats.droppedContainers += inner.droppedContainers
      if (inner.keptRules === 0) {
        stats.droppedContainers += 1
        continue
      }
      out.push(...lines.slice(start, start + headerLine + 1), ...inner.lines, lines[statement.end])
      stats.keptRules += inner.keptRules
      continue
    }

    // 普通规则：prelude 全部行（含夹在中间的注释行）一起判定、一起输出/删除。
    const selector = maskedText.slice(0, maskedText.indexOf('{'))
    if (selector.trim() === '') throw new Error(`${name}: CSS rule with an empty selector on line ${start + 1}`)
    if (selector.trimEnd().endsWith(',')) {
      throw new Error(`${name}: CSS selector list ends with a comma before its block on line ${start + 1}`)
    }
    if (keepRule(selector, maskedText, evidence)) {
      out.push(...statementLines)
      stats.keptRules += 1
    } else {
      stats.droppedRules += 1
    }
  }
  return { lines: out, ...stats }
}

/**
 * 裁剪一个已复制的样式分片的模板 payload（只按规则删整行，保留行字节原样）。
 * 返回裁剪后的 payload 与删除统计；结构异常（未闭合语句、游离 `}`、空选择器）
 * 一律抛错，构建失败而不是写出一份可疑样式表。
 */
export function trimPayload(payload, evidence, name) {
  const lines = payload.split('\n')
  const mask = createCssMasker()
  const maskedLines = lines.map((line) => mask(line))
  const result = trimCssLines(lines, maskedLines, evidence, name)
  const trimmed = result.lines.join('\n')
  const count = (text, char) => text.split(char).length - 1
  // 只删整行平衡规则，花括号数必须守恒（注释里没有花括号，源分片已核）。
  if (count(trimmed, '{') !== count(trimmed, '}')) throw new Error(`${name}: trimmed CSS is unbalanced`)
  if (trimmed.length === 0 || trimmed.length >= payload.length) throw new Error(`${name}: trim removed nothing`)
  return { payload: trimmed, droppedRules: result.droppedRules, droppedContainers: result.droppedContainers }
}

/** 裁剪一个样式分片源码（包装成和源码同样的 `const SYMBOL = ` 模板）。 */
function trimCopiedStylePart(source, name, evidence) {
  const symbol = TRIMMED_STYLE_PARTS.get(name)
  const { start, open, close, payload } = extractTemplate(source, symbol, name)
  const trimmed = trimPayload(payload, evidence, name)
  const text = source.slice(0, start) + source.slice(start, open + 1) + trimmed.payload + source.slice(close)
  return {
    source: text,
    stats: {
      name,
      before: Buffer.byteLength(payload),
      after: Buffer.byteLength(trimmed.payload),
      droppedRules: trimmed.droppedRules,
      droppedContainers: trimmed.droppedContainers
    }
  }
}

/** 挂载顺序下的真实 CSS（已裁剪），供测试与产物求值；不写盘。 */
export function buildStylesheet({ dir = partsDir } = {}) {
  const evidence = collectClassEvidence(dir)
  const sheets = []
  for (const [name, symbol] of STYLESHEET_PARTS) {
    let source = readSourcePart(dir, name)
    source = stripWholeLineComments(source, name)
    if (TRIMMED_STYLE_PARTS.has(name)) source = trimCopiedStylePart(source, name, evidence).source
    sheets.push(new Function(`${source}\nreturn ${symbol}`)())
  }
  return sheets.join('\n')
}

function build({ output = outputFile, log = true, dir = partsDir } = {}) {
  const parts = listParts(dir)
  if (parts.length === 0) throw new Error(`no client source parts found at ${dir}`)
  const evidence = collectClassEvidence(dir)
  const stylesTrim = []

  const chunks = []
  for (const name of parts) {
    let source = readSourcePart(dir, name)
    source = stripWholeLineComments(source, name)
    // F-01：复制来的聚合样式只在产物里保留本包引用的规则。
    if (TRIMMED_STYLE_PARTS.has(name)) {
      const trimmed = trimCopiedStylePart(source, name, evidence)
      source = trimmed.source
      stylesTrim.push(trimmed.stats)
    }
    if (!/styles/u.test(name)) source = stripCodeIndent(source, name).text
    chunks.push(source)
  }

  const bundle = chunks.reduce((result, chunk) => {
    if (!result) return chunk
    return result.endsWith('\n') || chunk.startsWith('\n') ? result + chunk : `${result}\n${chunk}`
  }, '')
  if (!bundle.includes(`id: '${packageId}'`)) throw new Error(`files client loader id ${packageId} was not found`)
  // 写盘前解析守卫（W4 B4）：每个变换都可能改到浏览器必须能解析的文本。像根
  // 构建一样先在 vm 里把成品当 classic script 解析一次，扫描器的 bug 在构建期
  // 报错并指出真实行号，而不是把坏包留到加载时才炸。
  const outputName = path.relative(root, output)
  try {
    new vm.Script(bundle, { filename: outputName })
  } catch (error) {
    throw new Error(`${outputName} does not parse after the build transforms:\n  ${error.message}`)
  }
  writeFileSync(output, bundle, 'utf8')
  if (log) {
    for (const entry of stylesTrim) {
      console.log(
        `F-01 stylesheet trim: ${entry.name} ${entry.before} -> ${entry.after} B ` +
          `(-${entry.before - entry.after} B, ${entry.droppedRules} rule(s), ${entry.droppedContainers} empty @media block(s))`
      )
    }
    if (stylesTrim.length) {
      const before = stylesTrim.reduce((sum, entry) => sum + entry.before, 0)
      const after = stylesTrim.reduce((sum, entry) => sum + entry.after, 0)
      console.log(`F-01 stylesheet trim: total -${before - after} B (${before} -> ${after} B)`)
    }
    console.log(`built ${path.relative(root, output)} from ${parts.length} source parts, ${Buffer.byteLength(bundle)} bytes`)
  }
  return { output, parts: parts.length, bytes: Buffer.byteLength(bundle), stylesTrim, evidenceClasses: evidence.size }
}

const executedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (executedDirectly) build()

export { build }
