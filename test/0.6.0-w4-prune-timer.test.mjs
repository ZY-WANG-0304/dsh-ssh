// 0.6.0 Wave 4B: the independent visibility-expiry timer (w4a-tests FG-1/FG-2).
//
// lib/bridge/runtime-poll.js keeps one report per window for
// VISIBILITY_CLIENT_TTL_MS and stops polling once every report is stale. Expiry
// is checked on the next poll cycle (live() -> prune()) AND by one independent
// unref'd timer armed by setVisibility() -> schedulePrune(), so a window that
// was closed/crashed without sending another report cannot pin the poller
// forever (not even while polling itself is stopped).
//
// The existing visibility tests advance a fake clock and then call state();
// state() -> live() -> prune() performs the same lazy cleanup, so deleting
// schedulePrune() -- or only its unref() -- left them green (w4a-tests §4.1
// #12/#13, §4.6 #38; FG-1/FG-2). These cases therefore:
//   * never call state()/setVisibility() while the fake clock moves across the
//     TTL: the only code that can clean up is the independent timer itself;
//   * observe cleanup through the injected timer queue (the expiry callback
//     must clear the still-armed poll timer) and only then through state();
//   * inject a fake setTimer whose handles record unref(), so dropping the
//     unref() call turns the test red.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createVisibilityPoll, VISIBILITY_CLIENT_TTL_MS } from '../lib/bridge/runtime-poll.js'

const TTL = VISIBILITY_CLIENT_TTL_MS
// A poll cycle far behind the TTL: in these cases a poll tick can never be what
// notices the stale report first, so only the independent timer can do it.
const POLL_MS = TTL * 2

/** Deterministic timer queue with a movable clock and unref() bookkeeping. */
function createClock(start = 1_000_000) {
  let now = start
  let nextId = 1
  const tasks = new Map()
  const created = []
  const flush = async () => {
    for (let index = 0; index < 8; index += 1) await Promise.resolve()
  }
  return {
    now: () => now,
    created,
    get pending() {
      return tasks.size
    },
    setTimeout(fn, ms) {
      const id = nextId++
      const handle = {
        id,
        ms,
        unrefCalls: 0,
        unref() {
          this.unrefCalls += 1
        }
      }
      tasks.set(id, { at: now + Math.max(0, Number(ms) || 0), fn })
      created.push(handle)
      return handle
    },
    clearTimeout(handle) {
      tasks.delete(handle.id)
    },
    flush,
    async advance(ms) {
      const end = now + ms
      for (;;) {
        let dueId = null
        let due = null
        for (const [id, task] of tasks) {
          if (task.at > end) continue
          if (!due || task.at < due.at) {
            due = task
            dueId = id
          }
        }
        if (!due) break
        now = due.at
        tasks.delete(dueId)
        due.fn()
        await flush()
      }
      now = end
      await flush()
    }
  }
}

function createPoller(clock, { hiddenPolling = () => true } = {}) {
  const polls = []
  const poller = createVisibilityPoll({
    poll: async () => {
      polls.push(clock.now())
    },
    delay: () => POLL_MS,
    hiddenPolling,
    setTimer: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimer: (handle) => clock.clearTimeout(handle),
    now: () => clock.now()
  })
  return { poller, polls }
}

// ── FG-1: expiry is done by the independent timer, not by a later state() ──

test('FG-1: a silent report expires and stops the armed poll timer without any state()/setVisibility() call', async () => {
  const clock = createClock()
  const { poller, polls } = createPoller(clock)
  // Hidden window, but hidden polling is allowed: the poll timer stays armed,
  // so the expiry timer's effect (clear the poll timer) is observable instead
  // of trivially "there was no timer to clear".
  poller.setVisibility({ clientId: 'window-a', mounted: true, visible: false })
  assert.equal(clock.pending, 2, 'a polling window holds the poll timer plus the independent expiry timer')
  assert.equal(poller.state().clients, 1, 'the fresh report is still live')

  // From here to the assertions neither state() nor setVisibility() is called.
  // The poll timer is not due yet (2x TTL), so only the independent expiry
  // timer can clean the entry and clear the still-armed poll timer.
  await clock.advance(TTL + 1_000)
  assert.equal(clock.pending, 0, 'the expiry timer fired and cleared the armed poll timer; a lazy-only prune would leave it pending')
  assert.equal(polls.length, 0, 'the poll timer had not reached its 2x TTL schedule')
  const state = poller.state()
  assert.equal(state.clients, 0, 'the expired report is gone from the poller state')
  assert.equal(state.running, false, 'the poller reports stopped')
  assert.equal(state.pending, false, 'the poll timer was cleared, not left armed')

  // Staying silent must not resurrect polling through the expired entry.
  await clock.advance(POLL_MS * 2)
  assert.equal(polls.length, 0, 'an expired report never triggers a poll')
  assert.equal(clock.pending, 0)
  poller.dispose()
})

// ── FG-2: both the expiry timer and the poll timer are unref'd ─────────────

test('FG-2: a stopped poller still arms exactly one unref-ed expiry timer, and dispose clears it', async () => {
  const clock = createClock()
  // Hidden with hidden polling off: setVisibility() stops polling and schedules
  // ONLY the expiry timer, so nothing else can satisfy the unref assertion.
  const { poller, polls } = createPoller(clock, { hiddenPolling: () => false })
  poller.setVisibility({ clientId: 'window-a', mounted: true, visible: false })
  assert.equal(clock.pending, 1, 'a stopped poller arms exactly the independent expiry timer')
  assert.equal(clock.created.length, 1)
  const expiry = clock.created[0]
  assert.equal(expiry.ms, TTL, 'the expiry timer waits no longer than one report TTL')
  assert.equal(expiry.unrefCalls, 1, 'an expiry timer must not keep an idle host process alive')

  // The same injected clock's poll timer is unref'd too (checked on the live
  // poller in FG-1 above); here only the expiry timer matters.
  await clock.advance(TTL + 1_000)
  assert.equal(clock.pending, 0, 'the fired expiry timer has no follow-up report to reschedule for')
  assert.equal(poller.state().clients, 0)
  assert.equal(polls.length, 0)
  poller.dispose()
  assert.equal(clock.pending, 0, 'dispose leaves no timer behind')
})

test('FG-2: the poll timer of a live report is unref-ed as well', () => {
  const clock = createClock()
  const { poller, polls } = createPoller(clock)
  poller.setVisibility({ clientId: 'window-a', mounted: true, visible: true })
  assert.equal(clock.pending, 2)
  // setVisibility() arms the expiry timer before the poll timer; both handles
  // must have requested unref() exactly once.
  assert.deepEqual(
    clock.created.map((handle) => handle.ms).sort((a, b) => a - b),
    [TTL, POLL_MS],
    'one expiry timer (capped at one TTL) and one poll timer'
  )
  for (const handle of clock.created) {
    assert.equal(handle.unrefCalls, 1, `timer ${handle.ms}ms must be unref-ed exactly once`)
  }
  assert.equal(polls.length, 0)
  poller.dispose()
  assert.equal(clock.pending, 0)
})

// ── FG-2b: only one expiry timer may exist at a time (duplicate-arm guard) ──

test('FG-2: repeated reports keep exactly one expiry timer armed (no duplicate arm)', async () => {
  const clock = createClock()
  // Hidden with hidden polling off: setVisibility() creates ONLY the expiry
  // timer, so any second timer is a duplicate arm.
  const { poller, polls } = createPoller(clock, { hiddenPolling: () => false })
  poller.setVisibility({ clientId: 'window-a', mounted: true, visible: false })
  assert.equal(clock.pending, 1, 'a stopped poller arms exactly the independent expiry timer')
  assert.equal(clock.created.length, 1)

  // A live client re-reports on every heartbeat/snapshot; the same window and a
  // second window must reuse the armed expiry timer instead of arming another
  // one. Without the `pruneTimer !== null` guard every report adds a pending
  // timer (w5a-testmut M50) -- one-shot reports then keep re-arming forever.
  poller.setVisibility({ clientId: 'window-a', mounted: true, visible: false })
  poller.setVisibility({ clientId: 'window-b', mounted: true, visible: false })
  assert.equal(clock.created.length, 1, 'repeated reports must not arm a second expiry timer')
  assert.equal(clock.pending, 1, 'exactly one expiry timer stays pending')
  assert.equal(poller.state().clients, 2, 'both reports are still tracked')

  // The single timer expires both reports and leaves nothing armed behind it.
  await clock.advance(TTL + 1_000)
  assert.equal(clock.pending, 0, 'the one expiry timer fired and did not reschedule for stale reports')
  assert.equal(poller.state().clients, 0)
  assert.equal(polls.length, 0, 'an expiry-only window never polls')
  poller.dispose()
  assert.equal(clock.pending, 0)
})
