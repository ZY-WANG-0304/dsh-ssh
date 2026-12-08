// `npm run build:client`: regenerate lib/client.js from lib/client/*.js.
//
// lib/client.js is a classic browser script (no bundler, no ES modules): DSH
// serves it and it registers itself through window.__ModuleLoader__.load(...).
// The hand-written source lives in lib/client/ as ordered text slices of that one
// file, so this "build" is a plain concat in filename order -- there is nothing
// to transpile and no dependency graph to resolve.
//
// Conventions enforced here:
//   * every part starts with a `// part: <name> -- <concern>` line, which is
//     build metadata and is NOT written to lib/client.js (it is the only line a
//     part may add, so the concatenated body stays byte-identical to the bundle
//     the parts were cut from);
//   * parts are plain text slices: no reformatting, no newline translation, no
//     banner, no trailing newline added;
//   * whole-line comments are dropped from non-vendor parts (bundle budget; see
//     stripWholeLineComments) by a regex-aware scanner -- code bytes are
//     untouched, template payloads are kept byte-for-byte, and a part the scan
//     cannot prove is kept intact instead of guessed at (build() logs it);
//   * leading indentation is dropped from code lines of non-vendor, non-styles
//     parts (bundle budget; see stripCodeIndent) -- a part whose scanner finds a
//     literal spanning several lines is left untouched byte-for-byte, so
//     template payloads (CSS/HTML/text) keep their whitespace;
//   * the remaining block comments, trailing `//` comments, trailing whitespace
//     and blank lines are dropped too (see stripJsCommentsAndBlankLines); the
//     same template/string/regex-aware scanner guards it, and a part it cannot
//     classify is kept byte-for-byte;
//   * the stylesheet templates (the one payload the pass above must not touch)
//     get their CSS block comments and blank separator lines dropped separately
//     (see compactCssPart): only a template the build can prove is a static CSS
//     sheet is edited, every other byte is kept, and the transform is verified
//     by evaluating the sheet in a vm before the build accepts it;
//   * the assembled bundle AND every generated chunk are rendered and parsed
//     (vm.Script) before anything is written; all artifacts are then written
//     through temporary files that are renamed into place. A transform, marker
//     or parse failure therefore leaves both committed artifacts byte-identical
//     (w5a-chunk F2: the bundle used to be written before the chunk was even
//     validated);
//   * a vendored UMD body marked with `// @vendor:` is inlined as a memoized
//     lazy factory (see vendorJs / renderLazyVendor) unless a preceding
//     `// @vendor-chunk: <file>` marker claims it: those bodies are written to a
//     separate package-local chunk next to the bundle (C7/F-02, see
//     renderVendorChunk) and the bundle carries none of their bytes. The client
//     module system serves the chunk on demand, so the ~290 KB terminal vendor is
//     downloaded only when a terminal opens. The chunk body is one top-level IIFE
//     (zero lexical declarations in the page realm) because DSH hot reload
//     re-fetches and re-executes it in the same page (w5a-chunk F1);
//   * the run is deterministic and idempotent (same input -> same bytes, same
//     chunk bytes).
//
// The pure helpers (stripWholeLineComments, stripWholeLineCommentsDetailed,
// stripCodeIndent, stripJsCommentsAndBlankLines, renderLazyVendor) are exported
// for the build tests and do nothing on import; `build()` only runs when this
// file is executed directly. `build({ output })` writes somewhere else than the
// `lib/client.js`, so a test can rebuild and byte-compare without touching the
// tracked artifact.
//
// Vendored dependencies are inlined from node_modules at build time (the browser
// bundle cannot resolve packages at runtime). Only marker lines are replaced:
//   * `// @vendor: <package> <subpath> [as <binding>]` becomes a memoized lazy
//     factory around the package's UMD build:
//       const <binding> = (() => { let cached = null; return () => {
//         if (cached) return cached
//         const module = { exports: {} }; ...body...; cached = module.exports
//         return cached
//       } })()
//     The UMD factory sees a private module/exports pair, so it assigns
//     module.exports and never touches `window`; `self` is aliased to
//     `globalThis` so the same wrapper parses and evaluates in a browser and in
//     Node. The body only compiles and runs on the first `<binding>()` call, so
//     the part decides when the library is loaded (the terminal vendor does it on
//     the first terminal tab open). The aggregate `packages/client` twin still
//     inlines the same markers eagerly (a plain module object), so callers that
//     share these parts must accept either shape (`typeof binding === 'function'`).
//   * `// @vendor-chunk: <file name>` makes the following `// @vendor:` markers
//     in that part build a chunk file instead of inlining them. The chunk is
//     written next to the bundle (`lib/client.<name>.js`) and registers through
//     `window.__ModuleLoader__.load({ id, chunk, factory })`, the package-local
//     chunk contract of @deepseek-ai/dsh-client-modules: the host serves it at
//     `/plugins/<package>/<file>?rev=<bundle rev>` and `require.async()` fetches
//     it on demand. `packages/client`'s own build script does not know the marker
//     (it reads the same parts), so the twin keeps inlining those bodies eagerly;
//     the part's loader accepts both shapes.
//   * `// @vendor-css: <package> <subpath>` marks a part that holds a
//     `String.raw` placeholder; the build substitutes the CSS file's text into
//     it (escaping the three sequences a raw template literal treats specially)
//     and replaces the marker with a `// vendored ...` notice, like the JS ones.
// Both are pinned: the build refuses to run when the package is missing (it
// prints the exact npm install command) or when the installed version drifts
// from the exact version pinned in package.json, because either would make the
// generated bytes differ from the committed bundle.
import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const partsDir = path.join(root, 'lib', 'client')
const outFile = path.join(root, 'lib', 'client.js')
const packageFile = path.join(root, 'package.json')
const HEADER = /^\/\/ part:\s*\S/u
const VENDOR_JS = /^(\s*)\/\/ @vendor: (\S+) (\S+)(?: as ([A-Za-z_$][\w$]*))?\s*$/u
const VENDOR_CHUNK = /^(\s*)\/\/ @vendor-chunk: (\S+)\s*$/u
const VENDOR_CSS = /^(\s*)\/\/ @vendor-css: (\S+) (\S+)\s*$/u
const CSS_PLACEHOLDER = '__XTERM_CSS_BODY__'
const CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/u
// Shared with 05-vendor-xterm.js (TERMINAL_VENDOR_GLOBAL): the chunk parks its
// exports here for the plain-script fallback, because an older shell's `load()`
// has no way to hand a chunk's exports back to the caller.
const TERMINAL_VENDOR_GLOBAL = '__dshSshTerminalVendor'

const manifest = JSON.parse(readFileSync(packageFile, 'utf8'))

/** The exact version package.json pins for a dependency/devDependency, if any. */
function pinnedSpec(pkg) {
  if (typeof manifest.devDependencies?.[pkg] === 'string') {
    return { spec: manifest.devDependencies[pkg], dev: true }
  }
  if (typeof manifest.dependencies?.[pkg] === 'string') {
    return { spec: manifest.dependencies[pkg], dev: false }
  }
  return null
}

/** The npm command that fixes a missing or drifting vendored dependency. */
function installCommand(pkg, fallbackVersion) {
  const pin = pinnedSpec(pkg)
  const version = pin?.spec && /^\d/u.test(pin.spec) ? `@${pin.spec}` : fallbackVersion ? `@${fallbackVersion}` : ''
  const flag = pin ? (pin.dev ? '--save-dev ' : '') : '--save-dev '
  return `npm install ${flag}--save-exact ${pkg}${version}`
}

function declared(partName, pkg) {
  const pin = pinnedSpec(pkg)
  if (pin) return pin
  throw new Error(
    `lib/client/${partName}: ${pkg} is vendored into the client bundle but not declared in package.json.\n` +
      `  declare it with: ${installCommand(pkg)}`
  )
}

/** Reads a vendored file, checking the package is installed at its pinned exact version. */
function readVendored(partName, pkg, subpath) {
  const packageDir = path.join(root, 'node_modules', pkg)
  const file = path.join(packageDir, subpath)
  if (!existsSync(file)) {
    throw new Error(
      `lib/client/${partName}: vendored file node_modules/${pkg}/${subpath} is missing.\n` +
        `  install it with: ${installCommand(pkg)}`
    )
  }
  const installed = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
  const { spec } = declared(partName, pkg)
  const exact = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/u.test(spec)
  if (exact && spec !== installed.version) {
    throw new Error(
      `lib/client/${partName}: ${pkg} is installed at ${installed.version} but package.json pins ${spec}.\n` +
        `  reinstall the pinned version with: ${installCommand(pkg)}`
    )
  }
  return { version: installed.version, text: readFileSync(file, 'utf8') }
}

/** `@xterm/addon-fit` + `lib/addon-fit.js` -> `__vendor_addon_fit_addon_fit`. */
function derivedBinding(pkg, subpath) {
  const base = pkg.includes('/') ? pkg.slice(pkg.lastIndexOf('/') + 1) : pkg
  const name = subpath.replace(/\.[^./]+$/u, '').split('/').pop()
  return `__vendor_${`${base}_${name}`.replace(/[^A-Za-z0-9_$]+/gu, '_')}`
}

/**
 * Renders the source body of a `String.raw` template literal for `text`.
 *
 * Raw templates keep backslashes verbatim, so only three sequences need care:
 * a backtick or a `${` would end/interpolate the literal, and a trailing
 * backslash would escape the closing backtick. Each is emitted as a `\u`-escape
 * inside a substitution, which String.raw appends as the plain character.
 */
function rawTemplateBody(text) {
  let out = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '`') { out += "${'\\u0060'}"; continue }
    if (char === '\\') { out += "${'\\u005c'}"; continue }
    if (char === '$' && text[index + 1] === '{') { out += "${'\\u0024{'}"; index += 1; continue }
    out += char
  }
  return out
}

/**
 * Drops whole-line comments from one non-vendor part (bundle size budget).
 *
 * lib/client.js has a hard byte cap (spec appendix A#16) and the source comments
 * cost more than the remaining headroom. A line is dropped only when its first
 * non-space bytes are `//` and the scanner is in ordinary code at that line
 * start: the same `//` inside a template payload (CSS/HTML/text) is data, so it
 * is kept byte-for-byte.
 *
 * The scanner is regex-aware (Wave-4B fix for audit B2): it tracks quoted
 * strings, template literals with nested `${}` substitutions, line/block
 * comments and regular expression literals, including escapes and `[...]`
 * classes, so a backtick or quote inside a regex can no longer flip the template
 * parity and make a payload line look like a code comment. Regex vs division
 * uses the same "can an expression start right after the previous token?"
 * heuristic as the other passes in this file -- no full parser is needed for
 * that judgement.
 *
 * The failure direction is always "keep bytes", never "edit payload". A part is
 * returned byte-for-byte (and reported in `skipped`, which build() logs and
 * counts in `budget.wholeLineSkipped`) when the scan cannot prove a line is
 * code:
 *   * a raw line break turns up inside a single/double-quoted string or a
 *     regular expression literal -- invalid JS or a scanner misread, so no line
 *     of that part may be dropped;
 *   * the independent literal-span scanner (`findTemplateLiterals`, also used by
 *     the CSS pass) disagrees: a line about to be dropped starts inside a
 *     template literal's payload. That oracle is only consulted for parts
 *     without `${...}` substitutions -- it does not model a regular expression
 *     inside a substitution, so its spans are not trustworthy there;
 *   * the part uses dynamic code construction (`eval(...)` / `Function(...)`),
 *     where literal spans cannot be proven statically;
 *   * a `/` that sits after an operand token is ambiguous between a division and a
 *     regex literal (`if (ok) /re/.test(x)` is a regex statement, `a / b` is a
 *     division) and the would-be regex body up to the next same-line unescaped `/`
 *     holds an ODD number of unescaped backticks; or a regex read after `}` (end of
 *     block vs end of object literal) contains an unescaped backtick. Both shapes
 *     flip the template parity and make a payload line look like a code comment, so
 *     the part is kept intact (w5a-buildstrip B1: previously the pass silently
 *     deleted template payload, the build still succeeded and no gate noticed).
 * A literal still open at the end of the part is broken/truncated source, so
 * that still throws (the build must abort instead of shipping it), exactly as it
 * did before the regex-aware rewrite.
 *
 * The transform is idempotent (re-parsing its output finds nothing left to
 * drop); build() asserts that on every part it edits.
 */

/** A line whose first non-space characters are `//`; only dropped in code mode. */
function wholeLineCommentDroppable(line) {
  return line.trimStart().startsWith('//')
}

/**
 * Whether a `/` the scanner is about to read as a division could also be the start
 * of a regular expression literal whose body would flip the template parity.
 *
 * After an operand token (`)`, `]`, a value, an identifier) `regexCanStart` says
 * "division", but an operand can also close a control-flow head:
 * `if (ok) /[`]/.test(name)` is a legal expression statement whose `/` starts a
 * regex (w5a-buildstrip B1, fixtures A2/A4/A5). The scanner has no parser to tell
 * the two apart. A regex literal cannot span a line, so only a same-line closing
 * `/` can be the bogus reading, and the reading only changes the rest of the part
 * when its body contains an ODD number of unescaped backticks: one template is
 * then left open across the line break and the following payload lines look like
 * code (and a code comment). Such a part must be kept intact instead of guessed
 * at; the scanner would otherwise have deleted template payload bytes silently.
 */
function divisionMayBeRegex(line, slashAt) {
  let inClass = false
  let backticks = 0
  for (let at = slashAt + 1; at < line.length; at += 1) {
    const char = line[at]
    if (char === '\\') { at += 1; continue }
    if (char === '`') { backticks += 1; continue }
    if (char === '[') { inClass = true; continue }
    if (char === ']') { inClass = false; continue }
    if (char === '/' && !inClass) return backticks % 2 === 1
  }
  return false
}

/**
 * Scans one part and collects every whole-line `//` comment it can prove.
 *
 * @returns {{
 *   kept: string[] | null, dropped: { line: number, start: number }[],
 *   skipped: string | null, dynamicCode: boolean, sawSubstitution: boolean
 * }} `kept` is null when the part must be returned byte-for-byte for `skipped`.
 */
function scanWholeLineComments(source, name) {
  const exprStack = []
  /** @type {'code'|'single'|'double'|'template'|'regex'|'block'|'line'} */
  let mode = 'code'
  let regexClass = false
  // True while the current regex literal was entered after `}`: that token can end
  // a block (regex follows) or an object literal (division follows), so the
  // reading is not proven (w5a-buildstrip B1).
  let regexAmbiguous = false
  let lastToken = ''
  let dynamicCode = false
  let sawSubstitution = false
  let lineNumber = 1
  let offset = 0
  const kept = []
  const dropped = []

  /** The scan cannot prove a line's context: keep every byte of the part. */
  const unprovable = (why) => ({ kept: null, dropped, skipped: `line ${lineNumber}: ${why}` })

  for (const line of source.split('\n')) {
    const lineStart = offset
    offset += line.length + 1
    if (mode === 'code' && wholeLineCommentDroppable(line)) {
      dropped.push({ line: lineNumber, start: lineStart })
      lineNumber += 1
      continue
    }
    kept.push(line)
    let at = 0
    let continued = false
    while (at < line.length) {
      const char = line[at]
      if (mode === 'line') break
      if (mode === 'block') {
        if (char === '*' && line[at + 1] === '/') { mode = 'code'; at += 2; continue }
        at += 1
        continue
      }
      if (mode === 'single' || mode === 'double') {
        if (char === '\\') {
          // A trailing backslash continues a string on the next line; that is
          // valid JS, so the literal simply stays open across the line break.
          if (at + 1 >= line.length) { continued = true; break }
          at += 2
          continue
        }
        if ((mode === 'single' && char === "'") || (mode === 'double' && char === '"')) {
          mode = 'code'
          lastToken = '<value>'
        }
        at += 1
        continue
      }
      if (mode === 'template') {
        if (char === '\\') {
          if (at + 1 >= line.length) { continued = true; break }
          at += 2
          continue
        }
        if (char === '`') { mode = 'code'; lastToken = '<value>'; at += 1; continue }
        if (char === '$' && line[at + 1] === '{') {
          exprStack.push(1)
          sawSubstitution = true
          mode = 'code'
          // A substitution starts an expression: a `/` on its first token can
          // only be a regex literal, never a division (`${ /re/.test(x) }`).
          lastToken = ''
          at += 2
          continue
        }
        at += 1
        continue
      }
      if (mode === 'regex') {
        if (char === '\\') {
          // A regex literal cannot contain a raw line break, not even escaped.
          if (at + 1 >= line.length) return unprovable('a regular expression literal runs past a line break')
          at += 2
          continue
        }
        // A backtick in a regex entered after `}` means the "regex" might really be
        // a division and this body is code: one template would be left open and the
        // following payload lines would look like code comments (w5a-buildstrip B1,
        // fixture A6). Quotes are not gated: a bogus string reading runs past the
        // line break and is already caught as unprovable below.
        if (regexAmbiguous && char === '`') {
          return unprovable('a `/` after "}" is ambiguous between division and a regex literal')
        }
        if (char === '[') { regexClass = true; at += 1; continue }
        if (char === ']') { regexClass = false; at += 1; continue }
        if (char === '/' && !regexClass) { mode = 'code'; lastToken = '<value>'; at += 1; continue }
        at += 1
        continue
      }

      // Ordinary code.
      if (char === ' ' || char === '\t' || char === '\r') { at += 1; continue }
      if (char === '/' && line[at + 1] === '/') { mode = 'line'; break }
      if (char === '/' && line[at + 1] === '*') { mode = 'block'; at += 2; continue }
      if (char === '/') {
        if (regexCanStart(lastToken)) {
          regexAmbiguous = lastToken === '}'
          mode = 'regex'
          regexClass = false
          at += 1
          continue
        }
        // Division reading: `)`/`]`/a value can also close a control-flow head that
        // a regex literal follows. If the rest of the line makes the two readings
        // diverge, keep the part instead of guessing (w5a-buildstrip B1).
        if (divisionMayBeRegex(line, at)) {
          return unprovable('a `/` after an operand is ambiguous between division and a regex literal')
        }
        regexAmbiguous = false
        lastToken = '/'
        at += 1
        continue
      }
      if (char === "'") { mode = 'single'; at += 1; continue }
      if (char === '"') { mode = 'double'; at += 1; continue }
      if (char === '`') { mode = 'template'; at += 1; continue }
      if (char === '=' && line[at + 1] === '>') { lastToken = '=>'; at += 2; continue }
      if (/[A-Za-z_$]/u.test(char)) {
        let end = at + 1
        while (end < line.length && /[A-Za-z0-9_$]/u.test(line[end])) end += 1
        lastToken = line.slice(at, end)
        // Dynamic code construction: the source of a literal built at runtime
        // cannot be classified by a static scan, so the part is kept intact.
        if (lastToken === 'eval' || lastToken === 'Function') dynamicCode = true
        at = end
        continue
      }
      if (/[0-9]/u.test(char)) {
        let end = at + 1
        while (end < line.length && /[0-9A-Za-z_.]/u.test(line[end])) end += 1
        lastToken = '<value>'
        at = end
        continue
      }
      if (exprStack.length > 0) {
        if (char === '{') exprStack[exprStack.length - 1] += 1
        else if (char === '}') {
          if (exprStack[exprStack.length - 1] === 1) { exprStack.pop(); mode = 'template' }
          else exprStack[exprStack.length - 1] -= 1
        }
      }
      lastToken = char
      at += 1
    }
    if (mode === 'line') {
      // The `//` comment ends at the line break; the next line is code again.
      mode = 'code'
    } else if (!continued && (mode === 'single' || mode === 'double' || mode === 'regex')) {
      const kind =
        mode === 'single' ? 'single-quoted string' : mode === 'double' ? 'double-quoted string' : 'regular expression literal'
      return unprovable(`a ${kind} runs past a line break`)
    }
    lineNumber += 1
  }

  if (mode !== 'code' || exprStack.length > 0) {
    throw new Error(`lib/client/${name}: comment strip ended in "${mode}" with template expression depth ${exprStack.length}`)
  }
  return { kept, dropped, skipped: null, dynamicCode, sawSubstitution }
}

/**
 * Cross-checks every whole-line drop against the independent literal-span
 * scanner (`findTemplateLiterals`, also used by the CSS pass). Returns a skip
 * reason when the two scans disagree, else null.
 *
 * Only called for parts without `${...}` substitutions: findTemplateLiterals
 * does not model a regular expression inside a substitution (a `//` inside the
 * regex gets read as a line comment), so its spans are only trustworthy when
 * the part has no substitutions at all. Templates with substitutions are
 * anyway not usable as proof, because their span also covers code, where a `//`
 * line is a real comment.
 */
export function wholeLineDropUnproven(source, name, dropped) {
  if (dropped.length === 0) return null
  let literals
  try {
    literals = findTemplateLiterals(source, name)
  } catch (error) {
    return `the literal-span scanner cannot classify this part (${error.message})`
  }
  for (const span of dropped) {
    for (const literal of literals) {
      if (literal.substitution) continue
      if (literal.open < span.start && span.start < literal.close) {
        return `line ${span.line}: the dropped line starts inside a template literal payload (scanner disagreement)`
      }
    }
  }
  return null
}

/**
 * Whole-line comment stripping with accounting, for the root build.
 *
 * `skipped` is a reason string when the part is returned byte-for-byte
 * unchanged; the build logs and counts those parts.
 *
 * @returns {{ text: string, removedBytes: number, removedLines: number, skipped: string | null }}
 */
export function stripWholeLineCommentsDetailed(source, name) {
  const scan = scanWholeLineComments(source, name)
  if (scan.kept === null) {
    return { text: source, removedBytes: 0, removedLines: 0, skipped: scan.skipped }
  }
  if (scan.dynamicCode) {
    return {
      text: source,
      removedBytes: 0,
      removedLines: 0,
      skipped: 'dynamic code construction (eval/Function) makes literal spans unprovable'
    }
  }
  const unproven = scan.sawSubstitution ? null : wholeLineDropUnproven(source, name, scan.dropped)
  if (unproven) return { text: source, removedBytes: 0, removedLines: 0, skipped: unproven }
  const text = scan.kept.join('\n')
  return {
    text,
    removedBytes: Buffer.byteLength(source) - Buffer.byteLength(text),
    removedLines: scan.dropped.length,
    skipped: null
  }
}

/**
 * String-returning wrapper: what the split-package builds import. The signature
 * is unchanged, so they inherit the regex-aware scanner without a code change.
 */
export function stripWholeLineComments(source, name) {
  return stripWholeLineCommentsDetailed(source, name).text
}

// ---------------------------------------------------------------------------
// Bundle budget: leading indentation of code lines.
//
// The parts are written indented (a function body sits four spaces in), and that
// indentation is ~19% of the hand-written bytes. None of it is semantic: JS only
// cares about line breaks (preserved) and bytes inside literals (never touched,
// see below). Removing it at build time keeps the checked-in parts readable.
//
// The one real hazard is a literal whose *payload* starts a line: a multi-line
// template containing CSS/HTML/text, or a line-continued string. Those bytes are
// data, so a part containing any such literal is skipped whole rather than
// risking an edit. scanMultilineLiteral answers exactly that question; anything
// it cannot classify stops the scan and yields "unsafe" (skip), never "safe".

const LEADING_INDENT = /^[ \t]+/u

/**
 * Tokens after which a `/` starts a regular expression literal rather than a
 * division. Closing parens/brackets are operands (division); a `}` is treated as
 * the end of a block, the more common case in this codebase.
 */
const REGEX_AFTER = new Set([
  '(', '[', '{', '}', ';', ',', ':', '?', '!', '&', '|',
  '=', '+', '-', '*', '/', '%', '^', '~', '<', '>', '=>'
])

/** Keywords after which a `/` starts a regular expression literal. */
const REGEX_AFTER_WORD = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await'
])

/** Whether a `/` seen right after `token` can begin a regex literal. */
function regexCanStart(token) {
  return token === '' || REGEX_AFTER.has(token) || REGEX_AFTER_WORD.has(token)
}

/**
 * Finds the first literal that spans more than one line, if any.
 *
 * The scanner walks the part byte by byte, tracking single/double-quoted
 * strings, template literals (with nested `${ ... }` substitutions, whose
 * expressions are ordinary code again), regex literals (with `[...]` classes,
 * so a `/` inside a class does not end it), line comments and block comments.
 * It returns `null` only when the whole part was classified and every literal
 * opened and closed on one line.
 *
 * Anything ambiguous is a give-up, never a guess: a literal still open at a
 * newline, an escaped newline inside a literal, a literal or a `${` still open
 * at the end of the part. A wrong regex-vs-division guess over-consumes input
 * and normally strands the scan inside a literal at a newline, which also lands
 * here -- so a misparse degrades to "keep the part intact", not to "edit a
 * literal".
 *
 * Returns `null` when safe, else `{ line, why }` for the first offender.
 */
function scanMultilineLiteral(source) {
  const exprStack = []
  let mode = 'code' // code | single | double | template | regex | block | line
  let regexClass = false
  let lastToken = ''
  let line = 1
  let at = 0
  /** @returns {{ line: number, why: string }} */
  const giveUp = (why) => ({ line, why })
  /** True when the backslash at `index` escapes a line terminator. */
  const escapedNewline = (index) =>
    source[index + 1] === '\n' || (source[index + 1] === '\r' && source[index + 2] === '\n')

  while (at < source.length) {
    const char = source[at]
    if (char === '\n') {
      if (mode === 'template') return giveUp('multi-line template literal')
      if (mode === 'single') return giveUp('multi-line single-quoted string')
      if (mode === 'double') return giveUp('multi-line double-quoted string')
      if (mode === 'regex') return giveUp('multi-line regular expression literal')
      if (mode === 'line') mode = 'code'
      line += 1
      at += 1
      continue
    }
    if (mode === 'line') {
      at += 1
      continue
    }
    if (mode === 'block') {
      if (char === '*' && source[at + 1] === '/') {
        mode = 'code'
        at += 2
        continue
      }
      at += 1
      continue
    }
    if (mode === 'single' || mode === 'double') {
      if (char === '\\') {
        if (escapedNewline(at)) return giveUp('line-continued string literal')
        at += 2
        continue
      }
      if (char === (mode === 'single' ? "'" : '"')) {
        mode = 'code'
        lastToken = '<value>'
      }
      at += 1
      continue
    }
    if (mode === 'template') {
      if (char === '\\') {
        if (escapedNewline(at)) return giveUp('line-continued template literal')
        at += 2
        continue
      }
      if (char === '`') {
        mode = 'code'
        lastToken = '<value>'
        at += 1
        continue
      }
      if (char === '$' && source[at + 1] === '{') {
        exprStack.push(1)
        mode = 'code'
        at += 2
        continue
      }
      at += 1
      continue
    }
    if (mode === 'regex') {
      if (char === '\\') {
        at += 2
        continue
      }
      if (char === '[') {
        regexClass = true
        at += 1
        continue
      }
      if (char === ']') {
        regexClass = false
        at += 1
        continue
      }
      if (char === '/' && !regexClass) {
        mode = 'code'
        lastToken = '<value>'
        at += 1
        continue
      }
      at += 1
      continue
    }

    // Ordinary code.
    if (char === ' ' || char === '\t' || char === '\r') {
      at += 1
      continue
    }
    if (char === "'") {
      mode = 'single'
      at += 1
      continue
    }
    if (char === '"') {
      mode = 'double'
      at += 1
      continue
    }
    if (char === '`') {
      mode = 'template'
      at += 1
      continue
    }
    if (char === '/') {
      if (source[at + 1] === '/') {
        mode = 'line'
        at += 2
        continue
      }
      if (source[at + 1] === '*') {
        mode = 'block'
        at += 2
        continue
      }
      if (regexCanStart(lastToken)) {
        mode = 'regex'
        regexClass = false
        at += 1
        continue
      }
      lastToken = '/'
      at += 1
      continue
    }
    if (char === '=' && source[at + 1] === '>') {
      lastToken = '=>'
      at += 2
      continue
    }
    if (/[A-Za-z_$]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[A-Za-z0-9_$]/u.test(source[end])) end += 1
      lastToken = source.slice(at, end)
      at = end
      continue
    }
    if (/[0-9]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[0-9A-Za-z_.]/u.test(source[end])) end += 1
      lastToken = '<value>'
      at = end
      continue
    }
    if (exprStack.length > 0) {
      if (char === '{') exprStack[exprStack.length - 1] += 1
      else if (char === '}') {
        if (exprStack[exprStack.length - 1] === 1) {
          exprStack.pop()
          mode = 'template'
        } else exprStack[exprStack.length - 1] -= 1
      }
    }
    lastToken = char
    at += 1
  }

  if (mode !== 'code' && mode !== 'line') return giveUp(`literal still open at the end of the part (${mode})`)
  if (exprStack.length > 0) return giveUp('template substitution still open at the end of the part')
  return null
}

/**
 * Drops the leading spaces/tabs of every line of one non-vendor part.
 *
 * Newlines and every non-leading byte are preserved, so statements, ASI and
 * comments are untouched. Only called for parts `scanMultilineLiteral` proved
 * free of multi-line literals: with no literal open at a line start, the leading
 * run of spaces/tabs can only be code indentation (or the interior of a block
 * comment, which is not payload).
 *
 * `skipped` is a reason string when the part is returned byte-for-byte unchanged.
 * Every stripped line is checked against `line.replace(/^[ \t]+/, '')`, and the
 * byte accounting is asserted, so a scanner bug aborts the build instead of
 * shipping altered bytes.
 *
 * @returns {{ text: string, strippedBytes: number, strippedLines: number, skipped: string | null }}
 */
export function stripCodeIndent(source, name) {
  const unsafe = scanMultilineLiteral(source)
  if (unsafe) {
    return {
      text: source,
      strippedBytes: 0,
      strippedLines: 0,
      skipped: `line ${unsafe.line}: ${unsafe.why}`
    }
  }

  let strippedBytes = 0
  let strippedLines = 0
  const lines = source.split('\n').map((line) => {
    const indent = LEADING_INDENT.exec(line)
    if (!indent) return line
    const stripped = line.slice(indent[0].length)
    // Self-check: the only change may be the leading run, byte for byte.
    if (stripped !== line.replace(LEADING_INDENT, '')) {
      throw new Error(`lib/client/${name}: indentation strip would change more than the leading whitespace`)
    }
    strippedBytes += indent[0].length
    strippedLines += 1
    return stripped
  })
  const text = lines.join('\n')
  if (source.length !== text.length + strippedBytes) {
    throw new Error(`lib/client/${name}: indentation strip byte accounting drifted`)
  }
  return { text, strippedBytes, strippedLines, skipped: null }
}

// ---------------------------------------------------------------------------
// Bundle budget: block comments, trailing comments, trailing whitespace, blank
// lines.
//
// The parts still carry the explanatory block comments, end-of-line comments and
// blank separator lines the indentation pass above left alone. They are not
// semantic, and removing them is only safe when the scanner can prove a comment
// token is really a comment (not a URL in a string, a `//` in a regex class, a
// CSS comment inside a multi-line template, ...), so the same
// scanMultilineLiteral gate applies: a part with a line-spanning literal is
// skipped byte-for-byte instead of edited.
//
// ASI is the one hazard of removing a block comment: a multi-line block comment
// counts as a line terminator for automatic semicolon insertion, so its line
// breaks are preserved (the comment text is dropped, the newlines stay) and
// blank-line folding at the end never removes the last newline between two
// non-empty lines. `return /* <newline> */ value` therefore still parses as
// `return; value`.
//
// `skipped` is a reason string when the part is returned byte-for-byte unchanged.
// The transform is idempotent (a cleaned part cleans to itself), which build()
// asserts after applying it.
//
// @returns {{ text: string, removedBytes: number, skipped: string | null }}
export function stripJsCommentsAndBlankLines(source, name) {
  const unsafe = scanMultilineLiteral(source)
  if (unsafe) {
    return { text: source, removedBytes: 0, skipped: `line ${unsafe.line}: ${unsafe.why}` }
  }

  const exprStack = []
  const pieces = []
  let mode = 'code' // code | single | double | template | regex | block | line
  let regexClass = false
  let lastToken = ''
  let at = 0
  const keep = (text) => pieces.push(text)

  while (at < source.length) {
    const char = source[at]
    if (mode === 'line') {
      // A trailing `//` comment runs to the newline; keep the newline itself.
      if (char === '\n') { mode = 'code'; keep('\n') }
      at += 1
      continue
    }
    if (mode === 'block') {
      if (char === '*' && source[at + 1] === '/') { mode = 'code'; at += 2; continue }
      // A line break inside a block comment is a line terminator for ASI; keep
      // the break, drop the comment text on that line.
      if (char === '\n') keep('\n')
      at += 1
      continue
    }
    if (mode === 'single' || mode === 'double') {
      const quote = mode === 'single' ? "'" : '"'
      if (char === '\\') {
        keep(source.slice(at, at + 2))
        at += 2
        continue
      }
      keep(char)
      if (char === quote) { mode = 'code'; lastToken = '<value>' }
      at += 1
      continue
    }
    if (mode === 'template') {
      if (char === '\\') {
        keep(source.slice(at, at + 2))
        at += 2
        continue
      }
      if (char === '`') { keep(char); mode = 'code'; lastToken = '<value>'; at += 1; continue }
      if (char === '$' && source[at + 1] === '{') {
        keep('${')
        exprStack.push(1)
        mode = 'code'
        at += 2
        continue
      }
      keep(char)
      at += 1
      continue
    }
    if (mode === 'regex') {
      if (char === '\\') {
        keep(source.slice(at, at + 2))
        at += 2
        continue
      }
      keep(char)
      if (char === '[') regexClass = true
      else if (char === ']') regexClass = false
      else if (char === '/' && !regexClass) { mode = 'code'; lastToken = '<value>' }
      at += 1
      continue
    }

    // Ordinary code. Whitespace is kept (the line trim below drops it) but must
    // not disturb `lastToken`: `return /re/` only reads the slash as a regex
    // because the token before the run of spaces is `return`.
    if (char === ' ' || char === '\t' || char === '\r') { keep(char); at += 1; continue }
    if (char === '/' && source[at + 1] === '/') { mode = 'line'; at += 2; continue }
    if (char === '/' && source[at + 1] === '*') {
      mode = 'block'
      at += 2
      // An inline block comment separates two tokens (`a/*c*/b` -> `a b`); keep
      // one space so removing the comment cannot merge them. At a line boundary
      // the trailing-space trim below removes it again.
      keep(' ')
      continue
    }
    if (char === "'") { mode = 'single'; keep(char); at += 1; continue }
    if (char === '"') { mode = 'double'; keep(char); at += 1; continue }
    if (char === '`') { mode = 'template'; keep(char); at += 1; continue }
    if (char === '/') {
      if (regexCanStart(lastToken)) { mode = 'regex'; regexClass = false; keep(char); at += 1; continue }
      lastToken = '/'
      keep(char)
      at += 1
      continue
    }
    if (char === '=' && source[at + 1] === '>') { lastToken = '=>'; keep('=>'); at += 2; continue }
    if (/[A-Za-z_$]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[A-Za-z0-9_$]/u.test(source[end])) end += 1
      lastToken = source.slice(at, end)
      keep(lastToken)
      at = end
      continue
    }
    if (/[0-9]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[0-9A-Za-z_.]/u.test(source[end])) end += 1
      lastToken = '<value>'
      keep(source.slice(at, end))
      at = end
      continue
    }
    if (exprStack.length > 0) {
      if (char === '{') exprStack[exprStack.length - 1] += 1
      else if (char === '}') {
        if (exprStack[exprStack.length - 1] === 1) {
          exprStack.pop()
          mode = 'template'
        } else exprStack[exprStack.length - 1] -= 1
      }
    }
    lastToken = char
    keep(char)
    at += 1
  }

  if (mode !== 'code' && mode !== 'line') {
    throw new Error(`lib/client/${name}: comment strip ended in "${mode}" at ${at} (scanMultilineLiteral accepted the part)`)
  }
  if (exprStack.length > 0) {
    throw new Error(`lib/client/${name}: comment strip ended with template expression depth ${exprStack.length}`)
  }

  // Every literal closes on its own line here, so neither leading nor trailing
  // whitespace on a line can be payload: trim both ends, then fold blank lines.
  const text = pieces
    .join('')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n')
  return { text, removedBytes: Buffer.byteLength(source) - Buffer.byteLength(text), skipped: null }
}

// ---------------------------------------------------------------------------
// Bundle budget: CSS comments and blank lines inside the stylesheet templates.
//
// The stylesheet parts are the one payload the pass above must not touch: its
// scanner gives up on any line-spanning literal (correctly -- that is CSS/HTML/
// text data), so the sheets kept ~14 KB of explanatory CSS comments and their
// blank separator lines in the shipped bundle. This pass edits only a template
// literal the build can prove is a static stylesheet:
//
//   * `const <name>CSS = `...`` / `const <name>CSS = String.raw`...`` and
//     `addCss(`...`)` / `addCss(String.raw`...`)` -- how every style part
//     declares its sheet;
//   * a template with a `${...}` substitution is left untouched (that is code
//     building a string, not a static sheet);
//   * vendored sheets are never seen here (`build()` skips parts with a
//     `// @vendor` marker), so third-party license comments survive.
//
// Inside a body only CSS block comments and blank lines are dropped:
//
//   * the CSS scanner honours quoted strings, so `content: "a /* b */"` (and a
//     `/*` in any other string) stays payload;
//   * a comment between two non-space characters becomes one space, never
//     nothing, so `a/*c*/b` cannot merge into a new token (`ab`);
//   * no other whitespace is rewritten: custom-property values and the spaces
//     inside a shorthand stay byte-identical; only trailing spaces and lines
//     that are empty after the comment pass go away.
//
// Every edited template is verified before the build accepts it, and a mismatch
// aborts the build instead of shipping a broken sheet:
//   * the CSS body must contain no comment, no stray `*/` and no unterminated
//     string; an unescaped backtick inside a CSS comment truncates the template
//     early (the 0.6.0 P0 bug this repo shipped), and such a truncated body
//     trips one of those checks;
//   * the original and the compacted template are evaluated in an empty vm;
//     after whitespace normalisation they must be identical, so the pass can
//     only have removed comments/blank lines, never CSS text;
//   * `{}`, `()`, `[]` must stay paired outside strings;
//   * the body transform is idempotent (a cleaned body cleans to itself).

/** Skips a quoted JS string that starts at `start`; returns the index after the closing quote. */
function skipJsString(source, start, name) {
  const quote = source[start]
  let at = start + 1
  while (at < source.length) {
    const char = source[at]
    if (char === '\\') { at += 2; continue }
    if (char === quote) return at + 1
    at += 1
  }
  throw new Error(`lib/client/${name}: a ${quote} string literal is never closed`)
}

/** Skips the template literal that starts at `start` (its opening backtick). */
function skipJsTemplate(source, start, name) {
  let at = start + 1
  let substitution = false
  while (at < source.length) {
    const char = source[at]
    if (char === '\\') { at += 2; continue }
    if (char === '`') return { end: at, substitution }
    if (char === '$' && source[at + 1] === '{') {
      substitution = true
      at = skipTemplateSubstitution(source, at + 2, name)
      continue
    }
    at += 1
  }
  throw new Error(`lib/client/${name}: a template literal is never closed`)
}

/**
 * Skips the body of a `${ ... }` substitution; returns the index after `}`.
 *
 * Strings, line/block comments and nested templates are skipped. A regular
 * expression literal in the substitution is not modelled (no stylesheet part
 * needs one); a `}` inside it would simply end the scan early, and the caller
 * then reports "never closed" -- an aborted build, never a silent edit.
 */
function skipTemplateSubstitution(source, start, name) {
  let at = start
  let depth = 1
  while (at < source.length) {
    const char = source[at]
    if (char === "'" || char === '"') { at = skipJsString(source, at, name); continue }
    if (char === '/' && source[at + 1] === '/') {
      const newline = source.indexOf('\n', at)
      at = newline === -1 ? source.length : newline + 1
      continue
    }
    if (char === '/' && source[at + 1] === '*') {
      const end = source.indexOf('*/', at + 2)
      if (end === -1) throw new Error(`lib/client/${name}: a block comment inside a template substitution is never closed`)
      at = end + 2
      continue
    }
    if (char === '`') { at = skipJsTemplate(source, at, name).end + 1; continue }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return at + 1
    }
    at += 1
  }
  throw new Error(`lib/client/${name}: a template substitution is never closed`)
}

/**
 * Every template literal of one part with its source span.
 *
 * The scanner tracks quoted strings, regular expression literals, line/block
 * comments and template substitutions, so a backtick inside any of them is not
 * mistaken for a literal delimiter (a plain "find the next backtick" walk would
 * mis-slice a part like `30-styles.js`, whose second template interpolates the
 * first). Anything it cannot classify aborts the build instead of guessing.
 */
function findTemplateLiterals(source, name) {
  const found = []
  let mode = 'code' // code | line | block | single | double | regex
  let regexClass = false
  let lastToken = ''
  let at = 0
  while (at < source.length) {
    const char = source[at]
    if (mode === 'line') {
      if (char === '\n') mode = 'code'
      at += 1
      continue
    }
    if (mode === 'block') {
      if (char === '*' && source[at + 1] === '/') { mode = 'code'; at += 2; continue }
      at += 1
      continue
    }
    if (mode === 'single' || mode === 'double') {
      if (char === '\\') { at += 2; continue }
      if (char === (mode === 'single' ? "'" : '"')) { mode = 'code'; lastToken = '<value>' }
      at += 1
      continue
    }
    if (mode === 'regex') {
      if (char === '\\') { at += 2; continue }
      if (char === '[') regexClass = true
      else if (char === ']') regexClass = false
      else if (char === '/' && !regexClass) { mode = 'code'; lastToken = '<value>' }
      at += 1
      continue
    }

    // Ordinary code.
    if (char === ' ' || char === '\t' || char === '\r' || char === '\n') { at += 1; continue }
    if (char === "'") { mode = 'single'; at += 1; continue }
    if (char === '"') { mode = 'double'; at += 1; continue }
    if (char === '`') {
      const template = skipJsTemplate(source, at, name)
      found.push({ open: at, close: template.end, substitution: template.substitution })
      at = template.end + 1
      lastToken = '<value>'
      continue
    }
    if (char === '/' && source[at + 1] === '/') { mode = 'line'; at += 2; continue }
    if (char === '/' && source[at + 1] === '*') { mode = 'block'; at += 2; continue }
    if (char === '/') {
      if (regexCanStart(lastToken)) { mode = 'regex'; regexClass = false; at += 1; continue }
      lastToken = '/'
      at += 1
      continue
    }
    if (char === '=' && source[at + 1] === '>') { lastToken = '=>'; at += 2; continue }
    if (/[A-Za-z_$]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[A-Za-z0-9_$]/u.test(source[end])) end += 1
      lastToken = source.slice(at, end)
      at = end
      continue
    }
    if (/[0-9]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[0-9A-Za-z_.]/u.test(source[end])) end += 1
      lastToken = '<value>'
      at = end
      continue
    }
    lastToken = char
    at += 1
  }
  if (mode !== 'code' && mode !== 'line') {
    throw new Error(`lib/client/${name}: the stylesheet scanner ended in "${mode}"`)
  }
  return found
}

const CSS_DECLARATION = /(?:const|let|var)\s+([A-Za-z_$][\w$]*CSS|CSS)\s*=\s*(String\.raw\s*)?$/u
const CSS_ADD_CALL = /addCss\(\s*(String\.raw\s*)?$/u

/**
 * Classifies the template literal at `open` as a stylesheet declaration.
 * Returns `{ variable, raw }`, or null when the template is not a sheet.
 */
function cssTemplateKind(source, open) {
  // Only the directly preceding declaration can match: both patterns are
  // anchored at the template's opening backtick.
  const preceding = source.slice(Math.max(0, open - 200), open)
  const declaration = CSS_DECLARATION.exec(preceding)
  if (declaration) return { variable: declaration[1], raw: Boolean(declaration[2]) }
  const call = CSS_ADD_CALL.exec(preceding)
  if (call) return { variable: '<inline>', raw: Boolean(call[1]) }
  return null
}

const CSS_QUOTES = new Set(["'", '"'])

/** Whether `char` can separate two CSS tokens (i.e. is not CSS whitespace). */
function cssTokenChar(char) {
  return char !== undefined && !/\s/u.test(char)
}

/** Returns the index after the CSS string that starts at `start`. */
function cssStringEnd(text, start, name) {
  const quote = text[start]
  let at = start + 1
  while (at < text.length) {
    const char = text[at]
    if (char === '\\') { at += 2; continue }
    if (char === quote) return at + 1
    at += 1
  }
  throw new Error(`lib/client/${name}: a CSS string opened at offset ${start} is never closed`)
}

/**
 * Removes CSS block comments from a sheet (or from a raw template body).
 *
 * Quotes are honoured, so a `/*` inside a string is payload. A comment between
 * two non-space characters becomes one space, never nothing, so two tokens can
 * never merge; at a line boundary it is simply removed.
 *
 * An unterminated comment or a stray `*\/` throws: both mean the input is a
 * truncated template -- the P0 failure mode where an unescaped backtick inside a
 * CSS comment closed the template early.
 */
function stripCssComments(text, name) {
  let out = ''
  let at = 0
  let comments = 0
  let commentBytes = 0
  while (at < text.length) {
    const char = text[at]
    if (char === '/' && text[at + 1] === '*') {
      const end = text.indexOf('*/', at + 2)
      if (end === -1) {
        throw new Error(
          `lib/client/${name}: a CSS comment opened at offset ${at} is never closed ` +
            '(an unescaped backtick inside a CSS comment truncates the template -- ' +
            'see test/client-styles-template.test.mjs)'
        )
      }
      if (cssTokenChar(out[out.length - 1]) && cssTokenChar(text[end + 2])) out += ' '
      comments += 1
      commentBytes += Buffer.byteLength(text.slice(at, end + 2))
      at = end + 2
      continue
    }
    if (char === '*' && text[at + 1] === '/') {
      throw new Error(`lib/client/${name}: a stray "*/" at offset ${at} -- the CSS template looks truncated`)
    }
    if (CSS_QUOTES.has(char)) {
      const end = cssStringEnd(text, at, name)
      out += text.slice(at, end)
      at = end
      continue
    }
    out += char
    at += 1
  }
  return { text: out, comments, commentBytes }
}

/** Drops CSS comments, trailing whitespace and blank lines from one sheet body. */
function compactCssTemplateBody(body, name) {
  const stripped = stripCssComments(body, name)
  const text = stripped.text
    .split('\n')
    .map((line) => line.replace(/[ \t\r]+$/u, ''))
    .filter((line) => line.length > 0)
    .join('\n')
  return {
    text,
    comments: stripped.comments,
    commentBytes: stripped.commentBytes,
    removedBytes: Buffer.byteLength(body) - Buffer.byteLength(text)
  }
}

/** Evaluates one template literal (exact source span, delimiters included) in an empty vm. */
function evaluateCssTemplate(kind, span, name) {
  const expression = `(${kind.raw ? 'String.raw' : ''}${span})`
  return new vm.Script(expression, { filename: `lib/client/${name}:${kind.variable}` }).runInNewContext({})
}

/** CSS with every whitespace run folded to one space: comments-only comparison. */
function comparableCss(css) {
  return css.replace(/\s+/gu, ' ').trim()
}

/** `{}`, `()`, `[]` counts outside CSS strings; each pair must match. */
function cssDelimiterCounts(text, name) {
  const counts = { openCurly: 0, closeCurly: 0, openParen: 0, closeParen: 0, openBracket: 0, closeBracket: 0 }
  let at = 0
  while (at < text.length) {
    const char = text[at]
    if (CSS_QUOTES.has(char)) { at = cssStringEnd(text, at, name); continue }
    if (char === '{') counts.openCurly += 1
    else if (char === '}') counts.closeCurly += 1
    else if (char === '(') counts.openParen += 1
    else if (char === ')') counts.closeParen += 1
    else if (char === '[') counts.openBracket += 1
    else if (char === ']') counts.closeBracket += 1
    at += 1
  }
  return counts
}

/** Proves a compacted sheet is the original one minus comments/blank lines, nothing else. */
export function assertCssCompaction(before, after, kind, name) {
  const label = `lib/client/${name} (${kind.variable})`
  const stripped = stripCssComments(before, name)
  const expected = comparableCss(stripped.text)
  const actual = comparableCss(after)
  if (expected !== actual) {
    throw new Error(
      `${label}: the CSS compaction changed CSS text (expected ${expected.length} normalised chars, got ${actual.length})`
    )
  }
  if (stripCssComments(after, name).comments > 0) throw new Error(`${label}: CSS comments survived the compaction`)
  const counts = cssDelimiterCounts(after, name)
  if (counts.openCurly !== counts.closeCurly || counts.openParen !== counts.closeParen || counts.openBracket !== counts.closeBracket) {
    throw new Error(`${label}: CSS braces/parens/brackets are unbalanced after the compaction: ${JSON.stringify(counts)}`)
  }
}

/**
 * Compacts the stylesheet templates of one source part (bundle budget).
 *
 * Only a template the scanner can prove is a static CSS sheet is edited; every
 * byte outside the removed comment/blank-line spans stays identical, including
 * the source escapes (`\``) a plain template needs. A part with no such template
 * is returned byte-for-byte.
 *
 * @returns {{
 *   text: string, removedBytes: number, templates: number, comments: number,
 *   commentBytes: number, substitutions: number
 * }}
 */
export function compactCssPart(source, name) {
  const literals = findTemplateLiterals(source, name)
  const sheets = []
  let substitutions = 0
  for (const literal of literals) {
    const kind = cssTemplateKind(source, literal.open)
    if (!kind) continue
    if (literal.substitution) { substitutions += 1; continue }
    sheets.push({ ...literal, kind })
  }
  if (sheets.length === 0) {
    return { text: source, removedBytes: 0, templates: 0, comments: 0, commentBytes: 0, substitutions }
  }

  let text = source
  let removedBytes = 0
  let templates = 0
  let comments = 0
  let commentBytes = 0
  // Splicing back to front keeps every earlier span valid without an offset map.
  for (let index = sheets.length - 1; index >= 0; index -= 1) {
    const sheet = sheets[index]
    const body = source.slice(sheet.open + 1, sheet.close)
    const compacted = compactCssTemplateBody(body, name)
    if (compacted.text === body) continue
    if (compactCssTemplateBody(compacted.text, name).text !== compacted.text) {
      throw new Error(`lib/client/${name}: the CSS compaction is not idempotent on ${sheet.kind.variable}`)
    }
    assertCssCompaction(
      evaluateCssTemplate(sheet.kind, `\`${body}\``, name),
      evaluateCssTemplate(sheet.kind, `\`${compacted.text}\``, name),
      sheet.kind,
      name
    )
    text = `${text.slice(0, sheet.open + 1)}${compacted.text}${text.slice(sheet.close)}`
    removedBytes += compacted.removedBytes
    templates += 1
    comments += compacted.comments
    commentBytes += compacted.commentBytes
  }
  if (Buffer.byteLength(source) - Buffer.byteLength(text) !== removedBytes) {
    throw new Error(`lib/client/${name}: CSS compaction byte accounting drifted`)
  }
  return { text, removedBytes, templates, comments, commentBytes, substitutions }
}

/**
 * Renders one vendored UMD body as a memoized lazy factory (see the header).
 * `body` may carry its own indentation; only the wrapper lines use `indent`.
 * Exported for the build test, which proves with a probe body that defining the
 * binding executes nothing and that the first call executes exactly once.
 */
export function renderLazyVendor(body, { indent = '', binding = '__vendorLazy' } = {}) {
  return [
    `${indent}const ${binding} = (() => {`,
    `${indent}  let cached = null`,
    `${indent}  return () => {`,
    `${indent}    if (cached) return cached`,
    `${indent}    const module = { exports: {} };`,
    `${indent}    const exports = module.exports;`,
    `${indent}    const self = globalThis;`,
    body,
    `${indent}    cached = module.exports`,
    `${indent}    return cached`,
    `${indent}  }`,
    `${indent}})()`
  ].join('\n')
}

/** The bytes of a vendored file that go into generated code (no map comment, LF). */
function cleanVendorBody(text) {
  return text.replace(/^\/\/# sourceMappingURL=.*$/gmu, '').replace(/\r\n/gu, '\n').trimEnd()
}

/**
 * Renders one `lib/client.<name>.js` chunk: a classic script that registers its
 * factory with the DSH client module system and exposes the materialized UMD
 * modules to a shell that has no `require.async` (plain script-tag fallback).
 *
 * The UMD bodies are evaluated once, when the chunk script arrives; that is the
 * first terminal open, exactly when the bytes are needed. The factory returns the
 * same object, so `require.async()` and the global read yield one shape:
 * `{ __vendorXterm: <xterm module>, __vendorFit: <fit module> }`.
 *
 * The whole file body is wrapped in one IIFE with NO top-level lexical
 * declaration (w5a-chunk F1). DSH hot reload invalidates the module entry and
 * re-fetches the chunk at the new revision, executing it again in the SAME page
 * realm; a top-level `const` (`const exported = {}`) would then throw
 * `SyntaxError: Identifier 'exported' has already been declared` at parse time,
 * which no retry can recover from until the page reloads. Inside a function scope
 * re-execution is safe and the vendor global is simply re-assigned. The vendor
 * bodies are emitted UNINDENTED on purpose: adding a prefix to every line would
 * corrupt a future non-minified UMD file that contains a multi-line template
 * literal (w5a-chunk F10). The wrapper indentation is cosmetic only.
 *
 * Registration is wrapped in try/catch because an older shell's `load()` knows no
 * `chunk` field: it treats the chunk as a duplicate registration of the owning
 * package and throws. The global fallback is assigned *before* that call, so the
 * script-tag path keeps working there.
 */
function renderVendorChunk(group, ownerId) {
  const lines = [
    `// ${group.fileName} -- generated by scripts/build-client.mjs; do not edit by hand.`,
    `// Vendored UMD bodies for ${ownerId}@${manifest.version}, served on demand by the`,
    `// DSH client module system and loaded by 05-vendor-xterm.js on the first`,
    `// terminal open. Not part of lib/client.js: the first-screen bundle carries none`,
    `// of these bytes. The whole body is one IIFE with no top-level lexical`,
    `// declaration: DSH hot reload re-fetches and re-executes this chunk in the same`,
    `// page realm, and a repeated top-level "const" would fail the whole script.`,
    ';(() => {',
    '  const exported = {}',
    ''
  ]
  for (const entry of group.entries) {
    lines.push(
      `  // vendored ${entry.pkg}@${entry.version} (${entry.subpath}) -- MIT, see THIRD_PARTY_NOTICES.md`,
      `  exported[${JSON.stringify(entry.binding)}] = (() => {`,
      '    var module = { exports: {} }',
      '    var exports = module.exports',
      '    var self = globalThis',
      ...cleanVendorBody(entry.body).split('\n'),
      '    return module.exports',
      '  })()',
      ''
    )
  }
  lines.push(
    `  globalThis[${JSON.stringify(TERMINAL_VENDOR_GLOBAL)}] = exported`,
    '  try {',
    '    window.__ModuleLoader__.load({',
    `      id: ${JSON.stringify(ownerId)},`,
    `      chunk: ${JSON.stringify(group.fileName)},`,
    '      factory: () => exported',
    '    })',
    '  } catch (error) {',
    '    // A shell without the package-local chunk contract: the fallback global above',
    '    // and the plain-script loader in 05-vendor-xterm.js take over.',
    '  }',
    '})()',
    ''
  )
  return lines.join('\n')
}

function vendorJs(partName, marker) {
  const [, indent, pkg, subpath, explicit] = marker
  const binding = explicit || derivedBinding(pkg, subpath)
  const { version, text } = readVendored(partName, pkg, subpath)
  const body = cleanVendorBody(text)
  const notice = [
    `${indent}// vendored ${pkg}@${version} (${subpath}) -- MIT, see THIRD_PARTY_NOTICES.md`,
    `${indent}// lazy: the body below is compiled and evaluated on the first call to ${binding}(), not at client load`
  ]
  return { binding, pkg, version, code: [...notice, renderLazyVendor(body, { indent, binding })].join('\n') }
}

/**
 * Reads the pre-commit bytes of one target so a failed commit can restore it.
 *
 * Returns `null` when there is nothing to restore: the target does not exist, or
 * it is not a regular file. A non-file target (a directory) can never be replaced
 * by `rename`, so that rename fails before the target is touched and the commit
 * never needs those bytes.
 */
function snapshotTarget(output) {
  try {
    if (!statSync(output).isFile()) return null
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  return readFileSync(output)
}

/** Best-effort removal of every warmed temp file; an already-renamed one is gone. */
function removeTemps(pending) {
  for (const entry of pending) {
    try {
      unlinkSync(entry.temp)
    } catch {
      // Already renamed, or the failed write never created it.
    }
  }
}

/**
 * Commits already-rendered and already-parsed build artifacts.
 *
 * Each text is first written to a same-directory temp file and the current bytes
 * of every existing target are snapshotted; only when every temp file exists are
 * they renamed over the targets, in the caller's order (the bundle, then its
 * chunks). A failure while warming a temp file leaves every target untouched;
 * temp files are removed in the catch.
 *
 * The rename itself can fail after earlier targets were already replaced -- on
 * Windows an indexer, AV scanner or editor holding the next target open turns the
 * rename into EBUSY/EPERM, which is exactly the realistic case. Such a commit is
 * rolled back: every target renamed in this call is restored to its snapshot
 * bytes (or removed again when it did not exist before), and the remaining temp
 * files are deleted. The caller therefore gets every artifact from this build or
 * every artifact from the previous one, never a new bundle next to a stale chunk
 * (w7a-client-audit F-06). This is the write half of the "render and validate
 * everything, then write" contract that keeps a failed build from corrupting the
 * committed artifacts (w5a-chunk F2).
 *
 * If a rollback write fails too, the working tree really is inconsistent: the
 * original error is rethrown with the unrestorable target(s) and the recovery
 * command named.
 *
 * @param {{ output: string, text: string }[]} artifacts
 */
export function commitArtifacts(artifacts) {
  const pending = []
  try {
    for (const artifact of artifacts) {
      const entry = {
        temp: `${artifact.output}.${process.pid}.${pending.length}.tmp`,
        output: artifact.output,
        previous: snapshotTarget(artifact.output)
      }
      pending.push(entry)
      writeFileSync(entry.temp, artifact.text, 'utf8')
    }
  } catch (error) {
    removeTemps(pending)
    throw error
  }

  const committed = []
  try {
    for (const entry of pending) {
      renameSync(entry.temp, entry.output)
      committed.push(entry)
    }
  } catch (error) {
    const unrestored = []
    for (const entry of committed.reverse()) {
      try {
        if (entry.previous === null) unlinkSync(entry.output)
        else writeFileSync(entry.output, entry.previous)
      } catch (rollbackError) {
        unrestored.push(`${entry.output} (${rollbackError.code ?? rollbackError.message})`)
      }
    }
    removeTemps(pending)
    if (unrestored.length > 0) {
      throw new Error(
        `commit failed (${error.code ?? error.message}) and could not restore ${unrestored.length} already-committed ` +
          `artifact(s): ${unrestored.join(', ')}. The working tree is half-updated; run \`npm run build:client\` ` +
          'to rewrite both artifacts or `npm run verify` to restore the committed ones.',
        { cause: error }
      )
    }
    throw error
  }
}

/**
 * Regenerates the client bundle from `lib/client/*.js`.
 *
 * `output` and `log` are injectable so the build test can rebuild into a temp
 * directory and byte-compare without touching the tracked artifact; the CLI call
 * (`npm run build:client`) uses the defaults. `dir` reads another parts directory
 * (fixture tests: they inject a broken `@vendor-chunk`/part into a copy and prove
 * the committed artifacts are never touched by a failed build). `stripComments`
 * toggles the F-04 JS comment/blank-line pass and `stripCssComments` the F-04
 * stylesheet pass, so the build test can measure each byte gain by rebuilding the
 * same tree with one of them off.
 *
 * The build renders and parses the bundle AND every chunk before writing anything;
 * all artifacts are then committed through temp files + rename, and a failed
 * rename restores the targets already replaced, so a failed build leaves the
 * working tree byte-identical (see commitArtifacts).
 *
 * `budget` is the per-pass byte accounting printed by the CLI; the build test
 * pins the CSS pass against it (`budget.cssBytes`) and against the measured
 * difference of two builds of the same tree.
 *
 * @returns {{ output: string, bytes: number, budget: object, chunks: object[], chunk: object | null }}
 */
export function build({ output = outFile, log = true, stripComments = true, stripCssComments = true, dir = partsDir } = {}) {
  const parts = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => entry.name)
    .sort()

  if (parts.length === 0) throw new Error(`no parts found in ${dir}`)

  const vendored = []
  const bindings = new Map()
  const vendorChunks = new Map()
  const chunks = []
  const budget = {
    bytes: 0,
    lines: 0,
    parts: [],
    commentBytes: 0,
    commentParts: 0,
    commentSkipped: [],
    wholeLineBytes: 0,
    wholeLineLines: 0,
    wholeLineParts: 0,
    wholeLineSkipped: [],
    cssBytes: 0,
    cssComments: 0,
    cssTemplates: 0,
    cssParts: 0,
    cssSubstitutions: 0
  }

  /**
   * Several hand-written parts end without a trailing newline. The concatenation
   * used to rely on the next part's leading comment line to terminate the last
   * statement; comment stripping removes those lines, so a chunk may only be
   * appended when the boundary is a real newline. This adds whitespace, never a
   * token: every part ends at a statement boundary.
   */
  function joinChunk(code) {
    if (chunks.length === 0) return code
    const previous = chunks[chunks.length - 1]
    return previous.endsWith('\n') || code.startsWith('\n') ? code : `\n${code}`
  }

  for (const name of parts) {
    const text = readFileSync(path.join(dir, name), 'utf8')
    const eol = text.indexOf('\n')
    const firstLine = eol === -1 ? text : text.slice(0, eol)
    if (!HEADER.test(firstLine)) {
      throw new Error(`lib/client/${name}: first line must be "// part: <name> -- <concern>"`)
    }
    let source = eol === -1 ? '' : text.slice(eol + 1)
    let vendoredPart = false

    // 1. Resolve every vendor marker. `// @vendor:` becomes an inline memoized
    //    lazy factory, unless a `// @vendor-chunk:` marker earlier in the same
    //    part claimed the following bodies for a separate chunk file. Markers are
    //    whole lines, so split/join keeps every other byte untouched.
    let cssMarker = null
    let chunkTarget = null
    source = source
      .split('\n')
      .map((line) => {
        const chunk = VENDOR_CHUNK.exec(line)
        if (chunk) {
          const [, , fileName] = chunk
          if (!CHUNK_FILE.test(fileName)) {
            throw new Error(`lib/client/${name}: "// @vendor-chunk: ${fileName}" is not a client.<name>.js chunk file name`)
          }
          if (vendorChunks.has(fileName)) {
            throw new Error(
              `lib/client/${name}: chunk ${fileName} is already built from lib/client/${vendorChunks.get(fileName).part}`
            )
          }
          chunkTarget = { fileName, part: name, entries: [] }
          vendorChunks.set(fileName, chunkTarget)
          return ''
        }
        const marker = VENDOR_JS.exec(line)
        if (marker) {
          if (chunkTarget) {
            const [, , pkg, subpath, explicit] = marker
            const binding = explicit || derivedBinding(pkg, subpath)
            if (bindings.has(binding)) {
              throw new Error(`lib/client/${name}: vendored binding ${binding} is declared twice`)
            }
            bindings.set(binding, pkg)
            const { version, text } = readVendored(name, pkg, subpath)
            chunkTarget.entries.push({ binding, pkg, version, subpath, body: text })
            return ''
          }
          const replaced = vendorJs(name, marker)
          if (bindings.has(replaced.binding)) {
            throw new Error(
              `lib/client/${name}: vendored binding ${replaced.binding} is declared twice ` +
                `(${bindings.get(replaced.binding)} and ${replaced.pkg})`
            )
          }
          bindings.set(replaced.binding, replaced.pkg)
          vendored.push(replaced)
          vendoredPart = true
          return replaced.code
        }
        if (VENDOR_CSS.test(line)) {
          if (cssMarker) throw new Error(`lib/client/${name}: more than one "// @vendor-css:" marker`)
          cssMarker = { match: VENDOR_CSS.exec(line), line }
          vendoredPart = true
        }
        return line
      })
      .join('\n')

    // 2. Substitute the vendored stylesheet into its `String.raw` placeholder.
    const placeholders = source.split(CSS_PLACEHOLDER).length - 1
    if (placeholders > 1) {
      throw new Error(`lib/client/${name}: "${CSS_PLACEHOLDER}" appears ${placeholders} times (expected at most one)`)
    }
    if (placeholders === 1) {
      if (!cssMarker) {
        throw new Error(
          `lib/client/${name}: placeholder "${CSS_PLACEHOLDER}" needs a "// @vendor-css: <package> <subpath>" marker line`
        )
      }
      const [, indent, pkg, subpath] = cssMarker.match
      const { version, text: css } = readVendored(name, pkg, subpath)
      const body = css.replace(/\r\n/gu, '\n')
      source = source.replace(CSS_PLACEHOLDER, rawTemplateBody(body))
      const notice = `${indent}// vendored ${pkg}@${version} (${subpath}) -- MIT, see THIRD_PARTY_NOTICES.md`
      source = source.replace(cssMarker.line, () => notice)
      vendored.push({ pkg, version, css: true })
    } else if (cssMarker) {
      throw new Error(
        `lib/client/${name}: "// @vendor-css:" marker without a "${CSS_PLACEHOLDER}" placeholder`
      )
    }

    // 3. Bundle budget: strip CSS block comments and blank lines out of the
    //    stylesheet templates. Vendor sheets are skipped above (their license
    //    notices must survive), and the pass only edits a template it can prove
    //    is a static CSS sheet; it verifies every edit in a vm and aborts the
    //    build on a mismatch. This runs before the whole-line JS comment pass:
    //    compactCssPart's literal-span scanner does not model a regex inside a
    //    `${...}` substitution, and removing whole-line comments first can move
    //    where it (mis)reads a template, so it must see the part as written.
    if (stripCssComments && !vendoredPart) {
      const compacted = compactCssPart(source, name)
      if (compacted.templates > 0) {
        source = compacted.text
        budget.cssBytes += compacted.removedBytes
        budget.cssComments += compacted.comments
        budget.cssTemplates += compacted.templates
        budget.cssParts += 1
      }
      budget.cssSubstitutions += compacted.substitutions
    }

    // 4. Bundle budget: strip comment-only lines from hand-written parts. Vendor
    //    parts carry generated/third-party text and are left alone. The scanner is
    //    regex-aware and proves every drop; a part it cannot classify is kept
    //    byte-for-byte and reported below, never silently edited.
    if (!vendoredPart) {
      const wholeLines = stripWholeLineCommentsDetailed(source, name)
      if (wholeLines.skipped) {
        budget.wholeLineSkipped.push({ name, skipped: wholeLines.skipped })
      } else if (wholeLines.removedLines > 0) {
        source = wholeLines.text
        budget.wholeLineBytes += wholeLines.removedBytes
        budget.wholeLineLines += wholeLines.removedLines
        budget.wholeLineParts += 1
        // Determinism check: the pass removes every whole-line comment, so a
        // second run must find nothing left to drop.
        if (stripWholeLineComments(source, name) !== source) {
          throw new Error(`lib/client/${name}: whole-line comment strip is not idempotent`)
        }
      }
    }

    // 5. Bundle budget: drop the indentation of code lines. Styles parts are pure
    //    payload (CSS inside multi-line templates) and are skipped outright, and
    //    any other part whose scanner finds a line-spanning literal is skipped
    //    whole by stripCodeIndent. Both keep their bytes verbatim.
    if (!vendoredPart && !/styles/u.test(name)) {
      const stripped = stripCodeIndent(source, name)
      source = stripped.text
      budget.parts.push({ name, ...stripped })
      budget.bytes += stripped.strippedBytes
      budget.lines += stripped.strippedLines
      // Determinism check: the transform is idempotent on its own output.
      if (stripCodeIndent(source, name).text !== source) {
        throw new Error(`lib/client/${name}: indentation strip is not idempotent`)
      }

      // 6. Bundle budget: drop block comments, trailing comments, trailing
      //    whitespace and blank lines. Same scanner gate as step 5; a part with a
      //    line-spanning literal is kept byte-for-byte.
      if (stripComments) {
        const cleaned = stripJsCommentsAndBlankLines(source, name)
        if (cleaned.skipped) {
          budget.commentSkipped.push({ name, skipped: cleaned.skipped })
        } else {
          source = cleaned.text
          budget.commentBytes += cleaned.removedBytes
          budget.commentParts += 1
          if (stripJsCommentsAndBlankLines(source, name).text !== source) {
            throw new Error(`lib/client/${name}: comment strip is not idempotent`)
          }
        }
      }
    }

    chunks.push(joinChunk(source))
  }

  const body = chunks.join('')
  // Every transform above edits text the browser must still parse. The bundle AND
  // every generated chunk are rendered and parsed here, BEFORE anything is
  // written: a transform, marker or parse failure must leave the committed
  // artifacts byte-identical (w5a-chunk F2 -- the bundle used to be written
  // before the chunk was validated, and nothing rolled the working tree back).
  try {
    new vm.Script(body, { filename: 'lib/client.js' })
  } catch (error) {
    throw new Error(`lib/client.js does not parse after the build transforms:\n  ${error.message}`)
  }

  // Package-local chunks (`// @vendor-chunk:`) are written next to the bundle:
  // the DSH chunk route resolves a chunk file as a sibling of the package's
  // `exports["./client"]` path, and reuses the bundle revision as its cache key.
  // Each chunk is parsed too, so a broken chunk fails here like a broken bundle.
  const chunkArtifacts = []
  const chunkWrites = []
  for (const group of vendorChunks.values()) {
    if (group.entries.length === 0) {
      throw new Error(
        `lib/client/${group.part}: "// @vendor-chunk: ${group.fileName}" has no following "// @vendor:" marker`
      )
    }
    const code = renderVendorChunk(group, manifest.name)
    const chunkOutput = path.join(path.dirname(output), group.fileName)
    try {
      new vm.Script(code, { filename: group.fileName })
    } catch (error) {
      throw new Error(`${group.fileName} does not parse after generation:\n  ${error.message}`)
    }
    chunkArtifacts.push({ output: chunkOutput, bytes: Buffer.byteLength(code) })
    chunkWrites.push({ output: chunkOutput, text: code })
  }

  // Two-phase commit: write every artifact to a same-directory temp file first
  // (the realistic write errors -- missing directory, ENOSPC, permissions --
  // surface here, before any target is touched), then rename each into place. A
  // validation or render failure above therefore never changes the working tree;
  // a failed write cleans up its temp files, and a failed rename rolls the
  // already-renamed targets back (see commitArtifacts), so the tree keeps the
  // previous pair -- never a new bundle next to a stale chunk.
  commitArtifacts([{ output, text: body }, ...chunkWrites])

  const lineCount = body === '' ? 0 : body.split('\n').length - (body.endsWith('\n') ? 1 : 0)
  const js = vendored.filter((entry) => !entry.css)
  const styles = vendored.filter((entry) => entry.css)
  const details = [
    ...js.map((entry) => `${entry.pkg}@${entry.version}`),
    ...styles.map((entry) => `${entry.pkg}@${entry.version} css`)
  ]
  if (log) {
    const outputName = path.relative(root, output).split(path.sep).join('/')
    console.log(
      `built ${outputName} from ${parts.length} parts (${lineCount} lines, ${Math.round(Buffer.byteLength(body) / 1024)} KiB)`
    )
    if (details.length) console.log(`vendored: ${details.join(', ')}`)
    for (const artifact of chunkArtifacts) {
      const chunkName = path.relative(root, artifact.output).split(path.sep).join('/')
      console.log(`built ${chunkName} (${Math.round(artifact.bytes / 1024)} KiB, loaded on demand, not in lib/client.js)`)
    }
    for (const group of vendorChunks.values()) {
      const names = group.entries.map((entry) => `${entry.pkg}@${entry.version}`)
      console.log(`chunk ${group.fileName}: ${names.join(', ')}`)
    }

    const skipped = budget.parts.filter((entry) => entry.skipped)
    for (const entry of budget.parts) {
      if (entry.skipped) console.log(`bundle budget: kept lib/client/${entry.name} intact (${entry.skipped})`)
      else if (entry.strippedBytes > 0) {
        console.log(`bundle budget: lib/client/${entry.name} -${entry.strippedBytes} B of indentation on ${entry.strippedLines} line(s)`)
      }
    }
    for (const entry of budget.commentSkipped) {
      console.log(`bundle budget: kept lib/client/${entry.name} comments intact (${entry.skipped})`)
    }
    for (const entry of budget.wholeLineSkipped) {
      console.log(`bundle budget: kept lib/client/${entry.name} whole-line comments intact (${entry.skipped})`)
    }
    console.log(
      `bundle budget: stripped ${budget.bytes} B of indentation across ${budget.lines} line(s) ` +
        `in ${budget.parts.length - skipped.length} part(s); ${skipped.length} part(s) kept intact`
    )
    console.log(
      `bundle budget: stripped ${budget.commentBytes} B of comments/blank lines in ${budget.commentParts} part(s); ` +
        `${budget.commentSkipped.length} part(s) kept intact`
    )
    console.log(
      `bundle budget: stripped ${budget.cssBytes} B of CSS comments/blank lines ` +
        `(${budget.cssComments} comment(s) in ${budget.cssTemplates} template(s) of ${budget.cssParts} part(s))`
    )
    if (budget.cssSubstitutions > 0) {
      console.log(`bundle budget: kept ${budget.cssSubstitutions} CSS template(s) with \${...} substitutions intact`)
    }
    console.log(
      `bundle budget: stripped ${budget.wholeLineBytes} B of whole-line comments in ${budget.wholeLineParts} part(s); ` +
        `${budget.wholeLineSkipped.length} part(s) kept intact`
    )
  }
  return {
    output,
    bytes: Buffer.byteLength(body),
    budget,
    // `chunks` carries every generated package-local chunk (C7/F-02); `chunk` is
    // the terminal vendor one, so a test can assert both artifacts without
    // depending on the directory listing order.
    chunks: chunkArtifacts,
    chunk: chunkArtifacts[0] ?? null
  }
}

// `npm run build:client` executes this file; importing it (the fixture test) has
// no side effects.
const executedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (executedDirectly) build()