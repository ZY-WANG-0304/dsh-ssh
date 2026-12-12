// 0.6.0 回归：本机临时目录也是「本机布局」，失败消息里的 `/tmp/...` 必须被遮。
//
// 背景（CI 实测）：`test/files-routes-port.test.mjs` 的
// 「transfer/list filters by host and masks a snapshot failure」在 Linux 上失败——
// `redactionPlan()` 收集本机路径时只有 store root / `paths` / 工作区 `nativePath`
// / `homedir()`，没有 `tmpdir()`。Windows 上 `C:\Users\…\Temp\x` 落在盘符规则里，
// 所以本地一直绿；POSIX 上 `/tmp/dsh-list-secret` 既不在 home 下也不是盘符，
// 就原样漏进响应体。
//
// 这里把两种平台形态都钉住（不依赖当前测试机是哪个平台）：
//   1. POSIX 形态的临时目录（显式 `tmp: '/tmp'`，模拟 Linux）会被遮；
//   2. 真实 `os.tmpdir()` 默认参与脱敏（Linux 上就是第 1 条的实盘版本）；
//   3. 真正的远端路径（在 `workspaces[].remotePath` 里）保持原样；
//   4. `home: false` 语义不变，临时目录有自己独立的 `tmp: false` 开关；
//   5. 计划缓存把 `tmp` 算进签名，同一 store 的两个计划不会串；
//   6. 边界锚定不变：`<tmp>-backup` 是另一个路径，不该被当成临时目录遮掉。
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { REDACTED_PATH, redactText } from '../lib/util.js'

/** A store whose only remote path is a real remote path, not a local root. */
function storeWith(remotePath = '/home/deploy/app/config.yml') {
  return {
    root: '/home/ci/.dsh/ssh-remote',
    hosts: [{ id: 'h1', name: 'deploy-host', defaultPath: '~' }],
    workspaces: [
      {
        id: 'ws-app-abc123',
        hostId: 'h1',
        name: 'app',
        remotePath,
        nativePath: '/home/ci/.dsh/ssh-remote/anchors/ws-app-abc123'
      }
    ]
  }
}

/** The exact shape the failing CI test builds: a POSIX temp path inside an errno. */
const POSIX_TMP = '/tmp'
const POSIX_SECRET = `${POSIX_TMP}/dsh-list-secret`
const POSIX_FAILURE = `EACCES: permission denied, open '${POSIX_SECRET}'`

test('a POSIX temp path is masked like the home directory (Linux shape)', () => {
  const out = redactText(POSIX_FAILURE, { store: storeWith(), home: false, tmp: POSIX_TMP })
  assert.equal(out.includes(POSIX_SECRET), false, `temp path leaked: ${out}`)
  assert.equal(out, `EACCES: permission denied, open '${REDACTED_PATH}'`)
})

test('the real os.tmpdir() takes part by default, no context key needed', () => {
  const inside = `${tmpdir()}/dsh-tmpdir-redaction`
  const out = redactText(`ENOENT: no such file or directory, mkdir '${inside}'`, storeWith())
  assert.equal(out.includes(inside), false, `real temp path leaked: ${out}`)
  assert.equal(out, `ENOENT: no such file or directory, mkdir '${REDACTED_PATH}'`)
})

test('a remote path is still left alone', () => {
  const store = storeWith()
  const remote = store.workspaces[0].remotePath
  const out = redactText(`cannot read ${remote} on the remote host`, { store })
  assert.equal(out, `cannot read ${remote} on the remote host`)
})

test('a "remote" path under the local temp root is masked, never echoed', () => {
  // Same rule as the home directory: a value that really sits under a local root
  // is not the other machine. Masking too much is the safe direction; echoing a
  // local path because a store field claimed it was remote is the leak.
  const store = storeWith(`${POSIX_TMP}/build/cache.yml`)
  const out = redactText(`cannot read ${POSIX_TMP}/build/cache.yml`, { store, tmp: POSIX_TMP })
  assert.equal(out.includes(`${POSIX_TMP}/build`), false, `remote-under-local-temp leaked: ${out}`)
})

test('home: false keeps its old meaning; tmp has its own opt-out', () => {
  // `home: false` is the purely synthetic-test switch: the home prefix stays.
  const backup = '/home/ci/.dsh/ssh-remote-backup'
  assert.equal(redactText(backup, { store: storeWith(), home: false, tmp: POSIX_TMP }), backup)
  // ...and it does not switch the temp root off: a temp path is masked either way.
  assert.equal(
    redactText(POSIX_FAILURE, { store: storeWith(), home: false, tmp: POSIX_TMP }),
    `EACCES: permission denied, open '${REDACTED_PATH}'`
  )
  // `tmp: false` is the matching opt-out for synthetic tests that want no temp root.
  const synthetic = redactText(`${POSIX_TMP}/dsh-list-secret`, { store: storeWith(), tmp: false })
  assert.equal(synthetic, `${POSIX_TMP}/dsh-list-secret`)
})

test('the cached plan is keyed on tmp as well', () => {
  const store = storeWith()
  // Same store object on purpose: only the context differs, so the plan cache
  // must not answer the second call with the first call's plan.
  const withTmp = redactText(POSIX_FAILURE, { store, home: false, tmp: POSIX_TMP })
  const withoutTmp = redactText(POSIX_FAILURE, { store, home: false, tmp: false })
  assert.equal(withTmp, `EACCES: permission denied, open '${REDACTED_PATH}'`)
  assert.equal(withoutTmp, POSIX_FAILURE)
})

test('the boundary anchor still separates <tmp> from <tmp>-backup', () => {
  const sibling = `${POSIX_TMP}-backup/dsh-list-secret`
  const out = redactText(sibling, { store: storeWith(), home: false, tmp: POSIX_TMP })
  assert.equal(out, sibling, 'a prefix of the temp root is a different path (spec S.8)')
})
