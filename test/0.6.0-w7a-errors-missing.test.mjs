// 0.6.0 Wave 7B / H-6：`file-missing` 的凭据主体守卫残余。
//
// 报告 analysis/optimize/reports/w7a-host-audit.md 的 H-6 用 `classifyMessage` 实测了
// 28 条样例，分两种方向：
//
//   1. 凭据类「文件不存在」必须**不**归成 `file-missing`（否则文件面板 hint、
//      `file/missing` 阶段会挂到凭据错误上，下一步动作指向错误的面板）；
//   2. 正常文件类错误必须**仍**归成 `file-missing`（既有 W4B/W5B 守卫不能把这些
//      词还回去）。
//
// 分组计数：凭据组 23 条 = 报告两个清单里的 19 条（10 条已挡 + 9 条残余，含
// 「passphrase file not found」的双空格变体）+ 4 条同域邻近变体（真实生产者前缀
// `SSH 私钥…`、大写、`is missing` 结尾、连字符）；正常组 5 条 = 报告正常清单。
// 共 28 条，与报告的样例数一致。
//
// 报告的 9 条残余（credential-file / passphrase / identity / keyfile /
// `private key:` / 「私钥的」/「read key file failed:」/「…(file not found)」）在
// 修复前会先红；本文件就是它们的外部行为回归。
import assert from 'node:assert/strict'
import test from 'node:test'

import { ERROR_CATALOG, PATTERNS, classifyMessage, enrichFailure } from '../lib/errors.js'

/**
 * 凭据域文案：主语是私钥/口令/身份/凭据，不是文件面板要打开的普通文件。
 * 这些消息一旦归成 `file-missing`，就会拿到「文件或目录不存在或不可读」的
 * 面板 hint 和 `file/missing` 阶段。
 */
const CREDENTIAL_MESSAGES = [
  // 报告 H-6「被正确挡住」的 10 条（W4B/W5B 已做的收窄，不能回退）。
  '私钥文件不存在',
  '密钥文件不存在',
  '凭据文件不存在',
  '凭证文件不存在',
  '证书文件不存在',
  'credential file not found',
  'private key file not found',
  'private-key file not found',
  'key file not found',
  '私钥 文件不存在',
  // 报告 H-6「仍会归成 file-missing」的 9 条：本轮要修的残余。
  'credential-file not found',
  'passphrase file not found',
  // 双空格同样是「间隔不是单词边界」的握法，必须一起挡住。
  'passphrase  file not found',
  'identity file not found',
  'keyfile not found',
  'private key: file not found',
  '私钥的文件不存在',
  'read key file failed: file not found',
  // 守卫只挡第一个「文件」时的残余：同一条消息里第二个「file not found」
  // 也不得被认领。
  '私钥文件不存在: D:\\keys\\id_rsa (file not found)',
  // 同域邻近变体：真实生产者带前缀（lib/ssh.js 的「SSH 私钥文件不存在：…」）、
  // 大写、`is missing` 结尾、连字符写法。
  'SSH 私钥文件不存在: /home/alice/.ssh/id_ed25519',
  'PRIVATE KEY FILE DOES NOT EXIST',
  'credential file is missing',
  'private-key file is missing'
]

/** 文件面板/编辑器/目录浏览域的真实错误：必须继续归成 `file-missing`。 */
const ORDINARY_FILE_MESSAGES = [
  '数据文件不存在',
  '证据文件不存在',
  '配置文件不存在',
  'the file does not exist',
  'file not found'
]

test('H-6: 凭据主体的「文件不存在」不得归成 file-missing（28 条样例之凭据组）', () => {
  for (const message of CREDENTIAL_MESSAGES) {
    assert.notEqual(classifyMessage(message), 'file-missing', message)
    // 路由把无码失败交给 enrichFailure 补码：这里同样不能补出文件面板的码。
    const payload = enrichFailure({ ok: false, error: message })
    assert.notEqual(payload.code, 'file-missing', message)
    assert.notEqual(payload.hint, ERROR_CATALOG['file-missing'].hint, message)
    assert.notEqual(payload.hintEn, ERROR_CATALOG['file-missing'].hintEn, message)
  }
})

test('H-6: 正常文件错误仍归 file-missing（28 条样例之正常组）', () => {
  for (const message of ORDINARY_FILE_MESSAGES) {
    assert.equal(classifyMessage(message), 'file-missing', message)
    const payload = enrichFailure({ ok: false, error: message })
    assert.equal(payload.code, 'file-missing', message)
    assert.equal(payload.hint, ERROR_CATALOG['file-missing'].hint, message)
    assert.equal(payload.hintEn, ERROR_CATALOG['file-missing'].hintEn, message)
    assert.equal(payload.retryable, false, message)
  }
})

test('H-6: 文件面板/编辑器/ssh-config 的真实文案回归（W4B/W5B 已 pin 的行为不变）', () => {
  const panelMessages = [
    // lib/editor.js:93、lib/routes/files-extra.js:40 的文本生产者。
    '文件不存在或不可读',
    '打开文件不存在',
    '预览文件不存在或不可读',
    // lib/sshd-config.js:517/534：确实属于文件域，只进 /ssh-config 的 errors 数组。
    'Include 文件不存在',
    'Include 文件不存在：/etc/ssh/sshd_config',
    // 报告正常清单的 W5B 兄弟样例：单字回看误伤过的普通文件名词。
    '说明书文件不存在',
    '授权文件不存在',
    'data file not found',
    'evidence file not found',
    // 目录条目自己的中英 hint 也要能被归类（errors 门禁的样例来源）。
    ERROR_CATALOG['file-missing'].hint,
    ERROR_CATALOG['file-missing'].hintEn
  ]
  for (const message of panelMessages) {
    assert.equal(classifyMessage(message), 'file-missing', message)
  }
})

test('H-6: 守卫按「匹配点前一小段内的凭据主体」判定，不跨句吞掉普通文件句', () => {
  // 句子边界（中文「。」/英文句点）另一侧提到凭据，不得把后面的正常文件句挡住。
  assert.equal(classifyMessage('没有密钥。文件不存在'), 'file-missing')
  assert.equal(classifyMessage('The key was rotated. The file does not exist'), 'file-missing')
  // 英文单词里包含 key 的普通名词不是凭据主体（单词边界，不是子串）。
  assert.equal(classifyMessage('keyboard file not found'), 'file-missing')
  assert.equal(classifyMessage('monkey file not found'), 'file-missing')
})

test('H-6: file-missing 仍由唯一一条规则产出，且只有面板/正常文件句能命中它', () => {
  // 收窄没有拆成多条规则：file-missing 的 hint 仍唯一，错误码语义不变。
  assert.equal(PATTERNS.filter(([, code]) => code === 'file-missing').length, 1, 'file-missing 仍只由一条规则产出')
  // 规则必须仍能被真实生产者文案命中（errors.test.mjs 的 PATTERNS 全覆盖门禁也依赖它）。
  assert.equal(classifyMessage('文件不存在或不可读'), 'file-missing')
  assert.equal(classifyMessage('file not found'), 'file-missing')
})
