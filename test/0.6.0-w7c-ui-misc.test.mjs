// Wave 7C regression tests for two P3 findings of the Wave 7C UI code audit and
// split-client parity report:
//
//   1. FILES TAB REGISTRATION (aggregate `lib/client/90-apply.js` and the split
//      `packages/files/client/90-apply.js`).
//      Both registrations caught a throw from the sidebar-right tab registry /
//      slot service, printed one warning and gave up: one transient exception
//      left the page without the remote files tab until a reload. The fix has
//      the same shape as F-07 in `61-terminal-tab.js` / `packages/terminal/
//      client/40-tab.js`: a bounded retry (2 retries, 250 ms then 500 ms) on the
//      existing single tracked timer slot, a rollback of a partially finished
//      registration before retrying, and one warning plus no timer left when the
//      budget is exhausted. The aggregate form is the same helper function the
//      split package already had, so both copies can be sliced out and compared
//      event for event.
//
//   2. JOB MODAL COPY LOG (`lib/client/40-background-flow.js`).
//      The copy button called `navigator.clipboard?.writeText(log)` directly: a
//      rejected clipboard call (insecure context, permission denied) became an
//      unhandled rejection and the user got no feedback. UI-A11Y-10 fixed the
//      same shape in 56/57/65/69; 40 was missed. The button must reuse the
//      shared `copyText()` primitive (35), which reports failure through its
//      aria-live `common.copyFailed` notice, and must not leave the rejection
//      unhandled.
//
// Method: the client parts are browser shards of one concatenated classic script
// and cannot be imported by Node, so the tests slice the REAL function source out
// of the REAL files and execute it in a `node:vm` sandbox / `new Function` body
// with fake timers, fake registries and a fake DOM. Nothing is re-implemented
// here: the behavior under test is the shipped code.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const CLIENT_DIR = join(ROOT, 'lib', 'client')
const readAggregate = (name) => readFileSync(join(CLIENT_DIR, name), 'utf8')
const readSplit = (pkg, name) => readFileSync(join(ROOT, 'packages', pkg, 'client', name), 'utf8')

const APPLY_ROOT = readAggregate('90-apply.js')
const APPLY_SPLIT = readSplit('files', '90-apply.js')
const FLOW = readAggregate('40-background-flow.js')
const PRIMITIVES = readAggregate('35-ui-primitives.js')

// ── helpers: source extraction ────────────────────────────────────────────

/** Source text of one top-level `function name(...) { ... }` declaration. */
function extractFunction(source, name) {
  const match = new RegExp(`^[ \\t]*(?:async\\s+)?function ${name}\\([^)]*\\) \\{`, 'mu').exec(source)
  assert.ok(match, `missing function ${name}`)
  // The regex ends on the body brace, so a `{}` in a default parameter does not
  // start the brace counter (e.g. `copyText(text, options = {})`).
  let index = match.index + match[0].length - 1
  let depth = 0
  for (; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) {
        index += 1
        break
      }
    }
  }
  return source.slice(match.index, index)
}

function numericConstant(source, name) {
  const match = new RegExp(`^[ \\t]*const ${name} = (\\d+)`, 'mu').exec(source)
  assert.ok(match, `source must declare the numeric constant ${name}`)
  return Number(match[1])
}

/** Deterministic timer queue: nothing fires until the test advances it. */
function fakeTimers() {
  let nextId = 1
  const pending = new Map()
  return {
    get size() {
      return pending.size
    },
    setTimeout(callback, delay) {
      const id = nextId
      nextId += 1
      pending.set(id, { callback, delay })
      return id
    },
    clearTimeout(id) {
      pending.delete(id)
    },
    /** Runs the oldest pending timer and returns the delay it was scheduled with. */
    runNext() {
      const entry = pending.entries().next()
      assert.equal(entry.done, false, 'expected a scheduled retry timer')
      const [id, timer] = entry.value
      pending.delete(id)
      timer.callback()
      return timer.delay
    }
  }
}

function scriptContext(extra = {}) {
  return vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    ...extra
  })
}

// ── 1. files tab registration: transient throw is retried, both copies ────

// The two tab ids are part of the sidebar-right contract with the Host side
// (pinned from the source side by test/files-client.test.mjs), so the sandbox
// gets the real literals instead of re-deriving them.
const FILES_CONTRACT = {
  filesId: 'dsh-ssh-remote-files',
  fileId: 'dsh-ssh-remote-file',
  filesKind: 'ssh-remote-files',
  fileKind: 'ssh-remote-file',
  filesPrefix: 'dsh-resource://ssh-files/',
  filePrefix: 'dsh-resource://ssh-file/'
}

/**
 * Builds the real `registerFilesTabs(ctx)` from `source` (the aggregate
 * `90-apply.js` or the split `packages/files/client/90-apply.js`) against a fake
 * ctx. Both registries can be withheld (`tabTypes: false`, `slots: false`) and
 * released later, and every registration call can throw a transient error. Every
 * disposable the registration acquires is recorded so the tests can prove
 * disposers are collected (and rolled back after a partial failure).
 */
function registrationHarness(source, options = {}) {
  const timers = fakeTimers()
  const warnings = []
  const disposals = []
  const made = { registerCalls: 0, injectCalls: 0, closeCalls: 0, injectedSlots: [], definitions: [] }
  let tabTypesAvailable = options.tabTypes !== false
  let slotsAvailable = options.slots !== false

  const disposer = (label) => {
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      disposals.push(label)
    }
  }
  const tabTypes = {
    register(definition) {
      made.registerCalls += 1
      made.definitions.push(definition.id)
      if (made.registerCalls <= (options.registerThrows ?? 0)) {
        throw new Error(`transient tab registry failure #${made.registerCalls}`)
      }
      return disposer(`tab:${definition.id}#${made.registerCalls}`)
    }
  }
  const slots = {
    register() {
      return () => {}
    },
    inject(name, factory) {
      made.injectCalls += 1
      made.injectedSlots.push(name)
      if (made.injectCalls <= (options.injectThrows ?? 0)) {
        throw new Error(`transient slot service failure #${made.injectCalls}`)
      }
      factory()
      return disposer(`slot:${name}#${made.injectCalls}`)
    }
  }
  const ctx = {
    get(name) {
      if (name === 'sidebarRightTabs') return tabTypesAvailable ? tabTypes : null
      if (name === 'slots') return slotsAvailable ? slots : null
      return null
    }
  }

  const sandbox = scriptContext({
    console: { warn: (...args) => warnings.push(args.map((value) => String(value)).join(' ')) },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    FILES_TAB_RETRY_MS: numericConstant(source, 'FILES_TAB_RETRY_MS'),
    FILES_TAB_ATTEMPTS: numericConstant(source, 'FILES_TAB_ATTEMPTS'),
    FILES_TAB_REGISTER_RETRIES: numericConstant(source, 'FILES_TAB_REGISTER_RETRIES'),
    REMOTE_FILES_ID: FILES_CONTRACT.filesId,
    REMOTE_FILE_ID: FILES_CONTRACT.fileId,
    REMOTE_FILES_KIND: FILES_CONTRACT.filesKind,
    REMOTE_FILE_KIND: FILES_CONTRACT.fileKind,
    REMOTE_FILES_PREFIX: FILES_CONTRACT.filesPrefix,
    REMOTE_FILE_PREFIX: FILES_CONTRACT.filePrefix,
    parseRemoteAddress: (address, prefix) => (String(address || '').startsWith(prefix) ? { hostId: 'h1', path: '/srv/app' } : null),
    RemoteFilesBody() {},
    RemoteFilePreviewBody() {},
    RemoteFilesTitle() {},
    RemoteFileTitle() {},
    ensureFilesCloseHandler() {
      made.closeCalls += 1
    },
    t: (key) => key
  })
  const api = vm.runInContext(
    `let remoteFilesTabReady = false\n${extractFunction(source, 'registerFilesTabs')}\n` +
      ';({ registerFilesTabs: registerFilesTabs, isReady: () => remoteFilesTabReady })',
    sandbox,
    { filename: 'registerFilesTabs.js' }
  )
  return {
    timers,
    warnings,
    disposals,
    made,
    start: () => api.registerFilesTabs(ctx),
    isReady: api.isReady,
    enableTabTypes() {
      tabTypesAvailable = true
    },
    enableSlots() {
      slotsAvailable = true
    }
  }
}

/** Drives the "two throws, then success" path and returns everything observed. */
function driveTransientRegistration(source) {
  const harness = registrationHarness(source, { registerThrows: 2 })
  const stop = harness.start()
  const observation = {
    firstRegisterCalls: harness.made.registerCalls,
    pendingAfterFirstAttempt: harness.timers.size,
    delays: []
  }
  for (let step = 0; step < 10 && !harness.isReady(); step += 1) {
    assert.ok(harness.timers.size > 0, 'registration stopped before it succeeded')
    observation.delays.push(harness.timers.runNext())
  }
  observation.registerCalls = harness.made.registerCalls
  observation.injectCalls = harness.made.injectCalls
  observation.injectedSlots = [...harness.made.injectedSlots]
  observation.definitions = [...harness.made.definitions]
  observation.ready = harness.isReady()
  observation.warnings = [...harness.warnings]
  observation.pendingBeforeStop = harness.timers.size
  observation.disposalsBeforeStop = [...harness.disposals]
  stop()
  observation.readyAfterStop = harness.isReady()
  observation.pendingAfterStop = harness.timers.size
  observation.disposalsAfterStop = [...harness.disposals]
  return observation
}

/** Drives the "always throws" path; a finite budget ends in one warning. */
function driveExhaustedRegistration(source) {
  const harness = registrationHarness(source, { registerThrows: Number.MAX_SAFE_INTEGER })
  const stop = harness.start()
  for (let step = 0; step < 10 && harness.timers.size > 0; step += 1) harness.timers.runNext()
  const observation = {
    registerCalls: harness.made.registerCalls,
    injectCalls: harness.made.injectCalls,
    ready: harness.isReady(),
    pendingBeforeStop: harness.timers.size,
    warningCount: harness.warnings.length,
    warningText: harness.warnings[0] || ''
  }
  assert.doesNotThrow(() => stop(), 'giving up must not throw into the caller')
  observation.readyAfterStop = harness.isReady()
  observation.pendingAfterStop = harness.timers.size
  return observation
}

/** Drives "tab types registered, first slot injection throws" (rollback path). */
function driveRolledBackRegistration(source) {
  const harness = registrationHarness(source, { injectThrows: 1 })
  const stop = harness.start()
  const afterFirstFailure = {
    registerCalls: harness.made.registerCalls,
    injectCalls: harness.made.injectCalls,
    pending: harness.timers.size,
    disposals: [...harness.disposals],
    ready: harness.isReady()
  }
  assert.equal(harness.timers.size, 1, 'the failed attempt schedules a retry')
  harness.timers.runNext()
  const afterRetry = {
    registerCalls: harness.made.registerCalls,
    injectCalls: harness.made.injectCalls,
    injectedSlots: [...harness.made.injectedSlots],
    warnings: [...harness.warnings],
    ready: harness.isReady()
  }
  stop()
  return {
    afterFirstFailure,
    afterRetry,
    disposalsAfterStop: [...harness.disposals],
    pendingAfterStop: harness.timers.size,
    readyAfterStop: harness.isReady()
  }
}

/** Starts with a permanently throwing registry, then uninstalls. */
function driveUninstalledRegistration(source) {
  const harness = registrationHarness(source, { registerThrows: Number.MAX_SAFE_INTEGER })
  const stop = harness.start()
  const beforeStop = { registerCalls: harness.made.registerCalls, pending: harness.timers.size }
  stop()
  return {
    beforeStop,
    registerCallsAfterStop: harness.made.registerCalls,
    pendingAfterStop: harness.timers.size,
    warnings: [...harness.warnings]
  }
}

/** Strips the package-specific warning prefix so root and split compare equal. */
function normalizeWarnings(warnings) {
  return warnings.map((line) => line.replace(/^\[dsh-ssh-[a-z]+\] (?:remote )?/u, ''))
}

test('files tab: a transient registration throw is retried with backoff and then succeeds', () => {
  for (const [label, source] of [['aggregate', APPLY_ROOT], ['files split', APPLY_SPLIT]]) {
    const observed = driveTransientRegistration(source)
    assert.equal(observed.firstRegisterCalls, 1, `${label}: the first attempt runs synchronously`)
    assert.equal(observed.pendingAfterFirstAttempt, 1, `${label}: a transient throw must schedule a retry`)
    assert.equal(observed.delays.length, 2, `${label}: exactly two retries`)
    assert.deepEqual(observed.delays, [250, 500], `${label}: 250 ms then 500 ms backoff`)
    assert.equal(observed.registerCalls, 4, `${label}: two failed attempts + one successful pair of tab types`)
    assert.equal(observed.injectCalls, 4, `${label}: one attempt registers all four slots`)
    assert.deepEqual(observed.definitions, [
      'dsh-ssh-remote-files',
      'dsh-ssh-remote-files',
      'dsh-ssh-remote-files',
      'dsh-ssh-remote-file'
    ], `${label}: each failed attempt throws on the first tab type, the retry registers both`)
    assert.deepEqual(observed.injectedSlots, [
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab.title',
      'sidebar.right.pane.tab.title'
    ], `${label}: body and title slots are injected`)
    assert.equal(observed.ready, true, `${label}: the files tab is usable after the retry`)
    assert.equal(observed.warnings.length, 0, `${label}: a recovered failure is not a warning storm`)
    assert.equal(observed.pendingAfterStop, 0, `${label}: uninstall clears the tracked timer slot`)
    assert.equal(observed.readyAfterStop, false, `${label}: uninstall flips the tab-ready flag off`)
    // Both live tab types and all four slot injections are released on uninstall.
    assert.deepEqual(observed.disposalsBeforeStop, [], `${label}: nothing is disposed before uninstall`)
    assert.deepEqual(observed.disposalsAfterStop, [
      'slot:sidebar.right.pane.tab.title#4',
      'slot:sidebar.right.pane.tab.title#3',
      'slot:sidebar.right.pane.tab#2',
      'slot:sidebar.right.pane.tab#1',
      'tab:dsh-ssh-remote-file#4',
      'tab:dsh-ssh-remote-files#3'
    ], `${label}: reverse-order teardown of the live registration`)
  }
})

test('files tab: exhausted retries keep the old end state — no tab, one warning, no timer left', () => {
  for (const [label, source] of [['aggregate', APPLY_ROOT], ['files split', APPLY_SPLIT]]) {
    const observed = driveExhaustedRegistration(source)
    assert.equal(observed.registerCalls, 3, `${label}: registration stops after the bounded retries`)
    assert.equal(observed.injectCalls, 0, `${label}: no partial slot registration is left behind`)
    assert.equal(observed.pendingBeforeStop, 0, `${label}: a finite budget leaves no pending retry`)
    assert.equal(observed.warningCount, 1, `${label}: the persistent failure logs exactly one warning`)
    assert.match(observed.warningText, /files tab registration failed/u, `${label}: the old warning text is kept`)
    assert.match(observed.warningText, /transient tab registry failure #3/u, `${label}: the last error is reported`)
    assert.equal(observed.ready, false, `${label}: no files tab until the page reloads`)
    assert.equal(observed.readyAfterStop, false)
    assert.equal(observed.pendingAfterStop, 0)
  }
})

test('files tab: a half-finished registration is rolled back before the retry', () => {
  for (const [label, source] of [['aggregate', APPLY_ROOT], ['files split', APPLY_SPLIT]]) {
    const observed = driveRolledBackRegistration(source)
    // Both tab types registered synchronously, then the first slot injection
    // threw. The partial registration must be undone, otherwise the retry would
    // collide with duplicate kinds and burn its whole budget on a doomed attempt.
    assert.deepEqual(observed.afterFirstFailure, {
      registerCalls: 2,
      injectCalls: 1,
      pending: 1,
      disposals: ['tab:dsh-ssh-remote-files#1', 'tab:dsh-ssh-remote-file#2'],
      ready: false
    }, `${label}: the partial registration is rolled back before the retry`)
    assert.equal(observed.afterRetry.registerCalls, 4, `${label}: the retry registers the tab types again`)
    assert.equal(observed.afterRetry.injectCalls, 5, `${label}: the retry finishes all four slots (one threw before)`)
    assert.deepEqual(observed.afterRetry.injectedSlots, [
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab.title',
      'sidebar.right.pane.tab.title'
    ], `${label}: the retry injects the body slots then the title slots`)
    assert.deepEqual(observed.afterRetry.warnings, [], `${label}: a recovered failure is not a warning storm`)
    assert.equal(observed.afterRetry.ready, true)
    assert.equal(observed.pendingAfterStop, 0, `${label}: uninstall clears the timer slot`)
    assert.equal(observed.readyAfterStop, false)
    assert.ok(
      observed.disposalsAfterStop.includes('tab:dsh-ssh-remote-files#1'),
      `${label}: the rolled-back registration stays disposed`
    )
  }
})

test('files tab: uninstalling the plugin cancels a pending retry', () => {
  for (const [label, source] of [['aggregate', APPLY_ROOT], ['files split', APPLY_SPLIT]]) {
    const observed = driveUninstalledRegistration(source)
    assert.deepEqual(observed.beforeStop, { registerCalls: 1, pending: 1 }, `${label}: a retry is armed`)
    assert.equal(observed.registerCallsAfterStop, 1, `${label}: no retry runs after teardown`)
    assert.equal(observed.pendingAfterStop, 0, `${label}: the tracked retry timer is cleared on uninstall`)
    assert.equal(observed.warnings.length, 0, `${label}: an uninstalled retry chain stays silent`)
  }
})

test('files tab: a late sidebarRightTabs registry is still retried and then registered', () => {
  for (const [label, source] of [['aggregate', APPLY_ROOT], ['files split', APPLY_SPLIT]]) {
    const harness = registrationHarness(source, { tabTypes: false })
    const stop = harness.start()
    assert.equal(harness.made.registerCalls, 0, `${label}: nothing to register yet`)
    assert.equal(harness.timers.size, 1, `${label}: exactly one availability timer is pending`)
    harness.enableTabTypes()
    harness.timers.runNext()
    assert.equal(harness.made.registerCalls, 2, `${label}: the retry registers both tab types`)
    assert.equal(harness.made.injectCalls, 4, `${label}: the retry injects all four slots`)
    assert.equal(harness.isReady(), true)
    assert.equal(harness.timers.size, 0, `${label}: success stops the availability chain`)
    stop()
    assert.equal(harness.timers.size, 0)
  }
})

test('files tab: the root registration reuses the shared shape (static)', () => {
  const root = extractFunction(APPLY_ROOT, 'registerFilesTabs')
  assert.match(APPLY_ROOT, /const stopFilesTabs = registerFilesTabs\(ctx\)/u, 'aggregate apply must call the shared helper')
  assert.match(APPLY_ROOT, /dsh-ssh-remote\.files-tabs-retry/u, 'the retry chain must die with the plugin disposer')
  assert.match(APPLY_ROOT, /console\.warn\('\[dsh-ssh-remote\] remote files tab registration failed'/u)
  assert.match(APPLY_SPLIT, /console\.warn\('\[dsh-ssh-files\] files tab registration failed'/u)
  for (const [label, source, fn] of [['aggregate', APPLY_ROOT, root], ['files split', APPLY_SPLIT, extractFunction(APPLY_SPLIT, 'registerFilesTabs')]]) {
    // The availability wait keeps its own 40 x 250 ms budget; the throw retry is
    // a separate, small budget so one failure cannot shorten or extend the other.
    assert.equal(numericConstant(source, 'FILES_TAB_RETRY_MS'), 250, `${label}: availability retry delay`)
    assert.equal(numericConstant(source, 'FILES_TAB_ATTEMPTS'), 40, `${label}: availability attempts`)
    assert.equal(numericConstant(source, 'FILES_TAB_REGISTER_RETRIES'), 2, `${label}: throw-retry budget`)
    assert.doesNotMatch(source, /setInterval\(/u, `${label}: no repeating timer may be added`)
    // One warning site only: the exhausted-retries path.
    assert.equal((fn.match(/console\.warn\(/gu) ?? []).length, 1, `${label}: exactly one warning site`)
    // The registration catch rolls back the partial registration and hands the
    // error to the bounded retry helper instead of returning straight away.
    const markAt = fn.indexOf('const mark = disposers.length')
    assert.ok(markAt >= 0, `${label}: the attempt must snapshot the disposer list before registering`)
    const catchAt = fn.indexOf('} catch (error) {', markAt)
    assert.ok(catchAt >= 0, `${label}: missing the registration catch block`)
    const catchBlock = fn.slice(catchAt, catchAt + 600)
    assert.match(catchBlock, /retryRegistration\(/u, `${label}: the catch path hands the error to the helper`)
    assert.match(catchBlock, /\.splice\(mark\)/u, `${label}: the catch path rolls the partial registration back`)
    const retryAt = fn.indexOf('const retryRegistration = (error) => {')
    assert.ok(retryAt >= 0, `${label}: missing retryRegistration`)
    const retryBlock = fn.slice(retryAt, retryAt + 600)
    assert.match(retryBlock, /FILES_TAB_REGISTER_RETRIES/u)
    assert.match(retryBlock, /schedule\(FILES_TAB_RETRY_MS \* registerFailures\)/u)
    // Only the availability helper may consume the availability budget.
    assert.match(fn, /const scheduleAvailabilityRetry = \(\) => \{/u)
    assert.equal((fn.match(/tabAttempts \+= 1/gu) ?? []).length, 1, `${label}: only the availability wait consumes its budget`)
    assert.doesNotMatch(retryBlock, /tabAttempts/u, `${label}: the throw retry must not consume the availability budget`)
  }
})

test('files tab: the aggregate and the split package retry event-for-event (parity)', () => {
  // Identical fake ctx + fake timers + fake registries; the only variable is
  // which source file the real `registerFilesTabs` was sliced from. Every
  // observable event of the shared retry contract — timer delays, registry
  // calls, rollback disposal order, warning count, ready flag, timer cleanup —
  // must match. The known intentional difference outside this contract (the
  // split package eagerly calls 84's `ensureFilesCloseHandler()`, the aggregate
  // keeps that call lazy) is excluded on purpose.
  const transientSplit = driveTransientRegistration(APPLY_SPLIT)
  const transientRoot = driveTransientRegistration(APPLY_ROOT)
  const stripSplitOnly = ({ warnings, ...rest }) => ({ ...rest, warnings: normalizeWarnings(warnings) })
  assert.deepEqual(stripSplitOnly(transientSplit), stripSplitOnly(transientRoot), 'transient-throw path diverged')

  const exhaustedSplit = driveExhaustedRegistration(APPLY_SPLIT)
  const exhaustedRoot = driveExhaustedRegistration(APPLY_ROOT)
  assert.deepEqual(
    {
      ...exhaustedSplit,
      warningText: normalizeWarnings([exhaustedSplit.warningText])[0]
    },
    {
      ...exhaustedRoot,
      warningText: normalizeWarnings([exhaustedRoot.warningText])[0]
    },
    'exhausted-retries path diverged'
  )

  assert.deepEqual(driveRolledBackRegistration(APPLY_SPLIT), driveRolledBackRegistration(APPLY_ROOT), 'rollback path diverged')
  assert.deepEqual(driveUninstalledRegistration(APPLY_SPLIT), driveUninstalledRegistration(APPLY_ROOT), 'uninstall path diverged')
})

// ── 2. JobModal copy log: shared helper + visible failure, no rejection ───

/**
 * The real `copyText()` + `copyFailureNotice()` implementation from 35, plus the
 * two state variables that sit between them in the source (so the shipped code
 * is used verbatim, not re-implemented).
 */
function copyPrimitivesSource() {
  const notice = extractFunction(PRIMITIVES, 'copyFailureNotice')
  const start = PRIMITIVES.indexOf('    let copyFailureEl = null')
  const noticeAt = PRIMITIVES.indexOf(notice)
  assert.ok(start >= 0 && noticeAt > start, '35-ui-primitives copy failure block is missing')
  return `${extractFunction(PRIMITIVES, 'copyText')}\n${PRIMITIVES.slice(start, noticeAt + notice.length)}`
}

/** A minimal fake element/DOM good enough for the copyText fallback lanes. */
function createCopyDom() {
  const body = {
    children: [],
    appendChild(node) {
      node.parentNode = body
      body.children.push(node)
      return node
    },
    removeChild(node) {
      const index = body.children.indexOf(node)
      if (index >= 0) body.children.splice(index, 1)
      node.parentNode = null
      return node
    }
  }
  const document = {
    body,
    // The reviewed fallback lane: execCommand exists but the browser refuses it,
    // so copyText() must take its failure path (the old code never got here).
    execCommand: () => false,
    createElement(tagName) {
      return {
        tagName: String(tagName || '').toUpperCase(),
        className: '',
        style: {},
        attributes: {},
        textContent: '',
        value: '',
        parentNode: null,
        setAttribute(name, value) {
          this.attributes[name] = String(value)
        },
        select() {}
      }
    }
  }
  return { body, document }
}

/**
 * Runs the real JobModal component function against a fake React element
 * factory, with the real 35 clipboard helpers in scope. `navigator.clipboard.
 * writeText` returns a REJECTED promise — the insecure-context / denied case.
 */
function jobModalHarness() {
  const dom = createCopyDom()
  const timers = []
  const tCalls = []
  const writeTextCalls = []
  const unhandled = []
  const window = {
    setTimeout(handler, ms) {
      timers.push({ handler, ms })
      return timers.length
    },
    clearTimeout() {}
  }
  const navigator = {
    clipboard: {
      writeText(text) {
        writeTextCalls.push(text)
        return Promise.reject(new Error('clipboard denied'))
      }
    }
  }
  const h = (type, props, ...children) => ({ type, props: props || {}, children })
  const useJob = () => ({ job: { lines: ['line one', 'line two'], state: 'succeeded' }, error: null })
  const t = (key) => {
    tCalls.push(key)
    return key === 'common.copyFailed' ? '复制失败，请手动选中文本复制' : key
  }
  const factory = new Function(
    'DshUI',
    'navigator',
    'document',
    'window',
    't',
    'useJob',
    'h',
    'Modal',
    'Spinner',
    'Icon',
    `${copyPrimitivesSource()}\n${extractFunction(FLOW, 'JobModal')}\nreturn { JobModal }`
  )
  const { JobModal } = factory(
    null,
    navigator,
    dom.document,
    window,
    t,
    useJob,
    h,
    function Modal() {},
    function Spinner() {},
    function Icon() {}
  )
  return { JobModal, dom, timers, tCalls, writeTextCalls, unhandled }
}

/** Finds the click handler of the first button whose children contain `label`. */
function findClickHandler(node, label) {
  if (!node || typeof node !== 'object') return null
  const onClick = node.props && node.props.onClick
  if (typeof onClick === 'function' && Array.isArray(node.children) && node.children.includes(label)) return onClick
  for (const child of node.children || []) {
    const found = findClickHandler(child, label)
    if (found) return found
  }
  return null
}

test('JobModal copy log: a denied clipboard shows the shared failure notice and is handled', async () => {
  assert.doesNotMatch(FLOW, /navigator\.clipboard/u, '40-background-flow must not call the clipboard directly any more')
  assert.match(FLOW, /copyText\(log\)/u, 'the copy button must reuse the shared copyText() primitive')


  const harness = jobModalHarness()
  const onUnhandled = (reason) => harness.unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  try {
    const tree = harness.JobModal({ jobId: 'job-1', title: 'job title', onClose() {}, onDone() {} })
    const onClick = findClickHandler(tree, 'job.copyLog')
    assert.equal(typeof onClick, 'function', 'the copy-log button must be rendered')
    onClick()
    // Flush the awaits of the real copyText() (clipboard rejection -> execCommand
    // fallback -> failure notice) before checking the DOM.
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(harness.unhandled, [], 'a rejected clipboard call must not become an unhandled rejection')
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }

  assert.deepEqual(harness.writeTextCalls, ['line one\nline two'], 'the whole job log is what gets copied')
  const notices = harness.dom.body.children.filter((child) => child.className === 'sshR-copy-fail')
  assert.equal(notices.length, 1, 'a failed copy must insert exactly one visible notice')
  const notice = notices[0]
  assert.equal(notice.attributes.role, 'alert', 'the failure notice must be announced by screen readers')
  assert.equal(notice.attributes['aria-live'], 'assertive')
  assert.equal(notice.textContent, '复制失败，请手动选中文本复制', 'the shared common.copyFailed text is reused')
  assert.ok(harness.tCalls.includes('common.copyFailed'), 'the notice text comes from the existing i18n key')
  assert.equal(harness.timers.length, 1, 'the notice owns its dismiss timer')
  assert.equal(harness.timers[0].ms, 4000)
})
