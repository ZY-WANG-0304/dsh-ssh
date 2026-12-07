// 0.6.0 W4: the file tree and the terminal were the two surfaces that had drifted
// furthest from native DSH. Each drift is pinned below; the client is a set of
// text fragments with no DOM in the test environment, so every assertion is
// either a stylesheet rule or a render-site substring.
//
//   * the transfer queue's `@container` rules could never match: `.sshR-transfers`
//     has no containment ancestor in the files tab (that tab renders outside
//     `.sshR-panel-page`), so the queue's narrow-pane layout was dead CSS;
//   * the queue was also the last child of the scrolling tree, so a running
//     transfer scrolled out of view. The pane now has a fixed tree scroller plus
//     a pinned queue tail, and the pane itself is the containment context;
//   * the tree row used 28px / radius-sm / 14px glyphs / 14px indent and had no
//     selected state — native `e7` rows are 30px / radius-md / 16px / 18px;
//   * `terminalFontFamily` returned the user list verbatim, so a single custom
//     family dropped the app stack (native always appends it);
//   * the terminal theme carried a private dark ground (`#1e1e1e`) and light
//     foreground instead of the theme's own surface/label tokens;
//   * the fallback icon table had `chevronDown` but no `chevronUp`;
//   * the device header was a 24px icon tile in a two-column grid, not the
//     native `Jot` row (bare tinted glyph, wrapping row, 500-weight name).

import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const read = (path) => readFileSync(join(here, '..', path), 'utf8')

const STYLES = read('lib/client/30-styles.js')
const PANEL = read('lib/client/31-styles-panel.js')
const TRANSFERS = read('lib/client/39-styles-transfers.js')
const DEVICE = read('lib/client/53-device-detail.js')
const BROWSER = read('lib/client/62-remote-browser.js')
const VIEW = read('lib/client/63-terminal-view.js')
const TRANSFER_JS = read('lib/client/83-transfers.js')
const FILES = read('lib/client/84-remote-files.js')

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** One `.selector{...}` rule body out of a style shard. */
function rule(source, selector) {
  const match = new RegExp(`^${escape(selector)}\\{([^}]*)\\}`, 'mu').exec(source)
  assert.ok(match, `missing rule for ${selector}`)
  return match[1]
}

/** Slice one `function name(...) { ... }` out of a part (brace-walked). */
function functionSource(source, name) {
  const match = new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `missing function ${name}`)
  // Start at the body brace, not the first `{` after the name: destructured
  // parameters are themselves braces.
  let index = match.index + match[0].length - 1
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

test('the files pane owns containment so the queue @container rules can match', () => {
  // The queue's narrow-pane layout was dead CSS: nothing on the ancestor chain
  // declared containment, and the files tab is not rendered inside
  // `.sshR-panel-page` (which is the only other inline-size context).
  assert.match(rule(STYLES, '.dsh-ssh-files'), /container-type:inline-size/u)
  assert.ok(
    STYLES.includes('.dsh-ssh-files{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;container-type:inline-size;'),
    'the pane must stay a full-height flex column with the containment declaration'
  )
  // Both live narrow-pane blocks are still there; they are only reachable
  // because of the rule above. One stacks the queue row actions, the other
  // stacks the upload footer actions.
  const containerBlocks = [...TRANSFERS.matchAll(/@container \(max-width:560px\)\{([\s\S]*?)\n\}/gu)].map((m) => m[1])
  assert.equal(containerBlocks.length, 2, 'both queue/upload @container blocks survive')
  assert.match(containerBlocks[0], /\.sshR-transfer-retry\{margin-left:34px\}/u)
  assert.match(containerBlocks[1], /\.sshR-upload-actions\{width:100%;justify-content:flex-end;margin-left:0\}/u)
  // Each block has an identical @media twin, which is what made the dead
  // @container copy invisible: the narrow layout still worked via the viewport
  // query, so nothing looked broken.
  const mediaBlocks = [...TRANSFERS.matchAll(/@media \(max-width:560px\)\{([\s\S]*?)\n\}/gu)].map((m) => m[1])
  assert.equal(mediaBlocks.length, 2)
  assert.deepEqual(mediaBlocks, containerBlocks)

  // Side effects of the containment declaration, both deliberate:
  // `inline-size` (never `size`) keeps block-size containment off, so the
  // `height:100%` flex column and the tree's `overflow:auto` still resolve;
  // and the fixed-position file notice is appended to <body>, not rendered
  // inside the pane, so containment cannot trap it in the pane's box.
  assert.doesNotMatch(rule(STYLES, '.dsh-ssh-files'), /container-type:size/u)
  assert.match(FILES, /document\.body\.appendChild\(node\)/u)
  assert.match(FILES, /node\.className = 'sshR-files-notice'/u)
})

test('the queue is pinned outside the tree scroller, not its last child', () => {
  const tree = rule(STYLES, '.dsh-ssh-files-tree')
  const queue = rule(STYLES, '.dsh-ssh-files-queue')
  // Exactly one scroller: the tree. The queue tail is fixed height and scrolls
  // only inside its own 45% cap.
  assert.match(tree, /overflow:auto/u)
  assert.match(tree, /flex:1 1 auto/u)
  assert.match(queue, /flex:0 0 auto/u)
  assert.match(queue, /max-height:45%/u)

  const body = functionSource(FILES, 'RemoteFilesBody')
    .replace(/\/\/[^\n]*/gu, '')
    .replace(/\s+/gu, '')
  // The tree element closes after `rows`, and only then does the queue open —
  // that ordering is what keeps a running transfer visible while the list scrolls.
  assert.ok(
    body.includes("},rows)),h('div',{className:'dsh-ssh-files-queue'},h(TransferQueue,"),
    'the queue must be a sibling after the tree scroller, not a child of it'
  )
  // The rows live in the roles wrapper inside the scroller (UI-A11Y-05); nothing
  // else moved into it. The loading root level is flagged aria-busy (A11Y-05).
  assert.ok(body.includes("h('div',{role:'tree','aria-label':t('files.title'),'aria-busy':treeBusy?'true':undefined,onKeyDown:onTreeKeyDown},rows)"))
  // The tree still renders the same children it always did.
  assert.ok(body.includes("h('div',{className:'dsh-ssh-files-tree'},actions,"))
  assert.ok(body.includes("h(TransferUploadPanel,{hostId,remoteDir:root,onClose:()=>setUploadOpen(false)})"))
  // `data-dsh-ssh-files` stays on the pane root.
  assert.ok(body.includes("h('div',{className:'dsh-ssh-files','data-dsh-ssh-files':root},"))
  // Nothing was added to the queue itself.
  assert.ok(TRANSFER_JS.includes("'data-testid': 'transfer-queue'"))
})

test('the transfer progress bar matches the design-system bar', () => {
  // `.rem-progress-bar` is the plugin's one bar; the queue copy had drifted to
  // 6px with the wrong radius.
  const reference = rule(STYLES, '.rem-progress-bar')
  assert.match(reference, /height:4px/u)
  assert.match(reference, /border-radius:999px/u)

  const bar = rule(TRANSFERS, '.sshR-transfer-bar')
  assert.match(bar, /height:4px/u, 'the queue bar must not be 6px')
  assert.match(bar, /border-radius:999px/u, 'the queue bar is a pill, like the design-system bar')
  assert.doesNotMatch(bar, /radius-sm/u)
})

test('tree rows use the native e7 metrics and a selected state', () => {
  const row = rule(STYLES, '.dsh-ssh-files-row')
  assert.match(row, /height:30px/u, 'native e7 rows are 30px')
  assert.match(row, /border-radius:var\(--dsw-radius-md\)/u, 'native e7 rows are rounded-lg')
  assert.match(row, /padding:0 8px/u, 'native e7 rows are px-2')
  assert.doesNotMatch(row, /height:28px/u, 'the old 28px row is gone')

  // 16px glyphs for both the caret and the type icon.
  assert.match(rule(STYLES, '.dsh-ssh-files-caret'), /width:16px;height:16px/u)
  assert.match(rule(STYLES, '.dsh-ssh-files-icon'), /width:16px;height:16px/u)
  assert.match(functionSource(FILES, 'RemoteFileRow'), /h\(Icon, \{ name: 'chevronRight', size: 16 \}\)/u)
  assert.match(functionSource(FILES, 'RemoteFileRow'), /entry\.dir \? 'folder' : 'file', size: 16/u)

  // 18px per level of indent, computed in JS.
  assert.match(functionSource(FILES, 'RemoteFileRow'), /paddingLeft: `\$\{8 \+ depth \* 18\}px`/u)

  // The selected row reuses the panel's selected-row background token (there is
  // no `--dsw-alias-interactive-bg-selected`).
  assert.match(rule(STYLES, '.dsh-ssh-files-row[aria-current]'), /background:var\(--dsw-alias-interactive-bg-active\)/u)
  assert.match(functionSource(FILES, 'RemoteFileRow'), /'aria-current': active \? 'true' : undefined/u)
  assert.match(FILES, /const \[activePath, setActivePath\] = useState\(''\)/u)
  // PERF-06: the row carries its derived path (`row.path`), not the raw entry's
  // absolute path, so the tree never retains a second copy of it.
  assert.match(FILES, /active: !row\.entry\.dir && row\.path === activePath/u)
  // The caret rotation is driven by aria-expanded and must stay untouched.
  assert.match(rule(STYLES, '.dsh-ssh-files-row[aria-expanded="true"] .dsh-ssh-files-caret svg'), /transform:rotate\(90deg\)/u)
})

test('hover styling is behind a hover-capable pointer', () => {
  // Touch devices fire :hover on tap; the guarded form is the house pattern.
  assert.ok(
    STYLES.includes('@media (hover:hover){.dsh-ssh-files-row:hover:not([aria-current]){background:var(--dsw-alias-interactive-bg-hover)}}'),
    'the row hover must be guarded and must not paint over the selected row'
  )
  assert.ok(
    STYLES.includes('@media (hover:hover){.dsh-ssh-files-retry:hover{background:var(--dsw-alias-interactive-bg-hover)}}'),
    'the retry hover must be guarded too'
  )
  assert.doesNotMatch(STYLES, /^\.dsh-ssh-files-row:hover\{/mu)
  assert.doesNotMatch(STYLES, /^\.dsh-ssh-files-retry:hover\{/mu)
})

test('the terminal font family always appends the app stack', () => {
  const literal = /const TERMINAL_DEFAULT_FONT_FAMILY = '([^']*)'/u.exec(VIEW)
  assert.ok(literal, 'the app font stack constant is gone')
  const snippet = `const TERMINAL_DEFAULT_FONT_FAMILY = ${JSON.stringify(literal[1])}\n${functionSource(VIEW, 'terminalFontFamily')}\n({ terminalFontFamily })`
  const { terminalFontFamily } = vm.runInNewContext(snippet, {})

  // Empty and whitespace-only lists keep the previous behaviour.
  assert.equal(terminalFontFamily(''), literal[1])
  assert.equal(terminalFontFamily('   '), literal[1])
  assert.equal(terminalFontFamily(undefined), literal[1])
  // A user list is kept and the app stack appended after it.
  assert.equal(terminalFontFamily('JetBrains Mono'), `JetBrains Mono, ${literal[1]}`)
  assert.equal(terminalFontFamily('"Fira Code", monospace'), `"Fira Code", monospace, ${literal[1]}`)
  // ...but never twice, however the value was seeded. The comparison is on the
  // whitespace-collapsed stack, so a re-serialised token (the ThemePresenter
  // writes it back with its own spacing) still de-duplicates.
  assert.equal(terminalFontFamily(literal[1]), literal[1])
  assert.equal(terminalFontFamily(`JetBrains Mono, ${literal[1]}`), `JetBrains Mono, ${literal[1]}`)
  assert.equal(terminalFontFamily(`JetBrains Mono,  ${literal[1].replace(/,\s+/gu, ',   ')}`), `JetBrains Mono,  ${literal[1].replace(/,\s+/gu, ',   ')}`)
  // A list that merely *contains* the stack somewhere in the middle is not a
  // duplicate tail; it gets appended, which is what native does too.
  assert.equal(terminalFontFamily(`${literal[1]}, monospace`), `${literal[1]}, monospace, ${literal[1]}`)
})

test('the terminal ground and text come from the theme tokens', () => {
  // The private dark palette is gone; the live path reads the same tokens the
  // surrounding pane paints with.
  const resolve = functionSource(VIEW, 'terminalResolveBackground')
  assert.doesNotMatch(resolve, /return '#1e1e1e'/u)
  assert.match(resolve, /--dsw-alias-bg-base/u)
  assert.match(functionSource(VIEW, 'terminalThemeFromCss'), /--dsw-alias-label-primary/u)
  assert.doesNotMatch(functionSource(VIEW, 'terminalThemeFromCss'), /'rgb\(212, 212, 212\)'/u)

  // Both literals survive only as named last-resort fallbacks with a reason.
  assert.match(VIEW, /const TERMINAL_FALLBACK_BACKGROUND = '#1e1e1e'/u)
  assert.match(VIEW, /const TERMINAL_FALLBACK_FOREGROUND = 'rgb\(212, 212, 212\)'/u)
  assert.match(VIEW, /Last-resort literal/u)

  // The 16 ANSI slots are xterm's default palette: data, not theme. Native DSH
  // does not override them either, and the shell publishes no ANSI tokens.
  assert.match(VIEW, /DEFAULT_ANSI_COLORS/u)
  assert.match(functionSource(VIEW, 'terminalThemeFromCss'), /\.\.\.TERMINAL_ANSI_PALETTE,/u)
})

test('the fallback icon table has both chevrons', () => {
  const table = BROWSER.slice(BROWSER.indexOf('const ICONS = {'), BROWSER.indexOf('function Icon('))
  // The lucide pair: `chevronDown` was the only one present, so anything that
  // asked for the up chevron rendered an empty <svg>.
  assert.match(table, /chevronDown: \[\['path', \{ d: 'm6 9 6 6 6-6' \}\]\]/u)
  assert.match(table, /chevronUp: \[\['path', \{ d: 'm18 15-6-6-6 6' \}\]\]/u)
  // Both are two-segment chevrons in the same 24px viewBox, and the table still
  // has no duplicate keys.
  const keys = [...table.matchAll(/^ {6}([A-Za-z]+): \[/gmu)].map((match) => match[1])
  assert.equal(new Set(keys).size, keys.length, 'duplicate icon name in the fallback table')
  assert.ok(keys.includes('chevronUp') && keys.includes('chevronDown'))
})

test('the device header is a native Jot row, not an icon tile', () => {
  const header = rule(PANEL, '.sshR-panel-device')
  assert.match(header, /display:flex;flex-direction:column;gap:12px/u, 'the Jot root is a 12px column')
  assert.match(header, /font-size:var\(--dsw-font-xs-13-font-size\)/u, 'text-ui-sm is 13px')
  assert.doesNotMatch(header, /grid-template-columns/u, 'the 24px icon column is gone')
  assert.doesNotMatch(header, /column-gap:8px/u)

  // Bare 16px glyph, tinted by the shared [data-tone] map, no tile.
  const icon = rule(PANEL, '.sshR-panel-device-icon')
  assert.match(icon, /width:16px;height:16px/u)
  assert.doesNotMatch(icon, /background/u, 'the icon tile background must be gone')
  assert.doesNotMatch(icon, /border-radius/u, 'the icon tile radius must be gone')
  assert.match(rule(PANEL, '.sshR-panel-device-row'), /flex-wrap:wrap/u)
  assert.match(rule(PANEL, '.sshR-panel-device-row'), /gap:8px/u)

  // Name: flexible middle, 500 weight, wraps long names.
  const name = rule(PANEL, '.sshR-panel-device-name')
  assert.match(name, /font-weight:500/u)
  assert.match(name, /overflow-wrap:anywhere/u)
  assert.match(name, /flex:1 1 auto/u)
  assert.doesNotMatch(name, /font-weight:600/u)

  // Render site: the glyph carries the presence tone, the name is no longer
  // ellipsised by `.sshR-truncate`, and the actions row is no longer a grid item.
  const render = functionSource(DEVICE, 'DeviceHeader')
  assert.match(render, /h\('span', \{ className: 'sshR-panel-device-icon', 'data-tone': presence\.tone \}/u)
  assert.match(render, /kindIconName\(host\.kind\) : 'server', size: 16/u)
  assert.match(render, /h\('span', \{ className: 'sshR-panel-device-name' \}, host\.name\)/u)
  assert.doesNotMatch(rule(PANEL, '.sshR-panel-device-actions'), /grid-column/u)
})
