// 0.6.0 Wave 4B F3：bridge journal 的 async persist 在「serial 检查之后、rename
// 完成之前」会被同步 flush（turn end / 退出）反超（STAB-05 只覆盖了 writeFile
// 窗口）。窗口里顺序是：
//   1. async persist 用旧快照写临时文件并通过 serial 检查；
//   2. 同步 persistSync bump serial，把更新快照 rename 到位；
//   3. async 那条旧快照的 rename 落地，覆盖掉新文件（磁盘游标回退）；
//   4. async 再把旧内容的 signature 记成「已写」，下一次 flush 因签名相同而不写。
// 第 4 步是最隐蔽的：修法必须在 async persist 内部发现 serial 已被超过后，立刻把
// 最新快照补写回去并清掉错误的 signature，而不是指望下一次 flush 自愈。
//
// 断言的是外部可观察结果：磁盘上的游标、是否发生多余/缺失的写、临时文件是否
// 清理干净。只在需要控制 rename 时序时注入 journalIO。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SessionBridge } from '../lib/bridge.js'

async function makeTmp(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-w4-journal-race-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'ssh-remote')
  await mkdir(root, { recursive: true })
  return root
}

function journalEntry(workspaceId, updatedAt, offset = 1) {
  return {
    workspaceId,
    remoteSessionId: `remote-${workspaceId}`,
    updatedAt,
    active: { offset, shadow: { lastSeq: offset }, follow: { offset } }
  }
}

async function seedJournal(root, sessions) {
  await writeFile(join(root, 'bridge.json'), JSON.stringify({ version: 2, sessions }), 'utf8')
}

async function readJournal(root) {
  return JSON.parse(await readFile(join(root, 'bridge.json'), 'utf8'))
}

function makeBridge(t, { root, workspaces = [], hosts = [] } = {}) {
  const store = {
    root,
    settings: { bridgeEnabled: true, remotePermissionMode: 'danger-full-access' },
    hosts,
    workspaces,
    loaded: true
  }
  const bridge = new SessionBridge({ pool: {}, store, manager: {}, log: () => {} })
  t.after(() => bridge.dispose())
  return bridge
}

/** Real IO plus async/sync write counters, so a redundant flush is visible. */
function countingIO(overrides = {}) {
  const calls = { asyncWrites: 0, syncWrites: 0 }
  const io = {
    mkdir,
    writeFile: async (...args) => {
      calls.asyncWrites += 1
      return writeFile(...args)
    },
    rename,
    unlink,
    mkdirSync,
    writeFileSync: (...args) => {
      calls.syncWrites += 1
      return writeFileSync(...args)
    },
    renameSync,
    unlinkSync,
    ...overrides
  }
  return { io, calls }
}

test('F3: a sync flush landing inside the async rename window survives the stale rename', async (t) => {
  const root = await makeTmp(t)
  await seedJournal(root, {})
  const bridge = makeBridge(t, { root, workspaces: [{ id: 'ws-1', hostId: 'h1' }], hosts: [{ id: 'h1' }] })
  bridge.journal = { s1: journalEntry('ws-1', new Date().toISOString(), 1) }

  let armed = true
  let syncFlushes = 0
  const { io, calls } = countingIO()
  const realRename = io.rename
  io.rename = async (from, to) => {
    if (armed) {
      armed = false
      // Real world: the rename syscall is already in flight when a turn end
      // flushes the newer cursor synchronously.
      bridge.journal.s1 = journalEntry('ws-1', new Date(Date.now() + 1000).toISOString(), 99)
      bridge.persistSync()
      syncFlushes += 1
    }
    await realRename(from, to)
  }
  bridge.journalIO = io

  await bridge.persist() // snapshot offset = 1
  assert.equal(syncFlushes, 1, 'the sync flush did land inside the rename window')

  // The stale rename did land after the sync flush, so only an in-persist repair
  // can keep the newest cursor on disk.
  assert.equal((await readJournal(root)).sessions.s1.active.offset, 99, 'the newest cursor must survive the stale rename')

  // The repair must reset the written signature too: a no-op persist afterwards
  // has no reason to write, which proves memory and disk agree here and now.
  calls.asyncWrites = 0
  calls.syncWrites = 0
  await bridge.persist()
  assert.equal(calls.asyncWrites, 0, 'no follow-up async write is needed after the repair')
  assert.equal(calls.syncWrites, 0, 'no follow-up sync write is needed after the repair')

  const leftovers = (await readdir(root)).filter((name) => name.includes('.tmp'))
  assert.deepEqual(leftovers, [], 'no temp snapshot is left behind')
})

test('F3: the normal async path still writes once and never runs the sync repair', async (t) => {
  const root = await makeTmp(t)
  await seedJournal(root, {})
  const bridge = makeBridge(t, { root, workspaces: [{ id: 'ws-1', hostId: 'h1' }], hosts: [{ id: 'h1' }] })
  bridge.journal = { s1: journalEntry('ws-1', new Date().toISOString(), 7) }

  const { io, calls } = countingIO()
  bridge.journalIO = io

  await bridge.persist()
  assert.equal(calls.asyncWrites, 1, 'one async snapshot write')
  assert.equal(calls.syncWrites, 0, 'the repair must not fire without a serial mismatch')
  assert.equal((await readJournal(root)).sessions.s1.active.offset, 7)
})
