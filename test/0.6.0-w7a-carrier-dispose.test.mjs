// 0.6.0 Wave 7B（W7A Host 审计 §2 缺口 7）：拆分包 carrier 的 disposal 竞态窗口。
//
// 背景（人话版）：拆分包（host-core / terminal / files）的路由不是直接挂到
// DSH 的 webServer 上，而是先交给 `packages/host-core/route-carriers.js` 的
// carrier hub，由它转挂到两种载体：
//   * web 载体：浏览器入口，宿主 `webServer.register(route)`；
//   * connection 载体：桌面/进程内入口，宿主 `connection.fetch.register(route)`。
// hub 在每条路由外面包一层守卫 handler，守卫的第一行是：
//
//   if (closed || !route.active || !carrier.active || !binding.active) {
//     throw new Error('Carrier route is disposed')
//   }
//
// 这条分支是「防御性」的：正常 detach / dispose 会把路由从宿主载体上同步注销，
// 宿主之后不会再调用它。W7A 审计（§2 缺口 7）的疑问是：如果宿主载体在 teardown
// 之后还调用了这个 stale handler，会发生什么？`connectionRoute.fetch` 会 await
// handler，所以守卫抛出的错误会变成被拒绝的 Promise；而 Node 15+ 里没有处理器
// 的 rejection 会直接杀掉进程（AGENTS §11 的「游离 rejection」一票否决项）。
//
// 本文件钉住三件事：
//
//   1. 正常请求 / 正常 detach / 正常 dispose 流程**到不了**这条分支：宿主用
//      「注册表」派发请求，detach 与 dispose 都是同步注销，注册表里查不到就
//      404，不会调用 stale handler。测试用与真实宿主同形状的假载体证明这一点。
//   2. 只有「宿主留下 stale 引用并继续调用」才命中该分支：命中时它抛在
//      宿主守卫（Host/Origin 围栏）之前、处理器之前，不会写状态、也不会返回
//      403 这类可被跨站利用的响应。同时它必须是 rejection 而不是同步 throw
//      ——这是 async handler 的含义，也是「宿主必须自己 catch」的证据。
//   3. teardown 不会毒化已经在处理中的请求：守卫在进入时求值一次，进入后
//      detach/dispose 照常完成响应。
//
// 关于「宿主到底 catch 不 catch」：本仓库里看不到 DSH 宿主的实现，所以测试
// 不假装验证它。本轮实测（只读解包 `app.asar`，工件在 analysis/optimize/
// reports/_w7b-asar/）的结论写在报告 `analysis/optimize/reports/w7b-test-hardening.md`：
//   * web 载体：`@deepseek-ai/dsh-host-webserver` 的 HTTP listener 对
//     `handle(req, res)` 的 Promise 有最后兜底 `.catch(...)`（warn + 400 /
//     destroy），见其 src/index.ts 的 `// Last-resort guard` 段；
//   * `lib/webserver.js`（Next 包装）的 `observeHttp` 只是记录后 rethrow，
//     最终仍落到上面的 listener catch；
//   * connection 的 `/api` 精确 fetch 路由经 `http-bridge.ts` → `/api` 处理器
//     → 同一个 webServer listener，所以今天也有一层兜底。
// 因此当前宿主形态下这条分支是「防御性的 400/断连」，不是致命路径；但如果
// 将来某个宿主在 HTTP listener 之外直接调用 `.fetch()` 而不 await/catch，
// 这条 async throw 就会变成游离 rejection。建议（不改代码，仅报告）：
// 要么在 hub 守卫里改为安全收尾（如给 web 载体写 410/直接返回、给 connection
// 载体返回一个 410 Response），要么把「载体必须 catch handler rejection」
// 写进 carrier 契约并加 parity 用例。
//
// 自证方式（失败优先）：本文件全部用假载体驱动真实 `createCarrierMount`；
// 「正常流程不可达」的断言如果在未来的实现里改成把 throw 挪到守卫之后/同步
// 抛出，会分别以 404 断言、rejection 断言、以及源码静态 pin 变红。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { connectionRoute } from '../lib/connection-route.js'
import { createCarrierMount } from '../packages/host-core/route-carriers.js'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')
const ROUTE_PATH = '/ssh-remote/terminal/probe'
const API_PATH = `/api${ROUTE_PATH}`
const DISPOSED = 'Carrier route is disposed'
const HOST_HEADERS = { host: '127.0.0.1:50502', origin: 'http://127.0.0.1:50502' }
const HOSTILE_HEADERS = { host: 'rebind.example:50502', origin: 'https://rebind.example:50502' }

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

/** Host-shaped web carrier: a path→route table; the disposer removes the entry. */
function fakeWebCarrier() {
  const routes = new Map()
  const removed = []
  const object = {
    register(route) {
      assert.equal(routes.has(route.path), false, `duplicate web registration for ${route.path}`)
      assert.equal(route.kind, 'exact', 'the hub only registers exact web routes')
      routes.set(route.path, route)
      return () => {
        routes.delete(route.path)
        removed.push(route.path)
      }
    }
  }
  async function dispatch(path, request = {}) {
    const route = routes.get(path)
    // A compliant host never calls a route it has been told to drop: after the
    // disposer ran, the path is simply absent and the request is a 404.
    if (!route) return { routed: false, status: 404, body: 'not found', response: undefined }
    const res = fakeResponse()
    await route.handler({ method: 'GET', url: path, headers: HOST_HEADERS, ...request }, res)
    return { routed: true, status: res.statusCode, body: res.body, response: res }
  }
  return { object, routes, removed, dispatch }
}

/** Host-shaped desktop/connection carrier: same table, Fetch-shaped dispatch. */
function fakeConnectionCarrier() {
  const routes = new Map()
  const removed = []
  const service = {
    trustedHosts: [],
    fetch: {
      register(route) {
        assert.equal(typeof route.fetch, 'function', 'connection routes are Fetch-shaped')
        assert.match(route.path, /^\/api\/ssh-remote\//u, 'connection routes are mounted under /api')
        assert.equal(routes.has(route.path), false, `duplicate connection registration for ${route.path}`)
        routes.set(route.path, route)
        return () => {
          routes.delete(route.path)
          removed.push(route.path)
        }
      }
    }
  }
  async function dispatch(path, init = { method: 'GET' }) {
    const route = routes.get(path)
    if (!route) return { routed: false, response: new Response('not found', { status: 404 }) }
    const response = await route.fetch(new Request(`http://127.0.0.1:50502${path}`, init))
    return { routed: true, response }
  }
  return { service, routes, removed, dispatch }
}

/** An exact plugin route whose handler records each real invocation. */
function definition(path = ROUTE_PATH, calls = []) {
  return {
    kind: 'exact',
    path,
    methods: ['GET'],
    async handler(req, res) {
      calls.push(path)
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: true, path }))
    }
  }
}

function isDisposedRejection(error) {
  assert.ok(error instanceof Error, `expected an Error, got ${String(error)}`)
  assert.equal(error.message, DISPOSED)
  return true
}

/** Wait until `predicate()` is true (bounded, no timers left behind). */
async function waitUntil(predicate) {
  for (let turn = 0; turn < 200; turn += 1) {
    if (predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('waitUntil timed out')
}

// ---------------------------------------------------------------------------
// 1. 正常流程：挂载中反复请求，永远不命中 disposed 分支。
// ---------------------------------------------------------------------------

test('W7B carrier dispose: normal requests across both carriers never hit the disposed branch', async () => {
  const web = fakeWebCarrier()
  const desktop = fakeConnectionCarrier()
  const hub = createCarrierMount()
  hub.attachWebServer(web.object)
  hub.attachConnection(desktop.service)
  const calls = []
  const close = hub.mount(definition(ROUTE_PATH, calls))
  try {
    for (let index = 0; index < 3; index += 1) {
      const result = await web.dispatch(ROUTE_PATH)
      assert.equal(result.routed, true)
      assert.equal(result.status, 200)
      assert.deepEqual(JSON.parse(result.body), { ok: true, path: ROUTE_PATH })
    }
    for (let index = 0; index < 2; index += 1) {
      const result = await desktop.dispatch(API_PATH)
      assert.equal(result.routed, true)
      assert.equal(result.response.status, 200)
      assert.deepEqual(await result.response.json(), { ok: true, path: ROUTE_PATH })
    }
    assert.equal(calls.length, 5, 'every mounted request must reach the handler exactly once')
    assert.equal(web.routes.has(ROUTE_PATH), true)
    assert.equal(desktop.routes.has(API_PATH), true)
  } finally {
    close()
    hub.dispose()
  }
})

test('W7B carrier dispose: the guard is the first statement before any host fence (source pin)', () => {
  const source = readFileSync(join(repo, 'packages/host-core/route-carriers.js'), 'utf8')
  assert.equal(
    (source.match(/Carrier route is disposed/gu) ?? []).length,
    1,
    'exactly one disposed branch may exist in the carrier hub'
  )
  // The branch must be the first executable line of the wrapper: normal requests
  // are already past it, so a request can only fail here after teardown.
  assert.match(
    source,
    /async handler\(req, res\) \{\n\s*if \(closed \|\| !route\.active \|\| !carrier\.active \|\| !binding\.active\) throw new Error\('Carrier route is disposed'\)/u,
    'the disposed branch must stay the first statement of the guarded handler'
  )
  const guardAt = source.indexOf('Carrier route is disposed')
  // The wrapper's call sites (not the helper definitions earlier in the file).
  const fenceAt = source.indexOf('evaluateHostOwnership(req, { trustedHosts })')
  const handlerAt = source.indexOf('return route.definition.handler(req, res)')
  assert.ok(guardAt > 0, 'the disposed branch must exist')
  assert.ok(fenceAt > guardAt, 'the disposed guard must run before the Host fence call')
  assert.ok(handlerAt > fenceAt, 'the Host fence must run before the real handler call')
})

// ---------------------------------------------------------------------------
// 2. 正常 detach：宿主注册表里同步消失；之后请求是 404，不会调用 stale handler。
// ---------------------------------------------------------------------------

test('W7B carrier dispose: normal detach unregisters from both carriers (post-detach dispatch is a 404)', async () => {
  const web = fakeWebCarrier()
  const desktop = fakeConnectionCarrier()
  const hub = createCarrierMount()
  const detachWeb = hub.attachWebServer(web.object)
  const detachDesktop = hub.attachConnection(desktop.service)
  const calls = []
  const close = hub.mount(definition(ROUTE_PATH, calls))
  try {
    assert.equal((await web.dispatch(ROUTE_PATH)).status, 200)
    detachWeb()
    assert.equal(web.routes.has(ROUTE_PATH), false, 'detach must unregister the route from the web carrier')
    assert.deepEqual(web.removed, [ROUTE_PATH])
    const afterWebDetach = await web.dispatch(ROUTE_PATH)
    assert.equal(afterWebDetach.routed, false, 'a compliant carrier does not call a disposed route')
    assert.equal(afterWebDetach.status, 404)
    assert.equal(calls.length, 1, 'the stale web route must not run after detach')

    detachDesktop()
    assert.equal(desktop.routes.has(API_PATH), false, 'detach must unregister the route from the connection carrier')
    assert.deepEqual(desktop.removed, [API_PATH])
    const afterDesktopDetach = await desktop.dispatch(API_PATH)
    assert.equal(afterDesktopDetach.routed, false)
    assert.equal(afterDesktopDetach.response.status, 404)
    assert.equal(calls.length, 1, 'the stale connection route must not run after detach')

    // Reattaching a replacement carrier replays the still-active route.
    const replacementWeb = fakeWebCarrier()
    hub.attachWebServer(replacementWeb.object)
    assert.equal(replacementWeb.routes.has(ROUTE_PATH), true)
    assert.equal((await replacementWeb.dispatch(ROUTE_PATH)).status, 200)
    assert.equal(calls.length, 2)
  } finally {
    close()
    hub.dispose()
  }
})

// ---------------------------------------------------------------------------
// 3. 正常 dispose：与 detach 一样同步注销；之后 mount/attach 明确报错。
// ---------------------------------------------------------------------------

test('W7B carrier dispose: hub.dispose() unregisters everything and later mutations fail explicitly', async () => {
  const web = fakeWebCarrier()
  const desktop = fakeConnectionCarrier()
  const hub = createCarrierMount()
  const detachWeb = hub.attachWebServer(web.object)
  const detachDesktop = hub.attachConnection(desktop.service)
  const calls = []
  const close = hub.mount(definition(ROUTE_PATH, calls))
  hub.dispose()
  assert.equal(web.routes.size, 0, 'dispose must unregister web routes')
  assert.equal(desktop.routes.size, 0, 'dispose must unregister connection routes')
  assert.equal((await web.dispatch(ROUTE_PATH)).status, 404)
  assert.equal((await desktop.dispatch(API_PATH)).response.status, 404)
  assert.equal(calls.length, 0)
  assert.throws(() => hub.mount(definition(ROUTE_PATH, calls)), /Carrier hub is disposed/)
  assert.throws(() => hub.attachWebServer(fakeWebCarrier().object), /Carrier hub is disposed/)
  // Old disposers stay safe after dispose (no double-unregister side effects).
  close()
  detachWeb()
  detachDesktop()
  hub.dispose()
})

// ---------------------------------------------------------------------------
// 4. 唯一能命中 disposed 分支的方式：宿主保留 stale 引用继续调用。
//    三种生命周期各测一次（route close / carrier detach / hub dispose），
//    并确认它抛在围栏与处理器之前。
// ---------------------------------------------------------------------------

test('W7B carrier dispose: only a stale handler reference reaches the disposed branch', async () => {
  // 4a. route disposer while carriers stay attached (route.active && binding.active flip).
  {
    const web = fakeWebCarrier()
    const desktop = fakeConnectionCarrier()
    const hub = createCarrierMount()
    hub.attachWebServer(web.object)
    hub.attachConnection(desktop.service)
    const calls = []
    const close = hub.mount(definition(ROUTE_PATH, calls))
    const staleWeb = web.routes.get(ROUTE_PATH)
    const staleDesktop = desktop.routes.get(API_PATH)
    assert.ok(staleWeb && staleDesktop, 'both carriers must expose the mounted route')
    close()
    assert.equal(web.routes.has(ROUTE_PATH), false)
    assert.equal(desktop.routes.has(API_PATH), false)
    assert.equal((await web.dispatch(ROUTE_PATH)).status, 404)

    const res = fakeResponse()
    await assert.rejects(staleWeb.handler({ method: 'GET', url: ROUTE_PATH, headers: HOSTILE_HEADERS }, res), isDisposedRejection)
    assert.equal(res.statusCode, 0, 'the disposed branch must not write a response')
    assert.equal(res.body, undefined)
    assert.equal(calls.length, 0, 'the real handler must not run for a stale route')
    await assert.rejects(staleDesktop.fetch(new Request(`http://127.0.0.1:50502${API_PATH}`)), isDisposedRejection)
    hub.dispose()
  }

  // 4b. carrier detach (carrier.active flip) — route itself is still active.
  {
    const web = fakeWebCarrier()
    const desktop = fakeConnectionCarrier()
    const hub = createCarrierMount()
    const detachWeb = hub.attachWebServer(web.object)
    const detachDesktop = hub.attachConnection(desktop.service)
    const calls = []
    const close = hub.mount(definition(ROUTE_PATH, calls))
    const staleWeb = web.routes.get(ROUTE_PATH)
    const staleDesktop = desktop.routes.get(API_PATH)
    detachWeb()
    detachDesktop()
    await assert.rejects(staleWeb.handler({ method: 'GET', url: ROUTE_PATH, headers: HOSTILE_HEADERS }, fakeResponse()), isDisposedRejection)
    await assert.rejects(staleDesktop.fetch(new Request(`http://127.0.0.1:50502${API_PATH}`)), isDisposedRejection)
    assert.equal(calls.length, 0)
    close()
    hub.dispose()
  }

  // 4c. hub.dispose() (closed flip) — carriers stay attached but the hub itself is gone.
  {
    const web = fakeWebCarrier()
    const desktop = fakeConnectionCarrier()
    const hub = createCarrierMount()
    hub.attachWebServer(web.object)
    hub.attachConnection(desktop.service)
    const calls = []
    const close = hub.mount(definition(ROUTE_PATH, calls))
    const staleWeb = web.routes.get(ROUTE_PATH)
    const staleDesktop = desktop.routes.get(API_PATH)
    hub.dispose()
    await assert.rejects(staleWeb.handler({ method: 'GET', url: ROUTE_PATH, headers: HOST_HEADERS }, fakeResponse()), isDisposedRejection)
    await assert.rejects(staleDesktop.fetch(new Request(`http://127.0.0.1:50502${API_PATH}`)), isDisposedRejection)
    assert.equal(calls.length, 0)
    close()
  }
})

// ---------------------------------------------------------------------------
// 5. teardown 不毒化已经在处理中的请求：守卫只在进入时求值。
// ---------------------------------------------------------------------------

test('W7B carrier dispose: a request already inside the handler survives detach and route close', async () => {
  const web = fakeWebCarrier()
  const hub = createCarrierMount()
  const detachWeb = hub.attachWebServer(web.object)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let entered = false
  const close = hub.mount({
    kind: 'exact',
    path: ROUTE_PATH,
    methods: ['GET'],
    async handler(req, res) {
      entered = true
      await gate
      res.statusCode = 200
      res.end('{"ok":true}')
    }
  })
  const pending = web.dispatch(ROUTE_PATH)
  await waitUntil(() => entered)
  // Tear down everything while the request is parked inside the handler.
  detachWeb()
  close()
  hub.dispose()
  release()
  const result = await pending
  // The dispatch was resolved before teardown removed the route, so it completes
  // normally: the disposed guard is entry-time only and must not poison it.
  assert.equal(result.routed, true)
  assert.equal(result.status, 200)
  assert.equal(result.body, '{"ok":true}')
})

// ---------------------------------------------------------------------------
// 6. connection 适配器如实传播 handler rejection（宿主必须 catch 的依据）。
// ---------------------------------------------------------------------------

test('W7B carrier dispose: the connection adapter propagates handler rejection (host must catch)', async () => {
  const adapter = connectionRoute({
    path: '/ssh-remote/terminal/boom',
    methods: ['GET'],
    async handler() {
      throw new Error('boom')
    }
  })
  // If the adapter swallowed the rejection into a 500 Response, the host could
  // not tell a control-flow failure from a route result. It awaits the handler,
  // so the rejection travels to whoever called fetch() -- today the DSH host's
  // /api bridge, whose webServer listener has the last-resort catch.
  await assert.rejects(adapter.fetch(new Request('http://127.0.0.1:50502/api/ssh-remote/terminal/boom')), /boom/u)
})
