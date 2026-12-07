// 0.6.0 Wave 4B F2：`file-missing` 的 PATTERN 收窄。
//
// 该规则本来是给文件面板/编辑器域准备的（`lib/editor.js`、`lib/routes/files-extra.js`
// 的 `文件不存在或不可读`，以及目录/编辑会话两类兄弟文案）。0.6.0 i18n 补错误码时
// 规则写成了「文件 + 不存在」这种宽匹配，于是 `lib/ssh.js` 的
// `私钥文件不存在: <本机路径>` 也被认领：用户点「测试连接」失败时拿到
// `code=file-missing` 和「刷新目录」的文件面板 hint，而不是凭据域的动作提示。
//
// 收窄方式：文件必须是句子的主语，前面不能有凭据限定词（私钥/密钥/凭据/凭证/证书、
// private key / private-key / key / credential）。凭据消息保持无码（由凭据生产者
// 自己带码的路径不受影响），文件面板的真实文案继续归类。这里断言的是
// `classifyMessage`/`enrichFailure` 的外部行为，与 test/errors.test.mjs 的风格一致。
//
// 0.6.0 Wave 5B P3：收窄最初用的是单字负向 lookbehind（`[私钥密钥凭据凭证证书]`），
// 于是「数据」「证据」「说明书」里的「据」「书」也被当成凭据限定词，把
// `数据文件不存在` 这类正常文件句一起挡掉了。现在限定词按双字词匹配（空格写法同样
// 按词），凭据域保持无码，同时把普通文件名还给文件面板。
import assert from 'node:assert/strict'
import test from 'node:test'

import { ERROR_CATALOG, PATTERNS, classifyMessage, enrichFailure } from '../lib/errors.js'

/** 文件面板/编辑器域的码必须仍由这条规则产出。 */
function fileMissingRuleCount() {
  return PATTERNS.filter(([, code]) => code === 'file-missing').length
}

test('F2: 凭据类的「文件不存在」不再被认领为 file-missing', () => {
  const credentialMessages = [
    // lib/ssh.js:589 的真实生产者文案（凭据域，不是文件面板）。
    '私钥文件不存在: C:\\Users\\alice\\.ssh\\id_ed25519',
    '私钥文件不存在: /home/alice/.ssh/id_ed25519',
    'SSH 私钥文件不存在: C:\\Users\\alice\\.ssh\\id_ed25519',
    '密钥文件不存在',
    '凭据文件不存在',
    '凭证文件不存在',
    '证书文件不存在',
    // 同一语义的英文措辞：文件必须是凭据限定的宾语，不能落到文件面板。
    'private key file does not exist: /home/alice/.ssh/id_ed25519',
    'private-key file is missing',
    'key file not found',
    'credential file is missing'
  ]
  for (const message of credentialMessages) {
    assert.equal(classifyMessage(message), '', message)
    // 路由把无码失败交给 enrichFailure 归类：凭据域不能挂上文件面板的 hint。
    const payload = enrichFailure({ ok: false, error: message })
    assert.equal(payload.code, undefined, message)
    assert.equal(payload.hint, undefined, message)
  }
  // /hosts/test 的 catch 会显式带 `code: error?.code || ''`；空码走同一条归类，
  // 所以这行必须和裸消息结果一致（enrichFailure 保留传入的空串，不会补码）。
  assert.equal(classifyMessage('私钥文件不存在: /home/alice/.ssh/id_ed25519'), '')
  assert.equal(enrichFailure({ ok: false, error: '私钥文件不存在: /home/alice/.ssh/id_ed25519', code: '' }).code, '')
})

test('F2: 文件面板/编辑器的真实文件错误仍归类 file-missing', () => {
  const panelMessages = [
    // lib/editor.js:93 与 lib/routes/files-extra.js:40 的生产者文案。
    '文件不存在或不可读',
    // 目录 hint 是真实产品文案，也是用户最可能贴回报告的一行。
    ERROR_CATALOG['file-missing'].hint,
    ERROR_CATALOG['file-missing'].hintEn,
    // 带动作前缀的说法同样是文件面板的语义。
    '打开文件不存在',
    '预览文件不存在或不可读'
  ]
  for (const message of panelMessages) {
    assert.equal(classifyMessage(message), 'file-missing', message)
  }

  // 面板生产者消息经过 enrichFailure 后照常拿到码、hint 与 retryable。
  const payload = enrichFailure({ ok: false, error: '文件不存在或不可读' })
  assert.equal(payload.code, 'file-missing')
  assert.equal(payload.hint, ERROR_CATALOG['file-missing'].hint)
  assert.equal(payload.hintEn, ERROR_CATALOG['file-missing'].hintEn)
  assert.equal(payload.retryable, false)

  // sshd 配置里的 `Include 文件不存在` 也是真实文件域错误；它只进
  // GET /ssh-config 的 errors 数组、不经 enrichFailure，但归类保持原样。
  assert.equal(classifyMessage('Include 文件不存在'), 'file-missing')
})

test('P3 (W5B): 单字误伤修好——「数据/证据/说明书」文件句重新归类 file-missing', () => {
  // 旧实现按单字回看，「数据」「证据」「说明书」的末字（据/书）落在凭据字类里，
  // 这三类正常文件名因此拿不到码。双字词守卫下它们必须重新命中。
  const ordinaryFileMessages = [
    '数据文件不存在',
    '证据文件不存在',
    '说明书文件不存在',
    '数据文件不可读',
    // 「授权」不含凭据字，但同样是普通限定词，保证守卫没有扩成误伤面。
    '授权文件不存在',
    // 英文对照：data/evidence 从来就不在凭据词表里，必须继续命中。
    'data file not found',
    'evidence file not found'
  ]
  for (const message of ordinaryFileMessages) {
    assert.equal(classifyMessage(message), 'file-missing', message)
  }

  // 反向：守卫换成双字词后，凭据域（含空格写法）仍然一条都不被认领。
  const credentialWords = [
    '私钥文件不存在',
    '密钥文件不存在',
    '凭据文件不存在',
    '凭证文件不存在',
    '证书文件不存在',
    '私钥 文件不存在',
    '密钥 文件不存在',
    '凭据 文件不存在',
    '凭证 文件不存在',
    '证书 文件不存在'
  ]
  for (const message of credentialWords) {
    assert.equal(classifyMessage(message), '', message)
  }
  // 收窄没有拆成多条规则：file-missing 仍只由这一条产出，hint 唯一。
  assert.equal(fileMissingRuleCount(), 1)
})

test('F2: 只收窄 file-missing 这一条规则，其它错误码的归类不变', () => {
  assert.equal(fileMissingRuleCount(), 1, 'file-missing 仍只由一条规则产出')
  // 相邻规则（transfer 域）与通用规则的代表样例保持不变。
  assert.equal(classifyMessage('传输失败：本机源文件不存在或不可读'), 'transfer-source-missing')
  assert.equal(classifyMessage('EACCES: permission denied'), 'runtime-permission')
  assert.equal(classifyMessage('ENOSPC: no space left on device'), 'runtime-disk-low')
  assert.equal(classifyMessage('该路径是目录，不能当作文件打开'), 'file-is-directory')
})
