// Gate: every `void <promise>()` fire-and-forget call has a rejection handler.
//
// Why this is a crash class, not a style nit
//   Node 15+ turns an unhandled promise rejection into an uncaught exception, so
//   one bare `void this.poll(state)` whose promise rejects takes down the whole
//   DSH host process -- the user sees the app vanish instead of one red row in
//   the SSH panel. `void` only silences the *value*; it does nothing about the
//   rejection. The correct shape is `void f().catch(handler)`.
//
// What it scans
//   `lib/**/*.js` minus the browser half (`lib/client/**`, and the generated
//   `lib/client.js`), minus `lib/secrets.js` (its `void` occurrences are C#
//   source text copied into a template literal, not JavaScript). Everything in
//   the host half runs in the DSH process, which is the process this gate
//   protects. The split packages (0.6.0, AGENTS.md §12) are scanned the same way:
//   each package's host files, minus its `client/` browser parts, its generated
//   `client.js` bundle and its generated `vendor/**` copies of root `lib/`.
//
// The rule
//   A `void` statement counts as a candidate when the voided expression calls
//   something (`void f()`, `void a.b.c()`, `void (async () => {})()`); a bare
//   `void size` introduces no promise and is ignored. A candidate is reported
//   unless its **whole statement** — continuation lines included, so `.catch()`
//   may sit on the next line or after a multi-line `.then(() => {...})` block —
//   carries `.catch(` / `?.catch?.(`, or its last `.then(...)` passes a second
//   rejection handler (`void p.then(ok, onRejected)`; the handler is attached in
//   exactly the same way `.catch(onRejected)` attaches it).
//
// The second rule: detached `.then()` chains
//   `void` is only one way to discard a promise. `promise.then(ok)` — an
//   expression statement whose chain ends without a rejection handler — is the
//   same crash, and the older gate let all of it through. A `.then(` is a
//   candidate only when all of the following hold:
//     - the statement it belongs to starts as a **bare expression**
//       (`f(...)`, `a.b...`, `p.then(...)`, an IIFE); a statement starting with
//       `const`/`let`/`var`/`return`/`await`/control keyword or a `.`-chain
//       continuation of something unclassifiable is not a candidate;
//     - nothing in front of the chain assigns it (`=`, `+=`, ...) or awaits /
//       returns / yields / throws it;
//     - the chain's result is **discarded at the end of the statement**: if the
//       value flows into (`)`, `]`, `,`, a ternary, an operator) it is handed to
//       a caller and not this gate's business;
//     - and the statement carries neither `.catch(` / `?.catch?.(` anywhere nor
//       a second argument on its last `.then(ok, onRejected)`.
//   `.finally(` does **not** count as a handler: it passes the rejection on.
//
// Known misses (deliberate, the conservative direction)
//   No cross-statement or cross-function data flow is modelled. So
//   `const p = f(); p.then(x)` *is* reported (the hazard the task calls out),
//   but `f().then(x)` assigned to a variable and then caught elsewhere, or a
//   detached chain that is passed to a helper which attaches the handler, is
//   not analysed — those statements are skipped rather than guessed. The same
//   goes for a `.then(` written on a physical line that begins a *different*
//   expression shape (the closing `).then(x)` of a multi-line call) and for a
//   `.then` followed by a newline before its `(`. Under-reporting is chosen on
//   purpose: a gate that red-lights whole files gets switched off, and then it
//   catches nothing at all.
//
// Escapes (WHITELIST / THEN_WHITELIST below)
//   Line numbers rot as fast as `scripts/audit-timers.mjs` documents, so entries
//   are `{ file, snippet, reason }`: `snippet` is a unique substring of the
//   statement, which survives the code moving up or down a file. An entry that
//   matches no finding any more is *stale* and fails the gate — an escape must
//   never outlive the reason it was granted for. The two rules keep separate
//   buckets on purpose: a `void` snippet and a `.then` snippet can describe the
//   same physical line, and mixing them would let one rule's escape excuse the
//   other rule's finding (and would make the staleness report ambiguous).
//
// Usage
//   node scripts/check-fire-and-forget.mjs       # exit 1 on findings or stale entries
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Directories never scanned: the browser half cannot crash the host process. */
export const DIR_SKIP = ['lib/client']

/**
 * Whole-file skips, reserved for files whose `void` tokens are not host-side
 * JavaScript at all. A line-level entry is meaningless there.
 */
export const WHOLE_FILE_SKIP = [
  {
    file: 'lib/client.js',
    reason:
      'build artifact: concatenation of lib/client/*.js (scripts/build-client.mjs). Never edited by ' +
      'hand, and browser code cannot take the DSH host process down. The parts it is built from are ' +
      'browser code too and are skipped as a directory.'
  },
  {
    file: 'lib/secrets.js',
    reason:
      'the only `void` tokens are C# interop source (`private static extern void CredFree(IntPtr)`, ' +
      '`public static void Write(...)`) inside the template literal that is compiled with Add-Type; ' +
      'no JavaScript fire-and-forget call exists in the file.'
  },
  {
    file: 'packages/terminal/client.js',
    reason:
      'build artifact of packages/terminal/scripts/build-client.mjs: browser code, never edited by ' +
      'hand, and browser code cannot take the DSH host process down. Its `client/` parts are skipped ' +
      'as a directory for the same reason.'
  },
  {
    file: 'packages/files/client.js',
    reason:
      'build artifact of packages/files/scripts/build-client.mjs: browser code, never edited by hand, ' +
      'and browser code cannot take the DSH host process down. Its `client/` parts are skipped as a ' +
      'directory for the same reason.'
  },
  {
    file: 'packages/client/client.js',
    reason:
      'build artifact of packages/client/scripts/build.mjs: the aggregate browser bundle under the ' +
      'client package loader id, never edited by hand, and browser code cannot take the DSH host ' +
      'process down.'
  }
]

/**
 * Reasoned line-level escapes — the calls that are genuinely fire-and-forget
 * *and* cannot reject. Each entry pins a unique `snippet` of the statement so a
 * moved or rewritten call makes the entry stale instead of silently excusing
 * new code.
 */
export const WHITELIST = [
  {
    file: 'lib/forwards.js',
    snippet: 'void this.handleLocalConnection(host, rule, entry, socket)',
    reason:
      'net.createServer connection listener body for a -L tunnel. handleLocalConnection is `async` but ' +
      'every await sits inside try/catch (forwardOut failure -> log + destroy the socket, then return), ' +
      'so the returned promise always settles. Wrapping it would need the handler to own a rejection ' +
      'path the function already owns.'
  },
  {
    file: 'lib/forwards.js',
    snippet: 'void this.handleRemoteConnection(host, rule, entry, channel, info)',
    reason:
      'onConnection callback of a -R remote listener. handleRemoteConnection is synchronous (plain ' +
      '`handleRemoteConnection(...)` method, no async), so it returns undefined and `void` is applied to ' +
      'a value, not a promise; a synchronous throw lands in the ssh2 callback boundary the same way it ' +
      'would without the `void`.'
  },
  {
    file: 'lib/bridge/runtime-poll.js',
    snippet: 'void cycle()',
    reason:
      'timer tick of the visibility poll. cycle() is `async` whose body is one try/catch/finally around ' +
      '`await poll()` -- the catch logs and the finally re-arms, so it cannot reject.'
  },
  {
    file: 'lib/bridge/runtime-poll.js',
    snippet: 'void refresh()',
    reason:
      'immediate refresh after the panel became visible again. refresh() is `async` and only awaits ' +
      'cycle(), which catch-alls as above; no other await can throw (clear() and the guard returns are ' +
      'synchronous).'
  },
  {
    file: 'lib/bridge/state.js',
    snippet: 'void this.persist()',
    reason:
      'debounced journal write. persist() wraps mkdir/writeFile/rename in one try/catch that logs via ' +
      'this.log and never rethrows. (A logger that itself throws would defeat every log site in the ' +
      'plugin, so it is not a real rejection source.)'
  },
  {
    file: 'lib/bridge/warm.js',
    snippet: 'void this.refreshWarm(state, warm)',
    reason:
      'warm TTL refresh timer (lib/bridge/warm.js:149). refreshWarm (lib/bridge/warm.js:187-196) is async ' +
      'and its only await is killWarm at line 194; killWarm (246-260) awaits pool.exec at 256 inside a bare ' +
      'try/catch (255/257), so it never rejects. The state.warm check, dropWarmOrder and schedulePrewarm are ' +
      'all synchronous, so the returned promise always resolves.'
  },
  {
    file: 'lib/bridge/streaming.js',
    snippet: 'void this.reopenFollow(state)',
    reason:
      'follow reconnect timer (lib/bridge/streaming.js:400-403). reopenFollow (407-424) is async with a ' +
      'single await, openFollowStream at 412, inside the try opened at 411; the catch at 420 only logs and ' +
      'calls handleFollowTransportLoss, neither of which rethrows. No await or throw outside the try, so ' +
      'the promise cannot reject.'
  },
  {
    file: 'lib/terminal.js',
    snippet: 'void this.tryReconnect(session, generation)',
    reason:
      'terminal reconnect timer (lib/terminal.js:525-528). tryReconnect (533-589) awaits applyNoDelay and ' +
      'shellPty at 540/543 inside the try opened at 538; the catch at 573 closes the channel in its own ' +
      'try/catch, then logs and re-arms the timer synchronously. Every throw path is caught, so the ' +
      'promise cannot reject.'
  },
  {
    file: 'lib/editor.js',
    snippet: 'void this.cleanup()',
    reason:
      'constructor startup sweep (lib/editor.js:606-609). cleanup (855-882) awaits readdir at 859 inside ' +
      'a try/catch that returns on failure, and stat/rm at 872/874 inside a per-entry try/catch. The only ' +
      'code outside those is the synchronous removed-counter log at 880, so it cannot reject.'
  },
  {
    file: 'lib/editor.js',
    snippet: 'void this.removeLocalDir(record.localDir)',
    reason:
      'abortOpen best-effort delete (lib/editor.js:1033). removeLocalDir (1566-1574) is async and its ' +
      'only await, fs.rm at 1570, sits inside try/catch (1569/1571) which swallows every failure; the ' +
      'empty/isInsideEditRoot guards before it are synchronous string work. Cannot reject.'
  },
  {
    file: 'lib/transfer.js',
    snippet: 'void this.unlinkLocal(partPath)',
    reason:
      'best-effort .part cleanup after a failed receive (lib/transfer.js:1090). unlinkLocal (1193-1200) ' +
      'is async and its only await, fs.unlink at 1196, is wrapped in try/catch (1195/1197); the empty-path ' +
      'guard is synchronous. Cannot reject.'
  },
  // --- split-package copies of the reviewed root whitelist entries -----------
  // The 0.6.0 split lifted these functions from lib/ verbatim; the same call site
  // is the same reviewed shape, so it carries the same reason instead of a new
  // exemption. If a copy ever diverges, the snippet stops matching and the gate
  // fails loudly rather than inheriting this reason.
  {
    file: 'packages/files/editor.js',
    snippet: 'void this.cleanup()',
    reason:
      'files package copy of lib/editor.js cleanup() start-up sweep reviewed in the lib/ whitelist: ' +
      'every await sits inside try/catch that logs or returns, so the returned promise always settles.'
  },
  {
    file: 'packages/files/editor.js',
    snippet: 'void this.removeLocalDir(record.localDir)',
    reason:
      'files package copy of lib/editor.js removeLocalDir() abortOpen cleanup reviewed in the lib/ ' +
      'whitelist: the only await (fs.rm) is wrapped in try/catch, cannot reject.'
  },
  {
    file: 'packages/files/transfer.js',
    snippet: 'void this.unlinkLocal(partPath)',
    reason:
      'files package copy of lib/transfer.js unlinkLocal() best-effort .part cleanup reviewed in the ' +
      'lib/ whitelist: the only await (fs.unlink) is wrapped in try/catch, cannot reject.'
  },
  {
    file: 'packages/terminal/manager.js',
    snippet: 'void this.tryReconnect(session, generation)',
    reason:
      'terminal package copy of lib/terminal.js tryReconnect() reconnect timer reviewed in the lib/ ' +
      'whitelist: every await sits inside try/catch, the catch closes the channel in its own ' +
      'try/catch, so the returned promise cannot reject.'
  }
]

/**
 * Reasoned escapes for the second rule, kept in their own bucket (see the header:
 * a shared bucket would let one rule excuse the other's finding). Each entry says
 * why the whole chain provably cannot reject, with `file:line` evidence.
 */
export const THEN_WHITELIST = []

/** `void` preceded by nothing identifier-ish and not a property access (`x.void`). */
const VOID_TOKEN = /(?<![\w$.])void(?=\s)/gu
/** The voided expression calls something: `f(`, `a.b(` or an IIFE `(`. */
const CALLS_SOMETHING = /^(?:\((?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|\(|[A-Za-z_$][\w$]*(?:\s*\?\s*\.\s*[A-Za-z_$][\w$]*|\s*\.\s*[A-Za-z_$][\w$]*)*\s*(?:\?\.)?\s*\()/u
/** `.catch(` or the optional-chained `?.catch?.(` spelling. */
const HAS_CATCH = /(?:\?\.|\.)\s*catch\s*(?:\?\.)?\s*\(/u
/** `.then(` or `?.then?.(` — one physical line's worth, used to find candidates. */
const THEN_TOKEN = /(?:\?\.|\.)\s*then\s*(?:\?\.)?\s*\(/gu
/** Same, without the `g` flag, for `String.prototype.search`. */
const THEN_ONE = /(?:\?\.|\.)\s*then\s*(?:\?\.)?\s*\(/u
/**
 * A statement that *is* a bare expression: `f(...)`, `a.b`, `p.then(...)`,
 * `x[0]...`, a lone receiver identifier on its own line (`ready` above
 * `.then(...)`), or an IIFE. Anything else (`const`, `let`, `return`, `await`,
 * `if`, `).then`, a bare literal, `a + b`) is left alone — and `PREFIX_KEYWORD`
 * then removes the keywords a lone identifier could have been.
 */
const BARE_STATEMENT_START = /^(?:[A-Za-z_$][\w$]*\s*(?:[.?]|\(|\[)|[A-Za-z_$][\w$]*\s*$|\(\s*(?:async\b|function\b|\(|[A-Za-z_$][\w$]*\s*\)\s*=>))/u
/**
 * Keywords in front of the chain that mean the promise is not discarded by this
 * statement: it is awaited, returned, thrown, waited on, or wrapped in `new`.
 */
const PREFIX_KEYWORD = /(?:^|[^\w$.])(?:await|return|yield|throw|new|typeof|void|delete|if|else|for|while|switch|case|do|try)\b/u
const MAX_STATEMENT_LINES = 40

/**
 * Blank out comments and quoted text, line by line, keeping every character
 * offset so line numbers and bracket depth stay correct.
 *
 * Per line, and deliberately self-healing: a quote left open at the end of a
 * line is dropped rather than remembered. That is forgiving of the one thing a
 * home-made tokenizer cannot get right here — regular-expression literals that
 * contain quotes (`/users:\("([^"]+)"/u`). A remembered quote state would treat
 * that `"` as the start of a string and blank the *rest of the file*, which is
 * the bug that first made this gate report zero findings on `lib/forwards.js`.
 * Forgetting at the newline costs at most a missed `.catch()` in the rare
 * multi-line template literal; missing a handler is loud (the gate fails), while
 * silently not scanning half a file is not.
 *
 * Only block comments carry state across lines, because `/* ... *\/` genuinely
 * spans them. `${...}` interpolations are not special-cased: a `void` inside a
 * template literal is reported as if it were code, so the finding has to be
 * whitelisted with the reason "text inside a template literal, not a call".
 */
function maskLines(source) {
  const state = { inBlockComment: false }
  return source.split('\n').map((line) => {
    let out = ''
    let quote = null
    let index = 0
    while (index < line.length) {
      const char = line[index]
      if (state.inBlockComment) {
        if (char === '*' && line[index + 1] === '/') {
          state.inBlockComment = false
          out += '  '
          index += 2
          continue
        }
        out += ' '
        index += 1
        continue
      }
      if (quote) {
        if (char === '\\') {
          out += ' '.repeat(Math.min(2, line.length - index))
          index += 2
          continue
        }
        if (char === quote) {
          quote = null
          out += char
          index += 1
          continue
        }
        out += ' '
        index += 1
        continue
      }
      if (char === '/' && line[index + 1] === '/') {
        out += ' '.repeat(line.length - index)
        break
      }
      if (char === '/' && line[index + 1] === '*') {
        state.inBlockComment = true
        out += '  '
        index += 2
        continue
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char
        out += char
        index += 1
        continue
      }
      out += char
      index += 1
    }
    return out
  })
}

/** Bracket depth delta of one line, ignoring characters inside literals (already masked). */
function depthDelta(line, from = 0) {
  let depth = 0
  for (let index = from; index < line.length; index += 1) {
    const char = line[index]
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') depth -= 1
  }
  return depth
}

/**
 * The statement that starts at `lineIndex`/`col`, with its continuation lines.
 *
 * A `.catch()` written on the next line, or after a multi-line `.then(() => {...})`
 * block, is part of the same statement: the scan therefore follows two signals —
 * an open bracket, and a following line that begins with `.` (or `?.`). Both are
 * what stops `void Promise.resolve(x)` + `.catch(...)` from being reported.
 *
 * @returns {{ text: string, endLine: number }}
 */
function statementAt(lines, lineIndex, col) {
  const parts = [lines[lineIndex].slice(col)]
  let depth = depthDelta(lines[lineIndex], col)
  let index = lineIndex
  while (index - lineIndex < MAX_STATEMENT_LINES) {
    let nextIndex = index + 1
    if (depth <= 0) {
      // Comment lines mask to blanks, so a `.catch()` written *below* an
      // explanatory comment is still part of this statement. Peek past the
      // blanks; fall back to the immediate next line when no chained call
      // follows (a blank line still ends an ordinary statement).
      while (nextIndex < lines.length && !lines[nextIndex].trim()) nextIndex += 1
      const peek = lines[nextIndex]
      if (peek === undefined || !/^(?:\?\.|\.)/u.test(peek.trim())) nextIndex = index + 1
    }
    const next = lines[nextIndex]
    if (next === undefined) break
    const trimmed = next.trim()
    const continues = depth > 0 || /^(?:\?\.|\.)/u.test(trimmed)
    if (!continues) break
    // A blank continuation line inside an open bracket still belongs to it.
    if (!trimmed && depth <= 0) break
    parts.push(next)
    depth += depthDelta(next)
    index = nextIndex
  }
  return { text: parts.join('\n'), endLine: index }
}

/** One-line rendering of a statement, for the ledger and for whitelist snippets. */
function collapse(text) {
  return text.split('\n').map((row) => row.trim()).join(' ').slice(0, 240)
}

/**
 * A bare `=` / compound assignment in `text` (`==`, `===`, `=>`, `!=`, `<=`,
 * `>=` are comparisons or arrows, not assignments).
 */
function hasAssignment(text) {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '=') continue
    const previous = text[index - 1]
    const next = text[index + 1]
    if (next === '=' || next === '>') {
      index += 1
      continue
    }
    if ('=!<>'.includes(previous ?? '')) continue
    return true
  }
  return false
}

/**
 * Does the chain hand its value to somebody else? Walk forward from the first
 * `.then(`'s `(`: leaving the statement through a closing bracket, a comma or an
 * operator means the value is an argument / element / operand, so the caller owns
 * the rejection and this gate has nothing to say. Reaching a `;` or the end of
 * the statement means the value is discarded — that is the finding. `?.` / `?.[`
 * are a continuation of the chain (`x.then(a)?.catch?.(h)`), not a ternary `?`.
 */
function isUsedAsValue(text, fromIndex) {
  const open = text.indexOf('(', fromIndex)
  if (open < 0) return true
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') {
      depth -= 1
      if (depth < 0) return true
    } else if (depth === 0) {
      if (char === ';') return false
      if (char === '?' && /[.[]/u.test(text[index + 1] ?? '')) continue
      if (/[,=?:*/%<>!&|+^~-]/u.test(char)) return true
    }
  }
  return false
}

/** The last `.then(...)` of the statement has a second (rejection) argument. */
function lastThenHasSecondArgument(text) {
  let last = -1
  for (const match of text.matchAll(THEN_TOKEN)) last = match.index
  if (last < 0) return false
  const open = text.indexOf('(', last)
  if (open < 0) return false
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') {
      depth -= 1
      if (depth === 0) return false
    } else if (depth === 1 && char === ',') return true
  }
  return false
}

/**
 * The second rule: detached `.then()` chains (see the header for the exact
 * conditions and the deliberate misses).
 * @returns {{ findings: object[], covered: object[] }}
 */
export function scanThenChains(file, lines, rawLines) {
  const findings = []
  const covered = []
  const seen = new Set()
  for (const [lineIndex, line] of lines.entries()) {
    for (const match of line.matchAll(THEN_TOKEN)) {
      // Top of the chain: walk up through `.<method>` continuation lines so the
      // statement is read from its first character, not from the `.then`.
      let startLine = lineIndex
      while (
        startLine > 0 &&
        lineIndex - startLine < MAX_STATEMENT_LINES &&
        /^(?:\?\.|\.)/u.test(lines[startLine].trim())
      ) {
        startLine -= 1
      }
      const startCol = lines[startLine].search(/\S/u)
      if (startCol < 0) continue
      const key = `${startLine}:${startCol}`
      if (seen.has(key)) continue
      seen.add(key)
      const statement = statementAt(lines, startLine, startCol)
      if (lineIndex > statement.endLine) continue
      const text = statement.text
      const firstIndex = text.search(THEN_ONE)
      if (firstIndex < 0) continue
      const prefix = text.slice(0, firstIndex)
      if (!BARE_STATEMENT_START.test(prefix.trim())) continue
      if (PREFIX_KEYWORD.test(prefix)) continue
      if (hasAssignment(prefix)) continue
      if (isUsedAsValue(text, firstIndex)) continue
      const entry = {
        kind: 'then',
        file,
        line: lineIndex + 1,
        lines: statement.endLine - startLine + 1,
        snippet: (rawLines[lineIndex] ?? '').trim().slice(0, 160),
        statement: collapse(text)
      }
      if (HAS_CATCH.test(text) || lastThenHasSecondArgument(text)) covered.push(entry)
      else findings.push(entry)
    }
  }
  return { findings, covered }
}

/**
 * Scan one file's source.
 * @param {string} file repo-relative path with POSIX separators
 * @param {string} source file contents
 * @returns {{ findings: object[], covered: object[], thenFindings: object[],
 *   thenCovered: object[] }} `findings`/`covered` are the `void` rule (the
 *   `then*` pair is the detached-`.then` rule); `covered` are the handled ones,
 *   kept so the ledger can show they were considered.
 */
export function scanSource(file, source) {
  const findings = []
  const covered = []
  const rawLines = source.split('\n')
  const lines = maskLines(source)

  for (const [lineIndex, line] of lines.entries()) {
    for (const match of line.matchAll(VOID_TOKEN)) {
      const after = line.slice(match.index + 'void'.length).replace(/^\s+/u, '')
      if (!CALLS_SOMETHING.test(after)) continue
      const statement = statementAt(lines, lineIndex, match.index)
      const snippet = (rawLines[lineIndex] ?? '').trim().slice(0, 160)
      const entry = {
        kind: 'void',
        file,
        line: lineIndex + 1,
        lines: statement.endLine - lineIndex + 1,
        snippet,
        statement: collapse(statement.text)
      }
      if (HAS_CATCH.test(statement.text) || lastThenHasSecondArgument(statement.text)) covered.push(entry)
      else findings.push(entry)
    }
  }
  const then = scanThenChains(file, lines, rawLines)
  return { findings, covered, thenFindings: then.findings, thenCovered: then.covered }
}

/** Repo-relative, POSIX-separated path of `abs` under `root`. */
function relPath(root, abs) {
  return relative(root, abs).split(sep).join('/')
}

function walk(dir, out) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    // A missing root (a fixture without packages/, or a moved tree) contributes
    // nothing; the real-repository guard in the CLI reports an empty scan.
    return out
  }
  for (const entry of entries) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      // `vendor/` is generated from root lib/ (banner + byte-identical body):
      // scanning it would duplicate the originals' findings.
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'vendor') continue
      walk(abs, out)
      continue
    }
    if (entry.isFile() && /\.(?:m?js)$/u.test(entry.name)) out.push(abs)
  }
  return out
}

/** `packages/<name>/client` prefixes that hold browser shards, not host code. */
export function packageClientDirPrefixes(root = repoRoot) {
  let entries
  try {
    entries = readdirSync(join(root, 'packages'), { withFileTypes: true })
  } catch {
    return []
  }
  const prefixes = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const client = join(root, 'packages', entry.name, 'client')
    try {
      if (statSync(client).isDirectory()) prefixes.push(`packages/${entry.name}/client`)
    } catch {
      // no client half in this package
    }
  }
  return prefixes.sort()
}

function isSkippedDir(relativePath, extraPrefixes = []) {
  return [...DIR_SKIP, ...extraPrefixes].some((prefix) => relativePath === prefix || relativePath.startsWith(`${prefix}/`))
}

/**
 * Audit the host half of the plugin (root `lib/` plus the split packages).
 * @param {{ root?: string, hostDir?: string }} options `root` is the repo root the
 *   reported paths are relative to; `hostDir` overrides the scanned tree (tests
 *   point it at a fixture directory).
 */
export function auditFireAndForget({ root = repoRoot, hostDir } = {}) {
  const hosts = hostDir ? [hostDir] : [join(root, 'lib'), join(root, 'packages')]
  const skipPrefixes = hostDir ? [] : packageClientDirPrefixes(root)
  const abs = []
  for (const host of hosts) walk(host, abs)
  abs.sort()
  const files = abs.map((file) => relPath(root, file))
  const findings = []
  const covered = []
  const thenFindings = []
  const thenCovered = []
  for (const [index, file] of abs.entries()) {
    const relativePath = files[index]
    if (isSkippedDir(relativePath, skipPrefixes)) continue
    if (WHOLE_FILE_SKIP.some((entry) => entry.file === relativePath)) continue
    let stat
    try {
      stat = statSync(file)
    } catch {
      continue
    }
    if (!stat.isFile()) continue
    const scanned = scanSource(relativePath, readFileSync(file, 'utf8'))
    findings.push(...scanned.findings)
    covered.push(...scanned.covered)
    thenFindings.push(...scanned.thenFindings)
    thenCovered.push(...scanned.thenCovered)
  }
  return { files: files.filter((file) => !isSkippedDir(file, skipPrefixes)), findings, covered, thenFindings, thenCovered }
}

/** Which whitelist entry excuses this finding, if any. */
export function whitelistedFor(finding, entries = WHITELIST) {
  return entries.find((entry) => entry.file === finding.file && finding.statement.includes(entry.snippet))
}

/** Guard the whitelist itself: no blanket file escapes, no empty reasons. */
export function checkWhitelistShape(entries = WHITELIST, wholeFile = WHOLE_FILE_SKIP) {
  const errors = []
  for (const entry of wholeFile) {
    if (!entry.reason || entry.reason.length < 20) errors.push(`whole-file skip ${entry.file} has no real reason`)
  }
  const seen = new Map()
  for (const entry of entries) {
    if (!entry.file) errors.push(`whitelist entry ${JSON.stringify(entry)} needs a file`)
    if (!entry.reason || entry.reason.length < 20) errors.push(`whitelist entry ${entry.file} has no real reason`)
    if (!entry.snippet || entry.snippet.length < 8) {
      errors.push(`whitelist entry ${entry.file} needs a snippet of at least 8 characters (a line number rots too fast)`)
      continue
    }
    const key = `${entry.file}\0${entry.snippet}`
    if (seen.has(key)) errors.push(`whitelist entry ${entry.file} repeats snippet ${JSON.stringify(entry.snippet)}`)
    seen.set(key, true)
    // A snippet shared by two statements cannot excuse either of them precisely.
    if (entries.filter((row) => row.file === entry.file && row.snippet === entry.snippet).length > 1) continue
  }
  return errors
}

/**
 * Rot check: an escape with no finding behind it means the code moved, was
 * fixed, or the snippet no longer matches — in every case the reason no longer
 * describes anything and must be removed instead of hiding a future risk.
 * @returns {string[]} human-readable stale descriptions
 */
export function checkWhitelistFreshness(findings, entries = WHITELIST, what = 'fire-and-forget statement') {
  const stale = []
  for (const entry of entries) {
    const hits = findings.filter((finding) => finding.file === entry.file && finding.statement.includes(entry.snippet))
    if (hits.length === 0) {
      stale.push(`${entry.file} — snippet ${JSON.stringify(entry.snippet)} matches no ${what} any more (moved, fixed, or now handled). Remove or relocate this entry.`)
      continue
    }
    if (hits.length > 1) {
      stale.push(`${entry.file} — snippet ${JSON.stringify(entry.snippet)} matches ${hits.length} statements (lines ${hits.map((hit) => hit.line).join(', ')}); make it unique.`)
    }
  }
  return stale
}

export function formatFindings(findings) {
  return findings
    .map((item) =>
      item.kind === 'then'
        ? `  ${item.file}:${item.line}  detached .then() chain without a rejection handler\n      ${item.statement}\n      fix: attach .catch((error) => log('warn', \`<中文短句>: \${errorText(error)}\`)) to the end of the chain, or \`await\` the chain` // eslint-disable-line no-template-curly-in-string
        : `  ${item.file}:${item.line}  void statement without .catch()\n      ${item.statement}\n      fix: void ${'<call>'}.catch((error) => log('warn', \`<中文短句>: \${errorText(error)}\`))` // eslint-disable-line no-template-curly-in-string
    )
    .join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const shapeErrors = [...checkWhitelistShape(), ...checkWhitelistShape(THEN_WHITELIST, [])]
  if (shapeErrors.length) {
    console.error(`fire-and-forget: a whitelist is malformed:\n  ${shapeErrors.join('\n  ')}`)
    process.exit(1)
  }
  const { files, findings, covered, thenFindings, thenCovered } = auditFireAndForget()
  const stale = [
    ...checkWhitelistFreshness(findings),
    ...checkWhitelistFreshness(thenFindings, THEN_WHITELIST, 'detached `.then()` chain')
  ]
  if (stale.length) {
    console.error(`fire-and-forget: stale whitelist entry/entries:\n  ${stale.join('\n  ')}`)
    process.exit(1)
  }
  const unhandled = findings.filter((finding) => !whitelistedFor(finding))
  const thenUnhandled = thenFindings.filter((finding) => !whitelistedFor(finding, THEN_WHITELIST))
  if (unhandled.length || thenUnhandled.length) {
    console.error(
      `fire-and-forget: ${unhandled.length} \`void\` call(s) and ${thenUnhandled.length} detached \`.then()\` chain(s) ` +
        `without a rejection handler — an unhandled rejection exits the whole DSH process. ` +
        `Add .catch() or a reasoned whitelist entry:\n` +
        formatFindings([...unhandled, ...thenUnhandled])
    )
    process.exit(1)
  }
  const excused = findings.length - unhandled.length
  const thenExcused = thenFindings.length - thenUnhandled.length
  console.log(
    `fire-and-forget: ${files.length} file(s) scanned, ${covered.length} void handled, ${unhandled.length} void unhandled, ` +
      `${thenCovered.length} then-chains handled, ${thenUnhandled.length} then unhandled, ` +
      `${excused} reasoned exemption(s)` +
      `${thenExcused ? `, ${thenExcused} then exemption(s)` : ''}, 0 unhandled`
  )
}
