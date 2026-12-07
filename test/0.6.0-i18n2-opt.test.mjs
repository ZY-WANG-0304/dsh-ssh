// 0.6.0 W2 (i18n-09 / i18n-12) — the split packages keep their own copy of the
// aggregate dictionary. Copies drift, so this gate compares the *effective*
// value of every key a package defines (the last `Object.assign(DICT…)` wins,
// exactly like `t()` resolves it) with the aggregate's value, in both
// languages. It also keeps each package's locale card user-facing.
//
// The aggregate's frozen 10/11-i18n-* are the reference: they cannot be edited,
// so a drifting copy is fixed in the package, never the other way around.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

/** The two frozen parts that open DICT; every later part only extends it. */
const AGGREGATE_BASE = new Set(['10-i18n-zh.js', '11-i18n-en.js'])

function sourceParts(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.js') && !name.includes('styles'))
    .sort()
}

/**
 * Effective `{ zh: Map, en: Map }` for one client part directory.
 *
 * `baseParts` names the parts whose `zh: {` / `en: {` block is the dictionary
 * literal itself; a nested `zh: {` in any other part is a local label table,
 * not DICT. `dictNames` covers the package copies that renamed the variable
 * (terminal uses `TERMINAL_DICT`).
 */
function collectDictionary(dir, { baseParts = new Set(), dictNames = ['DICT'] } = {}) {
  const dict = { zh: new Map(), en: new Map() }
  const assignStart = new RegExp(`^Object\\.assign\\((?:${dictNames.join('|')})\\.(zh|en), \\{$`, 'u')
  for (const name of sourceParts(dir)) {
    const lines = readFileSync(join(dir, name), 'utf8').split('\n')
    let lang = ''
    let lineNo = 0
    for (const line of lines) {
      lineNo += 1
      const code = line.trim()
      if (code.startsWith('//')) continue
      if (baseParts.has(name) && (code === 'zh: {' || code === 'en: {')) {
        lang = code.slice(0, 2)
        continue
      }
      const assign = assignStart.exec(code)
      if (assign) {
        lang = assign[1]
        continue
      }
      if (!lang) continue
      if (code === '}' || code === '},' || code === '})') {
        lang = ''
        continue
      }
      const entry = /^\s*'([^']+)':\s*'((?:[^'\\]|\\.)*)'(?:,)?$/u.exec(line)
      if (entry) dict[lang].set(entry[1], entry[2])
    }
  }
  return dict
}

const aggregate = collectDictionary(join(ROOT, 'lib', 'client'), {
  baseParts: AGGREGATE_BASE,
  dictNames: ['DICT']
})

function packageDictionary(pkg, dictName) {
  const dir = join(ROOT, 'packages', pkg, 'client')
  const base = sourceParts(dir).find((name) => /^10-.*locale/u.test(name))
  assert.ok(base, `${pkg} has a locale part`)
  return collectDictionary(dir, { baseParts: new Set([base]), dictNames: [dictName] })
}

const packages = [
  { name: 'files', dictName: 'DICT' },
  { name: 'terminal', dictName: 'TERMINAL_DICT' }
]

test('聚合字典能被扫到，且中英 key 成对（作为对照组）', () => {
  assert.ok(aggregate.zh.size > 800, `aggregate zh keys: ${aggregate.zh.size}`)
  assert.equal(aggregate.zh.size, aggregate.en.size, 'aggregate zh/en key counts')
  const zhOnly = [...aggregate.zh.keys()].filter((key) => !aggregate.en.has(key))
  assert.deepEqual(zhOnly, [])
  // The copies under test are non-trivial; a parser regression would make the
  // value comparison below vacuous.
  for (const { name, dictName } of packages) {
    const dict = packageDictionary(name, dictName)
    assert.ok(dict.zh.size > 10, `${name} zh keys: ${dict.zh.size}`)
    assert.equal(dict.zh.size, dict.en.size, `${name} zh/en key counts`)
  }
})

for (const { name, dictName } of packages) {
  test(`${name} 包字典的每个 key 在中英文上都与聚合字典逐字一致`, () => {
    const dict = packageDictionary(name, dictName)
    for (const lang of ['zh', 'en']) {
      const missing = [...dict[lang].keys()].filter((key) => !aggregate[lang].has(key)).sort()
      assert.deepEqual(missing, [], `${name} ${lang} keys absent from the aggregate dictionary`)
      const drifted = [...dict[lang]]
        .filter(([key, value]) => aggregate[lang].get(key) !== value)
        .map(([key, value]) => `${key}\n  package: ${JSON.stringify(value)}\n  aggregate: ${JSON.stringify(aggregate[lang].get(key))}`)
        .sort()
      assert.deepEqual(drifted, [], `${name} ${lang} values drift from the aggregate dictionary`)
    }
    const zhOnly = [...dict.zh.keys()].filter((key) => !dict.en.has(key)).sort()
    const enOnly = [...dict.en.keys()].filter((key) => !dict.zh.has(key)).sort()
    assert.deepEqual(zhOnly, [], `${name} keys only in zh`)
    assert.deepEqual(enOnly, [], `${name} keys only in en`)
  })
}

// ── locale cards: user-facing copy, not architecture notes ────────────────
//
// i18n-12: both cards used to describe the package boundary (routes, split,
// "do not enable together with the aggregate"). Plugin Manager shows this text
// in the package list, so it must answer "what does this give me?" — the
// architecture stays in each package's README (packages/*/README.md line 75
// says exactly that).
const CARDS = [
  {
    pkg: 'files',
    title: { zh: '远程文件', en: 'Remote files' },
    keyword: { zh: '文件', en: 'file' },
    maxLength: { zh: 80, en: 220 }
  },
  {
    pkg: 'terminal',
    title: { zh: '远程终端', en: 'Remote terminal' },
    keyword: { zh: '终端', en: 'terminal' },
    maxLength: { zh: 80, en: 220 }
  }
]

const ARCHITECTURE_WORDS = {
  zh: ['路由', '拆包', '拆分', '聚合', '占位', '分片', '架构', '依赖', '激活', '同时启用', '服务端'],
  en: ['route', 'split', 'aggregate', 'placeholder', 'manifest', 'monolith', 'capabilit', 'enable both', 'do not enable']
}

function localeCard(pkg, lang) {
  const file = join(ROOT, 'packages', pkg, 'locale', `${lang}.json`)
  assert.ok(existsSync(file), `missing ${file}`)
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  assert.ok(parsed.meta && typeof parsed.meta === 'object', `${pkg} ${lang} meta`)
  return parsed.meta
}

for (const card of CARDS) {
  test(`${card.pkg} 的语言卡描述是给用户看的一句话，不是拆包架构说明`, () => {
    const zh = localeCard(card.pkg, 'zh')
    const en = localeCard(card.pkg, 'en')
    // Titles stay the shipped product names (i18n-12 only rewrote descriptions).
    assert.equal(zh.title, card.title.zh)
    assert.equal(en.title, card.title.en)
    for (const [lang, meta] of [['zh', zh], ['en', en]]) {
      const description = meta.description
      assert.equal(typeof description, 'string', `${card.pkg} ${lang} description is a string`)
      assert.ok(description.trim().length >= 8, `${card.pkg} ${lang} description says something`)
      assert.ok(description.length <= card.maxLength[lang], `${card.pkg} ${lang} description is short`)
      assert.match(description.toLowerCase(), new RegExp(card.keyword[lang], 'u'), `${card.pkg} ${lang} description names what the package does`)
      const hits = ARCHITECTURE_WORDS[lang].filter((word) => description.toLowerCase().includes(word))
      assert.deepEqual(hits, [], `${card.pkg} ${lang} description uses architecture words (${hits.join(', ')}); keep that in README.md`)
      assert.equal(meta.detail, 'docs/DETAIL.md')
      assert.ok(existsSync(join(ROOT, 'packages', card.pkg, 'docs', 'DETAIL.md')), `${card.pkg} DETAIL.md exists`)
    }
    // Plain-language copy: the zh card is Chinese prose, not Chinese with an
    // English noun dropped in the middle (e.g. the old 「在 … 的 shell 里操作」).
    assert.doesNotMatch(zh.description, /[A-Za-z]/u, 'zh description must not contain Latin letters')
    assert.match(zh.description, /[。！？]$/u, 'zh description ends like a sentence')
    assert.match(en.description, /[.!?]$/u, 'en description ends like a sentence')
    assert.notEqual(zh.description, en.description)
    assert.notEqual(zh.description, zh.title)
  })
}
