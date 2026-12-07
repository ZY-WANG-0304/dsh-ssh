// Gate: every client/host timer, observer and listener has a disposer.
//
// AGENTS.md §11 makes this a hard rule for 0.5.x: "客户端新增
// timer/observer/listener/retry 必须有 disposer；禁止裸 setInterval 无清理".
// Until now the rule lived only in prose and relied on a reviewer noticing. This
// script is the mechanical check behind it.
//
// What it scans
//   * `lib/client/*.js` -- the hand-written browser parts that are concatenated
//     into the bundle. The generated `lib/client.js` is skipped on purpose: it is
//     a build artifact, and a finding there would be unfixable by hand.
//   * every other `lib/**/*.js` -- the host half, where a leaked interval keeps a
//     Node process (and an SSH pool) alive after the plugin unloads.
//   * the split packages (0.6.0, AGENTS.md §12): `packages/<name>/client/*.js`
//     parts the same way as `lib/client`, and each package's host files. Their
//     generated `packages/<name>/client.js` bundles are whole-file artifacts,
//     and `packages/<name>/vendor/**` is generated from root `lib/` (banner +
//     byte-identical body), so scanning the copies would duplicate findings.
//
// The four rules (all matched per file, no data-flow analysis)
//   1. `setInterval(...)` / `setTimeout(...)` must have their return value
//      captured (assigned to a variable/property, returned, or pushed) AND the
//      file must call the matching `clearInterval(` / `clearTimeout(`.
//   2. `requestAnimationFrame(...)` is the same shape for the frame queue: the
//      id must be captured and the file must call `cancelAnimationFrame(`. A
//      frame requested just before teardown still runs its callback.
//   3. `new MutationObserver(...)` / `ResizeObserver` / `IntersectionObserver`
//      require a `.disconnect()` somewhere in the same file.
//   4. every `addEventListener('name', ...)` needs a `removeEventListener('name'`
//      in the same file, matched by event name.
//
// Deliberate escapes, all narrow and reasoned (WHITELIST below)
//   A whole-file skip is only allowed for pure build artifacts. Everything else
//   is a line-precise `{ file, line, reason }` entry, so the exemption shows up in
//   review and rots visibly when the line moves or disappears: a whitelist entry
//   that stops matching a finding fails the gate instead of quietly widening.
//
// Two shapes are *never* violations, because they cannot leak by construction:
//   * `await new Promise((resolve) => setTimeout(resolve, ms))` -- the handle is
//     fire-and-forget inside a promise the caller awaits, so there is nothing to
//     clear; cancelling is the caller's `signal`, not a timer handle.
//   * `{ once: true }` listeners -- the platform detaches them after one fire.
// Both are still recorded in the ledger as `STRUCTURAL_EXEMPTIONS`, so a reader
// can see they were considered rather than silently dropped.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Whole-file exemptions. Reserved for files that are not hand-written source
 * (build outputs, vendored blobs), where a line-level entry is meaningless.
 */
export const WHOLE_FILE_WHITELIST = [
  {
    file: 'lib/client.js',
    reason:
      'build artifact: concatenation of lib/client/*.js (scripts/build-client.mjs). ' +
      'Never edited by hand, so auditing it would only duplicate the part findings ' +
      'at shifted line numbers. The parts it is built from are audited instead.'
  },
  {
    file: 'lib/client/05-vendor-xterm.js',
    reason:
      'vendored xterm.js UMD bundle copied verbatim into the client; not plugin source. ' +
      'Its own disposables are xterm internals and it is replaced wholesale on upgrade.'
  },
  {
    file: 'lib/client/31-styles-vendor.js',
    reason: 'vendored xterm.css text part; contains no JavaScript timers, observers or listeners.'
  },
  {
    file: 'packages/terminal/client.js',
    reason:
      'build artifact of packages/terminal/scripts/build-client.mjs (concatenation of ' +
      'packages/terminal/client/*.js). Never edited by hand; the parts are audited instead.'
  },
  {
    file: 'packages/files/client.js',
    reason:
      'build artifact of packages/files/scripts/build-client.mjs (concatenation of ' +
      'packages/files/client/*.js). Never edited by hand; the parts are audited instead.'
  },
  {
    file: 'packages/client/client.js',
    reason:
      'build artifact of packages/client/scripts/build.mjs (the aggregate client parts restamped ' +
      'with the client package loader id). Never edited by hand; lib/client/*.js and ' +
      'packages/client/scripts are audited instead.'
  }
]

/**
 * Line-level exemptions: `{ file, line, reason }`. `line` points at the timer,
 * observer or `addEventListener` call. A moved or deleted line fails the gate
 * (`test/0.5.0-timer-audit.test.mjs`), so these cannot silently outlive the code
 * they excuse -- that is the point of pinning the number.
 *
 * Keep this list short. A new entry is a claim that leaking is correct here, and
 * the reason has to say why, not just what.
 */
export const WHITELIST = [
  // --- one-shot defers that re-check liveness before acting -------------------
  {
    file: 'lib/bridge/compaction.js',
    line: 433,
    reason:
      'one-shot 50ms defer of a queued prompt. The callback re-checks ' +
      'state.running/compacting/closed/disposed and pushes the prompt back onto the queue ' +
      'instead of starting it, so a fire after teardown re-queues rather than leaks work. ' +
      'There is no repeating handle to clear.'
  },
  {
    file: 'lib/bridge/sessions.js',
    line: 204,
    reason:
      'one-shot 50ms defer of a queued turn, same shape as compaction.js:433 -- the callback ' +
      'awaits the stale-SDK refresh, re-checks state.running/closed and re-queues when the ' +
      'session is gone. Cannot repeat.' +
      ' (Line moved 180 -> 204 in 0.6.0-W5b without touching this call: the anchor self-heal ' +
      'added 24 lines to handleAgentCreated above it. Same call site, same reasoning.)'
  },
  {
    file: 'lib/bridge/state.js',
    line: 73,
    reason:
      'debounced journal save. This handle must NOT be cleared: the callback sets ' +
      'this.saveTimer = null and persists. saveSoon() is idempotent via its ' +
      'if (this.saveTimer) return guard, and the timer is unref()d so it never holds the ' +
      'process open. Clearing it would drop the pending write.'
  },
  {
    file: 'lib/client/86-row-decoration.js',
    line: 560,
    reason:
      'one-shot 50ms fallback next to requestAnimationFrame(onFrame), which invokes once(); the once() helper self-guards ' +
      'with an early return, so a stray fire after teardown is a no-op and cannot repeat.'
  },
  {
    file: 'lib/client/87-hover-patch.js',
    line: 867,
    reason:
      'one-shot 0ms defer that re-runs a hover attach on the next macrotask; the scheduled work ' +
      'is idempotent and re-reads live DOM state, so running after teardown is benign.'
  },
  {
    file: 'lib/client/56-import-dialog.js',
    line: 100,
    reason: 'one-shot synchronous submit defer inside the dialog effect; the callback only reads current component state.'
  },
  {
    file: 'lib/client/56-import-dialog.js',
    line: 722,
    reason:
      'one-shot scroll defer in scrollRowIntoView(); runs once and re-looks-up the row node at call time. ' +
      '(Line moved 701 -> 722 in the 0.6.0 Wave 1/2 dialog work without touching this call: the ' +
      'select-all/clear/tab helpers above it grew. Same call site, same reasoning.)'
  },
  {
    file: 'lib/client/71-quick-connect.js',
    line: 808,
    reason:
      'one-shot focus restore to the opener after the palette unmounts; target.isConnected is ' +
      'checked before scheduling and focus failures are caught if it unmounts meanwhile. ' +
      '(Line moved 727 -> 808 in the 0.6.0 Wave 1/2 quick-connect work without touching this call.)'
  },
  {
    file: 'lib/client/71-quick-connect.js',
    line: 924,
    reason:
      'one-shot deferred item.run() after the palette closes, so a dialog opened from the palette ' +
      'does not compete with it for focus; the callback checks item.run before invoking it. ' +
      '(Line moved 841 -> 924 in the 0.6.0 Wave 1/2 quick-connect work without touching this call.)'
  },
  {
    file: 'lib/client/35-ui-primitives.js',
    line: 841,
    reason:
      '1500ms "copied" flash reset. The handle is intentionally not kept: the timer only calls ' +
      'setCopied(false), component unmount already drops that state, and a late fire is a no-op. ' +
      '(Line moved 744 -> 841 in the 0.6.0 Wave 1/2 design-system work; the handled ' +
      'copyFailureNotice timer next to it is a different, properly disposed timer.)'
  },
  {
    file: 'packages/files/client/15-atoms.js',
    line: 444,
    reason:
      'split-package copy of the exact PathLabel copy-flash timer whitelisted above for ' +
      'lib/client/35-ui-primitives.js:841 (the atoms part is lifted verbatim from the aggregate ' +
      'during the 0.6.0 split). Kept as the same reviewed shape, not a new exemption: the timer only ' +
      'calls setCopied(false) and unmount already drops that state. ' +
      '(Line moved 368 -> 444 with the rest of the copied atoms part.)'
  },
  // --- listeners on nodes that live and die with the row/button they sit on ---
  {
    file: 'lib/client/86-row-decoration.js',
    line: 361,
    reason:
      'click listener on a <button> created per render inside rowTerminalActionButton() and ' +
      'appended into the DSH row. The node is never retained by this module and no ' +
      'removeEventListener target exists: the listener dies with the detached row DOM, and the ' +
      'handler closes over no timer, observer or subscription.'
  },
  {
    file: 'lib/client/86-row-decoration.js',
    line: 459,
    reason:
      'same pattern as line 361 for the row "view files" button: fresh node per render, listener ' +
      'goes with the row DOM, handler holds no disposable resource.'
  },
  {
    file: 'lib/client/86-row-decoration.js',
    line: 464,
    reason:
      'same per-row DOM lifecycle as the view-files button: the new-task listener ' +
      'dies with its detached button and owns no timer, observer or subscription.'
  }
]

/**
 * Structural exemptions: shapes that cannot leak by construction. They are
 * reported in the ledger (so the reader can see they were considered) but they
 * are never violations and never need a whitelist entry -- adding one would just
 * be noise that hides the entries that do need review.
 */
export const STRUCTURAL_EXEMPTIONS = {
  sleep: 'fire-and-forget delay inside a Promise; the caller awaits it and cancels via its own signal',
  once: '{ once: true } listener is detached by the platform after it fires'
}

/**
 * A whole-file skip is only legitimate for a file that is not hand-written
 * source: generated artifacts and vendored (copied-verbatim) blobs.
 */
const ARTIFACT_ALLOWED = new Set([
  'lib/client.js',
  'lib/client/05-vendor-xterm.js',
  'lib/client/31-styles-vendor.js',
  'packages/terminal/client.js',
  'packages/files/client.js',
  'packages/client/client.js'
])

const TIMER_WITH_NAME = /(?:\b(?:window|globalThis)\s*\.\s*)?\b(setInterval|setTimeout)\s*\(/gu
const CLEAR_FOR = { setInterval: /clearInterval\s*\(/u, setTimeout: /clearTimeout\s*\(/u }
const FRAME_REQUEST = /(?:\b(?:window|globalThis)\s*\.\s*)?\brequestAnimationFrame\s*\(/gu
const FRAME_CANCEL = /cancelAnimationFrame\s*\(/u
const OBSERVER_NEW = /\bnew\s+(MutationObserver|ResizeObserver|IntersectionObserver)\s*\(/gu
const DISCONNECT = /\.disconnect\s*\(/u
const ADD_LISTENER = /\.addEventListener\s*\(\s*(['"])([^'"]+)\1/gu
const REMOVE_LISTENER = /\.removeEventListener\s*\(\s*(['"])([^'"]+)\1/gu
const ONCE_OPTION = /\{\s*once:\s*true\s*\}/u

/**
 * The handle must be kept: assigned to a variable/property, declared, or pushed
 * onto a collection. A bare statement or `void setTimeout(...)` keeps nothing and
 * can never be cleared, which is exactly the "裸 setInterval" the rule forbids.
 *
 * The `const|let|var` form is listed first because `const timer = setTimeout(...)`
 * is the most common captured shape in this codebase -- reading it as "discarded"
 * would make the gate useless.
 */
const CAPTURED_FORMS = [
  /^(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=(?!=)/u, // const timer = ...
  /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*=(?!=)/u, // timer = ..., state.timer = ..., a.b.c = ...
  /^(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*$/u,
  /^return\s/u,
  /^\S+\.(?:push|add|set)\s*\(/u // timers.push(...), liveTimers.add(...)
]

/**
 * Tokens after which a `/` opens a regular expression literal rather than a
 * division. Same table and reasoning as `scanMultilineLiteral` in
 * scripts/build-client.mjs: `)` and `]` are operands (division), while `}` is
 * read as the end of a block, the more common case in this codebase.
 */
const REGEX_AFTER = new Set([
  '(', '[', '{', '}', ';', ',', ':', '?', '!', '&', '|',
  '=', '+', '-', '*', '/', '%', '^', '~', '<', '>', '=>'
])

/** Keywords after which a `/` opens a regular expression literal. */
const REGEX_AFTER_WORD = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await'
])

/** Whether a `/` seen right after `token` can begin a regex literal. */
function regexCanStart(token) {
  return token === '' || REGEX_AFTER.has(token) || REGEX_AFTER_WORD.has(token)
}

/**
 * One pass over the source that classifies every byte as code, comment,
 * string/template or regex, and returns the two views the rules need:
 *
 *   * `prose` -- comments blanked, literals intact. Event names have to survive
 *     for the listener rule: `addEventListener('focusin')` is matched by name.
 *   * `code`  -- comments *and* literals blanked. A `setTimeout` spelled inside a
 *     remote-command template (lib/preflight.js, lib/remote/deploy.js) is Node
 *     code running on the far side of an SSH connection, not a timer this
 *     process creates; demanding a clearTimeout for it would be an unfixable
 *     finding, which is the fastest way to get a gate muted.
 *
 * Masking used to be two independent regex passes (comments, then strings), and
 * whichever ran first the other one's syntax could forge it. A `'//'` inside a
 * real string -- 87-hover-patch.js builds a terminal address with one -- read as
 * a line comment, which blanked the closing quote, left the string open and
 * blinded every rule for the rest of the file; running strings first instead
 * lets an apostrophe in prose ("don't", "client's") do the same. A single
 * scanner cannot be forged from either side, because it never looks at a `//` or
 * a quote out of context.
 *
 * Both outputs are the same length as `source` and keep every newline, so
 * reported line numbers and the column offsets used by the rules stay exact.
 *
 * Regex literals are tracked (with `[...]` classes, so a `/` inside a class does
 * not end them) because a quote in a character class -- `/['()*]/gu` in
 * lib/routes/files-extra.js -- otherwise opens a phantom string. A misparse of
 * regex-versus-division is bounded to its own line: both strings and regexes are
 * closed at an unescaped newline, which JavaScript requires anyway, so a stray
 * quote can no longer swallow the rest of the file.
 *
 * @param {string} source
 * @returns {{ prose: string, code: string }}
 */
function maskSource(source) {
  const prose = []
  const code = []
  const exprStack = [] // `${` interpolation nesting inside template literals
  let mode = 'code' // code | line | block | single | double | template | regex
  let regexClass = false
  let lastToken = ''
  let at = 0

  const blank = (char) => (char === '\n' ? '\n' : ' ')
  /** Code: visible in both views. */
  const keep = (char) => {
    prose.push(char)
    code.push(char)
  }
  /** Comment: blanked for every rule. */
  const hide = (char) => {
    prose.push(blank(char))
    code.push(blank(char))
  }
  /** Literal payload: prose keeps it, the code view does not. */
  const literal = (char) => {
    prose.push(char)
    code.push(blank(char))
  }
  /** Consume `\x` inside a literal as one unit, newline included. */
  const escapePair = () => {
    literal(source[at])
    if (at + 1 < source.length) literal(source[at + 1])
    at += 2
  }
  const closeLiteral = (char) => {
    keep(char)
    mode = 'code'
    lastToken = '<value>'
    at += 1
  }

  while (at < source.length) {
    const char = source[at]

    if (mode === 'line') {
      if (char === '\n') {
        keep(char)
        mode = 'code'
      } else hide(char)
      at += 1
      continue
    }
    if (mode === 'block') {
      if (char === '*' && source[at + 1] === '/') {
        hide(char)
        hide(source[at + 1])
        mode = 'code'
        at += 2
        continue
      }
      hide(char)
      at += 1
      continue
    }
    if (mode === 'single' || mode === 'double') {
      if (char === '\\') {
        escapePair()
        continue
      }
      // A quoted string cannot span a raw newline, so closing it here is what
      // JavaScript does too -- and it keeps one stray apostrophe from blinding
      // the rest of the file.
      if (char === (mode === 'single' ? "'" : '"') || char === '\n') {
        closeLiteral(char)
        continue
      }
      literal(char)
      at += 1
      continue
    }
    if (mode === 'template') {
      if (char === '\\') {
        escapePair()
        continue
      }
      if (char === '`') {
        closeLiteral(char)
        continue
      }
      // `${ ... }` is ordinary code again: lib/preflight.js interpolates real
      // local values into remote-command text and those must stay visible.
      if (char === '$' && source[at + 1] === '{') {
        keep(char)
        keep(source[at + 1])
        exprStack.push(1)
        mode = 'code'
        lastToken = ''
        at += 2
        continue
      }
      literal(char)
      at += 1
      continue
    }
    if (mode === 'regex') {
      if (char === '\\') {
        escapePair()
        continue
      }
      if (char === '\n') {
        // Unterminated: almost certainly a division read as a regex. Recover at
        // the line end so the misparse costs one line, not the whole file.
        regexClass = false
        closeLiteral(char)
        continue
      }
      if (char === '[') {
        regexClass = true
        literal(char)
        at += 1
        continue
      }
      if (char === ']') {
        regexClass = false
        literal(char)
        at += 1
        continue
      }
      if (char === '/' && !regexClass) {
        closeLiteral(char)
        continue
      }
      literal(char)
      at += 1
      continue
    }

    // Ordinary code.
    if (char === '\n' || char === ' ' || char === '\t' || char === '\r') {
      keep(char)
      at += 1
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      keep(char)
      mode = char === "'" ? 'single' : char === '"' ? 'double' : 'template'
      at += 1
      continue
    }
    if (char === '/') {
      if (source[at + 1] === '/') {
        hide(char)
        hide(source[at + 1])
        mode = 'line'
        at += 2
        continue
      }
      if (source[at + 1] === '*') {
        hide(char)
        hide(source[at + 1])
        mode = 'block'
        at += 2
        continue
      }
      if (regexCanStart(lastToken)) {
        keep(char)
        mode = 'regex'
        regexClass = false
        at += 1
        continue
      }
      keep(char)
      lastToken = '/'
      at += 1
      continue
    }
    if (char === '=' && source[at + 1] === '>') {
      keep(char)
      keep(source[at + 1])
      lastToken = '=>'
      at += 2
      continue
    }
    if (/[A-Za-z_$]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[A-Za-z0-9_$]/u.test(source[end])) end += 1
      for (let index = at; index < end; index += 1) keep(source[index])
      lastToken = source.slice(at, end)
      at = end
      continue
    }
    if (/[0-9]/u.test(char)) {
      let end = at + 1
      while (end < source.length && /[0-9A-Za-z_.]/u.test(source[end])) end += 1
      for (let index = at; index < end; index += 1) keep(source[index])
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
    keep(char)
    lastToken = char
    at += 1
  }

  return { prose: prose.join(''), code: code.join('') }
}

/**
 * Some call sites assign the handle inside a guard on the same line, e.g.
 * `if (!stopped) timer = setTimeout(tick, delay)` (36-job-polling.js). The head
 * does not *start* with the assignment, so look for one anywhere before the call.
 */
function capturesAnywhere(head) {
  return /(?:^|[\s(;{])(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=(?!=)/u.test(head) ||
    /(?:^|[\s(;{])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*=(?!=)/u.test(head)
}

/** Is the call part of a fire-and-forget delay inside a promise being awaited? */
function isDeferredSleep(line, offset) {
  const before = line.slice(0, offset)
  return /new\s+Promise\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{?\s*$/u.test(before) ||
    /Promise\s*\(/u.test(before)
}

export function isWhitelisted(file, line, kind) {
  return WHITELIST.find(
    (entry) => entry.file === file && entry.line === line && (!entry.kind || entry.kind === kind)
  )
}

/**
 * Scan one file's source.
 * @param {string} file repo-relative path, always POSIX separators
 * @returns {{violations: object[], exempt: object[]}}
 */
export function scanSource(file, source) {
  const violations = []
  const exempt = []
  // Comments are blanked for every rule; strings only for the timer rule, so
  // event names inside `addEventListener('focusin')` survive. Both views come
  // out of one scan (see maskSource): masking comments and strings in two
  // independent passes let whichever ran second be forged by the other's
  // syntax, and the gate went blind for the rest of the file.
  const masked = maskSource(source)
  const all = masked.prose
  const codeAll = masked.code
  const lines = all.split('\n')
  const codeLines = codeAll.split('\n')
  const rawLines = source.split('\n')

  // A file that never clears anything can be rejected in one pass; the per-line
  // rules below still run so every offending line is reported, not just the first.
  const hasAnyClear = /clear(?:Interval|Timeout)\s*\(/u.test(codeAll)
  const hasFrameCancel = FRAME_CANCEL.test(codeAll)
  const hasDisconnect = DISCONNECT.test(all)
  const removedEvents = new Set()
  for (const match of all.matchAll(REMOVE_LISTENER)) removedEvents.add(match[2])

  const build = (line, kind, name, detail) => {
    const snippet = (rawLines[line - 1] ?? '').trim()
    const entry = {
      file,
      line,
      kind,
      snippet: snippet.length > 140 ? `${snippet.slice(0, 140)}...` : snippet,
      detail
    }
    if (name !== undefined) entry.name = name
    return entry
  }

  // A violation unless the whitelist excuses it by exact file + line.
  const report = (line, kind, name, detail) => {
    const entry = build(line, kind, name, detail)
    const white = isWhitelisted(file, line, kind)
    if (white) {
      entry.reason = white.reason
      exempt.push(entry)
    } else {
      violations.push(entry)
    }
  }

  // A shape that cannot leak: recorded for the ledger, never a violation.
  const note = (line, kind, name, shape) => {
    const entry = build(line, kind, name, STRUCTURAL_EXEMPTIONS[shape])
    entry.shape = shape
    exempt.push(entry)
  }

  for (const [index, line] of lines.entries()) {
    const lineNo = index + 1
    const codeLine = codeLines[index] ?? ''

    // Timers come from the string-masked view: a `setTimeout` spelled inside a
    // template literal is remote code, not a call this process makes.
    for (const match of codeLine.matchAll(TIMER_WITH_NAME)) {
      const kind = match[1]

      // `r.setTimeout(8000, ...)` is a socket method, not the global timer; the
      // same goes for `s.setTimeout(...)` in the remote probe code. A preceding
      // `.` means this is somebody else's method and there is no handle to clear.
      // (`window.setTimeout` is consumed by TIMER_WITH_NAME itself, so a leading
      // dot here always means a method call on another object.)
      if (codeLine[match.index - 1] === '.') continue

      // Shape 1: awaited sleep -- the handle is deliberately discarded.
      if (isDeferredSleep(codeLine, match.index)) {
        note(lineNo, 'timer', kind, 'sleep')
        continue
      }
      const head = codeLine.slice(0, match.index).trim()
      const captured = CAPTURED_FORMS.some((pattern) => pattern.test(head)) || capturesAnywhere(head)
      if (captured && (CLEAR_FOR[kind].test(codeAll) || hasAnyClear)) continue
      if (captured) {
        report(
          lineNo,
          'timer',
          kind,
          `handle is kept but the file never calls clear${kind === 'setInterval' ? 'Interval' : 'Timeout'}()`
        )
      } else {
        report(lineNo, 'timer', kind, `return value is discarded (bare ${kind}); the handle can never be cleared`)
      }
    }

    // Same reasoning as the timer rule, for the frame queue: a pending frame
    // fires once, but a request made just before teardown still runs its
    // callback against a disposed module (86-row-decoration.js re-ran a fetch
    // and wrote into detached rows). A kept handle plus a cancelAnimationFrame
    // in the file is the disposer; a bare request can never be cancelled.
    for (const match of codeLine.matchAll(FRAME_REQUEST)) {
      if (codeLine[match.index - 1] === '.') continue
      const head = codeLine.slice(0, match.index).trim()
      const captured = CAPTURED_FORMS.some((pattern) => pattern.test(head)) || capturesAnywhere(head)
      if (captured && hasFrameCancel) continue
      report(
        lineNo,
        'frame',
        'requestAnimationFrame',
        captured
          ? 'handle is kept but the file never calls cancelAnimationFrame()'
          : 'return value is discarded (bare requestAnimationFrame); the frame can never be cancelled'
      )
    }

    for (const match of line.matchAll(OBSERVER_NEW)) {
      if (hasDisconnect) continue
      report(lineNo, 'observer', match[1], `no .disconnect() anywhere in the file`)
    }

    for (const match of line.matchAll(ADD_LISTENER)) {
      const eventName = match[2]
      // `{ once: true }` listeners are detached by the platform after one fire.
      if (ONCE_OPTION.test(line)) {
        note(lineNo, 'listener', eventName, 'once')
        continue
      }
      if (removedEvents.has(eventName)) continue
      report(lineNo, 'listener', eventName, `no removeEventListener('${eventName}') in the file`)
    }
  }

  return { violations, exempt }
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
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'vendor') continue
      walk(abs, out)
      continue
    }
    if (entry.isFile() && /\.(?:m?js)$/u.test(entry.name)) out.push(abs)
  }
  return out
}

/**
 * The split packages' hand-written client part directories that exist under
 * `<root>/packages/<name>/client` (0.6.0 split, same part layout as lib/client).
 */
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

/**
 * Audit the repository (or `clientDir` + `hostDir`, for tests with fixtures).
 * @returns {{ files: string[], violations: object[], exempt: object[] }}
 */
export function auditTimers({ root = repoRoot, clientDir, hostDir } = {}) {
  const clientDirs = clientDir ? [clientDir] : [join(root, 'lib', 'client'), ...packageClientDirs(root)]
  const hostDirs = hostDir ? [hostDir] : [join(root, 'lib'), join(root, 'packages')]
  const partDirSet = new Set(clientDirs)

  const abs = []
  for (const parts of clientDirs) {
    for (const entry of readdirSync(parts, { withFileTypes: true })) {
      if (entry.isFile() && /\.js$/u.test(entry.name)) abs.push(join(parts, entry.name))
    }
  }
  for (const host of hostDirs) {
    for (const file of walk(host, [])) {
      // The split packages' `client/` trees are scanned as parts above, not as
      // host code (they are browser shards with their own artifact rules).
      if (partDirSet.has(dirname(file))) continue
      // `lib/client.js` is the bundle; keep it only so the ledger below can prove
      // it is deliberately skipped rather than silently missed.
      if (!abs.includes(file)) abs.push(file)
    }
  }

  const relPaths = abs.map((file) => relPath(root, file)).sort()
  const violations = []
  const exempt = []
  // Iterate the absolute paths: `files` is repo-relative for display, but
  // reading/statting it directly would resolve against the process cwd, which is
  // only `root` by coincidence. A fixture root would silently scan nothing.
  for (const file of abs) {
    const relativePath = relPath(root, file)
    if (WHOLE_FILE_WHITELIST.some((entry) => entry.file === relativePath)) continue
    let stat
    try {
      stat = statSync(file)
    } catch {
      continue
    }
    if (!stat.isFile()) continue
    const scanned = scanSource(relativePath, readFileSync(file, 'utf8'))
    violations.push(...scanned.violations)
    exempt.push(...scanned.exempt)
  }

  return { files: relPaths, violations, exempt }
}

const LABEL = { timer: 'timer', frame: 'frame', observer: 'observer', listener: 'listener' }

export function formatFindings(violations) {
  return violations
    .map((item) => {
      const subject = item.name ? `${LABEL[item.kind]} ${item.name}` : LABEL[item.kind]
      return `  ${item.file}:${item.line}  ${subject} — ${item.detail}\n      ${item.snippet}`
    })
    .join('\n')
}

/** Guard the whitelist itself: no blanket file exemptions for real source. */
export function checkWhitelistShape() {
  const errors = []
  for (const entry of WHOLE_FILE_WHITELIST) {
    if (!entry.reason || entry.reason.length < 20) errors.push(`whole-file entry ${entry.file} has no real reason`)
    if (!ARTIFACT_ALLOWED.has(entry.file)) {
      errors.push(`whole-file exemption ${entry.file} is not a known build artifact — use a line-level entry instead`)
    }
  }
  for (const entry of WHITELIST) {
    if (!entry.file || !Number.isInteger(entry.line)) errors.push(`whitelist entry ${JSON.stringify(entry)} needs file + line`)
    if (!entry.reason || entry.reason.length < 20) errors.push(`whitelist entry ${entry.file}:${entry.line} has no real reason`)
  }
  return errors
}

/**
 * Whitelist rot check. An entry that no longer matches a finding means the code
 * moved, was fixed, or the detector learned to understand it — in all three
 * cases the entry is now a lie that would hide a future real violation at that
 * line. Fail instead of letting the list grow stale.
 *
 * @returns {string[]} human-readable rot descriptions
 */
export function checkWhitelistFreshness(exempt = auditTimers().exempt) {
  const matched = new Set(exempt.filter((item) => item.reason && !item.shape).map((item) => `${item.file}:${item.line}`))
  return WHITELIST.filter((entry) => !matched.has(`${entry.file}:${entry.line}`)).map(
    (entry) => `${entry.file}:${entry.line} — no finding here any more (line moved, fixed, or now understood). Remove or relocate this entry.`
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const shapeErrors = checkWhitelistShape()
  if (shapeErrors.length) {
    console.error(`timers: the whitelist is malformed:\n  ${shapeErrors.join('\n  ')}`)
    process.exit(1)
  }
  const { files, violations, exempt } = auditTimers()
  const rot = checkWhitelistFreshness(exempt)
  if (rot.length) {
    console.error(`timers: stale whitelist entry/entries:\n  ${rot.join('\n  ')}`)
    process.exit(1)
  }
  if (violations.length) {
    console.error(
      `timers: ${violations.length} uncleaned timer/observer/listener(s) — add a disposer or a reasoned whitelist entry:\n` +
        formatFindings(violations)
    )
    process.exit(1)
  }
  const structural = exempt.filter((item) => item.shape).length
  console.log(
    `timers: ${files.length} file(s) scanned, ${exempt.length} exemption(s) ` +
      `(${WHITELIST.length} reasoned, ${structural} structural, ${WHOLE_FILE_WHITELIST.length} whole-file artifact), 0 uncleaned`
  )
}
