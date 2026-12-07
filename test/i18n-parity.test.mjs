// The zh and en dictionaries must have exactly the same keys.
//
// `t()` falls back to `DICT.en` when the active language is missing a key, so a
// key that exists only in `DICT.zh` silently shows English, and one that exists
// only in `DICT.en` is dead weight. The dictionaries live in 10-i18n-zh.js /
// 11-i18n-en.js, but those are *slices of one script* (DICT opens in the zh part
// and closes in the en part), and later parts extend them with
// `Object.assign(DICT.zh, {...})` pairs -- so a plain regex over two files is not
// enough.
//
// This test concatenates the parts exactly as scripts/build-client.mjs does, then
// scans the combined script with a small brace/string/comment-aware scanner: it
// finds the `const DICT = { ... }` declaration, locates its top-level `zh:` / `en:`
// object literals, and collects every `Object.assign(DICT.zh|en, { ... })` block,
// extracting top-level string keys (single/double quoted or bare identifiers).
// Findings are mapped back to the part file and line. Malformed blocks are
// reported with file, line and column instead of being skipped.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = join(here, '..', 'lib', 'client')
const PART = /^\d\d-[a-z0-9-]+\.js$/u
const DICT_DECL = /\b(?:const|let|var)\s+DICT\s*=\s*\{/u
const ASSIGN = /Object\s*\.\s*assign\s*\(\s*DICT\s*\.\s*(zh|en)\s*,/gu

function countNewlines(text) {
  let count = 0
  for (const ch of text) if (ch === '\n') count += 1
  return count
}

/**
 * Precomputes the offsets of every `\n` so line numbers and columns can be found
 * with a binary search. `collectDictionaries` calls `locate` once per dictionary
 * entry (~2.1k), so scanning the concatenated text from the start for each of them
 * used to cost O(entries × bytes) (~15s on the 1MB client). One index build is
 * O(bytes), and each lookup is O(log lines) — the scan is now dominated by the
 * actual dictionary parsing.
 */
function buildNewlineIndex(text) {
  const newlines = []
  let at = -1
  while ((at = text.indexOf('\n', at + 1)) !== -1) newlines.push(at)
  return newlines
}

/** 1-based line number of `index` (number of newlines before it, binary search). */
function lineAt(newlines, index) {
  let low = 0
  let high = newlines.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (newlines[mid] < index) low = mid + 1
    else high = mid
  }
  return low + 1
}

/** Offset of the last newline before `index`, or -1 when `index` is on line 1. */
function lastNewlineBefore(newlines, index) {
  let low = 0
  let high = newlines.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (newlines[mid] < index) low = mid + 1
    else high = mid
  }
  return low === 0 ? -1 : newlines[low - 1]
}

/**
 * Concatenates the parts like the build does and remembers which part each line
 * came from, so scanner positions can be reported as `<part>:<line>:<column>`.
 */
function readSource(dir) {
  const parts = readdirSync(dir)
    .filter((name) => PART.test(name))
    .sort()
    .map((name) => ({ file: name, text: readFileSync(join(dir, name), 'utf8') }))
  let text = ''
  let line = 1
  const segments = []
  for (const part of parts) {
    const startLine = line
    text += part.text
    line += countNewlines(part.text)
    if (!part.text.endsWith('\n')) {
      text += '\n'
      line += 1
    }
    segments.push({ file: part.file, startLine })
  }
  const newlines = buildNewlineIndex(text)
  function locate(index) {
    const line = lineAt(newlines, index)
    let low = 0
    let high = segments.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (segments[mid].startLine <= line) low = mid
      else high = mid - 1
    }
    const segment = segments[low]
    const column = index - lastNewlineBefore(newlines, index)
    return { file: segment.file, line: line - segment.startLine + 1, column }
  }
  function error(index, detail) {
    const at = locate(index)
    return new Error(`${at.file}:${at.line}:${at.column}: ${detail}`)
  }
  return { text, locate, error }
}

/** Skips whitespace and comments; returns the index of the next code character. */
function skipTrivia(text, index) {
  let i = index
  while (i < text.length) {
    const ch = text[i]
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i += 1; continue }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2)
      i = close === -1 ? text.length : close + 2
      continue
    }
    break
  }
  return i
}

/** Skips a nested `${ ... }` inside a template literal; returns the index after its `}`. */
function skipTemplateExpression(text, index) {
  let depth = 1
  let i = index
  while (i < text.length) {
    i = skipTrivia(text, i)
    if (i >= text.length) break
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') { i = skipString(text, i); continue }
    if (ch === '{') { depth += 1; i += 1; continue }
    if (ch === '}') { depth -= 1; i += 1; if (depth === 0) return i; continue }
    i += 1
  }
  throw new Error('unterminated template expression')
}

/** Skips a string/template literal; returns the index after its closing quote. */
function skipString(text, index) {
  const quote = text[index]
  let i = index + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') { i += 2; continue }
    if (quote === '`' && ch === '$' && text[i + 1] === '{') { i = skipTemplateExpression(text, i + 2); continue }
    if (ch === quote) return i + 1
    i += 1
  }
  throw new Error(`unterminated ${quote} literal`)
}

/** Returns the index just past the `}` that closes the `{` at `openIndex`. */
function scanBalancedObject(text, openIndex, source) {
  let depth = 0
  let i = openIndex
  while (i < text.length) {
    i = skipTrivia(text, i)
    if (i >= text.length) break
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') { i = skipString(text, i); continue }
    if (ch === '{') { depth += 1; i += 1; continue }
    if (ch === '}') {
      depth -= 1
      i += 1
      if (depth === 0) return i
      continue
    }
    i += 1
  }
  throw source.error(openIndex, 'unbalanced "{" in dictionary block')
}

/** Skips a property value; stops at a top-level `,` or the enclosing `}`. */
function skipValue(text, index) {
  let depth = 0
  let i = skipTrivia(text, index)
  while (i < text.length) {
    const ch = text[i]
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) { i = skipTrivia(text, i); continue }
    if (ch === "'" || ch === '"' || ch === '`') { i = skipString(text, i); continue }
    if (ch === '{' || ch === '[' || ch === '(') { depth += 1; i += 1; continue }
    if (ch === '}' || ch === ']' || ch === ')') {
      if (depth === 0) return i
      depth -= 1
      i += 1
      continue
    }
    if (ch === ',' && depth === 0) return i
    i += 1
    i = skipTrivia(text, i)
  }
  return i
}

function unquoteKey(raw) {
  return raw.replace(/\\(.)/gu, '$1')
}

/** Yields every top-level `{ key: value }` entry of the object literal at `openIndex`. */
function* entries(text, openIndex, source) {
  const close = scanBalancedObject(text, openIndex, source) - 1
  let i = openIndex + 1
  while (true) {
    i = skipTrivia(text, i)
    if (i >= close) return
    const ch = text[i]
    if (ch === ',') { i += 1; continue }
    if (text.startsWith('...', i)) { i = skipValue(text, i + 3); continue }
    let key
    let next
    if (ch === "'" || ch === '"') {
      const end = skipString(text, i)
      key = unquoteKey(text.slice(i + 1, end - 1))
      next = end
    } else if (/[A-Za-z_$]/u.test(ch)) {
      const match = /^[A-Za-z_$][\w$]*/u.exec(text.slice(i))
      key = match[0]
      next = i + match[0].length
    } else {
      throw source.error(i, `unexpected ${JSON.stringify(ch)} where a dictionary key was expected`)
    }
    next = skipTrivia(text, next)
    if (text[next] !== ':') throw source.error(next, `expected ":" after dictionary key ${JSON.stringify(key)}`)
    const valueStart = skipTrivia(text, next + 1)
    yield { key, at: source.locate(i), valueStart }
    i = skipValue(text, valueStart)
  }
}

/** Blanks comments to spaces (same length, newlines preserved) without touching strings. */
function maskComments(text) {
  const chars = text.split('')
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') { i = skipString(text, i); continue }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') { chars[i] = ' '; i += 1 }
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2)
      const stop = close === -1 ? text.length : close + 2
      for (let j = i; j < stop; j += 1) if (text[j] !== '\n') chars[j] = ' '
      i = stop
      continue
    }
    i += 1
  }
  return chars.join('')
}

function findProperty(text, openIndex, want, source) {
  for (const entry of entries(text, openIndex, source)) if (entry.key === want) return entry.valueStart
  return -1
}

/**
 * Collects `{ zh: Map<key, {file,line}>, en: ... }` from DICT plus every
 * `Object.assign(DICT.<lang>, {...})` block in the client parts.
 */
export function collectDictionaries(dir = clientDir) {
  const source = readSource(dir)
  const { text } = source
  const masked = maskComments(text)
  const languages = { zh: new Map(), en: new Map() }
  let declarations = 0
  const declaration = DICT_DECL.exec(masked)
  if (declaration) {
    declarations += 1
    const openIndex = declaration.index + declaration[0].length - 1
    for (const lang of ['zh', 'en']) {
      const valueStart = findProperty(text, openIndex, lang, source)
      if (valueStart === -1) throw source.error(declaration.index, `DICT has no top-level "${lang}:" object`)
      if (text[valueStart] !== '{') throw source.error(valueStart, `DICT.${lang} must be an object literal`)
      for (const entry of entries(text, valueStart, source)) languages[lang].set(entry.key, entry.at)
    }
  }
  for (const match of masked.matchAll(ASSIGN)) {
    const lang = match[1]
    const valueStart = skipTrivia(text, match.index + match[0].length)
    if (text[valueStart] !== '{') {
      throw source.error(
        valueStart,
        `Object.assign(DICT.${lang}, ...) must be called with an object literal so the keys can be audited`
      )
    }
    for (const entry of entries(text, valueStart, source)) languages[lang].set(entry.key, entry.at)
  }
  if (declarations === 0) throw new Error(`no "const DICT = {" declaration found in ${dir}`)
  return languages
}

/** Keys present on one side only, with the location of the declaration. */
export function dictionaryDiff(languages) {
  const missingEn = [...languages.zh.keys()].filter((key) => !languages.en.has(key)).sort()
  const missingZh = [...languages.en.keys()].filter((key) => !languages.zh.has(key)).sort()
  return { missingEn, missingZh }
}

function locate(languages, lang, keys) {
  return keys.map((key) => {
    const where = languages[lang].get(key)
    return `${key} (${where.file}:${where.line})`
  })
}

async function fixture(files) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-i18n-'))
  for (const [name, source] of Object.entries(files)) await writeFile(join(dir, name), source, 'utf8')
  return dir
}

test('zh and en dictionaries have exactly the same keys', () => {
  const languages = collectDictionaries()
  assert.ok(languages.zh.size > 400, `only ${languages.zh.size} zh keys found — did the dictionary move?`)
  assert.equal(languages.en.size, languages.zh.size)
  const { missingEn, missingZh } = dictionaryDiff(languages)
  assert.deepEqual(
    { missingEn, missingZh },
    { missingEn: [], missingZh: [] },
    `translation keys present on one side only:\n  only zh: ${locate(languages, 'zh', missingEn).join(', ') || '-'}\n  only en: ${locate(languages, 'en', missingZh).join(', ') || '-'}`
  )
})

test('Object.assign(DICT...) blocks in later parts are collected too', async () => {
  const dir = await fixture({
    '10-i18n-zh.js': `const DICT = {
  zh: {
    'base.key': '基础',
    'quoted.key': '引号',
    'trailing.key': '逗号',
  },
  en: {
    'base.key': 'Base',
    'quoted.key': 'Quoted',
    'trailing.key': 'Trailing'
  }
}
`,
    '13-i18n-extra.js': `Object.assign(DICT.zh, {
  'extra.key': '附加',
  'trailing.key2': '保留逗号',
})
Object.assign(DICT.en, {
  'extra.key': 'Extra',
  'trailing.key2': 'Keep comma'
})
`
  })
  const languages = collectDictionaries(dir)
  assert.deepEqual([...languages.zh.keys()].sort(), ['base.key', 'extra.key', 'quoted.key', 'trailing.key', 'trailing.key2'])
  assert.deepEqual(dictionaryDiff(languages), { missingEn: [], missingZh: [] })
})

test('a dictionary split across two parts (zh part owns the opening brace) still parses', async () => {
  const dir = await fixture({
    '10-i18n-zh.js': `const DICT = {
  zh: {
    'a.key': '甲'
  },
`,
    '11-i18n-en.js': `  en: {
    'a.key': 'A'
  }
}
`
  })
  const languages = collectDictionaries(dir)
  assert.deepEqual([...languages.zh.keys()], ['a.key'])
  assert.deepEqual([...languages.en.keys()], ['a.key'])
})

test('comments, template values, nested objects and URLs do not confuse the scanner', async () => {
  const dir = await fixture({
    '10-i18n-zh.js': `// const DICT = { fake: true } in a comment must be ignored
const DICT = {
  zh: {
    /* a block comment with { braces: [ and quotes " */
    'url.key': 'https://example.test/#x', // trailing comment
    'template.key': \`hello \${ {a: '}'} }\`,
    'nested.key': { deep: { also: 1 } },
    'barekey': 'Bare',
  },
  en: {
    'url.key': 'https://example.test/#x',
    'template.key': \`hello \${ {a: '}'} }\`,
    'nested.key': { deep: { also: 1 } },
    'barekey': 'Bare'
  }
}
`
  })
  const languages = collectDictionaries(dir)
  assert.deepEqual([...languages.zh.keys()].sort(), ['barekey', 'nested.key', 'template.key', 'url.key'])
  assert.deepEqual(dictionaryDiff(languages), { missingEn: [], missingZh: [] })
})

test('a key only on one side is reported with its source location', async () => {
  const dir = await fixture({
    '10-i18n-zh.js': `const DICT = {
  zh: {
    'ok.key': '好',
    'zh.only': '只有中文'
  },
  en: {
    'ok.key': 'OK',
    'en.only': 'English only'
  }
}
`
  })
  const languages = collectDictionaries(dir)
  const { missingEn, missingZh } = dictionaryDiff(languages)
  assert.deepEqual(missingEn, ['zh.only'])
  assert.deepEqual(missingZh, ['en.only'])
  assert.match(locate(languages, 'zh', missingEn)[0], /^zh\.only \(10-i18n-zh\.js:\d+\)$/u)
})

test('a malformed Object.assign block is reported with file, line and column', async () => {
  const dir = await fixture({
    '10-i18n-zh.js': `const DICT = {
  zh: { 'a': 'A' },
  en: { 'a': 'A' }
}
`,
    '13-i18n-bad.js': `Object.assign(DICT.zh, {
  'broken.key' 'missing colon'
})
`
  })
  assert.throws(
    () => collectDictionaries(dir),
    (error) => /13-i18n-bad\.js:\d+:\d+: expected ":" after dictionary key "broken\.key"/u.test(error.message)
  )
})