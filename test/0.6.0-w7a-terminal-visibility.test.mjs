// `node --test test/0.6.0-w7a-terminal-visibility.test.mjs`
//
// Regression tests for w7a-client-audit F-02 (P2) + F-04 (P3), fixed in w7b.
// Both findings live in the terminal poll scheduler, which the repository keeps
// in two isomorphic source copies: the aggregate client part
// `lib/client/63-terminal-view.js` and the split terminal package part
// `packages/terminal/client/60-view.js`. This file drives BOTH slices, so fixing
// only one copy turns this file red.
//
// F-02 (dead resume branch):
//   `terminalApplyPageVisibility` set `terminalPollState.paused = true` FIRST and
//   only then asked `terminalPollerForeground(poller)`, which returns false while
//   paused. So `poller.pausedForeground` was always false, the resume branch never
//   set `reconcilePending`, and the documented D.5 invariant「隐藏期间先追平快照
//   再继续」never ran. The fix asks a pause-independent predicate
//   (`terminalPollerWantsForeground`: active poller with at least one visible
//   subscriber) before pausing, so the flag survives repeated hidden events and
//   the resume path really GETs a snapshot before the next long poll.
//
// F-04 (slot leak on detach):
//   `terminalDetachPoller` aborted the in-flight long poll and dropped the poller
//   but never released its global slot (only `terminalForgetSession` did).
//   `terminalMaybeUninstallPolling()` then zeroed the ledger, so the aborted
//   read's late `terminalReleaseSlot` decremented a slot somebody else owned. In
//   the detach-then-remount window the scheduler could run one long poll over
//   `TERMINAL_POLL_LIMIT`. The fix releases the slot in detach too, guarded by
//   `poller.slot`, so every later release is a no-op (idempotent dispose, no
//   double release, no negative ledger).
//
// Method, same as the other vm tests in this repo: each scheduler copy is a
// contiguous slice of the real source part, compiled verbatim with a fake
// `document` / timers / `terminalFetchJson`; the real `terminalPollState` ledger,
// `terminalKick`, `terminalRead` (including its abort/error path) and
// `terminalApplyPageVisibility` run. No copy of the scheduler logic lives in this
// file. The fake fetch keeps every terminal request pending until the test
// settles it, so "in flight" is a real state and an abort is observable through
// the request's own signal.
//
// Not covered here: a real browser tab, a real Host, or xterm rendering.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..')

/**
 * The two isomorphic scheduler copies. `label` is what failure messages say, so
 * a red test tells the reader which copy still regressed. `siblings` are the
 * other source parts of the same bundle: a constant the scheduler uses may live
 * in a shared part (the split package defines `TERMINAL_REQUEST_TIMEOUT_MS` in
 * its own `20-api.js`, not inside 60-view).
 */
const COPIES = [
  { label: 'lib/client/63-terminal-view.js', file: path.join(repoRoot, 'lib', 'client', '63-terminal-view.js') },
  {
    label: 'packages/terminal/client/60-view.js',
    file: path.join(repoRoot, 'packages', 'terminal', 'client', '60-view.js')
  }
].map((copy) => {
  const dir = path.dirname(copy.file)
  const fileName = path.basename(copy.file)
  const names = readdirSync(dir).filter((name) => name.endsWith('.js') && name !== fileName).sort()
  return {
    ...copy,
    source: readFileSync(copy.file, 'utf8'),
    siblings: names.map((name) => ({ name, source: readFileSync(path.join(dir, name), 'utf8') }))
  }
})

// ── 1. extract/compile the real scheduler slice of one copy ───────────────

/** Index of the `)`/`}`/`]` closing the bracket at `openIndex`, skipping strings/comments. */
function findClose(source, openIndex) {
  const open = source[openIndex]
  const close = open === '(' ? ')' : open === '{' ? '}' : ']'
  let depth = 0
  let quote = null
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue }
    if (char === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') index += 1
      continue
    }
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2)
      index = end < 0 ? source.length : end + 1
      continue
    }
    if (char === open) depth += 1
    else if (char === close) {
      depth -= 1
      if (depth === 0) return index
    }
  }
  throw new Error(`unbalanced slice starting at offset ${openIndex}`)
}

/** Verbatim source of one top-level function declaration in a part. */
function functionSource(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `function ${name} not found in the part`)
  const bodyStart = source.indexOf('{', start)
  return source.slice(start, findClose(source, bodyStart) + 1)
}

/** Verbatim contiguous block: from `function first` through the end of `function last`. */
function functionRange(source, first, last) {
  const start = source.indexOf(`function ${first}(`)
  assert.notEqual(start, -1, `function ${first} not found in the part`)
  const lastStart = source.indexOf(`function ${last}(`)
  assert.ok(lastStart > start, `function ${last} must follow ${first}`)
  const bodyStart = source.indexOf('{', lastStart)
  return source.slice(start, findClose(source, bodyStart) + 1)
}

/** Constants are read from the part (or a sibling part of the same bundle). */
function constant(source, name, siblings = []) {
  const pattern = new RegExp(`^[ \\t]*const ${name} = (.+)$`, 'mu')
  const match = pattern.exec(source)
  if (match) return new Function(`return (${match[1]})`)()
  for (const sibling of siblings) {
    const found = pattern.exec(sibling.source)
    if (found) return new Function(`return (${found[1]})`)()
  }
  throw new Error(`const ${name} not found in the part or its siblings`)
}

/** A timer queue: nothing fires until the test drains it. */
function createTimers() {
  let nextId = 1
  const queue = new Map()
  return {
    setTimeout(callback, delay) {
      const id = nextId
      nextId += 1
      queue.set(id, { callback, delay: Number(delay) || 0 })
      return id
    },
    clearTimeout(id) { queue.delete(id) },
    get pending() { return queue.size }
  }
}

/** Fake document that records the visibilitychange listener like a browser. */
function createVisibility() {
  const listeners = new Set()
  const document = {
    visibilityState: 'visible',
    hidden: false,
    addEventListener(type, handler) {
      if (type === 'visibilitychange') listeners.add(handler)
    },
    removeEventListener(type, handler) {
      if (type === 'visibilitychange') listeners.delete(handler)
    }
  }
  const fire = () => {
    for (const handler of [...listeners]) handler()
  }
  return {
    document,
    get listeners() { return listeners.size },
    hide() {
      document.visibilityState = 'hidden'
      document.hidden = true
      fire()
    },
    show() {
      document.visibilityState = 'visible'
      document.hidden = false
      fire()
    }
  }
}

/**
 * Loads the real scheduler slice of one source copy against a fake page.
 *
 * `terminalFetchJson` never settles on its own: every call is recorded and the
 * request stays "in flight" until the test resolves/rejects it. Requests honour
 * `options.signal`, so an abort is observable exactly like `fetch`.
 */
function loadScheduler(copy) {
  const source = copy.source
  const timers = createTimers()
  const visibility = createVisibility()
  const requests = []
  const terminalFetchJson = (method, url, body, options = {}) => {
    const entry = { method, url, body, options, settled: false, aborted: false, resolve: null, reject: null }
    requests.push(entry)
    return new Promise((resolve, reject) => {
      const finish = (error, data) => {
        if (entry.settled) return
        entry.settled = true
        if (error) reject(error)
        else resolve(data)
      }
      entry.resolve = (data) => finish(null, { ok: true, ...(data || {}) })
      entry.reject = (error) => finish(error || new Error('fake request failed'))
      const signal = options.signal
      if (!signal) return
      const onAbort = () => {
        entry.aborted = true
        const error = new Error('aborted')
        error.name = 'AbortError'
        finish(error)
      }
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    })
  }
  const siblings = copy.siblings
  const TERMINAL_POLL_LIMIT = constant(source, 'TERMINAL_POLL_LIMIT', siblings)
  const TERMINAL_LONG_WAIT_MS = constant(source, 'TERMINAL_LONG_WAIT_MS', siblings)
  const TERMINAL_SHORT_WAIT_MS = constant(source, 'TERMINAL_SHORT_WAIT_MS', siblings)
  const TERMINAL_SHORT_POLL_GAP_MS = constant(source, 'TERMINAL_SHORT_POLL_GAP_MS', siblings)
  const TERMINAL_RECONNECT_DELAYS = constant(source, 'TERMINAL_RECONNECT_DELAYS', siblings)
  const TERMINAL_REQUEST_TIMEOUT_MS = constant(source, 'TERMINAL_REQUEST_TIMEOUT_MS', siblings)
  const TERMINAL_READ_TIMEOUT_SLACK_MS = constant(source, 'TERMINAL_READ_TIMEOUT_SLACK_MS', siblings)

  // The whole poll scheduler from the foreground predicate to the snapshot
  // reconcile. Nothing between those two functions belongs to another concern.
  // Pre-fix sources have no terminalPollerWantsForeground; the slice still
  // compiles there (the old code does not reference it) so the red baseline fails
  // on behaviour, not on a missing symbol.
  const scheduleStart = source.includes('function terminalPollerWantsForeground(')
    ? 'terminalPollerWantsForeground'
    : 'terminalPollerForeground'
  const schedulerSource = functionRange(source, scheduleStart, 'terminalReconcile')
  // The part's own closed-session classifier is used by the read/reconcile
  // failure paths; extract it verbatim instead of stubbing it.
  const helpers = functionSource(source, 'terminalIsClosedError')
  // `terminalSnapshotBase64` is a recording double: only its call order matters
  // here, the real conversion is covered elsewhere.
  const snapshotCalls = []
  const terminalSnapshotBase64 = (value) => {
    snapshotCalls.push(value)
    return typeof value === 'string' ? value : (value && typeof value.base64 === 'string' ? value.base64 : '')
  }
  const factory = new Function(
    'document', 'setTimeout', 'clearTimeout', 'console', 'Date', 'Math', 'Number', 'String',
    'Boolean', 'encodeURIComponent', 'AbortController',
    'terminalFetchJson', 'terminalSnapshotBase64',
    'TERMINAL_POLL_LIMIT', 'TERMINAL_LONG_WAIT_MS', 'TERMINAL_SHORT_WAIT_MS',
    'TERMINAL_SHORT_POLL_GAP_MS', 'TERMINAL_RECONNECT_DELAYS',
    'TERMINAL_REQUEST_TIMEOUT_MS', 'TERMINAL_READ_TIMEOUT_SLACK_MS',
    [
      'const terminalPollers = new Map()',
      'const terminalPollState = { installed: false, paused: false, slots: 0, onVisibility: null }',
      schedulerSource,
      helpers,
      'return {',
      '  attach: terminalAttachPoller,',
      '  detach: terminalDetachPoller,',
      '  forget: terminalForgetSession,',
      '  setVisible: terminalSetPollerVisible,',
      '  foreground: terminalPollerForeground,',
      '  applyVisibility: terminalApplyPageVisibility,',
      '  state: terminalPollState,',
      '  pollers: terminalPollers',
      '}'
    ].join('\n')
  )
  const scheduler = factory(
    visibility.document,
    timers.setTimeout,
    timers.clearTimeout,
    { warn() {} },
    Date,
    Math,
    Number,
    String,
    Boolean,
    encodeURIComponent,
    AbortController,
    terminalFetchJson,
    terminalSnapshotBase64,
    TERMINAL_POLL_LIMIT,
    TERMINAL_LONG_WAIT_MS,
    TERMINAL_SHORT_WAIT_MS,
    TERMINAL_SHORT_POLL_GAP_MS,
    TERMINAL_RECONNECT_DELAYS,
    TERMINAL_REQUEST_TIMEOUT_MS,
    TERMINAL_READ_TIMEOUT_SLACK_MS
  )
  const reads = () => requests.filter((entry) => entry.url.startsWith('/ssh-remote/terminal/read'))
  const pendingReads = () => reads().filter((entry) => !entry.settled)
  const snapshots = () => requests.filter((entry) => entry.url.startsWith('/ssh-remote/terminal/snapshot'))
  return {
    copy,
    scheduler,
    timers,
    visibility,
    requests,
    reads,
    pendingReads,
    snapshots,
    snapshotCalls,
    TERMINAL_POLL_LIMIT,
    TERMINAL_LONG_WAIT_MS
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** A tab delegate: `visible` is the sidebar-tab visibility, not the page's. */
function makeDelegate(visible = true) {
  const events = { data: [], status: [], reset: [], title: [] }
  return {
    visible,
    events,
    onData: (chunk) => events.data.push(chunk),
    onStatus: (status) => events.status.push(status),
    onReset: (base64, cursor) => events.reset.push({ base64, cursor }),
    onTitle: (title) => events.title.push(title)
  }
}

/** Attach one view to a fake scheduler and return its detach closure. */
function attach(harness, view, sessionId, options = {}) {
  return harness.scheduler.attach({
    sessionId,
    cursor: options.cursor ?? 0,
    state: options.state ?? 'live',
    title: options.title ?? sessionId,
    delegate: view
  })
}

// ── 2. F-02: the pause flag remembers the foreground poller ───────────────

for (const copy of COPIES) {
  test(`F-02 [${copy.label}]: hiding the page remembers the foreground poller before pausing`, async () => {
    const harness = loadScheduler(copy)
    const { scheduler, timers, visibility, reads, snapshots } = harness
    const view = makeDelegate(true)
    const detach = attach(harness, view, 'sess-a')

    assert.equal(scheduler.state.paused, false)
    assert.equal(reads().length, 1, 'a visible tab long-polls immediately')
    assert.match(reads()[0].url, /id=sess-a&cursor=0&waitMs=15000$/u)
    assert.equal(scheduler.state.slots, 1, 'the long poll owns one global slot')

    visibility.hide()
    // The regression: before the fix `paused` was set first, so the foreground
    // predicate saw the pause and this flag could never be true.
    assert.equal(
      scheduler.pollers.get('sess-a').pausedForeground,
      true,
      'a visible tab was foreground when the page hid: the resume path must remember it'
    )
    assert.equal(scheduler.state.paused, true)
    assert.equal(reads()[0].aborted, true, 'hiding aborts the in-flight long poll')
    assert.equal(timers.pending, 0, 'a paused scheduler leaves no timer behind')
    await flush()
    assert.equal(reads().length, 1, 'a hidden page starts no new read')

    // Showing the page must reconcile from a snapshot BEFORE the next read
    // starts: the paused foreground poll's cursor can be far behind (D.5).
    visibility.show()
    assert.equal(scheduler.state.paused, false)
    const afterResume = harness.requests.slice(1)
    assert.equal(
      afterResume.length,
      1,
      `expected exactly the catch-up snapshot, got ${JSON.stringify(afterResume.map((entry) => entry.url))}`
    )
    assert.match(afterResume[0].url, /^\/ssh-remote\/terminal\/snapshot\?id=sess-a$/u, 'the resume path must GET the snapshot first')
    assert.equal(scheduler.pollers.get('sess-a').reconciling, true, 'the snapshot catch-up is in flight')
    assert.equal(reads().length, 1, 'no long poll may interleave with the catch-up snapshot')

    // The snapshot cursor is authoritative; the following long poll starts there.
    snapshots()[0].resolve({ cursor: 42, snapshot: 'c25hcHNhcHNob3Q=', state: 'live' })
    await flush()
    assert.deepEqual(view.events.reset, [{ base64: 'c25hcHNhcHNob3Q=', cursor: 42 }], 'the catch-up snapshot resets the screen')
    assert.deepEqual(harness.snapshotCalls, ['c25hcHNhcHNob3Q='], 'the Host snapshot bytes are replayed')
    assert.equal(scheduler.pollers.get('sess-a').cursor, 42)
    assert.equal(reads().length, 2, 'after the catch-up the long poll resumes')
    assert.match(reads()[1].url, /cursor=42&waitMs=15000$/u)
    detach()
  })

  test(`F-02 [${copy.label}]: a repeated hidden event keeps the remembered foreground state`, async () => {
    const harness = loadScheduler(copy)
    const { scheduler, visibility, snapshots } = harness
    const detach = attach(harness, makeDelegate(true), 'sess-a')

    visibility.hide()
    assert.equal(scheduler.pollers.get('sess-a').pausedForeground, true)
    // Let the aborted long poll settle before the next page event, like the
    // browser's task/microtask boundary does between two visibilitychange events.
    await flush()
    // Some shells can emit a second visibilitychange while already hidden (and a
    // poller can be attached after the fact). The flag must stay "this tab was
    // the visible one when polling paused", not be recomputed through the pause
    // flag, or the catch-up is lost again.
    visibility.hide()
    assert.equal(scheduler.pollers.get('sess-a').pausedForeground, true, 'a second hidden event must not erase the flag')
    await flush()

    visibility.show()
    assert.equal(snapshots().length, 1, 'the resume still reconciles from a snapshot')
    detach()
  })

  test(`F-02 [${copy.label}]: only foreground tabs reconcile, and the flag is cleared after a resume`, async () => {
    const harness = loadScheduler(copy)
    const { scheduler, visibility, snapshots } = harness
    const detach = attach(harness, makeDelegate(false), 'sess-bg')
    assert.equal(scheduler.state.slots, 0, 'a background tab never holds a long-poll slot')

    visibility.hide()
    assert.equal(scheduler.pollers.get('sess-bg').pausedForeground, false, 'a background tab was not foreground')
    visibility.show()
    assert.equal(snapshots().length, 0, 'a background tab does not need a snapshot catch-up')
    assert.equal(scheduler.pollers.get('sess-bg').pausedForeground, false)
    await flush()
    detach()
  })

  // ── 3. F-04: detach releases the slot before a remount can overfill ─────

  test(`F-04 [${copy.label}]: detaching the last view releases its global slot before a remount can overfill the budget`, async () => {
    const harness = loadScheduler(copy)
    const { scheduler, visibility, pendingReads, TERMINAL_POLL_LIMIT } = harness

    // A owns the only slot and has a long poll in flight.
    const detachA = attach(harness, makeDelegate(true), 'sess-a')
    assert.equal(scheduler.state.slots, 1)
    assert.equal(pendingReads().length, 1)

    // View A unmounts (tab close/replace) and B..E remount synchronously, before
    // the aborted read's rejection lands. Each of them gets a slot.
    detachA()
    const detaches = []
    for (const id of ['sess-b', 'sess-c', 'sess-d', 'sess-e']) {
      detaches.push(attach(harness, makeDelegate(true), id))
    }
    assert.equal(pendingReads().length, 4, 'four foreground sessions hold four slots')
    assert.equal(scheduler.state.slots, TERMINAL_POLL_LIMIT)

    // Now the aborted read settles. It must not release a slot somebody else
    // owns: the ledger has to stay at the limit.
    await flush()
    assert.equal(
      scheduler.state.slots,
      TERMINAL_POLL_LIMIT,
      'the aborted read must not decrement a slot owned by a remounted poller'
    )

    // A fifth visible session must wait, not start a fifth long poll.
    const viewF = makeDelegate(true)
    const detachF = attach(harness, viewF, 'sess-f')
    assert.equal(pendingReads().length, TERMINAL_POLL_LIMIT, 'a fifth long poll would overrun the budget')
    assert.equal(scheduler.pollers.get('sess-f').waiting, true, 'the fifth session is queued')
    assert.equal(viewF.events.status.at(-1)?.kind, 'queued', 'the queued state is announced')
    assert.equal(scheduler.state.slots, TERMINAL_POLL_LIMIT)

    // Releasing one slot wakes exactly the queued session.
    const [firstRead] = pendingReads()
    firstRead.resolve({ cursor: 1, data: [], state: 'live' })
    await flush()
    assert.equal(scheduler.pollers.get('sess-f').waiting, false, 'the queued session is woken on a release')
    assert.equal(pendingReads().length, TERMINAL_POLL_LIMIT, 'still exactly four long polls')
    detachF()
    for (const detach of detaches) detach()
    assert.equal(scheduler.state.slots, 0)
    assert.equal(visibility.listeners, 0)
  })

  test(`F-04 [${copy.label}]: detach is idempotent and the aborted read never goes negative`, async () => {
    const harness = loadScheduler(copy)
    const { scheduler, visibility } = harness
    const detachA = attach(harness, makeDelegate(true), 'sess-a')
    assert.equal(scheduler.state.slots, 1)

    detachA()
    assert.equal(scheduler.state.slots, 0, 'the last view releases the slot immediately')
    assert.doesNotThrow(() => detachA(), 'a repeated detach is a no-op, not a double release')
    assert.equal(scheduler.state.slots, 0, 'the repeated detach must not change the ledger')
    assert.equal(visibility.listeners, 0, 'the last detach uninstalls the shared listener')
    await flush()
    assert.equal(scheduler.state.slots, 0, 'the aborted read settling afterwards must not go negative')

    // A later mount is not blocked by the earlier session's accounting.
    const detachC = attach(harness, makeDelegate(true), 'sess-c')
    assert.equal(scheduler.state.slots, 1)
    detachC()
    assert.doesNotThrow(() => detachC())
    assert.equal(scheduler.state.slots, 0)
    await flush()
    assert.equal(scheduler.state.slots, 0)
  })

  test(`F-04 [${copy.label}]: one of two views leaving keeps the slot and the shared poller`, async () => {
    const harness = loadScheduler(copy)
    const { scheduler, visibility } = harness
    // Start on a hidden page so the scheduler pauses before any read starts: this
    // test is about the shared poller's ownership, not about a request in flight.
    harness.visibility.document.visibilityState = 'hidden'
    harness.visibility.document.hidden = true
    const detachFirst = attach(harness, makeDelegate(true), 'sess-a')
    const detachSecond = attach(harness, makeDelegate(true), 'sess-a')
    assert.equal(scheduler.pollers.size, 1, 'two views of one session share one poller')
    assert.equal(scheduler.state.paused, true)
    assert.equal(visibility.listeners, 1)

    detachFirst()
    assert.equal(scheduler.pollers.size, 1, 'one view leaving must not drop the shared poller')
    assert.equal(visibility.listeners, 1, 'the shared visibility listener stays while a view remains')
    assert.doesNotThrow(() => detachFirst(), 'a repeated detach of the released view is a no-op')
    assert.equal(scheduler.pollers.size, 1)

    detachSecond()
    assert.equal(scheduler.pollers.size, 0, 'the last view drops the poller')
    assert.equal(visibility.listeners, 0, 'the last detach uninstalls the shared listener')
    assert.equal(scheduler.state.slots, 0)
  })

  test(`F-04 [${copy.label}]: forgetting a session still releases its slot and is idempotent`, async () => {
    const harness = loadScheduler(copy)
    const { scheduler } = harness
    attach(harness, makeDelegate(true), 'sess-a')
    assert.equal(scheduler.state.slots, 1)
    scheduler.forget('sess-a')
    assert.equal(scheduler.state.slots, 0, 'forget releases the slot (the pre-existing path)')
    assert.equal(scheduler.pollers.size, 0)
    assert.doesNotThrow(() => scheduler.forget('sess-a'))
    await flush()
    assert.equal(scheduler.state.slots, 0, 'no double release, no negative ledger')
  })
}

// ── 4. the two copies must be isomorphic for the fixed predicates ─────────

test('both scheduler copies use the same pause-independent foreground predicate', () => {
  for (const copy of COPIES) {
    const source = copy.source
    // The pause flag lives only in terminalPollerForeground; the visibility
    // snapshot path must call the pause-independent helper.
    const wants = /function terminalPollerWantsForeground\(poller\) \{[\s\S]*?\n    \}/u.exec(source)
    assert.ok(wants, `${copy.label}: missing terminalPollerWantsForeground`)
    assert.match(wants[0], /poller\.active/u)
    assert.match(wants[0], /subscriber\.visible/u)
    assert.doesNotMatch(wants[0], /terminalPollState\.paused/u, `${copy.label}: the snapshot predicate must ignore the page pause`)
    const applyVisibility = functionSource(source, 'terminalApplyPageVisibility')
    assert.match(
      applyVisibility,
      /poller\.pausedForeground = terminalPollerWantsForeground\(poller\)/u,
      `${copy.label}: the hidden branch must snapshot the pause-independent predicate`
    )
    const detach = functionSource(source, 'terminalDetachPoller')
    assert.match(detach, /if \(poller\.slot\) terminalReleaseSlot\(poller\)/u, `${copy.label}: detach must release the global slot`)
    assert.equal(
      (detach.match(/terminalReleaseSlot\(poller\)/gu) || []).length,
      1,
      `${copy.label}: the detach release must be the slot-guarded one, exactly once`
    )
  }
})
