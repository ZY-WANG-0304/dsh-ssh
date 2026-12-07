// 0.6.0 W3 / P1: 可见窗口的可见性心跳。
//
// 缺陷（w2-core §5.1）：宿主按 clientId 记每个窗口的可见性报告，60 s 没有新报告
// 就按 TTL 清掉并停止后台轮询（lib/bridge/runtime-poll.js 的
// VISIBILITY_CLIENT_TTL_MS）。而客户端只在挂载/visibilitychange 时上报，本地还按
// `mounted:visible` 去重；窗口一直可见时 60 s 后宿主条目过期，allowed() 变 false，
// 轮询在窗口明明开着的情况下停了。修复：可见期间每 30 s 用
// reportVisibility({ force: true }) 重发一次同样的 payload（setVisibility 刷新 at），
// 隐藏/卸载时清掉心跳，让宿主的 TTL 照旧生效。
//
// 测法：vm 里跑真实的 50-panel-store.js 分片，把一个真实的 createVisibilityPoll
// （即宿主侧消费者）接到它的 visibility POST 上，用假时钟推进 90 s（> 1 个 TTL）。
// 没有复制任何被测逻辑：心跳、去重、宿主 TTL/剪枝都是真代码。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { createVisibilityPoll, VISIBILITY_CLIENT_TTL_MS } from '../lib/bridge/runtime-poll.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const STORE = readFileSync(join(HERE, '..', 'lib', 'client', '50-panel-store.js'), 'utf8')

// ── 假时钟：确定性顺序执行到期定时器，和 0.5.0 生命周期测试同一手法 ────────

function createClock(start = 1_000_000) {
  let now = start
  let nextId = 1
  const tasks = new Map()
  const flush = async () => {
    // 每次定时器回调后把微任务清空，让 fetch -> then -> arm 链条落地。
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
  }
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++
      tasks.set(id, { at: now + Math.max(0, Number(ms) || 0), fn })
      return id
    },
    clearTimeout(id) {
      tasks.delete(id)
    },
    get pending() {
      return tasks.size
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

// ── 浏览器桩：只有 visibilitychange 一个事件，hidden/visibilityState 由测试改 ──

function createDocument() {
  const listeners = new Map()
  return {
    visibilityState: 'visible',
    hidden: false,
    addEventListener(name, fn) {
      const set = listeners.get(name) || new Set()
      set.add(fn)
      listeners.set(name, set)
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn)
    },
    dispatch(name) {
      for (const fn of [...(listeners.get(name) || [])]) fn()
    },
    listenerCount(name) {
      return listeners.get(name)?.size || 0
    }
  }
}

/**
 * 在 vm 里跑整个 50 分片，拿到真实的 panelStore。`onVisibility` 是宿主消费者：
 * 它把每次 POST 送进真实的 createVisibilityPoll。
 */
function loadPanelStore({ clock, document, onVisibility, overview } = {}) {
  const posts = []
  const api = async (method, url, body) => {
    if (method === 'GET' && url === '/ssh-remote/overview') {
      return overview || { hosts: [], workspaces: [], settings: {}, generatedAt: '2026-12-07T00:00:00.000Z' }
    }
    if (method === 'POST') {
      const copy = body ? JSON.parse(JSON.stringify(body)) : body
      posts.push({ url, body: copy })
      if (url === '/ssh-remote/runtime/visibility') onVisibility?.(copy)
      return { ok: true }
    }
    return { ok: true }
  }
  const context = {
    DICT: { zh: {}, en: {} },
    t: (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key),
    api,
    document,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id)
  }
  const exports = vm.runInNewContext(
    `(function () {\n${STORE}\nreturn { panelStore, visibilityPayload, PANEL_VISIBILITY_HEARTBEAT_MS };\n})()`,
    context
  )
  return { ...exports, posts }
}

function visibilityReports(store) {
  return store.posts.filter((row) => row.url === '/ssh-remote/runtime/visibility')
}

function hostHarness(clock) {
  const state = { polls: 0 }
  const poller = createVisibilityPoll({
    poll: async () => { state.polls += 1 },
    delay: () => 5000,
    setTimer: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimer: (id) => clock.clearTimeout(id),
    now: () => clock.now()
  })
  return { poller, state }
}

// ── 1. 90 s 可见：心跳让宿主条目一直活着，轮询不停 ────────────────────────

test('P1：窗口一直可见时，90 秒内宿主侧每窗口条目不过期、后台轮询不停', async () => {
  const clock = createClock()
  const host = hostHarness(clock)
  await host.poller.start()
  const document = createDocument()
  const store = loadPanelStore({ clock, document, onVisibility: (payload) => host.poller.setVisibility(payload) })
  const stop = store.panelStore.startPolling()
  await clock.flush()

  assert.equal(visibilityReports(store).length, 1, '挂载时只上报一次，不刷屏')
  assert.equal(host.poller.state().running, true, '第一条报告就应该让宿主开始轮询')
  const attachedAt = clock.now()

  // 10 s 一档推进 90 s：跨过 60 s TTL，修复前在 ~65 s 附近就会翻成 false。
  for (let elapsed = 5000; elapsed <= 90000; elapsed += 5000) {
    await clock.advance(5000)
    assert.equal(
      host.poller.state().running,
      true,
      `窗口仍可见时宿主轮询停了（t≈${elapsed}ms，报告 ${visibilityReports(store).length} 条）`
    )
  }
  assert.ok(clock.now() - attachedAt > VISIBILITY_CLIENT_TTL_MS, '窗口必须真的活过 TTL，这个断言才有意义')

  // 心跳节流：90 s 大约 3 次，远少于 5 s 一次的轮询次数。
  const reports = visibilityReports(store)
  assert.ok(reports.length >= 3, `90 秒内至少 3 条可见性报告，实际 ${reports.length}`)
  assert.ok(reports.length <= 6, `90 秒内不应出现请求风暴，实际 ${reports.length} 条`)
  for (const report of reports) {
    assert.equal(report.body.surface, 'ssh-remote')
    assert.equal(report.body.mounted, true)
    assert.equal(report.body.visible, true, '心跳重发的就是同一条“可见”证据')
    assert.match(report.body.clientId, /^[\w-]{8,}$/u)
  }

  // 卸载：报 mounted:false、摘监听、清掉所有客户端定时器（心跳 + 轮询都不能漏）。
  stop()
  await clock.flush()
  assert.equal(document.listenerCount('visibilitychange'), 0, '最后一个界面卸载后不再监听 visibilitychange')
  assert.equal(visibilityReports(store).at(-1).body.mounted, false)
  assert.equal(host.poller.state().running, false, '卸载后宿主不再轮询')
  host.poller.dispose()
  assert.equal(clock.pending, 0, '卸载后不允许留下任何客户端定时器')
})

// ── 2. 隐藏：心跳停、宿主条目按 TTL 过期、不轮询；再可见时恢复 ────────────

test('P1：隐藏的窗口不心跳，宿主条目正常过期；重新可见后心跳恢复', async () => {
  const clock = createClock()
  const host = hostHarness(clock)
  await host.poller.start()
  const document = createDocument()
  const store = loadPanelStore({ clock, document, onVisibility: (payload) => host.poller.setVisibility(payload) })
  const stop = store.panelStore.startPolling()
  await clock.flush()
  const initial = visibilityReports(store).length

  // 隐藏：一条 visible:false 报告，之后心跳和轮询都必须停。
  document.hidden = true
  document.visibilityState = 'hidden'
  document.dispatch('visibilitychange')
  await clock.flush()
  assert.equal(visibilityReports(store).length, initial + 1, '隐藏只上报一次')
  const hiddenReport = visibilityReports(store).at(-1)
  assert.equal(hiddenReport.body.mounted, true)
  assert.equal(hiddenReport.body.visible, false)
  const pollsAtHide = host.state.polls
  assert.equal(host.poller.state().running, false, '隐藏后宿主立即停止轮询')

  await clock.advance(90000)
  assert.equal(host.state.polls, pollsAtHide, '隐藏期间一次轮询都不能跑')
  assert.equal(visibilityReports(store).length, initial + 1, '隐藏期间不能有心跳（否则宿主永远不过期）')
  assert.equal(host.poller.state().running, false, '隐藏 90 s 后宿主仍不应轮询')

  // 重新可见：立刻一条报告 + 心跳恢复。
  document.hidden = false
  document.visibilityState = 'visible'
  document.dispatch('visibilitychange')
  await clock.flush()
  assert.equal(visibilityReports(store).length, initial + 2, '重新可见立即上报')
  assert.equal(host.poller.state().running, true, '重新可见后宿主恢复轮询')
  await clock.advance(30000)
  assert.equal(visibilityReports(store).length, initial + 3, '重新可见后 30 秒内应有一次心跳')

  stop()
  await clock.flush()
  host.poller.dispose()
  assert.equal(clock.pending, 0, '卸载后不允许留下任何客户端定时器')
})

// ── 3. 常量关系：心跳间隔必须明显小于宿主 TTL ────────────────────────────

test('P1：心跳间隔 ≤ 宿主 TTL 的一半，保证每个 TTL 窗口至少一次心跳', async () => {
  const clock = createClock()
  const store = loadPanelStore({ clock, document: createDocument() })
  const interval = Number(store.PANEL_VISIBILITY_HEARTBEAT_MS)
  assert.equal(interval, 30000)
  assert.ok(
    interval * 2 <= VISIBILITY_CLIENT_TTL_MS,
    `心跳 ${interval}ms 对比宿主 TTL ${VISIBILITY_CLIENT_TTL_MS}ms 余量不足`
  )
  assert.match(STORE, /reportVisibility\(\{ force: true \}\)/u, '心跳必须绕过本地去重')
  assert.match(STORE, /const armHeartbeat = \(\) => \{/u)
  assert.match(STORE, /const clearHeartbeat = \(\) => \{/u)
})
