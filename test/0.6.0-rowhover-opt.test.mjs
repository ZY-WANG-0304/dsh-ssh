// 0.6.0 W1（opt-rowhover）：hover 路径补丁 + 行装饰的性能回归。
//
// 审计确认的三条热点：
//   C1             87-hover-patch.js 的 MutationObserver 回调每批都重建匹配地图
//                  （每个工作区 5 条 RegExp，实测 4/10/20 工作区 0.31/0.60/1.12 ms
//                  每批），并且安装时对 document.body 做一次 4 属性全文档扫描；
//   decorator-no-device / STAB-01
//                  86-row-decoration.js 的 5 s 定时器在没有远程设备/工作区时
//                  仍 force 拉 /overview，永不停止；
//   STAB-10        86 的 body MutationObserver 在没有远程行时仍对每条 DOM 变更
//                  跑 querySelectorAll。
//
// 这里不复制产品逻辑：把 87 / 86 两个分片整份丢进 vm 编译，用假 DOM、假定时器
// 和计数 RegExp 驱动真实函数。断言是行为级的（正则构建次数、fetch 次数、选择器
// 调用次数），外加少量源码契约断言（缓存失效必须挂在 82 的刷新通知上、初始
// 全文档扫描必须延后、mask 重试必须能拿到新地图）。
//
// 覆盖不到的部分：真实浏览器里的渲染时序（首帧是否还闪 anchor）。这一点由
// 0.5.0-native-hover.test.mjs 的同步回调契约 + 本文件的地图失效测试覆盖，真机
// DOM 验证仍要在集成阶段做。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')
const HOVER_SOURCE = readFileSync(join(CLIENT_DIR, '87-hover-patch.js'), 'utf8')
const ROW_SOURCE = readFileSync(join(CLIENT_DIR, '86-row-decoration.js'), 'utf8')

// 与 87 的 HOVER_ELEMENT_SELECTOR 同一组选择器；断言/假 DOM 只实现这个子集。
const HOVER_SELECTOR = '[class*="hoverPath"], [class*="pathSuffix"], [aria-label*="anchors" i], [title*="anchors" i]'

// ── 假 DOM（只实现 86/87 用到的选择器与节点 API）──────────────────────────

/** DSH 构建后的 CSS module 仍保留局部类名，所以 class 子串匹配就够用。 */
function matchesSelector(node, selector) {
  const classValue = String(node.attributes?.class || '')
  for (const raw of String(selector).split(',')) {
    const part = raw.trim()
    if (!part) continue
    let found = /^\[class\*="([^"]+)"\]$/u.exec(part)
    if (found) {
      if (classValue.toLowerCase().includes(found[1].toLowerCase())) return true
      continue
    }
    found = /^\[([\w-]+)\*="([^"]+)"(?:\s+i)?\]$/u.exec(part)
    if (found) {
      if (String(node.attributes?.[found[1]] ?? '').toLowerCase().includes(found[2].toLowerCase())) return true
      continue
    }
    found = /^\[([\w-]+)\^="([^"]+)"\]$/u.exec(part)
    if (found) {
      if (String(node.attributes?.[found[1]] ?? '').startsWith(found[2])) return true
      continue
    }
    if (/^[a-z]+$/u.test(part) && String(node.tagName || '').toLowerCase() === part) return true
  }
  return false
}

function fakeNode({ text = '', classes = '', attrs = {} } = {}) {
  const node = {
    nodeType: 1,
    tagName: 'DIV',
    children: [],
    textContent: text,
    attributes: { ...attrs },
    isConnected: true,
    // 选择器调用计数：STAB-10 的断言就靠它。
    calls: { querySelector: 0, querySelectorAll: 0 },
    matches(selector) { return matchesSelector(this, selector) },
    closest(selector) { return matchesSelector(this, selector) ? this : null },
    querySelector(selector) {
      this.calls.querySelector += 1
      for (const child of this.children) {
        if (child.matches?.(selector)) return child
        const nested = child.querySelector?.(selector)
        if (nested) return nested
      }
      return null
    },
    querySelectorAll(selector) {
      this.calls.querySelectorAll += 1
      const found = []
      for (const child of this.children) {
        if (child.matches?.(selector)) found.push(child)
        if (typeof child.querySelectorAll === 'function') found.push(...child.querySelectorAll(selector))
      }
      return found
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null
    },
    setAttribute(name, value) { this.attributes[name] = String(value) },
    removeAttribute(name) { delete this.attributes[name] },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) },
    addEventListener() {},
    removeEventListener() {}
  }
  if (classes) node.attributes.class = classes
  return node
}

const anchorFor = (id) => `/home/u/.dsh/ssh-remote/anchors/${id}/proj`

const WORKSPACES = [
  { id: 'ws-alpha', name: 'alpha', remotePath: '/srv/alpha', displayPath: '/srv/alpha', anchorPath: anchorFor('ws-alpha') },
  { id: 'ws-beta', name: 'beta', remotePath: 'D:\\work\\beta', anchorPath: 'C:\\Users\\u\\.dsh\\ssh-remote\\anchors\\ws-beta' }
]

/**
 * hoverPatchMaps() 对每个带 anchorPath 的工作区构建多少条正则：
 * 1 条精确匹配；POSIX anchor 再按前缀深度最多 4 条 `~` 变体（见 hoverAnchorRegexes）。
 */
function expectedRegexBuilds(anchorPath) {
  const text = String(anchorPath || '').trim()
  if (!text) return 0
  if (!text.startsWith('/')) return 1
  const parts = text.split('/').filter((part) => part !== '')
  return 1 + Math.min(4, parts.length - 1)
}

// ── 87 harness：整份分片编译，计数 RegExp，假 document / observer / 定时器 ──

function hoverHarness({ workspaces = [] } = {}) {
  const built = []
  class CountingRegExp extends RegExp {
    constructor(pattern, flags) {
      super(pattern, flags)
      built.push(String(pattern))
    }
  }
  const frames = []
  const canceledFrames = []
  const timers = []
  const subscribers = []
  const observers = []
  const documentStub = {
    hidden: false,
    body: fakeNode(),
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return [] },
    querySelector() { return null },
    createElement() { return fakeNode() }
  }
  const sandbox = {
    DICT: { zh: {}, en: {} },
    RegExp: CountingRegExp,
    console: { info() {}, warn() {}, log() {} },
    document: documentStub,
    rowMeta: { at: 1, workspaces, hosts: [], settings: null },
    loadRowMeta: () => Promise.resolve(sandbox.rowMeta),
    subscribeRowMeta: (listener) => {
      subscribers.push(listener)
      return () => {}
    },
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }
      observe() {}
      disconnect() {}
      takeRecords() { return [] }
    },
    setTimeout: (fn) => { timers.push(fn); return timers.length },
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length },
    cancelAnimationFrame: (id) => { canceledFrames.push(id) }
  }
  const api = vm.runInNewContext(`${HOVER_SOURCE}
;({
  hoverPatchState,
  hoverHandleMutations,
  hoverCachedMaps,
  hoverInvalidateMaps,
  hoverRetryPending,
  installHoverPathPatch,
  stopHoverPathPatch,
  hoverInitialScan,
  hoverMapsCache
})`, sandbox)
  return { api, sandbox, built, frames, canceledFrames, timers, subscribers, observers, document: documentStub }
}

/** 让 hoverHandleMutations 直接可调（不经过安装的完整生命周期）。 */
function activateHover(h) {
  h.api.hoverPatchState.installed = true
  h.api.hoverPatchState.active = true
}

function characterDataOn(parent) {
  return { type: 'characterData', target: { nodeType: 3, parentElement: parent } }
}

// ── 87 / C1：预筛 + 版本缓存 ─────────────────────────────────────────────

test('C1: 与路径无关的 mutation 批次不建正则、不拿地图', () => {
  const h = hoverHarness({ workspaces: WORKSPACES })
  activateHover(h)
  const plain = fakeNode({ text: 'hello' })
  const records = [
    { type: 'childList', target: fakeNode(), addedNodes: [plain], removedNodes: [] },
    { type: 'attributes', target: plain, attributeName: 'title' },
    characterDataOn(plain)
  ]
  for (let batch = 0; batch < 100; batch += 1) h.api.hoverHandleMutations(records)
  assert.equal(h.built.length, 0, '预筛为空时一个 RegExp 都不该构建')
  assert.equal(h.api.hoverMapsCache.maps, null, '地图缓存也不该被填上')
})

test('C1: 100 个候选批次且 rowMeta 不变时，正则地图只构建一次', () => {
  const h = hoverHarness({ workspaces: WORKSPACES })
  activateHover(h)
  const slot = fakeNode({ text: '/not/an/anchor', classes: 'GZLnfW_hoverPath' })
  const record = characterDataOn(slot)
  const once = WORKSPACES.reduce((sum, workspace) => sum + expectedRegexBuilds(workspace.anchorPath), 0)
  assert.ok(once > 0, '测试自身必须能观察构建')

  h.api.hoverHandleMutations([record])
  assert.equal(h.built.length, once, '第一批构建一次地图')
  for (let batch = 0; batch < 100; batch += 1) h.api.hoverHandleMutations([record])
  assert.equal(h.built.length, once, '101 批、rowMeta 不变时仍然只构建一次')
})

test('C1: rowMeta 版本变化后正好重建一次，之后继续命中缓存', () => {
  const h = hoverHarness({ workspaces: WORKSPACES })
  activateHover(h)
  const slot = fakeNode({ text: '/not/an/anchor', classes: 'Zz_hoverPath' })
  const record = characterDataOn(slot)
  const all = WORKSPACES.reduce((sum, workspace) => sum + expectedRegexBuilds(workspace.anchorPath), 0)

  h.api.hoverHandleMutations([record])
  assert.equal(h.built.length, all)

  // 82 刷新后换了一整个 workspaces 数组（新版本）。
  h.sandbox.rowMeta = { at: 2, workspaces: [WORKSPACES[0]], hosts: [], settings: null }
  h.api.hoverHandleMutations([record])
  const one = expectedRegexBuilds(WORKSPACES[0].anchorPath)
  assert.equal(h.built.length, all + one, '版本变化后重建一次')
  h.api.hoverHandleMutations([record])
  assert.equal(h.built.length, all + one, '新版本继续命中缓存')

  // 82 的刷新通知是唯一强失效源：即使 rowMeta 对象没换也重建。
  h.api.hoverInvalidateMaps()
  h.api.hoverHandleMutations([record])
  assert.equal(h.built.length, all + one * 2)
})

// ── 87 / S.3：mask 与 retry 必须看到刷新后的地图（P0 零泄漏）─────────────

test('S.3: mask 后 /overview 刷新（订阅通知）立即用新地图重试，锚点不会停留在屏幕上', () => {
  const h = hoverHarness({ workspaces: [] })
  const dispose = h.api.installHoverPathPatch()
  assert.equal(typeof dispose, 'function')
  // 没有远程行：初始全文档扫描被跳过（C1 启动尖峰），不占用首帧。
  assert.equal(h.frames.length, 0, '零工作区时不应排队初始扫描')
  assert.equal(h.document.body.calls.querySelectorAll, 0)

  const anchor = anchorFor('ws-live')
  const slot = fakeNode({ text: anchor, classes: 'GZLnfW_hoverPath' })
  h.api.hoverHandleMutations([characterDataOn(slot)])
  assert.equal(slot.textContent, '…', '未解析的锚点先显示占位符，绝不显示本地路径')
  assert.equal(h.api.hoverPatchState.masked.size, 1)

  h.sandbox.rowMeta = {
    at: 2,
    workspaces: [{ id: 'ws-live', name: 'live', remotePath: '/srv/live', displayPath: '/srv/live', anchorPath: anchor }],
    hosts: [],
    settings: null
  }
  assert.equal(h.subscribers.length, 1, '87 必须订阅 82 的 rowMeta 刷新')
  h.subscribers[0]()
  assert.equal(slot.textContent, '/srv/live', '刷新通知后重试必须拿到新地图')
  assert.equal(h.api.hoverPatchState.masked.size, 0)
  dispose()
})

test('S.3: 没有通知但 rowMeta 换了数组时，重试也会重建地图', () => {
  const h = hoverHarness({ workspaces: [] })
  h.api.installHoverPathPatch()
  const anchor = anchorFor('ws-late')
  const slot = fakeNode({ text: anchor, classes: 'Qq_hoverPath' })
  h.api.hoverHandleMutations([characterDataOn(slot)])
  assert.equal(slot.textContent, '…')

  h.sandbox.rowMeta = {
    at: 5,
    workspaces: [{ id: 'ws-late', name: 'late', remotePath: '/srv/late', displayPath: '/srv/late', anchorPath: anchor }],
    hosts: [],
    settings: null
  }
  h.api.hoverRetryPending()
  assert.equal(slot.textContent, '/srv/late')
})

test('C1: 有远程行时初始全文档扫描推迟到 rAF，不在安装当帧同步跑', () => {
  const h = hoverHarness({ workspaces: WORKSPACES })
  h.api.installHoverPathPatch()
  assert.equal(h.document.body.calls.querySelectorAll, 0, '安装时不应同步扫描 document.body')
  assert.equal(h.frames.length, 1, '初始扫描必须排到下一帧')
  h.frames[0]()
  assert.ok(h.document.body.calls.querySelectorAll >= 1, 'rAF 触发后才做全文档扫描')
})

test('C1: 卸载取消未跑的初始扫描、清掉地图缓存，迟到的帧不再扫 DOM', () => {
  const h = hoverHarness({ workspaces: WORKSPACES })
  const dispose = h.api.installHoverPathPatch()
  h.api.hoverCachedMaps()
  assert.ok(h.api.hoverMapsCache.maps, '先填上缓存，验证卸载真的会清')
  assert.equal(h.frames.length, 1)
  dispose()
  assert.deepEqual(h.canceledFrames, [1], '安装排队的帧必须在卸载时取消')
  assert.equal(h.api.hoverMapsCache.maps, null, '卸载要清地图缓存')
  // 即使浏览器仍把已取消的帧回调排进来，也不许再扫已卸载的页面。
  h.frames[0]()
  assert.equal(h.document.body.calls.querySelectorAll, 0)
})

// ── 86 harness：整份分片编译，假定时器 / observer / fetch 计数 ─────────────

function rowHarness({ workspaces = [], hosts = [] } = {}) {
  const intervals = []
  const timers = []
  const observers = []
  const loads = []
  const documentStub = {
    hidden: false,
    body: fakeNode(),
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return [] },
    querySelector() { return null }
  }
  const sandbox = {
    DICT: { zh: {}, en: {} },
    document: documentStub,
    rowMeta: { at: 1, workspaces, hosts, settings: null },
    loadRowMeta: (force) => {
      loads.push(force)
      return Promise.resolve(sandbox.rowMeta)
    },
    pollFailure: () => {},
    setInterval: (fn, ms) => {
      intervals.push({ fn, ms })
      return intervals.length
    },
    clearInterval: () => {},
    setTimeout: (fn) => { timers.push(fn); return timers.length },
    clearTimeout: () => {},
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }
      observe() {}
      disconnect() {}
      takeRecords() { return [] }
    },
    installHoverPathPatch: () => () => {}
  }
  const api = vm.runInNewContext(`${ROW_SOURCE}\n;({ installRemoteRowDecorator })`, sandbox)
  return {
    api,
    sandbox,
    intervals,
    timers,
    observers,
    loads,
    document: documentStub,
    tick() {
      const entry = intervals[0]
      assert.ok(entry, '86 必须安装它自己的 5 s 定时器')
      entry.fn()
    },
    flushTimers() {
      while (timers.length) timers.shift()()
    }
  }
}

test('decorator-no-device: 零远程设备/工作区时，12 个 tick 内 /overview 请求为 0', async () => {
  const h = rowHarness()
  const dispose = h.api.installRemoteRowDecorator()
  assert.equal(h.intervals.length, 1)
  assert.equal(h.intervals[0].ms, 5000)
  h.flushTimers()
  assert.deepEqual(h.loads, [true], '首次安装仍允许 force 一次')

  for (let tick = 0; tick < 12; tick += 1) {
    h.tick()
    h.flushTimers()
  }
  assert.equal(h.loads.length, 1, '60 秒内一个请求都不该发')
  await Promise.resolve()
  dispose()
})

test('STAB-01: 有工作区时每 tick 最多一次，且不再 force 拉 /overview', async () => {
  const h = rowHarness({
    workspaces: [{ id: 'ws-1', nativeWorkspaceId: 'nw-1', hostId: 'h1', name: 'proj', remotePath: '/srv/proj' }],
    hosts: [{ id: 'h1', kind: 'ssh' }]
  })
  const dispose = h.api.installRemoteRowDecorator()
  h.flushTimers()
  assert.deepEqual(h.loads, [true], '首次安装仍允许 force 一次')
  const before = h.loads.length
  for (let tick = 0; tick < 5; tick += 1) {
    h.tick()
    h.flushTimers()
  }
  assert.equal(h.loads.length, before + 5, '每次 tick 最多一次请求')
  assert.ok(h.loads.slice(before).every((force) => force === false), '定时 tick 必须走 82 的节流缓存')
  await Promise.resolve()
  dispose()
})

test('STAB-10: 零远程行时 body observer 不再扫描新增子树', () => {
  const h = rowHarness()
  h.api.installRemoteRowDecorator()
  const observer = h.observers[0]
  assert.ok(observer, '86 必须安装 body observer')
  const body = h.document.body
  const added = fakeNode({ text: 'streaming token' })
  const records = [{ type: 'childList', target: body, addedNodes: [added], removedNodes: [] }]

  observer.callback(records)
  assert.equal(body.calls.querySelectorAll + added.calls.querySelectorAll, 0, '没有远程行时不许跑选择器')

  // 对照：同一拍加入远程行后，同一条记录必须进入候选扫描，证明断言不是恒真。
  h.sandbox.rowMeta.workspaces = [{ id: 'ws-1', nativeWorkspaceId: 'nw-1', hostId: 'h1' }]
  observer.callback(records)
  assert.ok(body.calls.querySelectorAll + added.calls.querySelectorAll > 0)
})

// ── 源码契约 ────────────────────────────────────────────────────────────

test('87 源码契约：mutation 回调走预筛 + 缓存地图，不再直接重建', () => {
  const start = HOVER_SOURCE.indexOf('function hoverHandleMutations(records)')
  const end = HOVER_SOURCE.indexOf('function hoverDeactivatePatch', start)
  assert.ok(start >= 0 && end > start, 'hoverHandleMutations must exist')
  const body = HOVER_SOURCE.slice(start, end)
  assert.match(body, /hoverMutationCandidates\(records\)/u)
  assert.match(body, /hoverCachedMaps\(\)/u)
  assert.doesNotMatch(body, /hoverPatchMaps\(\)/u, '回调里不允许再出现直接重建')
  // 82 的刷新通知是唯一强失效源，必须先失效再重试。
  const installStart = HOVER_SOURCE.indexOf('function installHoverPathPatch')
  const install = HOVER_SOURCE.slice(installStart, HOVER_SOURCE.indexOf('// ---- row entries shared with 86 ----', installStart))
  assert.match(install, /subscribeRowMeta\(\(\) => \{[\s\S]*?hoverInvalidateMaps\(\)[\s\S]*?hoverRetryPending\(\)/u)
  assert.match(install, /hoverInitialScanFrame = requestAnimationFrame\(hoverInitialScan\)/u)
  assert.doesNotMatch(
    install,
    /hoverPatchSubtree\(document\.body, hoverPatchMaps\(\)\)/u,
    '初始扫描不允许每次安装都同步全文档跑一遍'
  )
  const deactivate = HOVER_SOURCE.slice(HOVER_SOURCE.indexOf('function hoverDeactivatePatch'))
  assert.match(deactivate, /cancelAnimationFrame\(hoverInitialScanFrame\)/u)
})

test('86 源码契约：定时 tick 零行早退 + 走非 force 缓存', () => {
  assert.match(ROW_SOURCE, /if \(rowMeta\.hosts\.length === 0 && rowMeta\.workspaces\.length === 0\) return/u)
  assert.match(ROW_SOURCE, /try \{ scheduleRowDecorate\(false\) \} catch \(error\) \{ pollFailure\(error, 'decorate'\) \}/u)
  assert.doesNotMatch(ROW_SOURCE, /try \{ scheduleRowDecorate\(true\) \} catch/u, '定时 tick 不允许再 force')
  assert.match(ROW_SOURCE, /if \(remoteNativeIds\.size === 0\) return/u)
})
