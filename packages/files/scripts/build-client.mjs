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
const CUSTOM_PROPERTY = /(?:^|;)\s*--[A-Za-z][\w-]*\s*:/u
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

/** CSS 行分类：规则一行一条；31 里有一个多行 @media 块（头 + 规则 + '}'）。 */
function cssLineKind(line) {
  const text = line.trim()
  if (!text) return 'blank'
  if (text.startsWith('/*') || text.startsWith('*') || text.endsWith('*/')) return 'comment'
  if (/^@(?:media|supports)/u.test(text)) return text.includes('{') && text.includes('}') ? 'at-inline' : 'at-open'
  if (/^@keyframes/u.test(text)) return 'keyframes'
  if (text === '}' || text === '};') return 'at-close'
  if (text.includes('{')) return 'rule'
  return 'other'
}

/** 保留判定；被丢的规则必须能证明「选择器里没有任何本包引用的类」。 */
function keepRule(line, evidence) {
  const selector = line.slice(0, line.indexOf('{'))
  const classes = [...selector.matchAll(RULE_CLASS)].map((match) => match[1])
  // 没有本插件前缀类的选择器（:root、宿主类、元素选择器）无法证明死规则，保留。
  if (classes.length === 0) return true
  if (classes.every((candidate) => RESERVED_CLASSES.has(candidate))) return true
  if (CUSTOM_PROPERTY.test(line)) return true
  if (classes.some((candidate) => evidence.has(candidate))) return true
  // 走到这里，选择器里全是本包不产生的插件类：整条规则永远匹配不到，可删
  // （同一选择器里的其它类救不活它，因为本包永远不会渲染这些插件类）。
  return false
}

/** 一行式 @media/@keyframes：整行保留或整行丢弃。 */
function keepInlineRule(line, evidence) {
  const classes = [...line.matchAll(RULE_CLASS)].map((match) => match[1])
  if (/^@keyframes/u.test(line.trim())) return true
  if (classes.length === 0) return true
  if (CUSTOM_PROPERTY.test(line)) return true
  return classes.some((candidate) => RESERVED_CLASSES.has(candidate) || evidence.has(candidate))
}

/** 裁剪一个已复制的样式分片的模板 payload（只删整行，字节原样保留）。 */
function trimPayload(payload, evidence, name) {
  const lines = payload.split('\n')
  const out = []
  let container = null
  let droppedRules = 0
  let droppedContainers = 0
  for (const line of lines) {
    const kind = cssLineKind(line)
    if (kind === 'at-open') {
      if (container) throw new Error(`${name}: nested multi-line @media block is not supported`)
      container = { header: line, body: [], kept: false }
      continue
    }
    if (container) {
      if (kind === 'at-close') {
        if (container.kept) out.push(container.header, ...container.body, line)
        else droppedContainers += 1
        container = null
        continue
      }
      if (kind === 'rule') {
        if (keepRule(line, evidence)) { container.kept = true; container.body.push(line) }
        else droppedRules += 1
        continue
      }
      container.body.push(line)
      continue
    }
    if (kind === 'rule') {
      if (keepRule(line, evidence)) out.push(line)
      else droppedRules += 1
      continue
    }
    if (kind === 'at-inline') {
      if (keepInlineRule(line, evidence)) out.push(line)
      else droppedRules += 1
      continue
    }
    // @keyframes / 注释 / 空行原样保留（顺序与上下文都保持）。
    out.push(line)
  }
  if (container) throw new Error(`${name}: multi-line @media block was not closed`)
  const trimmed = out.join('\n')
  const count = (text, char) => text.split(char).length - 1
  // 只删整行平衡规则，花括号数必须守恒（注释里没有花括号，源分片已核）。
  if (count(trimmed, '{') !== count(trimmed, '}')) throw new Error(`${name}: trimmed CSS is unbalanced`)
  if (trimmed.length === 0 || trimmed.length >= payload.length) throw new Error(`${name}: trim removed nothing`)
  return { payload: trimmed, droppedRules, droppedContainers }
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
