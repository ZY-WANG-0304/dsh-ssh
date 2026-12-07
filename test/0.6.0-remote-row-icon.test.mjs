import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const read = (path) => readFileSync(join(here, '..', path), 'utf8')
const rowDecoration = read('lib/client/86-row-decoration.js')
const rowProjection = read('lib/client/82-row-projection.js')
const styles = read('lib/client/30-styles.js')
const primitives = read('lib/client/35-ui-primitives.js')

test('remote workspace icons use the allocated native icon slot without changing row flow', () => {
  assert.match(rowDecoration, /const folderSlot = children\.find\(\(node\) => node\.querySelector\?\.\(':scope > svg:not\(\[data-dsh-ssh-device-icon\]\)'\)\)/u)
  assert.match(rowDecoration, /decorateRowDeviceIcon\(row, folderSlot, host\)/u)
  assert.match(rowDecoration, /const remoteByNativeId = new Map\(rowMeta\.workspaces[\s\S]*?decorateRowDeviceIcon\(row, slot, host\)/u)
  assert.match(rowDecoration, /slot\.style\.setProperty\('display', 'inline-flex', 'important'\)/u)
  assert.match(rowDecoration, /const rowIconDecorations = new WeakMap\(\)/u)
  assert.match(rowDecoration, /svg\.style\.position = 'absolute'/u)
  assert.match(rowDecoration, /svg\.style\.pointerEvents = 'none'/u)
  assert.match(rowDecoration, /nativeIcon\.style\.opacity = '0'/u)
  assert.doesNotMatch(rowDecoration, /folderSlot\.(?:replaceWith|remove)\(/u)
  assert.doesNotMatch(rowDecoration, /row\.replaceChildren\(/u)
})

test('remote icon observer watches inline style changes and guards its own reconciliation writes', () => {
  assert.match(rowDecoration, /observer\.observe\(document\.body, \{ childList: true, subtree: true, attributes: true, attributeFilter: \['style'\] \}\)/u)
  assert.match(rowDecoration, /let reconcilingRowIcons = false\s+const observer = new MutationObserver/u)
  assert.match(rowDecoration, /if \(record\.type === 'attributes' && record\.attributeName === 'style'\)/u)
  assert.match(rowDecoration, /remoteNativeIds\.has\(key\.slice\('workspace:'\.length\)\)/u)
  assert.match(rowDecoration, /if \(!reconcilingRowIcons\) \{\s+reconcilingRowIcons = true/u)
  assert.match(rowDecoration, /finally \{ reconcilingRowIcons = false \}/u)
  assert.match(rowDecoration, /if \(slot\.style\.getPropertyValue\('display'\) !== 'inline-flex' \|\| slot\.style\.getPropertyPriority\('display'\) !== 'important'\)/u)
})

test('child-list icon reconciliation only follows mutations touching a remote workspace row', () => {
  assert.match(rowDecoration, /if \(record\.type !== 'childList'\) return false[\s\S]*?containsRemoteWorkspaceRow\(record\.target, remoteNativeIds\)[\s\S]*?record\.addedNodes, \.\.\.record\.removedNodes[\s\S]*?containsRemoteWorkspaceRow\(node, remoteNativeIds\)/u)
  const start = rowDecoration.indexOf('    function isRemoteWorkspaceRowOrDescendant(')
  const end = rowDecoration.indexOf('    function installRemoteRowDecorator()', start)
  const fixture = rowDecoration.slice(start, end)
  const { isRemoteWorkspaceRowOrDescendant, containsRemoteWorkspaceRow } = vm.runInNewContext(`${fixture}\n({ isRemoteWorkspaceRowOrDescendant, containsRemoteWorkspaceRow })`)
  const remoteRow = { getAttribute: () => 'workspace:remote-1', matches: (selector) => selector === '[data-row-key^="workspace:"]' }
  const localRow = { getAttribute: () => 'workspace:local-1', matches: remoteRow.matches }
  const unrelated = { matches: () => false, closest: () => null, querySelectorAll: () => [] }
  assert.equal(containsRemoteWorkspaceRow(unrelated, new Set(['remote-1'])), false)
  assert.equal(containsRemoteWorkspaceRow(localRow, new Set(['remote-1'])), false)
  assert.equal(containsRemoteWorkspaceRow(remoteRow, new Set(['remote-1'])), true)
  const panel = { matches: () => false, closest: () => null, querySelectorAll: () => [remoteRow] }
  assert.equal(isRemoteWorkspaceRowOrDescendant(panel, new Set(['remote-1'])), false, 'shared page targets are not treated as a remote row')
  assert.equal(containsRemoteWorkspaceRow(panel, new Set(['remote-1'])), true, 'added or removed subtrees containing remote rows are relevant')
})

test('remote workspace device glyphs follow the plugin device kinds', () => {
  assert.match(rowDecoration, /ssh: \[\['path', \{ d: 'M17\.5 19H9a7 7 0 1 1 6\.71-9h1\.79a4\.5 4\.5 0 1 1 0 9Z'/u)
  assert.match(rowDecoration, /wsl: \[\['rect', \{ x: 2, y: 3, width: 20, height: 14, rx: 2 \}/u)
  assert.match(rowDecoration, /docker: \[\['path', \{ d: 'M21 8a2 2 0 0 0-1-1\.73/u)
  assert.match(rowDecoration, /host\?\.kind === 'wsl' \|\| host\?\.kind === 'docker' \? host\.kind : 'ssh'/u)
})

test('remote icon fixture recovers when the host replaces the slot SVG and rewrites inline display', () => {
  const snippet = rowDecoration.slice(rowDecoration.indexOf('    const ROW_DEVICE_ICON_SHAPES ='), rowDecoration.indexOf('    function nativeWorkspaceOrder()'))
  const overlays = new Set()
  const doc = {
    createElementNS: (_ns, tag) => ({
      tag, attributes: {}, style: {}, children: [], parentNode: null,
      setAttribute(name, value) { this.attributes[name] = value },
      getAttribute(name) { return this.attributes[name] ?? null },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child },
      closest() { return this.parentNode?.row || null },
      remove() { this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1); overlays.delete(this); this.parentNode = null }
    }),
    querySelectorAll(selector) { return selector === '[data-dsh-ssh-row]' ? [] : [...overlays] }
  }
  const { decorateRowDeviceIcon } = vm.runInNewContext(`${snippet}\n({ decorateRowDeviceIcon })`, { document: doc })
  const original = () => ({ tag: 'svg', style: { opacity: '' }, parentNode: null })
  const slot = {
    style: { position: '', display: '', setProperty(name, value, priority) { this[name] = value; this[`${name}Priority`] = priority }, getPropertyValue(name) { return this[name] || '' }, getPropertyPriority(name) { return this[`${name}Priority`] || '' }, removeProperty(name) { this[name] = ''; this[`${name}Priority`] = '' } },
    children: [original(), original()],
    querySelectorAll(selector) { return selector.includes('not(') ? this.children.filter((node) => node.tag === 'svg' && !node.attributes?.['data-dsh-ssh-device-icon']) : [] },
    querySelector(selector) { return this.children.find((node) => node.attributes?.['data-dsh-ssh-device-icon']) || null },
    appendChild(node) { node.parentNode = this; this.children.push(node); overlays.add(node) }
  }
  const row = {}
  const first = slot.children[0]
  const second = slot.children[1]
  decorateRowDeviceIcon(row, slot, { kind: 'ssh' })
  assert.equal(first.style.opacity, '0')
  assert.equal(second.style.opacity, '0')
  assert.equal(slot.style.displayPriority, 'important', 'remote icon slot must survive host inline display writes')
  const oldOverlay = slot.querySelector(':scope > [data-dsh-ssh-device-icon]')
  oldOverlay.remove()
  const replacement = original()
  slot.children.splice(0, 2, replacement)
  slot.style.display = 'none' // models host React hover reconciliation
  decorateRowDeviceIcon(row, slot, { kind: 'ssh' })
  assert.equal(replacement.style.opacity, '0')
  assert.ok(slot.querySelector(':scope > [data-dsh-ssh-device-icon]'), 'remote glyph is recreated after host replacement')
  assert.equal(slot.style.displayPriority, 'important')
  const replacementSlot = {
    style: { position: '', display: '', displayPriority: '', setProperty(name, value, priority) { this[name] = value; if (name === 'display') this.displayPriority = priority }, getPropertyValue(name) { return this[name] || '' }, getPropertyPriority(name) { return name === 'display' ? this.displayPriority : '' }, removeProperty(name) { this[name] = ''; this.displayPriority = '' } },
    children: [original()],
    querySelectorAll(selector) { return selector.includes('svg:not(') ? this.children.filter((node) => node.tag === 'svg' && !node.attributes?.['data-dsh-ssh-device-icon']) : [] },
    querySelector(selector) { return this.children.find((node) => node.attributes?.['data-dsh-ssh-device-icon']) || null },
    appendChild(node) { node.parentNode = this; this.children.push(node); overlays.add(node) }
  }
  decorateRowDeviceIcon(row, replacementSlot, { kind: 'ssh' })
  assert.ok(replacementSlot.querySelector(':scope > [data-dsh-ssh-device-icon]'), 'remote glyph is attached to a replacement native slot')
})

test('detached native SVGs are restored and pruned before row cleanup', () => {
  const snippet = rowDecoration.slice(rowDecoration.indexOf('    const ROW_DEVICE_ICON_SHAPES ='), rowDecoration.indexOf('    function nativeWorkspaceOrder()'))
  const overlays = new Set()
  const rows = new Set()
  const doc = {
    createElementNS: (_ns, tag) => ({
      tag, attributes: {}, style: {}, children: [], parentNode: null,
      setAttribute(name, value) { this.attributes[name] = value },
      getAttribute(name) { return this.attributes[name] ?? null },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child },
      closest() { return this.parentNode?.row || null },
      remove() { this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1); overlays.delete(this); this.parentNode = null }
    }),
    querySelectorAll(selector) {
      if (selector === '[data-dsh-ssh-row]') return [...rows]
      if (selector === '[data-dsh-ssh-device-icon]') return [...overlays]
      return []
    }
  }
  const api = vm.runInNewContext(`${snippet}\n({ decorateRowDeviceIcon, restoreVisibleRowDeviceIcons, rowIconDecorations })`, { document: doc })
  const row = { getAttribute() { return 'workspace:remote-1' } }
  rows.add(row)
  const nativeIcon = { tag: 'svg', style: { opacity: '.6' }, parentNode: null }
  const slot = {
    style: { position: '', display: '', setProperty(name, value, priority) { this[name] = value; this[`${name}Priority`] = priority }, getPropertyValue(name) { return this[name] || '' }, getPropertyPriority(name) { return this[`${name}Priority`] || '' }, removeProperty(name) { this[name] = ''; this[`${name}Priority`] = '' } },
    children: [nativeIcon],
    querySelectorAll(selector) { return selector.includes('not(') ? this.children.filter((node) => node.tag === 'svg' && !node.attributes?.['data-dsh-ssh-device-icon']) : [] },
    querySelector(selector) { return this.children.find((node) => node.attributes?.['data-dsh-ssh-device-icon']) || null },
    appendChild(node) { node.parentNode = this; this.children.push(node); overlays.add(node) }
  }
  api.decorateRowDeviceIcon(row, slot, { kind: 'ssh' })
  assert.equal(nativeIcon.style.opacity, '0')
  const decoration = api.rowIconDecorations.get(row)
  assert.equal(decoration.nativeIcons.has(nativeIcon), true)

  slot.children.splice(slot.children.indexOf(nativeIcon), 1)
  nativeIcon.parentNode = null
  const replacement = { tag: 'svg', style: { opacity: '.8' }, parentNode: slot }
  slot.children.push(replacement)
  api.decorateRowDeviceIcon(row, slot, { kind: 'ssh' })
  assert.equal(nativeIcon.style.opacity, '.6', 'detached native icon style is restored immediately')
  assert.equal(decoration.nativeIcons.has(nativeIcon), false, 'detached native icon is pruned from the strong set')
  assert.deepEqual([...decoration.nativeIcons], [replacement])

  nativeIcon.style.opacity = 'host-owned'
  api.restoreVisibleRowDeviceIcons()
  assert.equal(nativeIcon.style.opacity, 'host-owned', 'later row cleanup no longer touches the detached stale node')
  assert.equal(replacement.style.opacity, '.8', 'current native icon is restored during cleanup')
})

test('local workspace rows remain outside the remote-only decoration path', () => {
  assert.match(rowDecoration, /const workspace = byNativeId\.get\(key\.slice\('workspace:'\.length\)\)\s+if \(!workspace\) continue\s+try \{\s+decorateRemoteRow\(row, workspace\)/u)
  assert.match(rowDecoration, /const remote = rowMeta\.workspaces\.filter\(\(workspace\) => workspace\.nativeWorkspaceId && workspace\.nativeHidden !== true\)/u)
})

test('icon cleanup restores original inline style only for plugin-decorated rows', () => {
  assert.match(rowDecoration, /const decoration = rowIconDecorations\.get\(row\)\s+if \(!decoration\) return/u)
  assert.match(rowDecoration, /for \(const nativeIcon of decoration\.nativeIcons \|\| \[\]\) \{\s+if \(nativeIcon\.style\.opacity === '0'\) nativeIcon\.style\.opacity = decoration\.nativeOpacity\.get\(nativeIcon\)/u)
  assert.match(rowDecoration, /if \(decoration\.slot\.style\.position === 'relative'\) decoration\.slot\.style\.position = decoration\.originalPosition/u)
  assert.match(rowDecoration, /for \(const nativeIcon of nativeIcons\) \{\s+if \(!decoration\.nativeOpacity\.has\(nativeIcon\)\) decoration\.nativeOpacity\.set\(nativeIcon, nativeIcon\.style\.opacity/u)
  assert.match(rowDecoration, /const rowIconDecorations = new WeakMap\(\)/u)
  assert.doesNotMatch(rowDecoration, /const rowIconDecorations = new Map\(\)/u)
  assert.match(rowDecoration, /const rows = new Set\(document\.querySelectorAll\('\[data-dsh-ssh-row\]'\)\)/u)
  assert.match(rowDecoration, /document\.querySelectorAll\('\[data-dsh-ssh-device-icon\]'\)/u)
  assert.match(rowDecoration, /restoreVisibleRowDeviceIcons\(new Set\(byNativeId\.keys\(\)\)\)/u)
  assert.match(rowDecoration, /observer\.disconnect\(\)\s+restoreVisibleRowDeviceIcons\(\)\s+clearInterval\(timer\)/u)
})


test('existing workspace status decoration remains independent of the icon kind', () => {
  assert.match(rowDecoration, /const view = workspaceStatusView\(workspace, host\)/u)
  assert.match(rowDecoration, /const statusText = view\.label/u)
  assert.match(rowDecoration, /if \(status\.textContent !== statusText\) status\.textContent = statusText/u)
})

test('icon lifecycle restores native styles when a row becomes local or is detached', () => {
  const snippet = rowDecoration.slice(rowDecoration.indexOf('    const ROW_DEVICE_ICON_SHAPES ='), rowDecoration.indexOf('    function nativeWorkspaceOrder()'))
  const overlays = new Set()
  const rows = new Set()
  const doc = {
    createElementNS: (_ns, tag) => {
      const node = {
        tag, attributes: {}, style: {}, children: [], parentNode: null,
        setAttribute(name, value) { this.attributes[name] = value },
        getAttribute(name) { return this.attributes[name] ?? null },
        appendChild(child) { child.parentNode = this; this.children.push(child); if (child.attributes['data-dsh-ssh-device-icon']) overlays.add(child); return child },
        remove() { this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1); overlays.delete(this); this.parentNode = null },
        closest() { return this.parentNode?.row || null }
      }
      return node
    },
    querySelectorAll(selector) {
      if (selector === '[data-dsh-ssh-row]') return [...rows]
      if (selector === '[data-dsh-ssh-device-icon]') return [...overlays]
      return []
    }
  }
  const { decorateRowDeviceIcon, restoreVisibleRowDeviceIcons, restoreDetachedRowDeviceIcons } = vm.runInNewContext(`${snippet}\n({ decorateRowDeviceIcon, restoreVisibleRowDeviceIcons, restoreDetachedRowDeviceIcons })`, { document: doc })
  const row = { getAttribute() { return 'workspace:remote-1' } }
  const local = { getAttribute() { return 'workspace:local-2' } }
  rows.add(row); rows.add(local)
  const original = { tag: 'svg', style: { opacity: '.5' } }
  const slot = {
    row, style: { position: 'static', display: '', displayPriority: '', setProperty(name, value, priority) { this[name] = value; if (name === 'display') this.displayPriority = priority }, getPropertyValue(name) { return this[name] || '' }, getPropertyPriority(name) { return name === 'display' ? this.displayPriority : '' }, removeProperty(name) { this[name] = ''; this.displayPriority = '' } }, children: [original],
    querySelectorAll(selector) {
      if (selector.includes('svg:not(')) return this.children.filter((node) => node !== this.overlay && node.tag === 'svg')
      return []
    },
    querySelector(selector) {
      if (selector.includes('not(')) return this.children.find((node) => node !== this.overlay && node.tag === 'svg') || null
      return this.children.find((node) => node.attributes?.['data-dsh-ssh-device-icon']) || null
    },
    appendChild(node) { this.overlay = node; node.parentNode = this; this.children.push(node); overlays.add(node) }
  }
  decorateRowDeviceIcon(row, slot, { kind: 'ssh' })
  assert.equal(original.style.opacity, '0')
  assert.equal(slot.style.position, 'relative')
  assert.equal(overlays.size, 1)
  restoreVisibleRowDeviceIcons(new Set())
  assert.equal(original.style.opacity, '.5')
  assert.equal(slot.style.position, 'static')
  assert.equal(overlays.size, 0)
  const hostExtraIcon = { tag: 'svg', style: { opacity: '.8' } }
  slot.children.push(hostExtraIcon)
  decorateRowDeviceIcon(row, slot, { kind: 'ssh' })
  assert.equal(original.style.opacity, '0')
  assert.equal(hostExtraIcon.style.opacity, '0')
  assert.equal(overlays.size, 1)
  slot.children.pop()
  decorateRowDeviceIcon(row, slot, { kind: 'wsl' })
  assert.equal(slot.overlay.getAttribute('data-dsh-ssh-device-icon'), 'wsl')
  row.nodeType = 1; row.matches = () => true; row.querySelectorAll = () => []
  restoreDetachedRowDeviceIcons([{ removedNodes: [row] }])
  assert.equal(original.style.opacity, '.5')
  assert.equal(slot.children.some((node) => node.attributes?.['data-dsh-ssh-device-icon']), false)
})

test('row quick actions use the host glyph through one mapping in 35', () => {
  // 35 owns kind -> glyph; 82/86 must never spell a glyph id themselves.
  assert.match(primitives, /terminal: 'IconCodeOutlineRegular'/u)
  assert.match(primitives, /files: 'IconFolderOpenOutlineRegular'/u)
  assert.match(primitives, /new: 'IconNewChatOutlineRegular'/u)
  const pathsBlock = primitives.slice(primitives.indexOf('const ROW_ACTION_ICON_PATHS ='), primitives.indexOf('Icon = function Icon'))
  for (const kind of ['terminal', 'files', 'new']) assert.match(pathsBlock, new RegExp(`\\b${kind}: \\[`, 'u'))
  assert.doesNotMatch(rowProjection, /dsw-icon-/u)
  assert.doesNotMatch(rowDecoration, /dsw-icon-/u)
  assert.doesNotMatch(rowProjection, /IconCodeOutlineRegular|IconFolderOpenOutlineRegular|IconNewChatOutlineRegular/u)
  assert.doesNotMatch(rowDecoration, /IconCodeOutlineRegular|IconFolderOpenOutlineRegular|IconNewChatOutlineRegular/u)
})

test('all three row buttons render an icon through the native helper', () => {
  assert.match(rowProjection, /button\.appendChild\(rowActionIconNode\(kind, 14\) \|\| rowActionFallbackIcon\(kind, 14\)\)/u)
  assert.match(rowDecoration, /button\.appendChild\(rowActionIconNode\('terminal', 14\) \|\| rowActionFallbackIcon\('terminal'\)\)/u)
  // the hand-drawn arrow/plus art is gone from both call sites
  assert.doesNotMatch(rowProjection, /stroke-width', '2'/u)
  assert.doesNotMatch(rowDecoration, /m4 17 6-6-6-6|M12 19h8/u)
  assert.match(rowProjection, /svg\.setAttribute\('width', String\(size\)\)/u)
  assert.match(rowProjection, /svg\.setAttribute\('data-icon', icon\.symbol\)/u)
})

test('data-icon format matches the 35 mapping and degrades without a sprite', () => {
  const snippet = primitives.slice(primitives.indexOf('const DSH_ICON_NAMES ='), primitives.indexOf('// Loading indicator:'))
  assert.ok(snippet.includes('function rowActionIcon'), 'snippet must contain the helper')
  const derive = (dshUI) => vm.runInNewContext(`${snippet}\n({ rowActionIcon })`, { DshUI: dshUI })
  // No primitives package: the id is derived from the same table.
  const bare = derive(null)
  assert.equal(bare.rowActionIcon('terminal').symbol, 'dsw-icon-code-outline-regular')
  assert.equal(bare.rowActionIcon('files').symbol, 'dsw-icon-folder-open-outline-regular')
  assert.equal(bare.rowActionIcon('new').symbol, 'dsw-icon-new-chat-outline-regular')
  assert.equal(bare.rowActionIcon('nope'), null)
  // The host component is authoritative when it can be called.
  const fakeDshUI = { IconCodeOutlineRegular: () => ({ props: { 'data-icon': 'dsw-icon-code-outline-medium' } }) }
  assert.equal(derive(fakeDshUI).rowActionIcon('terminal').symbol, 'dsw-icon-code-outline-medium')
  // A dangling symbol never blanks the button: the artwork travels with it.
  assert.ok(bare.rowActionIcon('terminal').paths.length > 0)
  assert.ok(bare.rowActionIcon('files').paths.length > 0)
  assert.ok(bare.rowActionIcon('new').paths.length > 0)
})

test('the glyph id is resolved once per action, never per row', () => {
  const snippet = primitives.slice(primitives.indexOf('const DSH_ICON_NAMES ='), primitives.indexOf('// Loading indicator:'))
  let calls = 0
  const counting = { IconCodeOutlineRegular: () => { calls += 1; return { props: { 'data-icon': 'dsw-icon-code-outline-regular' } } } }
  const { rowActionIcon } = vm.runInNewContext(`${snippet}\n({ rowActionIcon })`, { DshUI: counting })
  // A long sidebar decorates row after row with the same three actions.
  for (let i = 0; i < 50; i += 1) {
    assert.equal(rowActionIcon('terminal').symbol, 'dsw-icon-code-outline-regular')
    assert.equal(rowActionIcon('files').symbol, 'dsw-icon-folder-open-outline-regular')
  }
  assert.equal(calls, 1, 'the host component must be entered once, not once per row')
})

test('row quick action styling matches the native iconButton metrics', () => {
  const block = styles.slice(styles.indexOf('.dsh-ssh-row-actions{'), styles.indexOf('.dsh-ssh-files{'))
  assert.match(block, /\.dsh-ssh-row-actions\{display:inline-flex;flex:none;align-items:center;height:20px;gap:13px;/u)
  assert.match(block, /\.dsh-ssh-row-btn\{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px;padding:0;border:none;border-radius:var\(--dsw-radius-xs\);background:transparent;color:var\(--dsw-alias-label-tertiary\);cursor:pointer\}/u)
  assert.match(block, /@media \(hover:hover\)\{\.dsh-ssh-row-btn:hover\{color:var\(--dsw-alias-label-primary\)\}\}/u)
  assert.doesNotMatch(block, /\.dsh-ssh-row-btn:hover\{[^}]*background/u)
  assert.match(block, /\.dsh-ssh-row-btn:focus-visible\{outline:2px solid var\(--dsw-alias-state-business-primary\);outline-offset:-2px\}/u)
  // the row's own element gap is a different concern and stays 8px
  assert.match(styles, /\[data-dsh-ssh-row\]\{gap:8px!important\}/u)
})

test('the native terminal glyph is scoped to the row table, not the global icon map', () => {
  // A.5 keeps `terminal` on the hand-drawn art for the four unrelated callers
  // (panel device menu, device detail button/menu, new-task menu); a global
  // mapping here would silently repaint all of them.
  const globalBlock = primitives.slice(primitives.indexOf('const DSH_ICON_NAMES ='), primitives.indexOf('const ROW_ACTION_GLYPHS ='))
  assert.doesNotMatch(globalBlock, /\bterminal:/u)
  assert.match(primitives, /const ROW_ACTION_GLYPHS = \{\s+terminal: 'IconCodeOutlineRegular',\s+files: 'IconFolderOpenOutlineRegular',\s+new: 'IconNewChatOutlineRegular'\s+\}/u)
})

test('rowActionIcon resolves the terminal glyph from the row table only', () => {
  const snippet = primitives.slice(primitives.indexOf('const DSH_ICON_NAMES ='), primitives.indexOf('// Loading indicator:'))
  const { rowActionIcon, ROW_ACTION_GLYPHS } = vm.runInNewContext(`${snippet}\n({ rowActionIcon, ROW_ACTION_GLYPHS })`, { DshUI: null })
  assert.equal(ROW_ACTION_GLYPHS.terminal, 'IconCodeOutlineRegular')
  const icon = rowActionIcon('terminal')
  assert.deepEqual(Object.keys(icon).sort(), ['paths', 'symbol'])
  assert.match(icon.symbol, /^dsw-icon-code(?:-[a-z]+)*-regular$/u)
  assert.ok(icon.paths.length > 0)
})
