// Class-name gates for the stylesheet/markup split that has no compiler.
//
// Forward direction (classic `npm run styles`): every `rem-`/`sshR-` class the
// client builds in a `className` literal must have a rule in the stylesheet. The
// CSS lives in injected sheets (`NN-styles*.js` parts) and the markup is spread
// across parts, so a rename on one side only leaves the element with no box and
// no tool complains.
//
// Reverse direction (F-08): every class the stylesheet styles must still be
// produced by some client part. The forward direction cannot see this: a rule
// removed from a stale selector only shows up as dead CSS bytes, and a renamed
// component silently leaves its old rules behind. A dead selector is not a
// runtime bug today, but it is exactly how the deleted row menu / pill / search
// box left `rem-pill`, `rem-search`, `rem-badge-warning`, `sshR-err` and
// `sshR-panel-project-empty` in the sheet. The reverse check accepts three kinds
// of evidence, and nothing else:
//   1. an exact literal mention of the class in a non-stylesheet part (word
//      boundaries, so `rem-pill` is not satisfied by `rem-pill-extra`);
//   2. a dynamic family whose finite suffix set is enumerated and whose
//      template (`rem-badge-${...}`) still exists in the code;
//   3. a reserved surface name that the host/template CSS contract owns
//      (`sshR-root`, `sshR-panel`, `sshR-page` -- applied by the surface root and
//      pinned by tests, never built by a client part).
// A class with none of those is a *new* dead selector and fails the gate.
//
// Two review decisions keep the gate green without hiding debt:
//   * KNOWN_DEAD_CLASSES is an explicit ratchet of dead selectors already
//     reviewed and scheduled for removal (F-06). Any entry that stops being dead
//     fails the gate too, so the list cannot go stale.
//   * The split packages' style shards that are declared verbatim copies of an
//     aggregate sheet (see VERBATIM_STYLE_PARTS) are excluded from their package's
//     reverse check: the aggregate owns those selectors, the copy carries every
//     class by definition, and whether the copy is worth its bytes is F-01's
//     decision. Package-owned shards are checked strictly.
//
// The stylesheet is assembled from every `NN-styles*.js` part (30-styles.js plus
// the 31/32/... supplement parts design work adds), so a rule added in a
// supplement counts. Two kinds of part are not part of the plugin's own class
// contract and are skipped: `31-styles-vendor.js` (vendored xterm.css) and
// `05-vendor-xterm.js` (vendored xterm.js UMD body).
//
// Names ending in `-` are template prefixes (`rem-badge-${tone}`), which the
// splitter reduces to a stub; they are skipped on purpose (the reverse gate's
// dynamic-family list is what covers the concrete suffixes instead).
//
// Comments are masked before both directions read class names: a selector
// quoted in a comment is not a rule, and a class named in a comment is not a
// render site. The stylesheet's own comments are plain `/* ... */`; the client
// parts' comments are `/* ... */` blocks and full-line `//` comments (a naive
// `//` strip would blank real code after a `'//'` string literal).
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_CLIENT_DIR = join(repoRoot, 'lib', 'client')

const CLASS = /^(?:rem|sshR)-[a-zA-Z0-9-]+$/u
const PART = /^\d\d-[a-z0-9-]+\.js$/u
const STYLE_PART = /^\d\d-styles(?:-[a-z0-9-]+)?\.js$/u
const CLASS_TOKEN = /\.((?:rem|sshR|dsh-ssh)-[a-zA-Z0-9-]+)/gu
const CLASS_LITERAL = /className:\s*(?:`([^`]*)`|'([^']*)'|"([^"]*)")/gu
export const VENDOR_JS_PART = '05-vendor-xterm.js'
export const VENDOR_CSS_PART = '31-styles-vendor.js'

/** CSS seams only the host/template contract produces; see the header. */
export const RESERVED_CLASSES = new Set(['sshR-root', 'sshR-page', 'sshR-panel'])

/**
 * Dynamic class families: `prefix` + the finite suffix set the code can build.
 * `evidence` must still appear in the code, so deleting the template behind a
 * family turns its orphaned rules into dead selectors again.
 */
export const DYNAMIC_CLASS_FAMILIES = [
  {
    prefix: 'rem-badge-',
    suffixes: ['neutral', 'success', 'danger', 'progress', 'ssh', 'wsl', 'docker'],
    evidence: /rem-badge-\$\{/u,
    note: 'status tone (62-remote-browser.js) and target kind (69/70-dialog*) enums'
  }
]

/**
 * Reviewed dead selectors, per client directory. Every entry carries the reason
 * it is still in the sheet; the gate fails when an entry is no longer dead, so
 * cleaning one up means deleting its entry here in the same change.
 */
export const KNOWN_DEAD_CLASSES = {
  'lib/client': {
    'rem-badge-warning': 'no status tone builds `warning` (tones: neutral/success/danger/progress); F-06 removes the rule',
    'rem-pill': 'orphan selector of the deleted row pill; F-06 removes the rule',
    'rem-search': 'orphan selector of the deleted inline search box; F-06 removes the rule',
    'sshR-err': 'orphan selector; error surfaces use sshR-panel-error / sshR-sub error text instead (F-06)',
    'sshR-panel-project-empty': 'orphan selector of the removed project empty state; F-06 removes the rule'
  },
  'packages/files/client': {}
}

/**
 * Package stylesheet shards that are declared verbatim copies of an aggregate
 * sheet, with the source they copy. The aggregate owns those selectors; the
 * package copy's dead weight is F-01's decision, so the package reverse check
 * does not re-review every copied class. Package-owned shards stay strict.
 */
export const VERBATIM_STYLE_PARTS = {
  'packages/files/client': {
    '31-styles-atoms.js': 'verbatim copy of lib/client/31-styles-base.js L14-242 (header: "verbatim copy below"); owned by the aggregate',
    '32-styles-system.js': 'verbatim copy of lib/client/30-styles.js `CSS` L18-553 (header: "verbatim copy below"); owned by the aggregate'
  }
}

/** POSIX path of `dir` relative to `repoRoot`, used as a ledger key. */
function dirKey(dir) {
  return relative(repoRoot, dir).split(sep).join('/')
}

/** All ordered client parts (`NN-*.js`) in `dir`, which the build would concatenate. */
export function partNames(dir = DEFAULT_CLIENT_DIR) {
  return readdirSync(dir)
    .filter((name) => PART.test(name))
    .sort()
}

/** Every part that contributes CSS rules: 30-styles.js plus the NN-styles-*.js supplements. */
export function stylePartNames(dir = DEFAULT_CLIENT_DIR) {
  return partNames(dir).filter((name) => STYLE_PART.test(name))
}

/** The parts that carry runtime markup (everything except styles and the vendored UMD body). */
export function functionalPartNames(dir = DEFAULT_CLIENT_DIR) {
  const styles = new Set(stylePartNames(dir))
  return partNames(dir).filter((name) => !styles.has(name) && name !== VENDOR_JS_PART)
}

/** Blank comments without changing line numbers: `/* ... *\/` blocks and full-line `//`. */
function maskComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => ' '.repeat(line.length))
}

/** Split-package client part directories (`packages/<name>/client`) that exist. */
export function packageClientDirs(root = repoRoot) {
  let entries
  try {
    entries = readdirSync(join(root, 'packages'), { withFileTypes: true })
  } catch {
    return []
  }
  const dirs = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = join(root, 'packages', entry.name, 'client')
    try {
      if (statSync(dir).isDirectory()) dirs.push(dir)
    } catch {
      // no client half in this package
    }
  }
  return dirs.sort()
}

/** Every client part directory the class contract applies to: lib/client + split packages. */
export function classDirs(root = repoRoot) {
  return [join(root, 'lib', 'client'), ...packageClientDirs(root)]
}

/** Selectors contributed by the stylesheet parts of `dir`, with the comment mask applied. */
function styledClasses(dir) {
  const styleFiles = stylePartNames(dir)
  if (styleFiles.length === 0) {
    throw new Error(`no "NN-styles*.js" part found in ${dir} -- did the stylesheet move?`)
  }
  const styled = new Map()
  for (const file of styleFiles) {
    // The vendored sheet does not follow the plugin's `rem-`/`sshR-` naming and
    // is injected from node_modules, so it is not part of this contract.
    if (file === VENDOR_CSS_PART) continue
    const source = maskComments(readFileSync(join(dir, file), 'utf8'))
    for (const match of source.matchAll(CLASS_TOKEN)) {
      if (!styled.has(match[1])) styled.set(match[1], new Set())
      styled.get(match[1]).add(file)
    }
  }
  return styled
}

/**
 * Forward direction: classes built by `className:` literals that no stylesheet
 * part styles.
 * @returns {{ used: Map<string, Set<string>>, styled: Set<string>, missing: string[] }}
 */
export function auditClasses(dir = DEFAULT_CLIENT_DIR) {
  const styled = new Set(styledClasses(dir).keys())
  const used = new Map()
  for (const file of functionalPartNames(dir)) {
    const source = readFileSync(join(dir, file), 'utf8')
    for (const match of source.matchAll(CLASS_LITERAL)) {
      const raw = match[1] ?? match[2] ?? match[3] ?? ''
      for (const token of raw.split(/[\s${}?:]+/u)) {
        const name = token.trim()
        if (!CLASS.test(name) || name.endsWith('-')) continue
        if (!used.has(name)) used.set(name, new Set())
        used.get(name).add(file)
      }
    }
  }
  const missing = [...used.keys()].filter((name) => !styled.has(name)).sort()
  return { used, styled, missing }
}

/**
 * Reverse direction: classes the stylesheet styles that no client part can
 * produce (see the header for the three accepted kinds of evidence).
 *
 * @returns {{
 *   dirKey: string, styled: number, referenced: number, excluded: string[],
 *   dead: string[], knownDebt: string[], staleDebt: string[],
 *   reserved: string[], dynamic: string[]
 * }}
 */
export function auditReverseClasses(dir = DEFAULT_CLIENT_DIR, options = {}) {
  const {
    reserved = RESERVED_CLASSES,
    dynamicFamilies = DYNAMIC_CLASS_FAMILIES,
    verbatimParts = {},
    knownDead = {}
  } = options
  const corpus = functionalPartNames(dir)
    .map((file) => maskComments(readFileSync(join(dir, file), 'utf8')))
    .join('\n')
  const referenced = []
  const dead = []
  const excluded = []
  for (const [name, parts] of styledClasses(dir)) {
    if (Object.hasOwn(verbatimParts, [...parts][0]) || [...parts].every((part) => Object.hasOwn(verbatimParts, part))) {
      excluded.push(name)
      continue
    }
    const exact = new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?![\\w-])`, 'u').test(corpus)
    if (exact) {
      referenced.push(name)
      continue
    }
    const family = dynamicFamilies.find(
      (entry) => name.startsWith(entry.prefix) && entry.suffixes.includes(name.slice(entry.prefix.length)) && entry.evidence.test(corpus)
    )
    if (family) {
      referenced.push(name)
      continue
    }
    if (reserved.has(name)) {
      referenced.push(name)
      continue
    }
    dead.push(name)
  }
  const known = new Set(Object.keys(knownDead))
  const deadSet = new Set(dead)
  return {
    dirKey: dirKey(dir),
    styled: styledClasses(dir).size,
    referenced: referenced.length,
    excluded: excluded.sort(),
    dead: dead.filter((name) => !known.has(name)).sort(),
    knownDebt: dead.filter((name) => known.has(name)).sort(),
    staleDebt: [...known].filter((name) => !deadSet.has(name)).sort(),
    reserved: [...reserved].sort(),
    dynamic: [...new Set(dynamicFamilies.map((entry) => `${entry.prefix}{${entry.suffixes.join('|')}}`))].sort()
  }
}

/** Per-directory reverse audit with the ledgers that belong to that directory. */
export function reverseClassesFor(dir = DEFAULT_CLIENT_DIR) {
  const key = dirKey(dir)
  return auditReverseClasses(dir, {
    verbatimParts: VERBATIM_STYLE_PARTS[key] ?? {},
    knownDead: KNOWN_DEAD_CLASSES[key] ?? {}
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = []
  let totalUsed = 0
  let totalStyled = 0
  for (const dir of classDirs()) {
    const { used, styled, missing } = auditClasses(dir)
    totalUsed += used.size
    totalStyled += styled.size
    const label = dirKey(dir)
    for (const name of missing) console.log(`unstyled class: ${name} (${label})`)
    if (missing.length) problems.push(`${label}: ${missing.length} class(es) without a rule`)
    const reverse = auditReverseClasses(dir, {
      verbatimParts: VERBATIM_STYLE_PARTS[label] ?? {},
      knownDead: KNOWN_DEAD_CLASSES[label] ?? {}
    })
    for (const name of reverse.dead) console.log(`dead selector: ${name} (${label}) -- no client part can produce it`)
    for (const name of reverse.staleDebt) {
      console.log(`stale known-dead entry: ${name} (${label}) -- it is referenced again or the rule is gone; update KNOWN_DEAD_CLASSES`)
    }
    if (reverse.dead.length) problems.push(`${label}: ${reverse.dead.length} new dead selector(s)`)
    if (reverse.staleDebt.length) problems.push(`${label}: ${reverse.staleDebt.length} stale known-dead entr(ies)`)
    const styles = stylePartNames(dir)
    const usedInReverse = reverse.referenced + reverse.knownDebt.length + reverse.excluded.length
    const verbatimNote = reverse.excluded.length
      ? `, ${reverse.excluded.length} in verbatim aggregate copy/part(s) (${Object.keys(VERBATIM_STYLE_PARTS[label] ?? {}).join(', ')})`
      : ''
    console.log(
      `classes: ${label}: ${used.size} used, ${styled.size} styled across ${styles.length} stylesheet part(s), ` +
        `${missing.length} without a rule; reverse ${reverse.referenced} referenced + ${reverse.excluded.length} verbatim-excluded + ` +
        `${reverse.knownDebt.length} known-dead (F-06) = ${usedInReverse}/${reverse.styled} styled, ${reverse.dead.length} new dead${verbatimNote}`
    )
  }
  console.log(`classes: ${totalUsed} class reference(s) checked across ${classDirs().length} client part set(s)`)
  if (problems.length) {
    for (const problem of problems) console.error(`classes: ${problem}`)
    process.exit(1)
  }
}
