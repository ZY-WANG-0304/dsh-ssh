// 0.6.0 Wave 5B: regression tests for the Wave 4B survivors the Wave 5A
// mutation audit (analysis/optimize/reports/w5a-testmut.md) proved were not
// pinned by any test. All three run against the real product source:
//
//   M56 (P2)  lib/bridge/state.js STAB-05: an async journal persist that has
//             already written its temporary snapshot must *abandon* the stale
//             rename when a sync flush bumped the serial in between. Deleting
//             the pre-rename `serial !== journalSerial` check kept every test
//             green because the F3 post-rename repair hides the disk outcome.
//             The observable difference is whether the stale rename is even
//             attempted, so the test counts async renames.
//   M38 (P2)  lib/client/71-quick-connect.js: the 30 s forwards cache is keyed
//             by the host-id set. Dropping `cache.key !== key` kept the suite
//             green and reused host A's port rows for host B inside one TTL.
//   M15 (P2)  lib/routes.js TRUSTED_HOSTS_ENV: the deployment contract is the
//             literal env name `DSH_SSH_TRUSTED_HOSTS`. Tests imported the
//             constant, so renaming its value (silently breaking every user's
//             configuration) stayed green; the literal is pinned here.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { SessionBridge } from '../lib/bridge.js'
import { TRUSTED_HOSTS_ENV } from '../lib/routes.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(ROOT, relative), 'utf8')

// ═══════════════════════════════════════════════════════════════════════════
// M56: STAB-05 — the pre-rename stale-snapshot abandonment
// ═══════════════════════════════════════════════════════════════════════════

function journalEntry(workspaceId, updatedAt, offset = 1) {
  return {
    workspaceId,
    remoteSessionId: `remote-${workspaceId}`,
    updatedAt,
    active: { offset, shadow: { lastSeq: offset }, follow: { offset } }
  }
}

async function makeJournalRoot(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ssh-w5b-stab05-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'ssh-remote')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'bridge.json'), JSON.stringify({ version: 2, sessions: {} }), 'utf8')
  return root
}

function makeBridge(t, root) {
  const store = {
    root,
    settings: { bridgeEnabled: true, remotePermissionMode: 'danger-full-access' },
    hosts: [{ id: 'h1' }],
    workspaces: [{ id: 'ws-1', hostId: 'h1' }],
    loaded: true
  }
  const bridge = new SessionBridge({ pool: {}, store, manager: {}, log: () => {} })
  t.after(() => bridge.dispose())
  return bridge
}

test('STAB-05: an async persist abandons its stale rename when a sync flush lands first', async (t) => {
  const root = await makeJournalRoot(t)
  const bridge = makeBridge(t, root)
  bridge.journal = { s1: journalEntry('ws-1', new Date().toISOString(), 1) }

  // Count the async path separately from the sync path: `rename` is only used by
  // the async writer, `renameSync` by persistSync().
  const calls = { asyncWrites: 0, asyncRenames: 0, asyncUnlinks: 0, syncWrites: 0 }
  const io = {
    mkdir,
    writeFile: async (...args) => {
      calls.asyncWrites += 1
      const result = await writeFile(...args)
      // The real race: a turn-end / exit flush lands after the async writer has
      // produced its temporary snapshot, before it re-checks the serial. The
      // newer cursor is on disk when the async writer resumes.
      if (calls.syncWrites === 0) {
        bridge.journal.s1 = journalEntry('ws-1', new Date(Date.now() + 1000).toISOString(), 99)
        bridge.persistSync()
        calls.syncWrites += 1
      }
      return result
    },
    rename: async (...args) => {
      calls.asyncRenames += 1
      return rename(...args)
    },
    unlink: async (...args) => {
      calls.asyncUnlinks += 1
      return unlink(...args)
    },
    mkdirSync,
    writeFileSync: (...args) => {
      calls.syncWrites += 1
      return writeFileSync(...args)
    },
    renameSync,
    unlinkSync
  }
  bridge.journalIO = io

  await bridge.persist()

  assert.equal(calls.syncWrites >= 1, true, 'the sync flush must have landed inside the async window')
  // STAB-05 is the pre-rename guard: the stale async writer must NOT attempt the
  // rename at all, it must delete its temp snapshot and return. Without this
  // assertion the F3 post-rename repair makes the final disk content look right
  // even when STAB-05 was deleted (w5a-testmut M56).
  assert.equal(calls.asyncRenames, 0, 'the stale async snapshot must be abandoned before rename')
  assert.equal(calls.asyncUnlinks, 1, 'the abandoned temp snapshot must be unlinked')
  const disk = JSON.parse(await readFile(join(root, 'bridge.json'), 'utf8'))
  assert.equal(disk.sessions.s1.active.offset, 99, 'the sync flush cursor is the final on-disk state')
  const leftovers = (await readdir(root)).filter((name) => name.includes('.tmp'))
  assert.deepEqual(leftovers, [], 'no temp snapshot is left behind')
})

// ═══════════════════════════════════════════════════════════════════════════
// M38: the quick-connect forwards cache is keyed by the host-id set
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Evaluate the real `lib/client/71-quick-connect.js` part with the smallest
 * context its forwards helpers need and return those helpers. The part is a
 * client bundle shard, not an ES module, so it is evaluated the same way the
 * Wave 4 harness does: as a Function body with the factory's free names passed
 * in. Only the forwards cache is exercised here; the React palette is not
 * instantiated.
 */
function quickForwardsHarness() {
  const source = read('lib/client/71-quick-connect.js')
  let snapshot = { status: 'ready', data: { hosts: [{ id: 'h1' }], workspaces: [] } }
  const forwardCalls = []
  const api = (method, url) => {
    const hostId = decodeURIComponent(String(url).slice('/ssh-remote/forwards?hostId='.length))
    forwardCalls.push(hostId)
    return Promise.resolve({
      forwards: [{ id: `f-${hostId}`, hostId, state: 'listening', direction: 'local', boundPort: 39400, remotePort: 5432 }]
    })
  }
  const context = {
    api,
    panelStore: { getSnapshot: () => snapshot, subscribe: () => () => {}, refresh: () => Promise.resolve(snapshot) },
    exports: {},
    DICT: { zh: {}, en: {} },
    window: {
      localStorage: { getItem: () => null, setItem() {} },
      setTimeout: (fn) => { fn(); return 1 },
      clearTimeout() {},
      addEventListener() {},
      removeEventListener() {}
    },
    document: { activeElement: null, hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    t: (key) => key,
    console: { warn() {}, info() {} },
    openPanel() {},
    copyText: () => true,
    Icon: 'icon',
    Input: 'input',
    Btn: 'btn',
    StateDot: 'dot',
    EmptyState: 'empty',
    panelPresence: () => '',
    sshDialogStack: [],
    sshModalScrollLock() {}
  }
  const names = Object.keys(context)
  // eslint-disable-next-line no-new-func
  const module = new Function(...names, `${source}
return { quickLoadForwards, quickInitialForwardRows, quickForwardsHostKey, quickForwardsCacheHit }`)(...names.map((name) => context[name]))
  return { module, forwardCalls, setSnapshot: (next) => { snapshot = next } }
}

test('M38: cached forwards rows are keyed by the host set (a changed host set is not reused)', async () => {
  const harness = quickForwardsHarness()
  const hostsA = [{ id: 'a1' }]
  harness.setSnapshot({ status: 'ready', data: { hosts: hostsA, workspaces: [] } })

  const warmed = await harness.module.quickLoadForwards(hostsA)
  assert.equal(warmed.length, 1, 'the warm path fetched host a1 forwards')
  assert.deepEqual(harness.forwardCalls, ['a1'])
  assert.equal(harness.module.quickInitialForwardRows().length, 1, 'the same host set + fresh TTL restores the rows')

  // Same TTL window, different host set: the cached rows belong to a1 and must
  // not be restored for b1 (w5a-testmut M38 dropped the key check and did).
  harness.setSnapshot({ status: 'ready', data: { hosts: [{ id: 'b1' }], workspaces: [] } })
  assert.deepEqual(
    harness.module.quickInitialForwardRows(),
    [],
    'rows cached for host a1 must not be served for host b1 inside the TTL'
  )
  // …and the host-set key itself is the identity that changed.
  assert.notEqual(harness.module.quickForwardsHostKey([{ id: 'a1' }]), harness.module.quickForwardsHostKey([{ id: 'b1' }]))

  // The cache-hit helper is the second key check: it must reject a hit whose
  // key is a different host set even when a caller forgets to compare first
  // (w5a-testmut M38 removed exactly this comparison and every test stayed
  // green). Pinned directly so removing one of the two redundant checks is
  // still caught.
  const now = Date.now()
  const cached = { key: 'a1', at: now, rows: [{ id: 'f-a1' }], pending: null }
  assert.equal(harness.module.quickForwardsCacheHit(cached, 'b1', now, 30_000), false, 'a hit keyed to a1 must not be a hit for b1')
  assert.equal(harness.module.quickForwardsCacheHit(cached, 'a1', now, 30_000), true, 'the same key inside the TTL is still a hit')
})

// ═══════════════════════════════════════════════════════════════════════════
// M15: the trusted-hosts environment variable name is a deployment contract
// ═══════════════════════════════════════════════════════════════════════════

test('M15: TRUSTED_HOSTS_ENV is pinned to the documented DSH_SSH_TRUSTED_HOSTS literal', () => {
  const source = read('lib/routes.js')
  // The literal, not just the exported constant: a rename of the value follows
  // the constant everywhere and is invisible to tests that import it, while
  // every user's configured env var silently stops working (w5a-testmut M15).
  assert.match(
    source,
    /export const TRUSTED_HOSTS_ENV = 'DSH_SSH_TRUSTED_HOSTS'/u,
    'the deployment contract is the literal env name DSH_SSH_TRUSTED_HOSTS'
  )
  assert.equal(TRUSTED_HOSTS_ENV, 'DSH_SSH_TRUSTED_HOSTS')
  // The carriers must read the env through that constant, not through a copy.
  assert.match(source, /process\.env\[TRUSTED_HOSTS_ENV\]/u)
})
