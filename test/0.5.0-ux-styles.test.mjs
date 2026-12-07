// 0.5.0 design-system acceptance: dead CSS purge, token-only visuals and
// interaction/a11y contracts (spec A.3 / A.6 / A.7, M.2, M3.1-M3.4).
//
// The stylesheet is assembled from `NN-styles*.js` template strings, so these
// tests read it as source. They pin what a browser would otherwise only catch
// by eye: no orphan selector left by the deleted row menu / cloud glyph, no raw
// colour, a focus ring on every plugin surface, reduced-motion fallbacks and
// 272px / 200% zoom safety.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reverseClassesFor } from '../scripts/classes.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = join(here, '..', 'lib', 'client')
const partNames = readdirSync(clientDir)
  .filter((name) => /^\d\d-[a-z0-9-]+\.js$/u.test(name))
  .sort()
const styleFiles = partNames.filter(
  (name) => /^\d\d-styles(?:-[a-z0-9-]+)?\.js$/u.test(name) && name !== '31-styles-vendor.js'
)
const styleSources = new Map(styleFiles.map((name) => [name, readFileSync(join(clientDir, name), 'utf8')]))
const allCss = [...styleSources.values()].join('\n')
const functionalSources = new Map(
  partNames
    .filter((name) => !styleFiles.includes(name))
    .map((name) => [name, readFileSync(join(clientDir, name), 'utf8')])
)
const read = (name) => readFileSync(join(clientDir, name), 'utf8')
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//gu, '')

/** Flat CSS rules of one part: `{ selector, body }` in source order. */
function parseRules(source) {
  const css = stripComments(source)
  const rules = []
  const stack = []
  let statementStart = 0
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '{') {
      const selector = css.slice(statementStart, i).trim()
      if (selector && !selector.startsWith('@')) {
        rules.push({ selector, open: i, body: '', close: -1 })
        stack.push(rules.length - 1)
      } else {
        stack.push(null)
      }
      statementStart = i + 1
    } else if (css[i] === '}') {
      const index = stack.pop()
      if (index !== null && index !== undefined) {
        rules[index].close = i
        rules[index].body = css.slice(rules[index].open + 1, i)
      }
      statementStart = i + 1
    }
  }
  return rules
}

const allRules = styleFiles.flatMap((name) => parseRules(styleSources.get(name)))

test('UX.1: CSS from the removed row menu / cloud glyph is gone', () => {
  for (const token of [
    '.dsh-ssh-cloud-slot',
    '[data-dsh-ssh-cloud',
    '.dsh-ssh-row-menu',
    '.dsh-ssh-menu-item',
    '.dsh-ssh-menu-sep',
    '.dsh-ssh-spin'
  ]) {
    assert.ok(!allCss.includes(token), `orphan selector survived: ${token}`)
  }

  // The only functional mentions allowed are defensive removals of the old node
  // (86-row-decoration). A render site would be a real regression.
  for (const token of ['dsh-ssh-cloud-slot', 'data-dsh-ssh-cloud', 'dsh-ssh-row-menu', 'dsh-ssh-menu-item', 'dsh-ssh-spin']) {
    for (const [file, source] of functionalSources) {
      source.split('\n').forEach((line, index) => {
        if (!line.includes(token)) return
        assert.match(
          line,
          /classList\.remove|\.remove\(\)|querySelector/u,
          `${file}:${index + 1} still renders ${token}: ${line.trim()}`
        )
      })
    }
  }
})

test('UX.2: every class in the stylesheet is still referenced by a client part', () => {
  // The matcher lives in scripts/classes.mjs so this acceptance test and the
  // class gate share one rule (F-08): exact literal reference, registered dynamic
  // family, reserved surface name, or a reviewed known-dead entry. The old
  // prefix fallback passed every class of a deleted component (`rem-…`) as long as
  // some `'rem-` string survived, which is how this test stayed green over five
  // orphan selectors.
  const { dead, knownDebt, staleDebt } = reverseClassesFor(clientDir)
  assert.deepEqual(dead, [], `dead selectors: ${dead.join(', ')}`)
  assert.deepEqual(
    staleDebt,
    [],
    `known-dead entries that are referenced again or deleted (update KNOWN_DEAD_CLASSES): ${staleDebt.join(', ')}`
  )
  assert.ok(knownDebt.length > 0, 'the reviewed dead-selector ratchet is empty, but F-06 has not removed the five rules yet')
})

test('UX.3: legacy wizard/card/panel blocks were deleted', () => {
  for (const token of [
    '.sshR-zd',
    '.sshR-bgPill',
    '.sshR-bgText',
    '.rem-card',
    '.rem-panel-',
    '.rem-device-list',
    '.rem-empty{',
    '.dsh-ssh-file-head{',
    '.dsh-ssh-file-path{',
    '.dsh-ssh-file-note{'
  ]) {
    assert.ok(!allCss.includes(token), `legacy block survived: ${token}`)
  }
})

test('UX.4: colour declarations use DSH tokens only and no gradients exist', () => {
  const colourProps = /^(color|background|background-color|border|border-color|border-(?:top|right|bottom|left)-color|outline|outline-color|fill|stroke|box-shadow|text-shadow|accent-color|caret-color)$/u
  const violations = []
  for (const rule of allRules) {
    for (const declaration of rule.body.split(';')) {
      const colon = declaration.indexOf(':')
      if (colon < 0) continue
      const prop = declaration.slice(0, colon).trim().toLowerCase()
      const value = declaration.slice(colon + 1).trim()
      if (!colourProps.test(prop)) continue
      if (/^(?:box|text)-shadow$/u.test(prop)) continue // existing gate allow-lists shadows
      if (/var\(--(?:dsw|rem|ssh)-/u.test(value)) continue
      if (/^(?:transparent|currentcolor|inherit|none|unset|initial)$/iu.test(value)) continue
      if (/^[\d.]+(?:px)?\s*(?:solid|dashed|dotted)?\s*transparent$/iu.test(value)) continue
      if (/^[\d.]+(?:px)?\s*(?:solid|dashed|dotted)?$/iu.test(value)) continue
      violations.push(`${rule.selector.slice(0, 60)} -> ${prop}: ${value}`)
    }
  }
  assert.deepEqual(violations, [], `non-token colour declarations:\n${violations.join('\n')}`)
  assert.ok(!/gradient\(/iu.test(allCss), 'self-made gradients are not part of the design system')
  assert.ok(!/var\(\s*--[\w-]+\s*,\s*(?:#|oklch\(|rgba?\()/iu.test(allCss), 'token fallbacks with raw colours are forbidden')
})

test('UX.5: every plugin surface has a 2px focus-visible ring', () => {
  const base = read('31-styles-base.js')
  for (const root of [
    '.dsh-ssh-files',
    '.dsh-ssh-file-preview',
    '[data-dsh-ssh-row]',
    '.sshR-terminal',
    '.sshR-quick-overlay',
    '.sshR-dialog-overlay'
  ]) {
    assert.ok(base.includes(root), `focus ring misses surface ${root}`)
  }
  assert.match(base, /outline:2px solid var\(--dsw-alias-state-business-primary\)/u)
  assert.match(base, /outline-offset:2px/u)

  const panel = read('31-styles-panel.js')
  assert.match(panel, /\.sshR-panel-root :where\(button,input:not\(\.sshR-fieldInput\),select,textarea,\[tabindex\]\):focus-visible\{outline:2px solid var\(--dsw-alias-state-business-primary\)/u)
  assert.ok(!/\.sshR-panel-root[^{]*\{[^}]*--dsw-alias-brand-primary/u.test(panel), 'panel ring must use the business token')

  // No `outline:none` on an interactive surface without a visible focus peer.
  // Shell-owned atoms (.sshR-fieldInput) draw their own ring in the shell
  // stylesheet, so their opt-out is the one documented exception.
  for (const rule of allRules) {
    if (!/outline\s*:\s*none/u.test(rule.body)) continue
    if (/\.(?:sshR-fieldInput|rem-primitive-)/u.test(rule.selector)) continue
    const baseSelector = rule.selector.split(',')[0].replace(/:focus-visible|:focus\b/gu, '').trim()
    const peer = allRules.some(
      (candidate) =>
        candidate !== rule &&
        candidate.selector.includes(baseSelector) &&
        /:focus/u.test(candidate.selector) &&
        /(?:outline\s*:\s*(?!none)|box-shadow\s*:|border-color\s*:)/u.test(candidate.body)
    )
    assert.ok(peer, `outline:none without focus ring: ${rule.selector}`)
  }
})

test('UX.6: prefers-reduced-motion neutralises every plugin surface', () => {
  const base = read('31-styles-base.js')
  const block = /@media \(prefers-reduced-motion:reduce\)\{([\s\S]*?)\n\}/u.exec(base)
  assert.ok(block, 'missing the global reduced-motion block')
  const body = block[1]
  assert.match(body, /animation:none!important/u)
  assert.match(body, /transition:none!important/u)
  for (const root of [
    '.rem-ui',
    '.rem-body',
    '.sshR-panel',
    '.sshR-panel-root',
    '.sshR-quick-overlay',
    '.sshR-dialog-overlay',
    '.sshR-terminal',
    '.dsh-ssh-files',
    '.dsh-ssh-file-preview',
    '[data-dsh-ssh-row]'
  ]) {
    assert.ok(body.includes(root), `reduced-motion misses ${root}`)
  }
  // Portal dialogs and the fixed progress pill have no covered ancestor, so
  // their motion classes are listed explicitly.
  for (const token of ['.sshR-import-row', '.sshR-known-row', '.sshR-ports-rule', '.rem-pill', '.rem-spin']) {
    assert.ok(body.includes(token), `reduced-motion misses ${token}`)
  }
})

test('UX.7: 272px panel and 200% zoom keep the layout inside the viewport', () => {
  const panel = read('31-styles-panel.js')
  assert.match(panel, /\.sshR-panel-root\{[^}]*min-width:0/u)
  assert.match(panel, /\.sshR-panel-page\{[^}]*container-type:inline-size/u)
  assert.match(panel, /@container \(min-width:360px\)\{/u)
  assert.match(panel, /\.sshR-panel-title\{[^}]*overflow:hidden[^}]*text-overflow:ellipsis/u)

  // No rule may demand a hard minimum wider than the 272px sidebar.
  for (const rule of allRules) {
    for (const match of rule.body.matchAll(/min-width\s*:\s*(\d+(?:\.\d+)?)px/gu)) {
      assert.ok(Number(match[1]) <= 272, `min-width ${match[1]}px overflows a 272px panel: ${rule.selector}`)
    }
  }

  const ports = read('34-styles-ports.js')
  assert.match(ports, /@media \(max-width:560px\)\{/u)
  assert.match(ports, /@container \(max-width:560px\)\{/u)
  assert.match(ports, /\.sshR-ports-grid\{grid-template-columns:1fr\}/u)

  const files = read('38-styles-files.js')
  assert.match(stylesOf('.dsh-ssh-file-preview'), /container-type:inline-size/u)
  assert.match(files, /@container \(max-width: 560px\)\{/u)
  assert.ok(!/@media \(max-width: 560px\)/u.test(files), 'file preview must key off its own container, not the window')

  const dialogs = read('37-styles-dialogs.js')
  assert.match(dialogs, /\.sshR-import-detail\{[^}]*width:320px/u)
  assert.match(dialogs, /\[data-narrow=true\] \.sshR-import-detail\{[^}]*width:auto/u)
  assert.match(dialogs, /\.sshR-dialog-card\{[^}]*max-height:84vh/u)

  assert.match(stylesOf('.rem-dialog'), /width:calc\(100vw - 2rem\)/u)
  assert.match(stylesOf('.rem-dialog'), /max-height:calc\(90dvh - 1rem\)/u)
  assert.match(stylesOf('.sshR-quick'), /width:min\(560px,calc\(100vw - 24px\)\)/u)
})

function stylesOf(selector) {
  const rule = allRules.find((candidate) => candidate.selector === selector)
  assert.ok(rule, `missing rule ${selector}`)
  return rule.body
}
