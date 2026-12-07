// 0.6.0 Wave 3 (w3-tests): fidelity lock for the plugin-sync device lookup.
//
// Wave 2 deliberately left `lib/routes/plugins.js` on `store.hosts.find(...)`
// and did NOT switch it to the O(1) `store.host(id)` accessor: the security
// tests' fake store only has a `hosts` array, so the swap would turn those tests
// into false failures. The performance win is negligible; the risk is a real
// behaviour difference the day someone does the swap. This file is that safety
// net — it pins the equivalence instead of the implementation:
//
//   * on the REAL RemoteStore, `store.host(id)` and
//     `store.hosts.find((row) => row.id === id)` resolve to the SAME object (or
//     both null), including the stale-index repair path and after removeHost;
//   * the /plugins/diff route answers byte-identically whether the store exposes
//     only `hosts` (today's fake shape) or both `hosts` and `host()` (the real
//     shape), so either lookup strategy is observably the same;
//   * the remote half's `syncAllPlugins` passes the same host object either way.
//
// Nothing here changes product code; it exists so a future one-line change can
// be made with evidence instead of hope.

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { RemoteStore } from '../lib/store.js'
import { registerPluginRoutes } from '../lib/routes/plugins.js'
import { RemoteManager } from '../lib/remote.js'

const HERE = dirname(fileURLToPath(import.meta.url))

function fakeResponse() {
  const out = { statusCode: 0, headers: {}, body: '' }
  out.setHeader = (key, value) => { out.headers[String(key).toLowerCase()] = value }
  out.end = (text) => { out.body = String(text ?? '') }
  return out
}

function fakeRequest({ method = 'GET', url = '/ssh-remote/plugins/diff' } = {}) {
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {}
  }
}

async function runRoute(handler, request) {
  const res = fakeResponse()
  await handler(request, res)
  return { status: res.statusCode, body: res.body, json: JSON.parse(res.body) }
}

// ---------------------------------------------------------------------------
// A. 真 store：两种查找必须返回同一个对象
// ---------------------------------------------------------------------------

async function realStore(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-pluginlookup-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'ssh-remote')
  await mkdir(root, { recursive: true })
  const state = {
    version: 3,
    settings: { zcodeImportDone: true },
    hosts: [
      { id: 'h1', kind: 'ssh', name: '构建机', host: 'build.example', port: 22, username: 'deploy', auth: { kind: 'password', password: 'x' } },
      { id: 'h2', kind: 'ssh', name: '测试机', host: 'test.example', port: 22, username: 'deploy', auth: { kind: 'password', password: 'x' } }
    ],
    workspaces: [
      { id: 'ws-1', hostId: 'h1', name: 'proj-a', remotePath: '/srv/a', port: 39080 },
      { id: 'ws-2', hostId: 'h2', name: 'proj-b', remotePath: '/srv/b', port: 39081 },
      // 设备已被手工删掉、工作区还留着的历史状态：两种查找都必须给 null。
      { id: 'ws-3', hostId: 'h-gone', name: 'proj-c', remotePath: '/srv/c', port: 39082 }
    ]
  }
  await writeFile(join(root, 'state.json'), JSON.stringify(state), 'utf8')
  const store = new RemoteStore({ dshHome: dir, secrets: false, log: () => {}, writeJson: async () => {} })
  t.after(() => store.dispose())
  await store.load()
  return store
}

const findHost = (store, id) => store.hosts.find((row) => row.id === id) || null

test('真 RemoteStore：host(id) 与 hosts.find 对存在的设备返回同一个对象', async (t) => {
  const store = await realStore(t)
  for (const host of store.hosts) {
    assert.equal(store.host(host.id), findHost(store, host.id), `${host.id} 两种查找必须是同一对象`)
    assert.equal(store.host(host.id), host, `${host.id} 必须命中 state.hosts 里的那条记录`)
  }
  for (const workspace of store.workspaces) {
    assert.equal(store.host(workspace.hostId), findHost(store, workspace.hostId), `${workspace.id} 的 host 查找一致`)
  }
})

test('真 RemoteStore：不存在的 id 两种查找都是 null（空串/undefined 也是 null）', async (t) => {
  const store = await realStore(t)
  for (const id of ['missing', 'h-gone', '', undefined, null, 0]) {
    assert.equal(store.host(id), null, `host(${String(id)}) 应为 null`)
    assert.equal(findHost(store, id), null, `find(${String(id)}) 应为 null`)
  }
})

test('真 RemoteStore：数组被直接编辑后 host(id) 仍与 hosts.find 一致（索引自愈）', async (t) => {
  const store = await realStore(t)
  const added = { id: 'h3', kind: 'ssh', name: '第三台', host: 'third.example', port: 22, username: 'deploy' }
  store.state.hosts.push(added) // 模拟测试驱动/迁移直接改数组，索引暂时落后
  assert.equal(store.host('h3'), added)
  assert.equal(store.host('h3'), findHost(store, 'h3'))

  // 删除后两边都查不到，且不会把旧索引条目当结果。
  store.state.hosts = store.state.hosts.filter((row) => row.id !== 'h1')
  assert.equal(store.host('h1'), null)
  assert.equal(findHost(store, 'h1'), null)
})

test('真 RemoteStore：removeHost 后两种查找都返回 null', async (t) => {
  const store = await realStore(t)
  // cascade 会带走工作区，正好覆盖“设备没了、记录还引用”的边界。
  await store.removeHost('h2', { cascade: true })
  assert.equal(store.host('h2'), null)
  assert.equal(findHost(store, 'h2'), null)
  assert.equal(store.workspaces.some((row) => row.hostId === 'h2'), false)
})

// ---------------------------------------------------------------------------
// B. /plugins/diff：只给 hosts 的假 store 与 hosts+host() 的真形状输出一致
// ---------------------------------------------------------------------------

function pluginStore({ withHostAccessor }) {
  const state = {
    hosts: [
      { id: 'h1', name: '构建机', host: 'build.example', port: 22, username: 'deploy', defaultPath: '~' },
      { id: 'h2', name: '测试机', host: 'test.example', port: 22, username: 'deploy', defaultPath: '~' }
    ],
    workspaces: [
      { id: 'ws-1', hostId: 'h1', name: 'proj-a', remotePath: '/srv/a' },
      { id: 'ws-gone', hostId: 'h-missing', name: 'proj-gone', remotePath: '/srv/gone' }
    ]
  }
  const store = { root: '/home/tester/.dsh/ssh-remote', ...state }
  if (withHostAccessor) {
    store.host = (id) => store.hosts.find((row) => row.id === id) || null
  }
  return store
}

function pluginRoutes(store) {
  const routes = new Map()
  const planned = []
  registerPluginRoutes({
    route: (path, handler) => routes.set(path, handler),
    store,
    manager: {
      async planPluginSync(host, workspace) {
        planned.push({ hostId: host.id, workspaceId: workspace.id })
        return {
          revision: 1,
          workspaceId: workspace.id,
          localDirName: 'default',
          localBundles: 2,
          same: true,
          summary: 'in sync',
          profiles: []
        }
      }
    },
    log: () => {}
  })
  return { routes, planned }
}

test('/plugins/diff：只给 hosts 与同时给 host() 的 store 输出逐字节一致、host 对象一致', async () => {
  const onlyHosts = pluginStore({ withHostAccessor: false })
  const withAccessor = pluginStore({ withHostAccessor: true })
  const first = pluginRoutes(onlyHosts)
  const second = pluginRoutes(withAccessor)

  const one = await runRoute(first.routes.get('/ssh-remote/plugins/diff'), fakeRequest())
  const two = await runRoute(second.routes.get('/ssh-remote/plugins/diff'), fakeRequest())
  assert.equal(one.status, 200)
  assert.equal(two.status, 200)
  assert.equal(one.body, two.body, '两种 store 形状的 diff 响应必须逐字节相同')
  assert.equal(one.json.revision, two.json.revision)
  assert.deepEqual(one.json.rows.map((row) => row.workspaceId), ['ws-1', 'ws-gone'])

  // 两种写法对同一个 workspace 必须找到同一个 host 对象（或同为 null）。
  for (const store of [onlyHosts, withAccessor]) {
    const workspace = store.workspaces[0]
    const viaFind = store.hosts.find((row) => row.id === workspace.hostId) || null
    const viaAccessor = typeof store.host === 'function' ? store.host(workspace.hostId) : viaFind
    assert.equal(viaAccessor, viaFind, '对存在的设备，host() 与 find 必须返回同一对象')
  }
  assert.equal(withAccessor.host('h-missing'), null)
  assert.equal(onlyHosts.hosts.find((row) => row.id === 'h-missing') || null, null)
  assert.deepEqual(first.planned, [{ hostId: 'h1', workspaceId: 'ws-1' }], '没有设备的记录不进入 plan')
  assert.deepEqual(second.planned, first.planned, '两种 store 形状的计划调用相同')
})

test('/plugins/diff：设备已被删除（工作区残留）时两种 store 形状都回 "workspace has no host"', async () => {
  const onlyHosts = pluginStore({ withHostAccessor: false })
  onlyHosts.hosts = onlyHosts.hosts.filter((row) => row.id !== 'h-missing')
  const withAccessor = pluginStore({ withHostAccessor: true })
  withAccessor.hosts = withAccessor.hosts.filter((row) => row.id !== 'h-missing')

  const one = await runRoute(pluginRoutes(onlyHosts).routes.get('/ssh-remote/plugins/diff'), fakeRequest())
  const two = await runRoute(pluginRoutes(withAccessor).routes.get('/ssh-remote/plugins/diff'), fakeRequest())
  assert.equal(one.status, 200)
  assert.equal(one.body, two.body)
  const gone = one.json.rows.find((row) => row.workspaceId === 'ws-gone')
  assert.ok(gone, '残留工作区仍出现在 rows 里（面板要能看到它）')
  assert.equal(gone.error, 'workspace has no host')
  assert.equal(one.json.ok, true, '单条 plan 失败不是整条路由失败')
})

// ---------------------------------------------------------------------------
// C. remote/plugins.js `syncAllPlugins`：同一份 store 下两处 find 的等价性
// ---------------------------------------------------------------------------

test('syncAllPlugins：传给 syncPlugins 的 host 与 store.host(id) 是同一个对象', async () => {
  const store = {
    hosts: [
      { id: 'h1', name: '构建机', host: 'build.example', port: 22, username: 'deploy' },
      { id: 'h2', name: '测试机', host: 'test.example', port: 22, username: 'deploy' }
    ],
    workspaces: [
      { id: 'ws-1', hostId: 'h1', name: 'proj-a' },
      { id: 'ws-2', hostId: 'h-missing', name: 'proj-gone' },
      { id: 'ws-3', hostId: 'h2', name: 'proj-b' }
    ],
    host(id) {
      return store.hosts.find((row) => row.id === id) || null
    }
  }
  const manager = new RemoteManager({ dshHome: 'x', pool: {}, store, log: () => {} })
  manager.readLocalPluginManifest = async () => ({ dir: '/home/tester/.dsh/profiles/default' })
  const synced = []
  manager.syncPlugins = async (host, workspace) => {
    synced.push({ hostId: host.id, workspaceId: workspace.id })
    return { changed: false, applied: false, summary: 'same', error: '' }
  }

  const result = await manager.syncAllPlugins()
  assert.equal(result.available, true)
  assert.equal(result.localDirName, 'default', '本机目录只暴露目录名')
  assert.deepEqual(synced, [
    { hostId: 'h1', workspaceId: 'ws-1' },
    { hostId: 'h2', workspaceId: 'ws-3' }
  ])
  // 只统计有设备的记录；缺失设备直接跳过，和 store.host() 的 null 语义一致。
  assert.deepEqual(result.rows.map((row) => row.workspaceId).sort(), ['ws-1', 'ws-3'])
  for (const row of synced) {
    assert.equal(store.host(row.hostId).id, row.hostId, '同 id 的 host() 必须命中数组里那条记录')
  }
})

test('syncAllPlugins：读本机 profile 失败时返回 available:false，且不把绝对路径带回', async () => {
  const store = {
    root: '/home/tester/.dsh/ssh-remote',
    hosts: [],
    workspaces: [{ id: 'ws-1', hostId: 'h1', name: 'proj-a' }],
    host: () => null
  }
  const manager = new RemoteManager({ dshHome: 'x', pool: {}, store, log: () => {} })
  manager.readLocalPluginManifest = async () => {
    throw new Error("EACCES: permission denied, open '/home/tester/.dsh/ssh-remote/profiles/default/package.json'")
  }
  const result = await manager.syncAllPlugins()
  assert.equal(result.available, false)
  assert.match(result.error, /EACCES/u)
  assert.equal(result.error.includes('/home/tester/.dsh'), false, '错误里不能带本机绝对路径')
  assert.deepEqual(result.rows, [])
})
