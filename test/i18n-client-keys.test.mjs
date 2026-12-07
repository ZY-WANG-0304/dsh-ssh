// Aggregate client half: every *literal* `t('key')` call must be backed by a dictionary
// entry — in zh and in en.
//
// `t()` falls back to `DICT.en` and then to the raw key, so a typo in a key name never
// throws: the UI silently renders an English string or a dotted key (that bug class is
// exactly what i18n-11 found, e.g. `t('z.authKey')` used while the key is defined
// nowhere). `test/i18n-parity.test.mjs` only proves zh/en *parity*; it cannot see a key
// that both sides forgot. The files package already gates this for its own bundle
// (`test/files-client.test.mjs`, "语言包完整"); this is the aggregate counterpart.
//
// The dictionary is split across the client parts (`10-i18n-zh.js` opens it,
// `11-i18n-en.js` closes it, later parts extend it with `Object.assign(DICT.zh|en, …)`),
// so the defined-key side is collected with the same scanner as the parity test. The
// used-key side is a literal scan over `lib/client/*.js`; dynamic families
// (`t(\`panel.section.${key}\`)`, `t(key)` variables, `'prefix.' + x`) cannot be checked
// statically and are covered by the dead-key audit instead.
//
// Keys that are deliberately allowed despite being undefined today are listed in
// `ALLOWED_UNDEFINED` with the owner who must fix them; delete an entry once the key
// exists (the test asserts leftovers stay exact, so a fixed key cannot linger here).
//
// Companion gate: the frozen base dictionary may not define the same key twice in one
// language. A duplicate silently wins by "last one defined" order — exactly how the
// `z.search` en/zh mismatch shipped (`Hosts` vs `hosts`); see i18n-10. Only the base
// dictionary (`10/11-i18n-*.js`) is scanned: later parts override base keys on purpose
// through `Object.assign(DICT.zh|en, …)`, which is a supported mechanism, not a bug.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectDictionaries } from './i18n-parity.test.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = join(here, '..', 'lib', 'client')
const PART = /^\d\d-[a-z0-9-]+\.js$/u
const DICTIONARY_PARTS = new Set(['10-i18n-zh.js', '11-i18n-en.js'])

/** Defined-but-unused / used-but-undefined exceptions, key -> why it is allowed. */
const ALLOWED_UNDEFINED = new Map([
  ['z.authKey', 'used by 35-ui-primitives.js:1191 (design-system owner must add the key)'],
  ['z.authPassword', 'used by 35-ui-primitives.js:1192 (design-system owner must add the key)']
])

/** `t('key')` / `t("key")` / `t(\`key\`)` with no interpolation; returns key -> `file:line`. */
function collectUsedKeys() {
  const used = new Map()
  const parts = readdirSync(clientDir)
    .filter((name) => PART.test(name) && !DICTIONARY_PARTS.has(name))
    .sort()
  for (const name of parts) {
    const lines = readFileSync(join(clientDir, name), 'utf8').split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      if (/^\s*\/\//u.test(line)) continue // 行注释里的示例不算用法
      for (const match of line.matchAll(/(?<![\w$.])t\(\s*(['"])([^'"\n]+?)\1\s*(?=[,)])/gu)) {
        if (!used.has(match[2])) used.set(match[2], `${name}:${index + 1}`)
      }
      for (const match of line.matchAll(/(?<![\w$.])t\(\s*`([^`$]+)`\s*(?=[,)])/gu)) {
        if (!used.has(match[1])) used.set(match[1], `${name}:${index + 1}`)
      }
    }
  }
  return used
}

test('aggregate client: every literal t() key is defined for zh and en', () => {
  const languages = collectDictionaries(clientDir)
  const used = collectUsedKeys()
  assert.ok(used.size > 300, `the scan must actually see the t() calls, found ${used.size}`)
  const undefinedKeys = [...used].filter(([key]) => !languages.zh.has(key) || !languages.en.has(key))
  const unexpected = undefinedKeys.filter(([key]) => !ALLOWED_UNDEFINED.has(key))
  assert.deepEqual(
    unexpected.map(([key, where]) => `${key} (${where})`),
    [],
    'literal t() keys with no dictionary entry (define the key in both languages, or fix the call)'
  )
  // The allow-list must not rot: a whitelisted key that now exists is a leftover entry.
  const stale = [...ALLOWED_UNDEFINED.keys()].filter((key) => languages.zh.has(key) && languages.en.has(key))
  assert.deepEqual(stale, [], 'ALLOWED_UNDEFINED entries whose key now exists must be removed')
  const stillMissing = [...ALLOWED_UNDEFINED.keys()].filter((key) => !languages.zh.has(key) || !languages.en.has(key))
  assert.deepEqual(stillMissing, [...ALLOWED_UNDEFINED.keys()], 'an allowed key was fixed — remove its entry')
})

test('aggregate client: literal t() keys with variables are not accidentally treated as literals', () => {
  // Guards the scanner: interpolated templates are dynamic families and must be skipped,
  // otherwise `t(\`z.phaseSub.${kind}\`)` would report the family name as a missing key.
  const used = collectUsedKeys()
  assert.equal(used.has('z.phaseSub.'), false)
  assert.equal(used.has('panel.section.'), false)
  assert.equal(used.has('quick.group.'), false)
})

/** `file:line` of every base-dictionary definition per language; a duplicate keeps all hits. */
function collectBaseDictionaryDefinitions() {
  const definitions = { zh: new Map(), en: new Map() }
  const names = { zh: '10-i18n-zh.js', en: '11-i18n-en.js' }
  for (const [language, name] of Object.entries(names)) {
    const lines = readFileSync(join(clientDir, name), 'utf8').split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      // Base keys sit at the same indent in both halves; nested values do not exist here.
      const match = /^ {8}'([^']+)':/u.exec(lines[index])
      if (!match) continue
      const places = definitions[language].get(match[1]) ?? []
      places.push(`${name}:${index + 1}`)
      definitions[language].set(match[1], places)
    }
  }
  return definitions
}

test('aggregate base dictionary: no key is defined twice in one language', () => {
  const definitions = collectBaseDictionaryDefinitions()
  assert.ok(definitions.zh.size > 300 && definitions.en.size > 300, 'the scan must see the base dictionaries')
  const duplicates = []
  for (const language of ['zh', 'en']) {
    for (const [key, places] of definitions[language]) {
      if (places.length > 1) duplicates.push(`${language} ${key} at ${places.join(', ')}`)
    }
  }
  assert.deepEqual(duplicates, [], 'a duplicate base-dictionary key silently wins by definition order')
})
