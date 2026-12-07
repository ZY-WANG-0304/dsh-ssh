// 0.6.0 Wave 2 — remaining accessibility surfaces (UI-A11Y-06/08/10/11/12, F-05, i18n-05).
// Source-level assertions: the client parts run inside the concatenated factory, so
// these tests pin the wiring (what opens a confirm, what is announced, which key is
// read) instead of mounting React.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function read(name) {
  return readFileSync(new URL(`../lib/client/${name}`, import.meta.url), 'utf8')
}

const FORWARDS = read('65-forward-pane.js')
const DIAG = read('56-diagnostics.js')
const KNOWN_HOSTS = read('57-known-hosts.js')
const DIALOG_BODY = read('69-dialog-body.js')
const IMPORT_DIALOG = read('56-import-dialog.js')
const PANEL_NAV = read('55-panel-nav.js')
const REMOTE_FILES = read('84-remote-files.js')

function occurrenceCount(source, needle) {
  return source.split(needle).length - 1
}

function zhValue(source, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = new RegExp(`'${escaped}':\\s*'([^']*)'`, 'u').exec(source)
  assert.ok(match, `no dictionary value for ${key}`)
  return match[1]
}

function pairCount(source, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return (source.match(new RegExp(`'${escaped}':`, 'gu')) || []).length
}

// ── UI-A11Y-08: forward rule delete asks first; cancel sends no request ─────

test('UI-A11Y-08 删除转发规则先确认，取消不会发请求', () => {
  // The row still reports the intent; the parent turns it into a dialog.
  assert.match(FORWARDS, /onClick: \(\) => \{ setMenuOpen\(false\); if \(props\.onRemove\) props\.onRemove\(row\) \}/u)
  assert.match(FORWARDS, /onRemove: requestRemoveRule/u)
  assert.doesNotMatch(FORWARDS, /onRemove: removeRule/u)

  const start = FORWARDS.indexOf('const requestRemoveRule')
  assert.ok(start >= 0, 'requestRemoveRule is missing')
  const end = FORWARDS.indexOf('const explainCopyUnavailable', start)
  const chunk = FORWARDS.slice(start, end)

  // Reuse the host confirm primitives: title, body, danger styling, labels.
  assert.match(chunk, /pushSshDialog\(\{/u)
  assert.match(chunk, /render: SshConfirmDialog/u)
  assert.match(chunk, /danger: true/u)
  assert.match(chunk, /title: t\('forwards\.deleteTitle'\)/u)
  assert.match(chunk, /t\('forwards\.deleteBody'\)/u)
  assert.match(chunk, /cancelLabel: t\('common\.cancel'\)/u)

  // Only onConfirm may reach the API: cancelling closes the dialog.
  const beforeConfirm = chunk.slice(0, chunk.indexOf('onConfirm'))
  assert.doesNotMatch(beforeConfirm, /\bapi\(|runAction\(|removeRule\(/u)
  assert.match(chunk, /onConfirm: \(\) => removeRule\(rule\)/u)

  // A failed remove keeps a human message for the confirm dialog instead of closing.
  assert.match(FORWARDS, /if \(!data\) return \{ ok: false, message: t\('forwards\.removeFailed'\) \}/u)
  for (const key of ['forwards.deleteTitle', 'forwards.deleteBody']) {
    assert.equal(pairCount(FORWARDS, key), 2, `${key} needs zh + en`)
  }
})

// ── UI-A11Y-08 (second surface): stop editing discards on confirmation ──────

test('UI-A11Y-08 停止编辑/丢弃已有确认（84 停止编辑路径）', () => {
  // The files agent landed this in Wave 1; keep it pinned from the a11y side so a
  // later refactor cannot silently drop the guard.
  assert.match(REMOTE_FILES, /editor\.stopConfirmTitle/u)
  assert.match(REMOTE_FILES, /editor\.stopConfirmBody/u)
  assert.match(REMOTE_FILES, /onStop: \(\) => requestStop\(\)/u)
  assert.match(REMOTE_FILES, /open: stopConfirmOpen/u)
})

// ── UI-A11Y-10: a failed copy is visible and announced ─────────────────────

test('UI-A11Y-10 诊断报告复制失败会显示并播报', () => {
  // Copy goes through the shared primitive and reports failure to the dialog.
  assert.match(DIAG, /await copyText\(text, \{ silent: true \}\)/u)
  assert.match(DIAG, /copyError: ok \? '' : t\('diag\.copyFailed'\)/u)
  // A live region that exists from the first render, not a freshly inserted node.
  assert.match(DIAG, /h\('span', \{ className: 'sshR-caption', role: 'status', 'aria-live': 'polite' \}, state\.copyError\)/u)
  assert.equal(pairCount(DIAG, 'diag.copyFailed'), 2)
  assert.ok(zhValue(DIAG, 'diag.copyFailed').length > 0)
})

test('UI-A11Y-10 已知主机复制指纹失败会提示', () => {
  assert.match(KNOWN_HOSTS, /await copyText\(entry\.fingerprint, \{ silent: true \}\)/u)
  assert.match(KNOWN_HOSTS, /sshDialogToast\(t\('knownHosts\.copyFailed'\), \{ tone: 'error' \}\)/u)
  assert.equal(pairCount(KNOWN_HOSTS, 'knownHosts.copyFailed'), 2)
})

test('UI-A11Y-10 向导里的复制错误/日志不再裸调剪贴板', () => {
  assert.equal(occurrenceCount(DIALOG_BODY, 'copyDialogText('), 2, 'both wizard copy buttons go through the helper')
  assert.doesNotMatch(DIALOG_BODY, /navigator\.clipboard/u)
  assert.match(IMPORT_DIALOG, /function copyDialogText\(value\)/u)
  assert.match(IMPORT_DIALOG, /copyText\(text, \{ silent: true \}\)/u)
  assert.match(IMPORT_DIALOG, /sshDialogToast\(t\('z\.copyFailed'\), \{ tone: 'error' \}\)/u)
  assert.equal(pairCount(IMPORT_DIALOG, 'z.copyFailed'), 2)
})

// ── UI-A11Y-11: icon-only controls have names, disabled ones explain ───────

test('UI-A11Y-11 端口选择器的关闭图标按钮有可访问名称', () => {
  assert.match(FORWARDS, /title: t\('common\.close'\),\s*\n\s*'aria-label': t\('common\.close'\),\s*\n\s*icon: h\(Icon, \{ name: 'x', size: 12 \}\)/u)
})

test('UI-A11Y-11 被禁用动作的原因不再是只有 title', () => {
  // 65: the copy entry stays reachable and explains itself through the toast.
  assert.match(FORWARDS, /'aria-disabled': address \? undefined : 'true'/u)
  assert.doesNotMatch(FORWARDS, /disabled: !address/u)
  assert.match(FORWARDS, /onCopyUnavailable: explainCopyUnavailable/u)
  assert.match(FORWARDS, /showToast\(t\('forwards\.copyUnavailable'\), 'warn'\)/u)

  // 57: no fingerprint means no copy control at all (nothing unexplained to focus).
  assert.doesNotMatch(KNOWN_HOSTS, /disabled: !entry\.fingerprint/u)
  assert.match(KNOWN_HOSTS, /entry\.fingerprint\s*\n\s*\? h\(IconBtn,/u)

  // 56: the import row keeps its reason as a real node linked with aria-describedby.
  assert.match(IMPORT_DIALOG, /'aria-describedby': disabled \? `sshR-import-opt-\$\{index\}-reason` : undefined/u)
  assert.match(IMPORT_DIALOG, /id: `sshR-import-opt-\$\{index\}-reason`, className: 'sshR-sr-only' \}, disabledReason/u)
  assert.doesNotMatch(IMPORT_DIALOG, /title: disabledReason/u)
})

// ── UI-A11Y-06: the dialog toast host is a live region that outlives toasts ─

test('UI-A11Y-06 弹层与转发面板的提示有常驻 live region，可见 toast 不重复播报', () => {
  assert.match(IMPORT_DIALOG, /h\('div', \{ className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' \},\s*\n\s*toasts\.length > 0 \? toasts\[toasts\.length - 1\]\.text : ''\)/u)
  assert.match(IMPORT_DIALOG, /className: 'sshR-dialog-toast-host',\s*\n\s*'aria-hidden': 'true'/u)
  // The forwards pane used to insert its own role=status node with the text.
  assert.match(FORWARDS, /h\('div', \{ className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' \}, toast \? toast\.text : ''\)/u)
  assert.match(FORWARDS, /className: 'sshR-ports-toast', 'data-tone': toast\.tone, 'aria-hidden': 'true'/u)
  // 52-hosts-pane already owns a permanent flash live region since Wave 1.
  assert.match(read('52-hosts-pane.js'), /className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' \}, flash\)/u)
})

// ── i18n-05: security prompts say 主机密钥指纹 ─────────────────────────────

test('i18n-05 安全提示统一说「主机密钥指纹」', () => {
  assert.equal(zhValue(DIAG, 'diag.hostKey'), '主机密钥指纹')
  assert.match(zhValue(DIAG, 'z.hostKeyTrust'), /主机密钥指纹/u)
  assert.equal(zhValue(DIAG, 'z.hostKeyTrust').includes('主机密钥指纹'), true)

  // Any 主机指纹 left in my parts must be the full 主机密钥指纹 spelling.
  for (const [name, source] of [['65-forward-pane.js', FORWARDS], ['56-diagnostics.js', DIAG], ['57-known-hosts.js', KNOWN_HOSTS], ['69-dialog-body.js', DIALOG_BODY]]) {
    const zhValues = [...source.matchAll(/'[^']+':\s*'((?:[^'\\]|\\.)*)'/gu)]
      .map((match) => match[1])
      .filter((value) => /[\u4e00-\u9fff]/u.test(value))
    for (const value of zhValues) {
      assert.doesNotMatch(value, /(?<!密钥)主机指纹/u, `${name} 的文案仍写成主机指纹：${value}`)
    }
  }
  // English follows the same rule: name the host key, not just a fingerprint.
  assert.match(zhValue(DIAG, 'diag.hostKey'), /主机密钥指纹/u)
  assert.equal(zhValue(DIAG, 'diag.hostKey'), '主机密钥指纹')
  const enBlock = DIAG.slice(DIAG.indexOf('Object.assign(DICT.en'))
  assert.match(enBlock, /'diag\.hostKey': 'Host key fingerprint'/u)
})

// ── F-05: 55-panel-nav drops the unused pub/sub pair ───────────────────────

test('F-05 55-panel-nav 删除未被引用的面板导航事件总线', () => {
  assert.doesNotMatch(PANEL_NAV, /subscribePanelNav|emitPanelNav|panelNavListeners/u)
  for (const name of ['registerPanelOpener', 'openPanel', 'navigatePanel']) {
    assert.match(PANEL_NAV, new RegExp(`function ${name}\\(`, 'u'), `${name} must stay`)
  }
  // No part may still call the removed emitter (the built clients are regenerated).
  for (const name of ['52-hosts-pane.js', '53-device-detail.js', '65-forward-pane.js', '71-quick-connect.js', '90-apply.js']) {
    const source = read(name)
    assert.doesNotMatch(source, /subscribePanelNav|emitPanelNav/u, `${name} still uses the removed panel-nav bus`)
  }
})
