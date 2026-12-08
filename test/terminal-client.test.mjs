// Static contract tests for the terminal client half (spec D.4/D.5).
//
// The browser parts are concatenated into one classic script inside the DSH
// carrier and cannot be imported by Node, so these tests read the sources and
// assert the pieces the spec pins: address shape, tab registration, the poll
// scheduler's invariants, xterm options/theme, clipboard chords, the status bar
// copy and the shared style/i18n gates for the new part numbers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = join(here, '..', 'lib', 'client')
const read = (name) => readFileSync(join(clientDir, name), 'utf8')

const TAB = read('61-terminal-tab.js')
const VIEW = read('63-terminal-view.js')
const STYLE = read('32-styles-terminal.js')
const SOURCES = { '61-terminal-tab.js': TAB, '63-terminal-view.js': VIEW }

/** Slice one `function name(...) { ... }` or `const name = (...) => { ... }` out of a part. */
function extractFunction(source, name) {
  const patterns = [
    new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu'),
    new RegExp(`^[ \\t]*(?:const|let) ${name} = (?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*) => \\{`, 'mu')
  ]
  let match = null
  for (const pattern of patterns) {
    match = pattern.exec(source)
    if (match) break
  }
  assert.ok(match, `missing function ${name}`)
  let index = source.indexOf('{', match.index)
  let depth = 0
  for (; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        index += 1
        break
      }
    }
  }
  return source.slice(match.index, index)
}

/** `{ key: 'value' }` object literal at `const NAME =`, evaluated in Node. */
function extractObjectLiteral(source, name) {
  const start = source.indexOf(`const ${name} = {`)
  assert.ok(start >= 0, `missing const ${name}`)
  const from = source.indexOf('{', start)
  let depth = 0
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return new Function(`return (${source.slice(from, index + 1)})`)()
    }
  }
  throw new Error(`unterminated object literal ${name}`)
}

/** Keys added to one DICT half through `Object.assign(DICT.<lang>, {...})`. */
function dictKeys(lang) {
  const keys = new Set()
  const marker = `Object.assign(DICT.${lang}, {`
  let from = 0
  for (;;) {
    const start = TAB.indexOf(marker, from)
    if (start < 0) break
    const open = TAB.indexOf('{', start + marker.length - 1)
    let depth = 0
    let end = open
    for (; end < TAB.length; end += 1) {
      const char = TAB[end]
      if (char === '{') depth += 1
      else if (char === '}') {
        depth -= 1
        if (depth === 0) break
      }
    }
    for (const match of TAB.slice(open, end).matchAll(/'([^']+)':/gu)) keys.add(match[1])
    from = end
  }
  return keys
}

/** Names a part binds at factory top level with `const`/`let`. */
function topLevelDeclarations(source, keyword) {
  const names = []
  for (const match of source.matchAll(new RegExp(`^[ \\t]{4}${keyword} ([A-Za-z_$][\\w$]*)`, 'gmu'))) names.push(match[1])
  return names
}

/** Class tokens used in `className:` literals, mirroring scripts/classes.mjs. */
function usedClasses(source) {
  const names = new Set()
  for (const match of source.matchAll(/className:\s*(?:`([^`]*)`|'([^']*)'|"([^"]*)")/gu)) {
    for (const token of String(match[1] ?? match[2] ?? match[3] ?? '').split(/[\s${}?:]+/u)) {
      if (/^(?:rem|sshR)-[a-zA-Z0-9-]+$/u.test(token) && !token.endsWith('-')) names.add(token)
    }
  }
  return names
}

test('the three terminal parts keep their spec numbering and header', () => {
  assert.match(TAB, /^\/\/ part: 61-terminal-tab -- terminal tab type/u)
  assert.match(VIEW, /^\/\/ part: 63-terminal-view -- xterm view/u)
  assert.match(STYLE, /^\/\/ part: 32-styles-terminal -- terminal tab shell/u)
  // Build order: the stylesheet part precedes the components that own it.
  assert.ok('32-styles-terminal.js' < '61-terminal-tab.js')
  assert.ok('61-terminal-tab.js' < '63-terminal-view.js')
})

test('the terminal address is prefix + host + session + cwd, with no title', () => {
  const prefix = TAB.match(/const TERMINAL_ADDRESS_PREFIX = '([^']+)'/u)[1]
  assert.equal(prefix, 'dsh-resource://ssh-terminal/')
  const address = new Function('TERMINAL_ADDRESS_PREFIX', `return (${extractFunction(TAB, 'terminalAddress')})`)(prefix)
  const parse = new Function('TERMINAL_ADDRESS_PREFIX', `return (${extractFunction(TAB, 'parseTerminalAddress')})`)(prefix)

  const coords = { hostId: 'host/1', sessionId: 'pty 2', cwd: 'C:\\项目\\app' }
  const built = address(coords.hostId, coords.sessionId, coords.cwd)
  assert.ok(built.startsWith(prefix))
  assert.equal(built.slice(prefix.length).split('/').length, 3)
  assert.deepEqual(parse(built), coords)

  // Empty session id means "create on first mount" and still round-trips.
  const fresh = address(coords.hostId, '', '/srv/app')
  assert.deepEqual(parse(fresh), { hostId: 'host/1', sessionId: '', cwd: '/srv/app' })
})

test('malformed terminal addresses are rejected instead of guessed', () => {
  const prefix = TAB.match(/const TERMINAL_ADDRESS_PREFIX = '([^']+)'/u)[1]
  const parse = new Function('TERMINAL_ADDRESS_PREFIX', `return (${extractFunction(TAB, 'parseTerminalAddress')})`)(prefix)
  assert.equal(parse(''), null)
  assert.equal(parse('dsh-resource://files/host/session/cwd'), null)
  assert.equal(parse(prefix), null)
  assert.equal(parse(`${prefix}a/b`), null)
  assert.equal(parse(`${prefix}a/b/c/d`), null)
  assert.equal(parse(`${prefix}/b/c`), null, 'empty host id is not a valid terminal')
  assert.equal(parse(`${prefix}a/b/`), null, 'empty cwd is not a valid terminal')
  assert.equal(parse(`${prefix}%E0%A4%A/b/c`), null, 'bad percent-encoding is rejected')
})

test('D.4 registration: tab type, body/title slots, close handler', () => {
  assert.match(TAB, /const TERMINAL_TAB_ID = 'dsh-ssh-remote-terminal'/u)
  assert.match(TAB, /const TERMINAL_KIND = 'dsh-ssh-remote-terminal'/u)
  assert.match(TAB, /patterns: \[`\$\{TERMINAL_ADDRESS_PREFIX\}\*\*`\]/u)
  assert.match(TAB, /canOpen: \(address\) => parseTerminalAddress\(address\) !== null/u)
  assert.match(TAB, /title: terminalTabTitle/u)
  assert.match(TAB, /keepMounted: true/u)
  assert.match(TAB, /priority: 'extension'/u, 'a third-party tab type must stay in the extension band')
  assert.match(TAB, /registerCloseHandler\(TERMINAL_KIND, terminalTabCloseHandler\)/u)
  for (const slot of ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title']) {
    assert.ok(TAB.includes(`slots.inject('${slot}'`), `missing slot injection for ${slot}`)
    assert.ok(TAB.includes(`name: '${slot}'`), `missing slot registration for ${slot}`)
  }
  assert.match(TAB, /const TERMINAL_TAB_RETRY_MS = 250/u)
  assert.match(TAB, /const TERMINAL_TAB_ATTEMPTS = 40/u)
})

test('D.4 open entry retries 12x120ms and prefers openResource', () => {
  assert.match(TAB, /const TERMINAL_OPEN_RETRY_MS = 120/u)
  assert.match(TAB, /const TERMINAL_OPEN_ATTEMPTS = 12/u)
  assert.match(TAB, /openRemoteTerminal\(options\)/u)
  assert.match(TAB, /options\?\.hostId/u)
  assert.match(TAB, /options\?\.cwd/u)
  assert.match(TAB, /options\?\.sessionId/u)
  assert.match(TAB, /right\.openResource\(address, \{ kind: TERMINAL_KIND \}\)/u)
  assert.match(TAB, /right\.openTab\(TERMINAL_KIND, \{ params: \{ hostId, cwd, sessionId \} \}\)/u)
  assert.match(TAB, /setTimeout\(show, TERMINAL_OPEN_RETRY_MS\)/u)
})

test('closing the DSH tab closes the remote session and only warns on failure', () => {
  assert.match(TAB, /terminalFetchJson\('POST', '\/ssh-remote\/terminal\/close', \{ id \}, \{ timeoutMs: 10000 \}\)/u)
  assert.match(TAB, /\.catch\(\(error\) => console\.warn\('\[dsh-ssh-remote\] closing the terminal failed', error\)\)/u)
  // Unmounting the view must not close the session: only the tab close handler does.
  assert.equal(VIEW.includes('/ssh-remote/terminal/close'), false)
})

test('D.5 xterm options: blink, spring-13 font, contrast, 5000 scrollback', () => {
  assert.match(VIEW, /new XTerm\(\{/u)
  assert.match(VIEW, /cursorBlink: true/u)
  assert.match(VIEW, /fontSize: settings\.fontSize/u)
  assert.match(VIEW, /fontFamily: settings\.fontFamily/u)
  assert.match(VIEW, /minimumContrastRatio: 4\.5/u)
  assert.match(VIEW, /scrollback: 5000/u)
  assert.match(VIEW, /allowProposedApi: false/u)
  assert.match(VIEW, /theme: terminalThemeFromCss\(host\)/u)
  assert.match(VIEW, /const TERMINAL_DEFAULT_FONT_SIZE = 13/u)
  assert.match(VIEW, /ui-monospace, SFMono-Regular, Menlo, Consolas, monospace/u)
  // The shell ThemePresenter writes the Settings values as body custom props.
  assert.match(VIEW, /getPropertyValue\('--dsh-terminal-font-size'\)/u)
  assert.match(VIEW, /getPropertyValue\('--dsh-font-family-terminal'\)/u)
  assert.match(VIEW, /terminalFontSettings\(host\)/u)
})

test('the terminal theme keeps the 16 ANSI colors and derives the rest from CSS', () => {
  const palette = extractObjectLiteral(VIEW, 'TERMINAL_ANSI_PALETTE')
  const names = Object.keys(palette)
  assert.deepEqual(names, [
    'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow',
    'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'
  ])
  for (const [name, value] of Object.entries(palette)) assert.match(value, /^#[0-9a-f]{6}$/u, `ANSI ${name}`)
  // Everything outside the ANSI-16 comes from the container's computed style.
  assert.match(VIEW, /\.\.\.TERMINAL_ANSI_PALETTE,/u)
  const themeFn = extractFunction(VIEW, 'terminalThemeFromCss')
  for (const slot of ['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground', 'selectionForeground', 'selectionInactiveBackground']) {
    assert.ok(new RegExp(`(?:^|\\s)${slot}[,:]`, 'u').test(themeFn), `missing theme slot ${slot}`)
  }
  assert.match(VIEW, /window\.getComputedStyle/u)
})

test('the theme object rebuilds on shell/OS theme flips without recreating the terminal', () => {
  assert.match(VIEW, /new MutationObserver\(schedule\)/u)
  assert.match(VIEW, /attributeFilter: attributes/u)
  // The shell marks dark mode on <body> and the preference source on the root;
  // Settings writes tokens/fonts as body inline style. All three flip the theme.
  assert.ok(VIEW.includes("'data-ds-dark-theme'"), 'dark mode attribute is data-ds-dark-theme')
  assert.ok(VIEW.includes("'data-ds-theme-source'"), 'preference source attribute is data-ds-theme-source')
  assert.ok(VIEW.includes("'style'"), 'token/font changes arrive as inline custom properties')
  assert.ok(VIEW.includes("'class'"), 'shell may flip the documentElement class too')
  assert.match(VIEW, /window\.matchMedia\('\(prefers-color-scheme: dark\)'\)/u)
  assert.match(VIEW, /term\.options\.theme = terminalThemeFromCss\(host\)/u)
  assert.equal(VIEW.split('new XTerm(').length - 1, 1, 'only the mount effect may create an xterm')
})

test('fit is debounced, waits for a measurable box, and only sends changed sizes', () => {
  assert.match(VIEW, /const TERMINAL_FIT_DEBOUNCE_MS = 150/u)
  assert.match(VIEW, /new ResizeObserver\(\(\) => scheduleFit\(\)\)/u)
  assert.match(VIEW, /fitAddon\.fit\(\)/u)
  assert.match(VIEW, /if \(geometry\.cols === sentCols && geometry\.rows === sentRows\) return/u)
  assert.match(VIEW, /'\/ssh-remote\/terminal\/resize'/u)
  // First fit happens before the first POST open so the pty is born the right size.
  assert.ok(VIEW.indexOf('measure()\n        if (typeof ResizeObserver') > 0)
  assert.ok(VIEW.indexOf('term.open(host)') < VIEW.lastIndexOf('void createSession()'),
    'the terminal must be mounted and fitted before the first open POST')
})

test('keystrokes batch for 16ms into one base64 input POST', () => {
  assert.match(VIEW, /const TERMINAL_INPUT_BATCH_MS = 16/u)
  assert.match(VIEW, /term\.onData\(\(data\) => scheduleInput\(data\)\)/u)
  assert.match(VIEW, /inputBuffer \+= text/u)
  assert.match(VIEW, /'\/ssh-remote\/terminal\/input'/u)
  assert.match(VIEW, /terminalBytesToBase64\(slice\)/u)
  assert.match(VIEW, /const TERMINAL_INPUT_CHUNK_BYTES = 48 \* 1024/u)
})

test('only Ctrl+Shift+C/V are intercepted; Ctrl+C and IME stay with xterm', () => {
  assert.match(VIEW, /term\.attachCustomKeyEventHandler\(\(event\) =>/u)
  assert.match(VIEW, /if \(!event\.ctrlKey \|\| !event\.shiftKey \|\| event\.altKey \|\| event\.metaKey\) return true/u)
  assert.match(VIEW, /key === 'c'/u)
  assert.match(VIEW, /key === 'v'/u)
  assert.match(VIEW, /term\.getSelection\(\)/u)
  assert.match(VIEW, /terminalWriteClipboard\(selection\)/u)
  assert.match(VIEW, /term\.paste\(text\)/u)
  // No IME interception anywhere in the view effect.
  assert.equal(VIEW.includes('compositionstart'), false)
  assert.equal(VIEW.includes('isComposing'), false)
})

test('the context menu offers copy/paste/clear through the primitives Menu', () => {
  assert.match(VIEW, /function TerminalContextMenu\(props\)/u)
  assert.ok(VIEW.includes('DshUI.Menu'), 'use the primitives Menu when the shell provides it')
  assert.match(VIEW, /anchorPoint: \{ x: point\.x, y: point\.y \}/u)
  assert.match(VIEW, /contextual: true/u)
  assert.match(VIEW, /t\('terminal\.copy'\)/u)
  assert.match(VIEW, /t\('terminal\.paste'\)/u)
  assert.match(VIEW, /t\('terminal\.clear'\)/u)
  assert.match(VIEW, /disabled: !hasSelection/u)
  assert.match(VIEW, /terminalReadClipboard/u)
  // D.5: never let the native menu paint.
  assert.match(VIEW, /event\.preventDefault\(\)\n          event\.stopPropagation\(\)/u)
})

test('the poll loop long-polls foreground tabs and slowly short-polls hidden ones outside the budget', () => {
  assert.match(VIEW, /const TERMINAL_LONG_WAIT_MS = 15000/u)
  assert.match(VIEW, /const TERMINAL_SHORT_WAIT_MS = 1000/u)
  // terminal-background-shortpoll: ~7 s cycle for a hidden tab (~9 reads/min,
  // was ~2 s / ~30 reads/min); the visible tab keeps the 15 s long poll.
  assert.match(VIEW, /const TERMINAL_SHORT_POLL_GAP_MS = 6000/u)
  assert.match(VIEW, /const TERMINAL_POLL_LIMIT = 4/u)
  assert.match(VIEW, /\/ssh-remote\/terminal\/read\?id=\$\{encodeURIComponent\(poller\.sessionId\)\}&cursor=\$\{poller\.cursor\}&waitMs=\$\{waitMs\}/u)
  // One read per session and at most four globally.
  assert.match(VIEW, /if \(poller\.inFlight \|\| poller\.timer \|\| poller\.reconciling\) return/u)
  assert.match(VIEW, /poller\.reconciling = true/u)
  assert.match(VIEW, /poller\.reconciling = false/u)
  assert.match(VIEW, /if \(terminalPollState\.slots >= TERMINAL_POLL_LIMIT\)/u)
  assert.match(VIEW, /pollers?\.waiting = true/u)
  assert.match(VIEW, /t\('terminal\.waiting'\)/u)
  // Background tabs bypass the slot budget: short poll scheduled on a timer.
  assert.match(VIEW, /Hidden tab: one short poll/u)
  // The shared api() helper would abort 15s long polls; the read path owns its
  // own AbortController with waitMs + slack.
  assert.equal(VIEW.includes("api('"), false)
  assert.match(VIEW, /const TERMINAL_READ_TIMEOUT_SLACK_MS = 10000/u)
  assert.match(VIEW, /timeoutMs: waitMs \+ TERMINAL_READ_TIMEOUT_SLACK_MS/u)
  assert.match(VIEW, /function terminalFetchJson\(method, path, body, options = \{\}\)/u)
})

test('the poller subscriber set is iterated as a Set, never with an Array-only method', () => {
  // `terminalCreatePoller` stores `subscribers: new Set()`. Calling `.some()` on
  // that Set threw `TypeError: poller.subscribers.some is not a function` on the
  // very first attach, so no terminal ever got a long poll. Pin both halves: the
  // container stays a Set and the foreground check spreads it first. w7b moved the
  // spread into the pause-independent predicate (terminalPollerWantsForeground),
  // so it survives in exactly one place.
  assert.match(VIEW, /subscribers: new Set\(\)/u)
  assert.equal(VIEW.includes('subscribers.some('), false, 'Set.prototype.some does not exist: spread the Set before .some()')
  const wants = extractFunction(VIEW, 'terminalPollerWantsForeground')
  assert.match(wants, /\[\.\.\.poller\.subscribers\]\.some\(/u)
  // The page pause gate stays in terminalPollerForeground, not in the predicate.
  const foreground = extractFunction(VIEW, 'terminalPollerForeground')
  assert.match(foreground, /terminalPollState\.paused/u)
  assert.match(foreground, /terminalPollerWantsForeground\(poller\)/u)
  // The built bundle is the thing that ships, so it must carry the same shape.
  // (The bundle is rebuilt by root; until then it still carries the pre-w7b
  // inlined spread, which satisfies this whole-file check as well.)
  const bundle = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')
  assert.equal(bundle.includes('subscribers.some('), false, 'the built bundle must carry the spread, not the bare Set call')
  assert.match(bundle, /\[\.\.\.poller\.subscribers\]\.some\(/u)
})

test('reconnects back off 1s..10s and correct output with a snapshot first', () => {
  assert.match(VIEW, /const TERMINAL_RECONNECT_DELAYS = \[1000, 2000, 4000, 8000, 10000\]/u)
  assert.match(VIEW, /t\('terminal\.reconnecting'\)/u)
  assert.match(VIEW, /poller\.reconcilePending = true/u)
  assert.match(VIEW, /\/ssh-remote\/terminal\/snapshot\?id=/u)
  // A reconnect never trusts the stream: it resets from the snapshot.
  assert.match(VIEW, /terminalPollerBroadcast\(poller, 'onReset', terminalSnapshotBase64\(data\.snapshot\), poller\.cursor\)/u)
  assert.match(VIEW, /if \(terminalIsClosedError\(failure\)\)/u)
})

test('a 404 restore shows the closed bar and reopens only on the action', () => {
  const restore = extractFunction(VIEW, 'restoreSession')
  assert.match(restore, /GET', `\/ssh-remote\/terminal\/snapshot\?id=\$\{encodeURIComponent\(id\)\}`/u)
  assert.match(restore, /if \(terminalIsClosedError\(error\)\)/u)
  assert.match(restore, /terminalPurgeSessionAddress\(coords\)/u)
  assert.match(restore, /sessionState = 'closed'/u)
  assert.match(restore, /setLiveStatus\(\{ kind: 'closed' \}\)/u)
  assert.equal(restore.includes('await createSession()'), false, 'refresh never silently starts a new PTY')
  // The bar's 重新打开 action is the only path from closed to a fresh session.
  const reopen = VIEW.slice(VIEW.indexOf('runtimeRef.current.reopen = () => {'), VIEW.indexOf('runtimeRef.current.reopen = () => {') + 600)
  assert.match(reopen, /void createSession\(\)/u)
})

test('page visibility pauses the loop and the resume path catches up from a snapshot', () => {
  assert.match(VIEW, /document\.addEventListener\('visibilitychange', terminalPollState\.onVisibility\)/u)
  // w7b F-02: the remembered foreground state must be computed with a predicate
  // that ignores the page pause. Asking terminalPollerForeground() after setting
  // `paused` always returned false, so the resume branch below was dead code.
  // The behaviour is pinned per scheduler copy in
  // test/0.6.0-w7a-terminal-visibility.test.mjs; this static half keeps the shape.
  const wants = extractFunction(VIEW, 'terminalPollerWantsForeground')
  assert.match(wants, /subscriber\.visible/u)
  assert.equal(wants.includes('terminalPollState.paused'), false, 'the page pause must not change the remembered foreground state')
  assert.match(VIEW, /poller\.pausedForeground = terminalPollerWantsForeground\(poller\)/u)
  assert.match(VIEW, /if \(poller\.pausedForeground\) poller\.reconcilePending = true/u)
  assert.match(VIEW, /if \(poller\.reconcilePending\) \{\n {8}poller\.reconcilePending = false\n {8}void terminalReconcile\(poller\)/u)
  assert.match(VIEW, /try \{ poller\.inFlight\.abort\(\) \} catch/u)
})

test('unmount clears timers, observers and the terminal, and leaves the session alone', () => {
  const cleanup = VIEW.slice(VIEW.indexOf('return () => {', VIEW.indexOf('const onContextMenu')))
  assert.ok(cleanup.includes('clearTimeout(id)'), 'pending timer set is cleared')
  assert.ok(cleanup.includes('resizeObserver.disconnect()'), 'resize observer is disconnected')
  assert.ok(cleanup.includes('stopAppearance()'), 'theme observer is disconnected')
  assert.ok(cleanup.includes('detach()'), 'view detaches from the poller')
  assert.ok(cleanup.includes('term.dispose()'), 'xterm is disposed')
  assert.equal(cleanup.includes('terminalClose'), false)
  assert.equal(cleanup.includes('terminalForgetSession'), false, 'unmount is not a close: the host session survives')
  // The close call lives in the tab part's close handler, which calls the
  // scheduler-level forget first and then POSTs close.
  assert.ok(TAB.includes('void terminalForgetSession(id)'))
  // The last view drops the poller; a remount resyncs with a snapshot instead.
  const detach = extractFunction(VIEW, 'terminalDetachPoller')
  assert.match(detach, /poller\.subscribers\.delete\(delegate\)/u)
  assert.match(detach, /terminalPollers\.delete\(poller\.sessionId\)/u)
  assert.match(detach, /terminalMaybeUninstallPolling\(\)/u)
  // w7b F-04: detach releases the global polling slot like the forget path does;
  // terminalReleaseSlot() clears `slot`, so the aborted read's late release is a
  // no-op instead of decrementing a remounted poller's slot.
  assert.match(detach, /if \(poller\.slot\) terminalReleaseSlot\(poller\)/u)
})

test('the tab body reads the sidebar tab record for address and visibility', () => {
  const body = extractFunction(TAB, 'TerminalTabBody')
  const info = extractFunction(TAB, 'terminalTabInfo')
  assert.match(info, /typeof props\?\.useTabInfo === 'function'/u)
  assert.match(info, /props\.useTabInfo\(\)/u)
  // SidebarRightTabInfo.tab carries contentId, id, actions and a `visible` flag
  // that is false for a background tab even when keepMounted keeps it alive.
  assert.match(body, /tab\?\.visible !== false/u)
  assert.match(body, /tab\?\.contentId/u)
  assert.match(body, /tabId: String\(tab\?\.id \|\| ''\)/u)
  assert.match(body, /tabActions: tab\?\.actions \|\| null/u)
  assert.match(body, /h\(TerminalView, \{/u)
})

test('the status bar only shows when not live and carries the D.5 copy', () => {
  assert.match(VIEW, /const showStatus = statusKind !== 'live'/u)
  assert.match(VIEW, /'sshR-terminal-status'/u)
  assert.match(VIEW, /role: 'status'/u)
  assert.match(VIEW, /t\('terminal\.reopen'\)/u)
  assert.match(VIEW, /t\('terminal\.retryNow'\)/u)
  assert.match(VIEW, /t\('terminal\.dead', \{ code: status\.exitCode \}\)/u)
  assert.match(VIEW, /t\('terminal\.deadUnknown'\)/u)
  assert.match(VIEW, /t\('terminal\.closed'\)/u)
  // 24px, token border, xs font, no absolute colour in the stylesheet.
  assert.match(STYLE, /\.sshR-terminal-status\{[^}]*min-height:24px/u)
  assert.match(STYLE, /\.sshR-terminal-status\{[^}]*border-top:1px solid var\(--dsw-alias-border-l1\)/u)
  assert.match(STYLE, /\.sshR-terminal-status\{[^}]*font:var\(--dsw-font-xs-13\)/u)
  assert.match(STYLE, /\.sshR-terminal\{[^}]*background:var\(--dsw-alias-bg-base\)/u)
  assert.ok(STYLE.includes('flex:1;min-height:0;padding:8px'), 'D.5 body keeps flex:1, min-height:0, padding:8px')
  // content-box keeps FitAddon's computed parent size free of that padding.
  assert.match(STYLE, /\.sshR-terminal-body\{[^}]*box-sizing:content-box/u)
  assert.match(STYLE, /\.sshR-terminal-body \.xterm\{[^}]*height:100%/u)
  assert.match(STYLE, /--dsw-alias-scrollbar-bg-l2/u)
  assert.match(STYLE, /--dsw-alias-scrollbar-hover-l2/u)
})

test('zh/en terminal copy is paired and complete', () => {
  const zh = dictKeys('zh')
  const en = dictKeys('en')
  const terminal = (keys) => [...keys].filter((key) => key.startsWith('terminal.'))
  assert.ok(terminal(zh).length >= 16, `zh terminal keys: ${terminal(zh).length}`)
  assert.deepEqual(terminal(en).sort(), terminal(zh).sort())
  assert.match(TAB, /'terminal\.dead': '远端进程已结束（exit \{code\}）'/u)
  assert.match(TAB, /'terminal\.closed': '会话已结束'/u)
  assert.match(TAB, /'terminal\.reconnecting': '连接中断，正在重连…'/u)
  assert.match(TAB, /'terminal\.waiting': '等待刷新'/u)
  assert.match(TAB, /'terminal\.reopen': '重新打开'/u)
  assert.match(TAB, /'terminal\.retryNow': '立即重试'/u)
})

test('the stylesheet covers every sshR- class the terminal parts build', () => {
  const styled = new Set([...STYLE.matchAll(/\.((?:rem|sshR)-[a-zA-Z0-9-]+)/gu)].map((match) => match[1]))
  assert.match(STYLE, /addCss\(TERMINAL_CSS, 'sshR-terminal'\)/u)
  for (const [name, source] of Object.entries(SOURCES)) {
    for (const token of usedClasses(source)) {
      if (!token.startsWith('sshR-terminal')) continue
      assert.ok(styled.has(token), `${name} builds .${token} without a rule in 32-styles-terminal.js`)
    }
  }
  // Shared primitives reused from the design-system parts are not duplicated here.
  assert.ok(STYLE.includes('sshR-terminal'))
  assert.equal(/addCss\([^)]*'sshR-(btn|menu|empty|scroll)/u.test(STYLE), false)
})

test('the stylesheet only uses DSH tokens and no backtick splits the CSS literal', () => {
  assert.equal(STYLE.includes('#'), false, 'no raw hex colours in the stylesheet part')
  assert.equal(STYLE.includes('oklch('), false)
  assert.equal(STYLE.includes('rgba('), false, 'no raw colour functions in the stylesheet part')
  assert.match(STYLE, /var\(--dsw-/u)
  // A backtick inside the injected CSS template closes the addCss literal early
  // and makes the built bundle fail node --check while the build itself passes.
  // Doc comments above the declaration may use backticks; the CSS body must not.
  const open = STYLE.indexOf('const TERMINAL_CSS = `')
  assert.ok(open >= 0, 'missing the TERMINAL_CSS template literal')
  const body = STYLE.slice(open + 'const TERMINAL_CSS = `'.length, STYLE.indexOf('`', open + 'const TERMINAL_CSS = `'.length))
  assert.equal(body.includes('`'), false, 'no backtick may split the CSS template literal')
  assert.ok(body.includes('.sshR-terminal{'), 'the CSS body carries the terminal rules')
})

test('63 owns the symbols 61 calls and both stay collision-free', () => {
  const owners = new Map()
  for (const [name, source] of Object.entries(SOURCES)) {
    for (const declared of [...topLevelDeclarations(source, 'const'), ...topLevelDeclarations(source, 'let')]) {
      if (owners.has(declared)) assert.equal(owners.get(declared), name, `${declared} declared twice in the concatenated factory`)
      owners.set(declared, name)
    }
  }
  // 61 is concatenated before 63, so everything it borrows must be a hoisted
  // function declaration in 63 (a const would be in its TDZ at call time).
  for (const symbol of ['TerminalView', 'terminalFetchJson', 'terminalForgetSession']) {
    assert.match(VIEW, new RegExp(`^[ \\t]*(?:async )?function ${symbol}\\(`, 'mu'), `${symbol} must be a hoisted function`)
  }
  assert.match(TAB, /h\(TerminalView, \{/u)
  assert.match(TAB, /terminalFetchJson\('POST', '\/ssh-remote\/terminal\/close'/u)
})

test('the panel/row entry point keeps the documented signature and never throws', () => {
  assert.match(TAB, /^[ \t]*function openRemoteTerminal\(options\)/mu)
  assert.match(TAB, /const hostId = String\(options\?\.hostId \|\| ''\)/u)
  assert.match(TAB, /const cwd = String\(options\?\.cwd \|\| ''\)/u)
  assert.match(TAB, /if \(!hostId \|\| !cwd\) return false/u)
  assert.match(TAB, /console\.warn\('\[dsh-ssh-remote\] terminal tab is not available'\)/u)
  // registerTerminalTabs is the integrator hook and returns the uninstall closure.
  assert.match(TAB, /function registerTerminalTabs\(ctx\)/u)
  assert.match(TAB, /return uninstall/u)
  assert.match(TAB, /ctx\.get\('sidebarRightTabs'\)/u)
  assert.match(TAB, /ctx\.get\('slots'\)/u)
  assert.match(TAB, /ctx\.get\('sidebarRight'\)/u)
})

test('titles fall back to「设备 · 目录」and never invent a session', () => {
  const fromMeta = extractFunction(TAB, 'terminalTitleFromMeta')
  // Mirrors lib/terminal.js titleFor(): workspace first, directory otherwise.
  assert.match(fromMeta, /return `\$\{project\.name\} · \$\{device\}`/u)
  assert.match(fromMeta, /return directory \? `\$\{device\} · \$\{directory\}` : device/u)
  const titleFor = extractFunction(TAB, 'terminalTitleFor')
  assert.match(titleFor, /t\('terminal\.title'\)/u)
  assert.match(extractFunction(TAB, 'terminalTabTitle'), /terminalTitleFor\(parseTerminalAddress\(terminalTabAddress\(value\)\)\)/u)
  // No address mutation inside the title readers.
  assert.equal(titleFor.includes('openResource'), false)
  assert.equal(extractFunction(TAB, 'terminalTabTitle').includes('openResource'), false)
})