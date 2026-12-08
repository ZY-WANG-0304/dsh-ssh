// 0.6.0 Wave 5B（W5A 只读审计 F1/F6/F8 的回归门禁）：
// 拆分包 Web 模式的宿主 `connection` 接线、detach 清理与日志通道。
//
// 人话版背景（给不熟悉拆包结构的读者）：
// * 「split 模式」= 把插件拆成 host-core / terminal / files 几个可独立安装的包。
//   Web profile 里宿主只保证有 `webServer`（浏览器路由入口）；`connection` 是桌面
//   模式必需、Web 模式默认可没有的服务。但用户在域名/反向代理部署时会用
//   `dsh web --trusted-host` 把可信域名声明在 `connection.trustedHosts` 上 ——
//   插件路由必须像宿主 `/api` 一样采信它，否则面板本身能打开、files/terminal/jobs
//   路由却全部 403。F1 就是「拆分包在 Web 模式从不接 connection」。
// * 「detach」= 宿主服务下线/重组时从 context 里消失。插件必须把手里的旧引用
//   一起清掉，否则旧 `trustedHosts` 会继续被每个请求读取（F6：旧授权残留）。
// * 「日志通道」= split 模式此前没把 `log` 传给 shared runtime 与 carrier hub，
//   被围栏拦下的请求、`state.json` 损坏都完全静默（F8）。本文件断言这两类
//   warn 都能在控制台看到（与 legacy `createPluginLog` 同形：统一前缀 + 脱敏）。
//
// 断言都用真实 `apply(ctx)` 驱动：假 ctx 只模拟 cordis 生命周期
// （`get`/`effect`/`inject`/`reflect.provide`）与两种载体（web / connection），
// 不复制产品逻辑。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { apply } from '../packages/host-core/index.js'
import { createSandbox, installEnv } from '../scripts/sandbox-env.mjs'

// ── 假对象 ───────────────────────────────────────────────────────────────

function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(text) {
      this.body = String(text ?? '')
    }
  }
}

/** 浏览器入口的假 webServer：只记录 `register` 收到的路由。 */
function fakeWebServer() {
  const mounted = []
  const removed = []
  return {
    mounted,
    removed,
    object: {
      register(route) {
        mounted.push(route)
        return () => removed.push(route)
      }
    }
  }
}

/**
 * 假桌面 `connection` 服务。`trustedHosts` 是宿主
 * `dsh web --trusted-host` 的声明位置；`fetch.register` 是桌面载体的路由入口。
 */
function fakeConnection(trustedHosts = []) {
  const mounted = []
  const removed = []
  const service = {
    trustedHosts,
    fetch: {
      register(route) {
        mounted.push(route)
        return () => removed.push(route)
      }
    }
  }
  return { service, mounted, removed }
}

/**
 * 按 cordis 契约模拟的 Host context：
 *   - `get('webServer')` 返回唯一必需载体；
 *   - `effect(factory)` 立即执行 factory 并按注册顺序保存 cleanup（真实 cordis
 *     在 dispose 时逆序调用，测试用 `unload()` 复刻）；
 *   - `inject(keys, callback)` 只登记回调，不自动触发 —— 用例通过
 *     `mountConnection()` 模拟宿主服务「晚到」，并把回调返回值（carrier
 *     disposer）交回来模拟「detach」；
 *   - `reflect.provide` 捕获发布出来的 core 服务。
 */
function fakeContext({ injectFailure = null, injectMissing = false } = {}) {
  const web = fakeWebServer()
  const effects = []
  const injections = []
  let provided
  const ctx = {
    get: (key) => key === 'webServer' ? web.object : undefined,
    effect(factory) {
      effects.push(factory())
    },
    reflect: {
      provide(key, value) {
        assert.equal(key, '@looooong/dsh-ssh-core')
        provided = value
      }
    }
  }
  if (!injectMissing) {
    ctx.inject = (keys, callback) => {
      if (injectFailure) throw injectFailure
      injections.push({ keys, callback })
    }
  }
  return {
    ctx,
    web,
    injections,
    get service() {
      return provided
    },
    /** 模拟宿主晚到（或替换）`connection` 服务；返回它给出的 carrier disposer。 */
    mountConnection(service) {
      const entry = injections.find((item) => item.keys.includes('connection'))
      assert.ok(entry, 'Web 模式入口必须可选注入 connection 服务（F1）')
      return entry.callback({
        get(key) {
          assert.equal(key, 'connection')
          return service
        }
      })
    },
    async unload() {
      for (const cleanup of [...effects].reverse()) await cleanup()
    }
  }
}

// ── 环境隔离 ─────────────────────────────────────────────────────────────

/**
 * 与 `test/core-host-entry.test.mjs` 相同的沙箱隔离：apply 会真的建 shared
 * runtime / store，必须让 `DSH_HOME`、`HOME`、`USERPROFILE` 都指向临时沙箱，
 * 不能碰开发机上的真 `~/.dsh`。
 */
async function isolated(callback) {
  const sandbox = createSandbox()
  const restore = installEnv(sandbox)
  const legacy = process.env.ZCODE_HOME
  process.env.ZCODE_HOME = sandbox.home
  try {
    sandbox.assertIsolated()
    await callback(sandbox)
  } finally {
    if (legacy === undefined) delete process.env.ZCODE_HOME
    else process.env.ZCODE_HOME = legacy
    restore()
    sandbox.dispose()
  }
}

/** 用假 req 调用载体上的挂载项，返回 status 与原始响应体。 */
async function callRoute(definition, { method = 'GET', url = '/', headers = {} } = {}) {
  const res = fakeResponse()
  await definition.handler({ method, url, headers }, res)
  return { status: res.statusCode, headers: res.headers, body: res.body }
}

// 域名部署请求：Host 与 Origin 都是部署声明的 `proxy.internal:50502`。
const PROXY_HEADERS = { host: 'proxy.internal:50502', origin: 'https://proxy.internal:50502' }

// ── F1 / F6：Web 模式可选 connection 接线 ────────────────────────────────

test('F1 拆分包 Web 入口：connection 晚到时 trustedHosts 生效，detach 后撤销并可替换重挂', async () => isolated(async () => {
  const h = fakeContext()
  await apply(h.ctx)

  // Web profile 没有 connection 也必须照常启动并发布 core 服务。
  assert.ok(h.service, '缺少 connection 不能阻塞 core 启动（契约 §15.1：Web 模式不要求它）')
  assert.equal(h.service.contract.name, '@looooong/dsh-ssh-core')
  assert.equal(h.web.mounted.length, 1, '只挂 core 自己的 /ssh-remote/jobs')

  // 像 terminal/files 包一样经 core 服务注册一条路由。
  const calls = []
  const unmountFeature = h.service.routes.register('@looooong/dsh-ssh-terminal', [{
    kind: 'exact',
    path: '/ssh-remote/terminal/probe',
    methods: ['POST'],
    handler(req, res) {
      calls.push(`${req.method} ${req.url}`)
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end('{"ok":true}')
    }
  }])
  const probe = () => h.web.mounted.find((item) => item.path === '/ssh-remote/terminal/probe')
  assert.ok(probe(), 'feature 路由必须挂到 web 载体')
  const call = () => callRoute(probe(), {
    method: 'POST',
    url: '/ssh-remote/terminal/probe',
    headers: PROXY_HEADERS
  })

  // 还没有 connection：proxy.internal 不是 loopback / IP 字面量 → Host 围栏 403。
  // （修复前这就是 split Web profile 域名部署的真实症状。）
  const before = await call()
  assert.equal(before.status, 403)
  assert.equal(JSON.parse(before.body).code, 'origin-rejected')
  assert.deepEqual(calls, [])

  // 宿主晚到 connection 服务，带着 dsh web --trusted-host 的声明。
  const late = fakeConnection(['proxy.internal:50502'])
  const detach = h.mountConnection(late.service)
  assert.equal(typeof detach, 'function', '注入回调必须返回 carrier disposer 供 detach 使用')
  assert.deepEqual(
    late.mounted.map((route) => route.path),
    ['/api/ssh-remote/jobs', '/api/ssh-remote/terminal/probe'],
    '晚到的 connection 必须回放已注册的全部路由'
  )
  assert.equal((await call()).status, 200, '宿主的 trustedHosts 必须对 split 路由生效')
  assert.deepEqual(calls, ['POST /ssh-remote/terminal/probe'])

  // detach：路由从 connection 载体回收；且旧 trustedHosts 不能继续放行（F6）。
  detach()
  assert.deepEqual(
    late.removed.map((route) => route.path),
    ['/api/ssh-remote/terminal/probe', '/api/ssh-remote/jobs']
  )
  const afterDetach = await call()
  assert.equal(afterDetach.status, 403, 'detach 后必须清掉旧 trustedHosts（F6）')
  assert.equal(JSON.parse(afterDetach.body).code, 'origin-rejected')
  assert.deepEqual(calls, ['POST /ssh-remote/terminal/probe'])

  // 替换服务重新挂载：新声明独立生效，不依赖已清空的旧引用。
  const replacement = fakeConnection(['proxy.internal:50502'])
  const detachReplacement = h.mountConnection(replacement.service)
  assert.equal((await call()).status, 200)
  assert.deepEqual(calls, ['POST /ssh-remote/terminal/probe', 'POST /ssh-remote/terminal/probe'])
  detachReplacement()
  assert.equal((await call()).status, 403)

  unmountFeature()
  await h.unload()
}))

test('F1 拆分包 Web 入口：connection 注入不可用时照常启动并留下诊断日志', async () => isolated(async () => {
  const logs = []
  const originalWarn = console.warn
  console.warn = (line) => logs.push(String(line))
  try {
    const h = fakeContext({ injectFailure: new Error('connection service is unavailable at load') })
    await apply(h.ctx)

    assert.ok(h.service, '可选注入失败不能阻塞 core 启动')
    assert.equal(h.web.mounted.length, 1)
    assert.ok(
      logs.some((line) => line.includes('connection carrier unavailable')),
      `缺少 connection 时必须留下排障日志：${logs.join(' | ')}`
    )
    assert.ok(
      logs.some((line) => line.startsWith('[ssh-remote] ')),
      '日志必须带与 legacy 一致的 [ssh-remote] 前缀'
    )
    // W7A H-3：host-core index.js 的 connection 诊断文案自己就带 `[ssh-remote] `，
    // logger 再补一次就会变成双前缀（`[ssh-remote] [ssh-remote] …`）。真实调用点计数。
    const carrierLine = logs.find((line) => line.includes('connection carrier unavailable'))
    assert.ok(carrierLine, `缺少 connection 时必须留下排障日志：${logs.join(' | ')}`)
    assert.equal(
      (carrierLine.match(/\[ssh-remote\]/gu) || []).length,
      1,
      `H-3：自带前缀的调用不能出现双前缀：${carrierLine}`
    )

    // web 载体本身没有失效：回环请求照常进入处理器（jobs 不存在 → 404 而非 403）。
    const res = await callRoute(h.web.mounted[0], {
      method: 'GET',
      url: '/ssh-remote/jobs',
      headers: { host: '127.0.0.1:50502' }
    })
    assert.equal(res.status, 404, '处理器必须执行（/jobs 无 id → job not found）')
    await h.unload()
  } finally {
    console.warn = originalWarn
  }
}))

// ── F8：split 日志通道 ───────────────────────────────────────────────────

test('F8 拆分包日志通道：store 损坏与被 Host 围栏拦截的请求都留下 warn', async () => isolated(async (sandbox) => {
  const logs = []
  const original = { warn: console.warn, log: console.log, error: console.error }
  const capture = (line) => logs.push(String(line))
  console.warn = capture
  console.log = capture
  console.error = capture
  try {
    // 先放一个损坏的 state.json：split 模式此前没传 log，store 会静默重建。
    const storeDir = join(sandbox.dshHome, 'ssh-remote')
    await mkdir(storeDir, { recursive: true })
    await writeFile(join(storeDir, 'state.json'), '{ this is not json', 'utf8')

    const h = fakeContext()
    await apply(h.ctx)
    // 等 shared runtime 的 store.load 落定（损坏时它备份 + 告警 + 重建）。
    await h.service.state.listHosts()
    assert.ok(
      logs.some((line) => line.includes('state.json 无法解析')),
      `store 损坏必须告警（F8）：${logs.join(' | ')}`
    )

    // 被 Host 围栏拦下的请求：处理器不执行，但必须留下 blocked 日志。
    const calls = []
    h.service.routes.register('@looooong/dsh-ssh-terminal', [{
      kind: 'exact',
      path: '/ssh-remote/terminal/blocked',
      methods: ['POST'],
      handler(req, res) {
        calls.push(`${req.method} ${req.url}`)
        res.end('{"ok":true}')
      }
    }])
    const blocked = h.web.mounted.find((item) => item.path === '/ssh-remote/terminal/blocked')
    const res = await callRoute(blocked, {
      method: 'POST',
      url: '/ssh-remote/terminal/blocked',
      headers: { host: 'rebind.example:50502' }
    })
    assert.equal(res.status, 403)
    assert.deepEqual(calls, [], '被拒绝的请求不能进入处理器')
    assert.ok(
      logs.some((line) => line.includes('blocked a host-not-local request to /ssh-remote/terminal/blocked')),
      `被拦截请求必须告警（F8）：${logs.join(' | ')}`
    )
    // W7A H-3：route-carriers.js:320 的 blocked 文案也自带 `[ssh-remote] `。
    const blockedLine = logs.find((line) => line.includes('blocked a host-not-local request to /ssh-remote/terminal/blocked'))
    assert.ok(blockedLine, `被拦截请求的告警行必须可捕获：${logs.join(' | ')}`)
    assert.equal(
      (blockedLine.match(/\[ssh-remote\]/gu) || []).length,
      1,
      `H-3：blocked 行不能出现双前缀：${blockedLine}`
    )

    await h.unload()
  } finally {
    console.warn = original.warn
    console.log = original.log
    console.error = original.error
  }
}))
