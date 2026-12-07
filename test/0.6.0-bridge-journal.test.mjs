// 0.6.0 W2 回归：bridge journal 有界/清理（ST-07/STAB-04）、异步与同步写盘
// 竞态（STAB-05）、streamSeen 诊断表有界（STAB-08）。
//
// 断言的都是外部可观察结果：文件里还剩哪些游标、最终文件内容、写盘次数、
// 诊断 Map 大小。不 mock 内部实现，只在需要控制写盘时序时注入 journalIO。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SessionBridge } from '../lib/bridge.js'

const DAY_MS = 24 * 60 * 60 * 1000

async function makeTmp(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-bridge-journal-'))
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

function makeBridge(t, { root, workspaces = [], hosts = [], loaded = true, ctx = null, log = [] } = {}) {
  const store = {
    root,
    settings: { bridgeEnabled: true, remotePermissionMode: 'danger-full-access' },
    hosts,
    workspaces,
    loaded
  }
  const bridge = new SessionBridge({ pool: {}, store, manager: {}, log: (level, message) => log.push([level, message]), ctx })
  t.after(() => bridge.dispose())
  return bridge
}

function countingIO() {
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
    unlinkSync
  }
  return { io, calls }
}

// -- STAB-04/ST-07: 删除项目/设备后游标不残留 --------------------------------

test('STAB-04: cancelWorkspace drops the journal cursors of that project only', async (t) => {
  const root = await makeTmp(t)
  const now = new Date()
  await seedJournal(root, {
    's-ws1-new': journalEntry('ws-1', now.toISOString()),
    's-ws1-old': journalEntry('ws-1', new Date(now.getTime() - 60_000).toISOString()),
    's-ws2': journalEntry('ws-2', now.toISOString())
  })
  const workspaces = [{ id: 'ws-1', hostId: 'h1' }, { id: 'ws-2', hostId: 'h1' }]
  const bridge = makeBridge(t, { root, workspaces, hosts: [{ id: 'h1' }] })
  assert.deepEqual(Object.keys(bridge.journal).sort(), ['s-ws1-new', 's-ws1-old', 's-ws2'])

  await bridge.cancelWorkspace('ws-1')
  bridge.persistSync()

  const disk = await readJournal(root)
  assert.deepEqual(Object.keys(disk.sessions), ['s-ws2'], 'only the removed project loses its cursors')
  assert.deepEqual(Object.keys(bridge.journal), ['s-ws2'], 'memory matches the file')
})

test('STAB-04: forgetHost drops cursors whose project belongs to the removed device', async (t) => {
  const root = await makeTmp(t)
  const now = new Date().toISOString()
  await seedJournal(root, {
    's-h1': journalEntry('ws-h1', now),
    's-h2': journalEntry('ws-h2', now),
    // A cursor with no project record at all: belongs to nobody, kept until TTL.
    's-unknown': journalEntry('ws-missing', now)
  })
  const workspaces = [{ id: 'ws-h1', hostId: 'h1' }, { id: 'ws-h2', hostId: 'h2' }]
  const bridge = makeBridge(t, { root, workspaces, hosts: [{ id: 'h1' }, { id: 'h2' }] })

  bridge.forgetHost('h1')
  const disk = await readJournal(root)
  assert.equal(disk.sessions['s-h1'], undefined, 'the removed device loses its cursor')
  assert.ok(disk.sessions['s-h2'], 'another device keeps its cursor')
  // A cursor whose project record does not exist at all is an orphan from an
  // older process: it is pruned too (that is the STAB-04 goal), not kept.
  assert.equal(disk.sessions['s-unknown'], undefined, 'an orphan cursor cannot outlive the project')
})

test('ST-07: a startup journal with orphaned cursors is pruned before use', async (t) => {
  const root = await makeTmp(t)
  const now = new Date().toISOString()
  await seedJournal(root, {
    's-gone': journalEntry('ws-deleted-long-ago', now),
    's-live': journalEntry('ws-1', now)
  })
  const bridge = makeBridge(t, { root, workspaces: [{ id: 'ws-1', hostId: 'h1' }], hosts: [{ id: 'h1' }] })
  assert.deepEqual(Object.keys(bridge.journal), ['s-live'], 'the stale cursor from a previous process is dropped on load')
})

test('ST-07: the journal is capped and TTL-expired cursors go; live sessions are protected', async (t) => {
  const root = await makeTmp(t)
  const now = Date.now()
  const workspaces = Array.from({ length: 260 }, (_, index) => ({ id: `ws-${index}`, hostId: 'h1' }))
  const sessions = {}
  for (let index = 0; index < 260; index += 1) {
    sessions[`s-${index}`] = journalEntry(`ws-${index}`, new Date(now - index * 1000).toISOString())
  }
  sessions['s-expired'] = journalEntry('ws-0', new Date(now - 8 * DAY_MS).toISOString())
  await seedJournal(root, sessions)

  const bridge = makeBridge(t, { root, workspaces, hosts: [{ id: 'h1' }] })
  // A live session has an in-memory state and must survive both the TTL and the
  // cap even when its persisted timestamp is the oldest of all.
  bridge.sessions.set('s-live', { localSessionId: 's-live', workspace: workspaces[0] })
  bridge.journal['s-live'] = journalEntry('ws-0', new Date(now - 9 * DAY_MS).toISOString())
  bridge.persistSync()

  const disk = await readJournal(root)
  const keys = Object.keys(disk.sessions)
  assert.equal(keys.length, 200, 'the file stays bounded at 200 cursors')
  // NOTE (w4a-tests FG-3): with 260+ entries the 8-day-old cursor below would
  // also be dropped by the 200-entry cap, so these lines do NOT prove the TTL
  // works. The independent <200-entry case right after this test is the one
  // that locks time-based expiry (it fails if JOURNAL_TTL_MS drifts).
  assert.equal(disk.sessions['s-expired'], undefined, 'a cursor older than the TTL is gone')
  assert.ok(disk.sessions['s-live'], 'a live session is never evicted')
  assert.ok(disk.sessions['s-0'], 'the newest cursors survive')
  assert.equal(disk.sessions['s-199'], undefined, 'the oldest cursors are the ones dropped')
  assert.equal(disk.sessions['s-259'], undefined)

  const raw = await readFile(join(root, 'bridge.json'), 'utf8')
  assert.equal(raw.includes('\n\n'), false, 'the journal is compact JSON now, not pretty-printed')
  // The fake state above is only enough for pruning; dispose() needs a real
  // session shape, and this test is about the file contents.
  bridge.sessions.clear()
})

test('ST-07: the 7-day TTL removes an aged cursor when the journal is far below the 200-entry cap', async (t) => {
  const root = await makeTmp(t)
  const now = Date.now()
  // All three projects still exist, so the orphan pass has nothing to do: a
  // removal here can only come from the time-based TTL.
  const workspaces = [
    { id: 'ws-fresh', hostId: 'h1' },
    { id: 'ws-expired', hostId: 'h1' },
    { id: 'ws-live', hostId: 'h1' }
  ]
  // One fresh cursor is enough to prove the journal still writes. The journal
  // stays well below JOURNAL_MAX_ENTRIES (200) on purpose: in the cap test above
  // the aged cursor would also be evicted as "oldest of >200", which is exactly
  // why a broken TTL could hide behind the cap (w4a-tests FG-3).
  await seedJournal(root, { 's-fresh': journalEntry('ws-fresh', new Date(now - 5 * 60 * 1000).toISOString()) })
  const bridge = makeBridge(t, { root, workspaces, hosts: [{ id: 'h1' }] })

  // Added after load so the aged cursor reaches the persist-time prune with a
  // timestamp older than the 7-day TTL (the load-time prune shares the same
  // JOURNAL_TTL_MS). The live session's persisted cursor is even older and must
  // still survive, which keeps the cap's live-session protection out of scope.
  bridge.journal['s-expired'] = journalEntry('ws-expired', new Date(now - 8 * DAY_MS).toISOString())
  bridge.sessions.set('s-live', { localSessionId: 's-live', workspace: workspaces[2] })
  bridge.journal['s-live'] = journalEntry('ws-live', new Date(now - 9 * DAY_MS).toISOString())
  bridge.persistSync()

  const disk = await readJournal(root)
  const keys = Object.keys(disk.sessions)
  assert.ok(keys.length < 200, 'the journal is below the cap, so only the TTL can drop the aged cursor')
  assert.equal(keys.length, 2, 'exactly the expired cursor goes; the fresh and live ones stay')
  assert.equal(disk.sessions['s-expired'], undefined, 'a cursor older than the 7-day TTL is removed by time, not by the cap')
  assert.ok(disk.sessions['s-fresh'], 'a 5-minute-old cursor survives the TTL')
  assert.ok(disk.sessions['s-live'], 'a live session survives even with a 9-day-old persisted timestamp')

  // See the cap test: this fake state is only enough for pruning, not dispose.
  bridge.sessions.clear()
})

// -- STAB-05: 异步 persist 与同步 persistSync 的写入顺序 ----------------------

test('STAB-05: an in-flight async persist never overwrites a newer sync flush', async (t) => {
  const root = await makeTmp(t)
  const now = new Date().toISOString()
  await seedJournal(root, { s1: journalEntry('ws-1', now, 1) })
  const bridge = makeBridge(t, { root, workspaces: [{ id: 'ws-1', hostId: 'h1' }], hosts: [{ id: 'h1' }] })

  let releaseWrite = null
  let writeStarted = false
  bridge.journalIO = {
    mkdir,
    writeFile: (path, data, options) => new Promise((resolve, reject) => {
      writeStarted = true
      releaseWrite = () => writeFile(path, data, options).then(resolve, reject)
    }),
    rename,
    unlink,
    mkdirSync,
    writeFileSync,
    renameSync,
    unlinkSync
  }

  // Start the async write with the old offset and let it park inside writeFile.
  bridge.journal.s1 = journalEntry('ws-1', new Date(Date.now() + 1000).toISOString(), 1)
  const pending = bridge.persist()
  while (!writeStarted) await new Promise((resolve) => setTimeout(resolve, 5))

  // A turn end flushes synchronously with the newer offset.
  bridge.journal.s1 = journalEntry('ws-1', new Date(Date.now() + 2000).toISOString(), 10)
  bridge.persistSync()
  assert.equal((await readJournal(root)).sessions.s1.active.offset, 10, 'the sync flush wrote the newest cursor')

  // Let the stale async write finish: it must detect the newer serial and drop
  // its snapshot instead of renaming it over the newer file.
  releaseWrite()
  await pending
  assert.equal((await readJournal(root)).sessions.s1.active.offset, 10, 'the stale snapshot did not win')

  const leftovers = await readdir(root)
  assert.deepEqual(leftovers.filter((name) => name.includes('.tmp')), [], 'the dropped snapshot cleans its temp file')
})

test('ST-07: a heartbeat that only bumps updatedAt does not rewrite the file', async (t) => {
  const root = await makeTmp(t)
  const now = new Date().toISOString()
  await seedJournal(root, { s1: journalEntry('ws-1', now, 1) })
  const bridge = makeBridge(t, { root, workspaces: [{ id: 'ws-1', hostId: 'h1' }], hosts: [{ id: 'h1' }] })
  const { io, calls } = countingIO()
  bridge.journalIO = io

  bridge.persistSync()
  assert.equal(calls.syncWrites, 1, 'the first flush writes')
  bridge.journal.s1.updatedAt = new Date(Date.now() + 5000).toISOString()
  bridge.persistSync()
  assert.equal(calls.syncWrites, 1, 'a timestamp-only change writes nothing')

  bridge.journal.s1.active.offset = 42
  bridge.persistSync()
  assert.equal(calls.syncWrites, 2, 'a real cursor change writes once')
  assert.equal((await readJournal(root)).sessions.s1.active.offset, 42)
})

// -- STAB-08: streamSeen 诊断表有界 -----------------------------------------

test('STAB-08: the stream diagnostics map is bounded and cleared on dispose', async (t) => {
  const root = await makeTmp(t)
  let listener = null
  const ctx = {
    on(event, callback) {
      assert.equal(event, 'agent/assistant-stream')
      listener = callback
      return () => { listener = null }
    }
  }
  const bridge = makeBridge(t, { root, ctx })
  assert.equal(typeof listener, 'function', 'the bridge registered the diagnostics listener')

  for (let index = 0; index < 6000; index += 1) {
    listener({ agent: { session: { id: `s-${index}` } }, frame: { type: 'chunk', revision: index, text: 'x' } })
  }
  assert.equal(bridge.streamSeen.size, 512, 'the diagnostics map stops at 512 sessions')
  assert.equal(bridge.streamSeen.has('s-0'), false, 'the oldest session id is evicted first')
  assert.ok(bridge.streamSeen.has('s-5999'), 'the newest frame is still tracked')

  bridge.dispose()
  assert.equal(bridge.streamSeen.size, 0, 'dispose releases the session ids')
  assert.equal(listener, null, 'the registered listener is released')
})

test('STAB-08: repeated frames of one session stay one entry', async (t) => {
  const root = await makeTmp(t)
  let listener = null
  const bridge = makeBridge(t, { root, ctx: { on: (event, callback) => { listener = callback; return () => {} } } })
  for (let index = 0; index < 10; index += 1) {
    listener({ agent: { session: { id: 's-same' } }, frame: { type: 'chunk', revision: index } })
  }
  assert.equal(bridge.streamSeen.size, 1, 'frames of one session share one row')
  assert.equal(bridge.streamSeen.get('s-same').frames, 10)
})
