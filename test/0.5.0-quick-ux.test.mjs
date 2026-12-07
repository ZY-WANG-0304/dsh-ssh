import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../lib/client/71-quick-connect.js', import.meta.url), 'utf8')

function harness(initial, forwards = [], options = {}) {
  let snapshot = initial
  let listener
  let refreshes = 0
  let refreshImpl = options.refresh || (() => Promise.resolve(snapshot))
  const calls = []
  const logs = []
  const refreshCalls = []
  const states = []
  const deps = []
  const cleanups = []
  let cursor = 0
  let effects = []
  const window = { setTimeout: (fn) => { fn(); return 1 }, clearTimeout() {}, addEventListener() {}, removeEventListener() {}, open: (...args) => calls.push(['open', ...args]), localStorage: { getItem: () => null, setItem() {} } }
  const document = { activeElement: null, addEventListener() {}, removeEventListener() {}, getElementById() { return null } }
  let panelStore = options.store === false ? undefined : {
    getSnapshot: () => snapshot,
    subscribe: (fn) => { listener = fn; return () => {} },
    refresh: (opts) => { refreshes++; refreshCalls.push(opts); return refreshImpl(opts) },
    openFiles: (item) => calls.push(['files', item.id])
  }
  const useState = (initialValue) => {
    const index = cursor++
    if (!(index in states)) states[index] = typeof initialValue === 'function' ? initialValue() : initialValue
    return [states[index], (value) => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
  }
  const useRef = () => { const [ref] = useState({ current: null }); return ref }
  const useEffect = (fn, next) => {
    const index = cursor++
    if (!deps[index] || next.some((value, i) => value !== deps[index][i])) {
      deps[index] = next
      effects.push(() => { if (cleanups[index]) cleanups[index](); cleanups[index] = fn() })
    }
  }
  const useMemo = (fn) => fn()
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(Boolean) })
  const context = { window, document, panelStore, useState, useRef, useEffect, useMemo, h, DICT: { zh: {}, en: {} }, exports: {}, t: (key) => key, sshDialogStack: [], sshModalScrollLock() {}, Spinner: 'spinner', Input: 'input', Icon: 'icon', StateDot: 'dot', Btn: 'btn', EmptyState: 'empty', openPanel() {}, copyText: (address) => { calls.push(['copy', address]); return true }, api: async () => ({ forwards }), console: { warn: (...args) => logs.push(['warn', ...args]), info: (...args) => logs.push(['info', ...args]) } }
  const names = Object.keys(context)
  const module = new Function(...names, `${source}\nreturn { panel: QuickConnectPanel, palette: quickPalette, getPanelStore: () => panelStore, setPanelStore: (next) => { panelStore = next } }`)(...names.map((name) => context[name]))
  const attachRefs = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.props && node.props.ref) {
      node.props.ref.current = node
      node.querySelector = (selector) => selector === 'input' ? nodes(node).find((child) => child.type === 'input') || null : null
    }
    if (node.type === 'input') {
      node.focus = () => { document.activeElement = node }
      node.select = () => {}
    }
    for (const child of node.children || []) attachRefs(child)
  }
  const render = () => {
    cursor = 0
    effects = []
    const tree = module.panel()
    const pending = effects
    effects = []
    pending.forEach((fn) => fn())
    attachRefs(tree)
    return tree
  }
  const update = (value) => { snapshot = value; listener() }
  return {
    render, update, calls, logs, refreshCalls, palette: module.palette, dict: context.DICT, Btn: context.Btn, document,
    getPanelStore: module.getPanelStore,
    setPanelStore: module.setPanelStore,
    setRefresh: (fn) => { refreshImpl = fn },
    get refreshes() { return refreshes }
  }
}

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return []
  return [tree, ...(tree.children || []).flatMap(nodes)]
}

function retryButton(tree, app) {
  return nodes(tree).find((node) => node.type === app.Btn && ['quick.retry', 'quick.retrying'].includes(node.children[0]))
}

function itemTitle(option) {
  return nodes(option).find((node) => node.props.className === 'sshR-quick-item-title').children[0]
}

test('cold load failure exposes commands and retry, then recovers', () => {
  const app = harness({ status: 'loading', data: null })
  let tree = app.render()
  assert.equal(app.refreshes, 1)
  assert.equal(nodes(tree).find((n) => n.props.role === 'listbox').props['aria-busy'], 'true')
  assert.ok(nodes(tree).filter((n) => n.props.role === 'option').every((n) => n.props['aria-disabled'] === 'true'))
  app.update({ status: 'error', data: null })
  app.render()
  tree = app.render()
  const all = nodes(tree)
  assert.equal(all.find((n) => n.props.role === 'status').children[0], 'quick.loadFailed')
  assert.equal(all.find((n) => n.props.role === 'listbox').props['aria-busy'], undefined)
  const refresh = all.find((n) => n.props.role === 'option' && nodes(n).some((child) => child.children?.includes('quick.command.refresh')))
  assert.equal(refresh.props['aria-disabled'], undefined)
  refresh.props.onClick()
  assert.equal(app.refreshes, 2)
  app.update({ status: 'ready', data: { hosts: [], workspaces: [] } })
  tree = app.render()
  assert.equal(nodes(tree).some((n) => n.props.role === 'status'), false)
})

test('failed retry stays fixed under a query, preserves the palette and blocks duplicates', async () => {
  let finishRefresh
  const app = harness({ status: 'error', data: null }, [], {
    refresh: () => new Promise((resolve) => { finishRefresh = resolve })
  })
  app.palette.open()
  let tree = app.render()
  nodes(tree).find((node) => node.type === 'input').props.onChange('no-such-result')
  tree = app.render()
  assert.equal(nodes(tree).filter((node) => node.props.role === 'option').length, 0)
  let retry = retryButton(tree, app)
  assert.ok(retry, 'the retry button is not filtered with the results')
  assert.equal(retry.props.disabled, false)
  retry.props.onClick()
  assert.deepEqual(app.refreshCalls, [{ force: true }])
  assert.equal(app.palette.snapshot.open, true)
  tree = app.render()
  retry = retryButton(tree, app)
  assert.equal(retry.props.disabled, true)
  assert.equal(retry.props.loading, true)
  assert.equal(retry.children[0], 'quick.retrying')
  retry.props.onClick()
  assert.equal(app.refreshes, 1, 'a second click cannot start another refresh')
  finishRefresh()
  await new Promise((resolve) => setImmediate(resolve))
  tree = app.render()
  retry = retryButton(tree, app)
  assert.equal(retry.props.disabled, false)
  assert.equal(retry.props.loading, false)
  assert.equal(app.palette.snapshot.open, true)
})

test('retry remains recoverable when the store is missing or refresh throws', () => {
  const app = harness({ status: 'error', data: null })
  app.palette.open()
  let tree = app.render()
  const store = app.getPanelStore()
  app.setPanelStore(null)
  let retry = retryButton(tree, app)
  assert.doesNotThrow(() => retry.props.onClick())
  assert.equal(app.refreshes, 0)
  tree = app.render()
  assert.equal(retryButton(tree, app).props.disabled, false)
  app.setPanelStore(store)
  app.setRefresh(() => { throw new Error('refresh exploded') })
  retry = retryButton(tree, app)
  assert.doesNotThrow(() => retry.props.onClick())
  tree = app.render()
  retry = retryButton(tree, app)
  assert.equal(retry.props.disabled, false, 'a synchronous failure restores the retry action')
  app.setRefresh(() => Promise.resolve({ status: 'error', data: null }))
  retry.props.onClick()
  assert.equal(app.refreshes, 2)
  assert.deepEqual(app.refreshCalls[1], { force: true })
  assert.equal(app.palette.snapshot.open, true)
  assert.ok(app.logs.filter((entry) => entry[0] === 'warn').length >= 2)
})

test('Home and End keep native input behavior and navigate only from list or panel focus', () => {
  const app = harness({ status: 'ready', data: { hosts: [], workspaces: [] } })
  let tree = app.render()
  tree = app.render()
  const list = nodes(tree).find((node) => node.props.role === 'listbox')
  const panel = nodes(tree).find((node) => node.props.role === 'dialog')
  const input = nodes(tree).find((node) => node.type === 'input')
  const enabled = nodes(tree).filter((node) => node.props.role === 'option' && node.props['aria-disabled'] !== 'true')
  const firstId = enabled[0].props.id
  const lastId = enabled[enabled.length - 1].props.id
  assert.equal(list.props['aria-activedescendant'], firstId)
  const press = (key, target) => {
    let prevented = 0
    tree.props.onKeyDown({ key, target, preventDefault() { prevented++ }, stopPropagation() {} })
    return prevented
  }
  assert.equal(press('Home', input), 0)
  assert.equal(press('End', input), 0)
  assert.equal(press('End', enabled[0]), 0, 'row buttons do not own list navigation')
  tree = app.render()
  assert.equal(nodes(tree).find((node) => node.props.role === 'listbox').props['aria-activedescendant'], firstId)
  assert.equal(press('End', nodes(tree).find((node) => node.props.role === 'listbox')), 1)
  tree = app.render()
  assert.equal(nodes(tree).find((node) => node.props.role === 'listbox').props['aria-activedescendant'], lastId)
  assert.equal(press('Home', nodes(tree).find((node) => node.props.role === 'dialog')), 1)
  tree = app.render()
  assert.equal(nodes(tree).find((node) => node.props.role === 'listbox').props['aria-activedescendant'], firstId)
})

test('empty results offer a clear action that resets the query and focuses search', () => {
  const app = harness({ status: 'ready', data: { hosts: [], workspaces: [] } })
  let tree = app.render()
  const input = nodes(tree).find((node) => node.type === 'input')
  input.props.onChange('definitely-no-match')
  tree = app.render()
  const empty = nodes(tree).find((node) => node.type === 'empty')
  assert.ok(empty)
  assert.equal(empty.props.action.type, app.Btn)
  assert.equal(empty.props.action.children[0], 'quick.clearSearch')
  empty.props.action.props.onClick()
  assert.equal(app.document.activeElement, nodes(tree).find((node) => node.type === 'input'))
  tree = app.render()
  assert.equal(nodes(tree).find((node) => node.type === 'input').props.value, '')
  assert.ok(nodes(tree).some((node) => node.props.role === 'option'))
  assert.equal(nodes(tree).some((node) => node.type === 'empty'), false)
})

test('workspace opens files with an accessible action name', () => {
  const app = harness({ status: 'ready', data: { hosts: [], workspaces: [{ id: 'p', name: 'Project' }] } })
  let tree = app.render()
  const input = nodes(tree).find((n) => n.type === 'input')
  input.props.onChange('Project')
  tree = app.render()
  const project = nodes(tree).find((n) => n.props.role === 'option')
  assert.match(project.props['aria-label'], /quick.openFiles/)
  project.props.onClick()
  assert.deepEqual(app.calls[0], ['files', 'p'])
  assert.ok(nodes(tree).filter((n) => n.props.role === 'option').every((n) => !nodes(n).slice(1).some((child) => child.type === 'button' || child.type === 'btn')))
})

test('keyboard can select and execute separate forward copy and open options', async () => {
  const app = harness({ status: 'ready', data: { hosts: [{ id: 'h', name: 'Host' }], workspaces: [] } }, [
    { id: 'f', state: 'listening', direction: 'local', boundPort: 39400, remotePort: 5432 }
  ])
  let tree = app.render()
  await new Promise((resolve) => setImmediate(resolve))
  nodes(tree).find((n) => n.type === 'input').props.onChange('39400')
  app.render()
  // C9: forwards are lazy, so the first non-empty query is what starts the read;
  // let the promise settle, then let the active-row repair see the new group.
  await new Promise((resolve) => setImmediate(resolve))
  app.render()
  tree = app.render()
  const options = nodes(tree).filter((n) => n.props.role === 'option')
  assert.equal(options.length, 2)
  assert.match(itemTitle(options[0]), /^quick\.copyAddress -L 39400 → 5432$/u)
  assert.match(itemTitle(options[1]), /^quick\.openAddress -L 39400 → 5432$/u)
  assert.equal(app.dict.zh['quick.copyAddress'], '复制地址')
  assert.equal(app.dict.en['quick.copyAddress'], 'Copy address')
  assert.equal(app.dict.zh['quick.openAddress'], '打开地址')
  assert.equal(app.dict.en['quick.openAddress'], 'Open address')
  assert.ok(options.every((n) => !nodes(n).slice(1).some((child) => child.type === 'button' || child.type === 'btn')))
  const key = (name) => ({ key: name, preventDefault() {}, stopPropagation() {} })
  tree.props.onKeyDown(key('Enter'))
  assert.deepEqual(app.calls[0], ['copy', '127.0.0.1:39400'])
  tree.props.onKeyDown(key('ArrowDown'))
  tree = app.render()
  tree.props.onKeyDown(key('Enter'))
  assert.deepEqual(app.calls[1], ['open', 'http://127.0.0.1:39400', '_blank', 'noopener,noreferrer'])
})
