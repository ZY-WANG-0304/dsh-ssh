// 0.5.0 lifecycle acceptance for task-39 items 3-5: the seven connection
// stages, visibility-gated server polling, and timer disposers that survive a
// reload. Client parts are concatenated and cannot be imported, so the pure
// helpers are evaluated from source (same pattern as 0.5.0-panel.test.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { createVisibilityPoll } from '../lib/bridge/runtime-poll.js'
import { connectionFailureEvidence } from '../lib/ssh.js'

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = join(here, '..', 'lib', 'client')
const STORE = readFileSync(join(clientDir, '50-panel-store.js'), 'utf8')
const APPLY = readFileSync(join(clientDir, '90-apply.js'), 'utf8')
const INDEX = readFileSync(join(here, '..', 'lib', 'index.js'), 'utf8')

function extractFunction(source, name) {
  const patterns = [
    new RegExp(`^[ \\t]*function ${name}\\([^)]*\\) \\{`, 'mu'),
    new RegExp(`^[ \\t]*(?:const|let) ${name} = (?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*) => \\{`, 'mu')
  ]
  let match = null
  for (const pattern of patterns) {
    match = pattern.exec(source)
    if (match) break
  }
  assert.ok(match, `missing function ${name}`)
  let index = source.indexOf('{', match.index)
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

const t = (key) => key
const helpers = vm.runInNewContext(
  `(function () {
    ${extractFunction(STORE, 'connectionStageOf')}
    ${extractFunction(STORE, 'panelPresence')}
    ${extractFunction(STORE, 'visibilityPayload')}
    return { connectionStageOf, panelPresence, visibilityPayload };
  })()`,
  { t }
)

test('T: the seven connection stages come from explicit evidence only', () => {
  const cases = [
    { host: null, stage: 'unconnected' },
    { host: { id: 'h' }, stage: 'unconnected' },
    { host: { id: 'h', connState: 'connecting' }, stage: 'connecting' },
    { host: { id: 'h', connState: 'connected' }, stage: 'connected' },
    { host: { id: 'h', updating: true }, stage: 'deploying' },
    { host: { id: 'h', connState: 'connected', serviceState: 'running' }, workspaces: [{ hostId: 'h', status: { state: 'running' } }], stage: 'running' },
    { host: { id: 'h', connState: 'reconnecting' }, stage: 'reconnecting' },
    { host: { id: 'h', serviceState: 'stopped' }, stage: 'disconnected' },
    { host: { id: 'h', connState: 'unreachable' }, stage: 'disconnected' }
  ]
  for (const item of cases) {
    const value = helpers.connectionStageOf(item.host, item.workspaces || [])
    assert.equal(value.stage, item.stage, `${JSON.stringify(item.host)} -> ${item.stage}`)
    assert.equal(value.label, `panel.presence.${item.stage}`)
    assert.ok(value.source, 'stage must name its status source')
  }
  // The presence helper keeps the legacy contract but no longer invents a
  // successful stage from an absent connState.
  const legacy = helpers.panelPresence({ id: 'h', connState: 'connected' }, [])
  assert.equal(legacy.online, true)
  assert.equal(legacy.stage, 'connected')
  const stopped = helpers.panelPresence({ id: 'h', serviceState: 'stopped' }, [])
  assert.equal(stopped.failed, undefined)
  assert.equal(stopped.stage, 'disconnected')
})

test('V: visibility payload only reports real mounted/window/document state', () => {
  const hidden = helpers.visibilityPayload({ mounted: true, documentVisible: false, windowVisible: true })
  assert.equal(hidden.mounted, true)
  assert.equal(hidden.documentVisible, false)
  assert.equal(hidden.windowVisible, true)
  assert.equal(hidden.visible, false)
  assert.equal(hidden.surface, 'ssh-remote')
  const closed = helpers.visibilityPayload({ mounted: false, documentVisible: true, windowVisible: true })
  assert.equal(closed.visible, false)
  const shown = helpers.visibilityPayload({ mounted: true, documentVisible: true, windowVisible: true })
  assert.equal(shown.visible, true)
})

test('T: connection errors carry stage, retryable and an action', () => {
  const auth = connectionFailureEvidence(Object.assign(new Error('Permission denied'), { code: 'remote-authentication-failed' }))
  assert.equal(auth.stage, 'disconnected')
  assert.equal(auth.retryable, false)
  assert.equal(auth.action, 'edit-credentials')
  const network = connectionFailureEvidence(Object.assign(new Error('Timed out while waiting for handshake'), { code: 'remote-connection-timeout' }))
  assert.equal(network.stage, 'reconnecting')
  assert.equal(network.retryable, true)
  assert.equal(network.action, 'retry')
  const hostKey = connectionFailureEvidence(Object.assign(new Error('Host key verification failed'), { code: 'remote-host-key-changed' }))
  assert.equal(hostKey.stage, 'disconnected')
  assert.equal(hostKey.retryable, false)
  assert.equal(hostKey.action, 'review-host-key')
})

function createClock() {
  let now = 0
  let nextId = 1
  const tasks = new Map()
  return {
    setTimeout(fn, ms) {
      const id = nextId
      nextId += 1
      tasks.set(id, { at: now + Math.max(0, Number(ms) || 0), fn })
      return id
    },
    clearTimeout(id) {
      tasks.delete(id)
    },
    get pending() {
      return tasks.size
    },
    async flush() {
      for (let index = 0; index < 8; index += 1) await Promise.resolve()
    },
    async advance(ms) {
      const end = now + ms
      for (;;) {
        let due = null
        for (const [id, task] of tasks) {
          if (task.at <= end && (!due || task.at < due.task.at)) due = { id, task }
        }
        if (!due) break
        now = due.task.at
        tasks.delete(due.id)
        due.task.fn()
        await this.flush()
      }
      now = end
    }
  }
}

test('V: a hidden window performs zero polls for ten simulated minutes', async () => {
  const clock = createClock()
  let polls = 0
  const poller = createVisibilityPoll({
    poll: async () => { polls += 1 },
    delay: () => 5000,
    setTimer: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimer: (id) => clock.clearTimeout(id)
  })
  await poller.start()
  assert.equal(polls, 1)
  poller.setVisibility({ mounted: true, visible: false })
  // The poll timer is gone; the independent expiry timer stays armed so a
  // closed window cannot pin its report forever (0.6.0 Wave 2 visibility fix).
  assert.equal(poller.state().pending, false, 'hiding clears the pending poll timer')
  assert.equal(clock.pending, 1, 'only the unref report-expiry timer remains')
  await clock.advance(10 * 60 * 1000)
  assert.equal(polls, 1, 'a hidden window never polls')
  poller.setVisibility({ mounted: true, visible: true })
  await clock.flush()
  assert.equal(polls, 2, 'becoming visible refreshes exactly once')
  await clock.advance(5000)
  assert.equal(polls, 3, 'the normal cadence resumes after the refresh')
  poller.dispose()
  assert.equal(clock.pending, 0)
})

test('W: twenty reloads leave no poll timer behind', async () => {
  for (let round = 0; round < 20; round += 1) {
    const clock = createClock()
    const poller = createVisibilityPoll({
      poll: async () => {},
      delay: () => 5000,
      setTimer: (fn, ms) => clock.setTimeout(fn, ms),
      clearTimer: (id) => clock.clearTimeout(id)
    })
    await poller.start()
    assert.equal(clock.pending, 1)
    poller.dispose()
    assert.equal(clock.pending, 0, `round ${round + 1} leaked a timer`)
  }
})

test('V: the host poller and the browser reporter are wired together', () => {
  assert.match(INDEX, /import \{ createVisibilityPoll \} from '\.\/bridge\/runtime-poll\.js'/u)
  assert.match(INDEX, /path: '\/ssh-remote\/runtime\/visibility'/u)
  assert.match(INDEX, /visibilityPoller\?\.setVisibility/u)
  assert.match(INDEX, /visibilityPoller\?\.dispose\(\)/u)
  assert.match(INDEX, /hiddenPolling: \(\) => store\.settings\?\.pollWhenHidden === true/u)
  assert.match(STORE, /api\('POST', '\/ssh-remote\/runtime\/visibility', payload\)/u)
  assert.match(STORE, /const payload = visibilityPayload\(\{ mounted: pollRetain > 0/u)
})

test('W: the remote-files tab retry honours the plugin disposer', () => {
  assert.match(APPLY, /let filesTabsDisposed = false/u)
  assert.match(APPLY, /if \(filesTabsDisposed\) return/u)
  assert.match(APPLY, /filesTabTimer = setTimeout\(/u)
  assert.match(APPLY, /clearTimeout\(filesTabTimer\)/u)
  assert.match(APPLY, /dsh-ssh-remote\.files-tabs-retry/u)
})