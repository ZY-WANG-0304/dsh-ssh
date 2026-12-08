// 0.6.0 Wave 7b (F-01) — the DSH primitives guard must accept real React shapes.
//
// `@deepseek-ai/dsh-client-ui-primitives` in DSH 0.2.2-rc.5 exports:
//   Button        = React.forwardRef(...)  -> an object, not a function
//   Input         = React.forwardRef(...)  -> an object, not a function
//   DisclosureRow = React.memo(...)        -> an object, not a function
//   Modal         = a plain function       -> a function
//
// A forwardRef/memo result is still a component: `React.createElement` renders
// it exactly like a function component. The old guard
// (`typeof ui.Button === 'function'`) therefore treated the real module as
// missing, and the whole client silently used the hand-built fallback controls.
//
// These tests extract the shipped code from the text parts and evaluate it in a
// `node:vm` sandbox (same technique as `test/0.6.0-design-opt.test.mjs`):
//   1. the loader accepts the real DSH shape, in every hand-written copy;
//   2. the intentional fallback still triggers for a missing/incomplete module;
//   3. the lanes render the shell component, never a plain HTML tag;
//   4. the fallback lane still renders plain tags when the module is absent;
//   5. every copy uses one presence-based guard (a missed copy goes red).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const PART_35 = read('lib/client/35-ui-primitives.js')
const FILES_HEADER = read('packages/files/client/00-header.js')
const TERMINAL_HEADER = read('packages/terminal/client/00-header.js')
const FILES_ATOMS = read('packages/files/client/15-atoms.js')

// The three hand-written copies of the loader: aggregate 35 plus one header per
// split package. `packages/client` is built from the aggregate parts, so it has
// no fourth source copy.
const LOADER_COPIES = [
  ['lib/client/35-ui-primitives.js', PART_35],
  ['packages/files/client/00-header.js', FILES_HEADER],
  ['packages/terminal/client/00-header.js', TERMINAL_HEADER]
]

// The lane copies of Btn/IconBtn/Input (files ported the atoms verbatim);
// DisclosureRow exists only in the aggregate.
const LANE_COPIES = [
  ['lib/client/35-ui-primitives.js', PART_35],
  ['packages/files/client/15-atoms.js', FILES_ATOMS]
]

// ── fixtures: the real runtime shapes, not the convenient function shape ────

/** `React.forwardRef(...)` returns an object tagged with `$$typeof`. */
function forwardRefComponent(render) {
  return Object.freeze({
    $$typeof: Symbol.for('react.forward_ref'),
    render: render || (() => null)
  })
}

/** `React.memo(...)` returns another object-tagged component. */
function memoComponent(type) {
  return Object.freeze({
    $$typeof: Symbol.for('react.memo'),
    type: type || (() => null),
    compare: null
  })
}

/** The module exactly as DSH 0.2.2-rc.5 hands it to the plugin. */
function realShapePrimitives() {
  return {
    Button: forwardRefComponent(),
    Input: forwardRefComponent(),
    DisclosureRow: memoComponent(),
    Modal: function Modal() {}
  }
}

// ── source extraction: the parts are fragments, not importable modules ─────

/** Brace-match the block that starts at `marker` and return its full text. */
function braceBlock(source, marker) {
  const start = source.indexOf(marker)
  assert.ok(start >= 0, `source is missing: ${marker.trim()}`)
  const open = source.indexOf('{', start)
  assert.ok(open >= 0, `source has no opening brace for: ${marker.trim()}`)
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  assert.fail(`unbalanced braces: ${marker.trim()}`)
}

/** Evaluate one extracted `loadDshPrimitives` and return the real function. */
function loadLoader(source) {
  const body = braceBlock(source, 'function loadDshPrimitives(')
  const expression = `(function(){\n${body}\nreturn loadDshPrimitives;\n})()`
  return vm.runInNewContext(expression)
}

/** Evaluate the real Btn/IconBtn/Input/DisclosureRow lane functions in a sandbox. */
function laneScope(source, ui) {
  const blocks = [
    braceBlock(source, 'function joinClasses('),
    braceBlock(source, 'const BTN_VARIANTS = {'),
    braceBlock(source, 'function Btn('),
    braceBlock(source, 'function IconBtn('),
    braceBlock(source, 'function Input(')
  ]
  const hasDisclosure = source.includes('function DisclosureRow(')
  if (hasDisclosure) blocks.push(braceBlock(source, 'function DisclosureRow('))
  const expression = [
    '(function(){',
    blocks.join('\n'),
    `return { Btn, IconBtn, Input${hasDisclosure ? ', DisclosureRow' : ''} };`,
    '})()'
  ].join('\n')
  return vm.runInNewContext(expression, {
    DshUI: ui,
    // The React stand-in keeps type identity, which is all these lanes build.
    h: (type, props, ...children) => ({ type, props: props || {}, children }),
    Spinner: function Spinner() { return null },
    Icon: function Icon() { return null }
  })
}

const collapse = (text) => text.replace(/\s+/gu, ' ').trim()
const occurrences = (source, needle) => source.split(needle).length - 1

// ── 1. the loader accepts forwardRef/memo exports ──────────────────────────

test('the primitives loader accepts React.forwardRef/memo components (every copy)', () => {
  for (const [name, source] of LOADER_COPIES) {
    const load = loadLoader(source)
    const ui = realShapePrimitives()
    assert.equal(
      load(() => ui),
      ui,
      `${name}: a module whose Button/Input are forwardRef objects and whose DisclosureRow is a memo object is the real DSH shape and must count as available`
    )
  }
})

// ── 2. the intentional fallback is preserved ───────────────────────────────

test('the primitives loader still falls back when the module is missing or incomplete', () => {
  for (const [name, source] of LOADER_COPIES) {
    const load = loadLoader(source)
    assert.equal(
      load(() => { throw new Error('module is not in the seed table') }),
      null,
      `${name}: a throwing require keeps the fallback (module truly absent)`
    )
    assert.equal(load(() => null), null, `${name}: a null module keeps the fallback`)
    for (const missing of ['Button', 'Input', 'Modal']) {
      const incomplete = realShapePrimitives()
      delete incomplete[missing]
      assert.equal(load(() => incomplete), null, `${name}: a module without ${missing} keeps the fallback`)
    }
    // Plain-function modules (older DSH builds and the existing fake fixtures in
    // this repo) must stay accepted too.
    const plain = { Button() {}, Input() {}, Modal() {} }
    assert.equal(load(() => plain), plain, `${name}: plain-function components stay accepted`)
  }
})

// ── 3. with the real module present the lanes render its components ────────

test('the primitives lane renders shell atoms when the module is present (real shapes)', () => {
  const ui = realShapePrimitives()
  for (const [name, source] of LANE_COPIES) {
    const scope = laneScope(source, ui)
    const button = scope.Btn({ children: 'Save' })
    assert.equal(button.type, ui.Button, `${name}: Btn must render the shell Button, not a plain <button>`)
    assert.notEqual(button.type, 'button', `${name}: Btn fell back despite an available module`)
    assert.equal(button.props.variant, 'primary', `${name}: Btn still maps kind -> shell variant`)

    const iconButton = scope.IconBtn({ name: 'x' })
    assert.equal(iconButton.type, ui.Button, `${name}: IconBtn must render the shell Button`)

    const input = scope.Input({ value: 'value', onChange: () => {} })
    assert.equal(input.type, ui.Input, `${name}: Input must render the shell Input, not a plain <input>`)
    assert.notEqual(input.type, 'input', `${name}: Input fell back despite an available module`)
  }

  // DisclosureRow exists only in the aggregate client.
  const aggregate = laneScope(PART_35, ui)
  const disclosure = aggregate.DisclosureRow({ open: true, title: 'More', onToggle: () => {} })
  assert.equal(disclosure.type, ui.DisclosureRow, 'the aggregate DisclosureRow must render the memo component')
  assert.notEqual(disclosure.type, 'div', 'DisclosureRow fell back despite an available module')
})

// ── 4. the fallback lane (no module) is unchanged ──────────────────────────

test('the primitives lane keeps its hand-built fallback when the module is absent', () => {
  for (const [name, source] of LANE_COPIES) {
    const scope = laneScope(source, null)
    assert.equal(scope.Btn({ children: 'x' }).type, 'button', `${name}: Btn falls back to a plain <button>`)
    assert.equal(scope.IconBtn({ name: 'x' }).type, 'button', `${name}: IconBtn falls back to a plain <button>`)
    assert.equal(scope.Input({}).type, 'input', `${name}: Input falls back to a plain <input>`)
  }
})

// ── 5. parity: all copies must carry the same presence-based guard ─────────

// A missing/renamed copy must trip a static scan instead of silently degrading
// again (the bug shipped because only the four call sites were wrong and no test
// looked at the guard text).
const mainGuard = 'if (!ui || ui.Button == null || ui.Input == null || ui.Modal == null) return null'
const laneGuard = (component) => `if (DshUI && DshUI.${component} != null) {`
const legacyFunctionGuard = /typeof\s+(?:ui|DshUI)\s*\.\s*(?:Button|Input|Modal|DisclosureRow)\b[^\n]*'function'/u

test('every primitives copy uses the same presence-based guard (parity)', () => {
  for (const [name, source] of LOADER_COPIES) {
    const guard = braceBlock(source, 'function loadDshPrimitives(')
    assert.ok(collapse(guard).includes(mainGuard), `${name}: the main guard must be presence-based: ${mainGuard}`)
    assert.doesNotMatch(
      guard,
      legacyFunctionGuard,
      `${name}: the main guard must not use typeof === 'function' (forwardRef/memo are objects)`
    )
  }

  for (const [name, source] of LANE_COPIES) {
    for (const component of ['Button', 'Input']) {
      const guard = laneGuard(component)
      assert.ok(source.includes(guard), `${name}: missing the presence guard for ${component}: ${guard}`)
      assert.doesNotMatch(
        source,
        new RegExp(`typeof\\s+DshUI\\.${component}\\s*===?\\s*'function'`, 'u'),
        `${name}: ${component} lane still uses the function-shape guard`
      )
    }
    assert.equal(occurrences(source, laneGuard('Button')), 2, `${name}: Btn and IconBtn must both use the guard`)
    assert.equal(occurrences(source, laneGuard('Input')), 1, `${name}: Input must use the guard once`)
  }

  assert.equal(
    occurrences(PART_35, laneGuard('DisclosureRow')),
    1,
    'the aggregate DisclosureRow lane must use the presence guard'
  )
  assert.doesNotMatch(
    PART_35,
    /typeof\s+DshUI\.DisclosureRow\s*===?\s*'function'/u,
    'the aggregate DisclosureRow lane still uses the function-shape guard'
  )
})
