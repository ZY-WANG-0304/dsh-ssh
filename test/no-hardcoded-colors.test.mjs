// 0.5.0 visual base: the plugin stylesheet must not hardcode colours.
//
// The client follows the host theme through --dsw-alias-* / --dsw-* tokens. A
// literal `oklch(...)` palette or a `#rrggbb` value cannot follow dark mode, so
// both are rejected in `lib/client/30-styles.js` and every supplemental
// `NN-styles-*.js` part. `rgb()`/`rgba()` with channels and `var(--token)` are
// fine; a `var(--token, #fallback)` fallback is *not* (the fallback is still a
// frozen colour).
//
// Whitelist: only the terminal's ANSI default palette and shadow declarations may
// carry literals -- the terminal has to keep its standard 16 colours even when no
// theme token exists, and shadows are black-tinted by design. The vendored
// xterm.css (31-styles-vendor.js) is exempt as a whole: it belongs to xterm.js and
// only styles the `.xterm*` widget tree.
//
// The split packages own their own stylesheets (0.6.0, AGENTS.md §12), so the same
// rule covers `packages/<name>/client/NN-styles*.js`: a hardcoded colour in the
// terminal or files package cannot follow the host theme either, and nothing else
// scans those shards.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { classDirs, stylePartNames, VENDOR_CSS_PART } from '../scripts/classes.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const clientDir = join(repoRoot, 'lib', 'client')

// 3-, 6- and 8-digit hex colours are the shorthands this stylesheet would use.
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/gu
const OKLCH = /\boklch\s*\(/giu

// The only literal colours tolerated in the plugin sheet: the terminal's ANSI
// default palette and shadow declarations (which are black-tinted by design).
// Everything else must come from a --dsw-* token.
const ALLOWLIST = [
  { match: /--[a-z0-9-]*ansi[a-z0-9-]*\s*:/iu, reason: 'terminal ANSI default palette' },
  { match: /(?:box|text)-shadow\s*:/u, reason: 'shadows are exempt' }
]

/** Blank out `/* ... *\/` comments while keeping line numbers stable. */
function maskBlockComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, ' '))
}

function scanFile(file, text) {
  const violations = []
  const lines = maskBlockComments(text).split('\n')
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    // Line comments are prose (and the docs in a part may mention a colour).
    if (trimmed.startsWith('//')) continue
    if (ALLOWLIST.some((rule) => rule.match.test(line))) continue
    for (const pattern of [HEX, OKLCH]) {
      for (const match of line.matchAll(pattern)) {
        violations.push({
          file,
          line: index + 1,
          text: match[0],
          snippet: trimmed.length > 120 ? `${trimmed.slice(0, 120)}...` : trimmed
        })
      }
    }
  }
  return violations
}

/** Scan every plugin stylesheet part in `dir` (the vendored xterm.css part is exempt). */
export function scanStyles(dir = clientDir) {
  const files = stylePartNames(dir).filter((name) => name !== VENDOR_CSS_PART)
  const violations = []
  for (const file of files) violations.push(...scanFile(file, readFileSync(join(dir, file), 'utf8')))
  return { files, violations }
}

/**
 * Scan the root client and every split package's client half. File names in the
 * result are repo-relative (`lib/client/30-styles.js`,
 * `packages/terminal/client/30-styles.js`) so two packages with the same part
 * name cannot be confused.
 */
export function scanAllStyles(root = repoRoot) {
  const dirs = classDirs(root)
  const files = []
  const violations = []
  for (const dir of dirs) {
    const label = relative(root, dir).split(sep).join('/')
    const scanned = scanStyles(dir)
    files.push(...scanned.files.map((name) => `${label}/${name}`))
    violations.push(...scanned.violations.map((item) => ({ ...item, file: `${label}/${item.file}` })))
  }
  return { dirs: dirs.length, files, violations }
}

function format(violations) {
  const shown = violations.slice(0, 40).map((item) => `  ${item.file}:${item.line}  ${item.text}  in: ${item.snippet}`)
  if (violations.length > shown.length) shown.push(`  ... and ${violations.length - shown.length} more`)
  return `${violations.length} hardcoded colour(s) (use a --dsw-* token, rgba(), or add a whitelist entry):\n${shown.join('\n')}`
}

async function fixture(style, parts = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-colours-'))
  await writeFile(join(dir, '30-styles.js'), style, 'utf8')
  for (const [name, source] of Object.entries(parts)) await writeFile(join(dir, name), source, 'utf8')
  return dir
}

test('the plugin stylesheet has no hardcoded colours', () => {
  const { files, violations } = scanStyles()
  assert.ok(files.length > 0, 'no stylesheet parts found — did the stylesheet move?')
  assert.deepEqual(violations, [], format(violations))
})

test('the split-package stylesheets have no hardcoded colours either', () => {
  const { dirs, files, violations } = scanAllStyles()
  assert.ok(dirs >= 3, `only ${dirs} client part directory(ies) discovered — did packages/ move?`)
  assert.ok(
    files.includes('packages/terminal/client/30-styles.js'),
    `terminal stylesheet not scanned: ${JSON.stringify(files.slice(0, 8))}…`
  )
  assert.ok(files.includes('packages/files/client/35-styles-files.js'), 'files stylesheet not scanned')
  assert.deepEqual(violations, [], format(violations))
})

test('hex and oklch literals are reported with file, line and snippet', async () => {
  const dir = await fixture(
    '.rem-a{color:#fff}\n.rem-b{background:oklch(62.7% .194 149.214)}\n.rem-c{color:#0a0a0a1a}'
  )
  const { violations } = scanStyles(dir)
  assert.deepEqual(
    violations.map(({ file, line, text }) => ({ file, line, text })),
    [
      { file: '30-styles.js', line: 1, text: '#fff' },
      { file: '30-styles.js', line: 2, text: 'oklch(' },
      { file: '30-styles.js', line: 3, text: '#0a0a0a1a' }
    ]
  )
})

test('tokens, channel colours and line comments pass', async () => {
  const dir = await fixture(
    '.rem-a{color:var(--dsw-alias-label-primary);background:rgba(0,0,0,.08)}\n// #fff is a doc comment\n/* oklch(1 0 0) is a doc comment */'
  )
  const { violations } = scanStyles(dir)
  assert.deepEqual(violations, [])
})

test('a var() fallback still counts as a hardcoded colour', async () => {
  const dir = await fixture('.rem-a{background:var(--dsw-alias-bg-base,#fff)}')
  const { violations } = scanStyles(dir)
  assert.deepEqual(violations.map(({ text }) => text), ['#fff'])
})

test('terminal ANSI defaults and shadows may keep literals in any style part', async () => {
  const dir = await fixture('.rem-a{color:var(--dsw-alias-label-primary)}', {
    '34-styles-terminal.js': '.sshR-term{--term-ansi-black:#000000;--term-ansi-white:#ffffff}\n.sshR-card{box-shadow:0 24px 80px #000000}'
  })
  const { violations } = scanStyles(dir)
  assert.deepEqual(violations, [])
})

test('supplemental stylesheet parts are scanned too, but the vendored xterm.css is exempt', async () => {
  const dir = await fixture('.rem-a{color:var(--dsw-alias-label-primary)}', {
    '34-styles-terminal.js': '.sshR-term{color:#c0ffee}',
    '31-styles-vendor.js': '.xterm{color:#d6deeb;background:#0f1115}'
  })
  const { files, violations } = scanStyles(dir)
  assert.deepEqual(files, ['30-styles.js', '34-styles-terminal.js'])
  assert.deepEqual(violations.map(({ file, line, text }) => ({ file, line, text })), [
    { file: '34-styles-terminal.js', line: 1, text: '#c0ffee' }
  ])
})