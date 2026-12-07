// 0.6.0 Wave 3 (w3-tests): the remote workspace create path had no unit tests
// (audit remote-create-untested). This file pins the failure-first half of
// `RemoteManager.create/createNow` plus the methods it composes:
//
//   * allocatePort      — preferred port, scan fallback, ports already used by
//                         this device, node fallback, exhaustion;
//   * installService    — root systemd, user systemd, both setsid fallbacks,
//                         no-systemd, crontab failure swallowed;
//   * cleanupFailedCreate — what each service kind rolls back, and the stop-script
//                         fallback when the install failed before a kind was known;
//   * createNow         — happy path (one row, one save, ports, display fields),
//                         preflight failure (no remote command), runtime failure
//                         (no row, no cleanup), install/start failure (rollback
//                         runs, original error wins) and serialization via
//                         withHostLock;
//   * POST /workspaces/create — duplicate-path rejection, validation, job handoff.
//
// Everything runs on a fake pool/store: no real network, no real ssh, no host.
// The fakes model command *outputs* the production code reads; they do not
// duplicate its command strings beyond a stable substring (`ps -p 1`, `id -u`,
// the `[:.]<port>` probe the port scan greps for).

import test from 'node:test'
import assert from 'node:assert/strict'

import { RemoteManager } from '../lib/remote.js'
import { registerWorkspaceRoutes } from '../lib/routes/workspaces.js'
import { WORKSPACE_JOB_LIMITS } from '../lib/routes/support.js'

// ---------------------------------------------------------------------------
// 通用夹具：host / store / pool / manager
// ---------------------------------------------------------------------------

function makeHost(overrides = {}) {
  return {
    id: 'h1',
    kind: 'ssh',
    name: '构建机',
    host: 'build.example',
    port: 22,
    username: 'deploy',
    routes: [],
    connState: '',
    ...overrides
  }
}

/** 假 store：只实现 create 链路用到的字段/方法；数组是同一份引用。 */
function makeStore({ hosts = [], workspaces = [], settings = {} } = {}) {
  const state = { version: 3, settings, hosts, workspaces }
  const store = {
    root: 'C:\\Users\\tester\\.dsh\\ssh-remote',
    state,
    get settings() {
      return state.settings
    },
    get hosts() {
      return state.hosts
    },
    get workspaces() {
      return state.workspaces
    },
    saves: 0,
    patches: [],
    async save() {
      store.saves += 1
    },
    host(id) {
      return state.hosts.find((row) => row.id === id) || null
    },
    workspace(id) {
      return state.workspaces.find((row) => row.id === id) || null
    },
    async patchWorkspace(id, patch) {
      store.patches.push({ id, patch })
      const row = store.workspace(id)
      if (row) Object.assign(row, patch)
      return row
    }
  }
  return store
}

/** 假 pool：记录每次调用；behavior 返回该次调用的结果对象。 */
function makePool(behavior = {}) {
  const calls = { exec: [], run: [], writeFile: [], upload: [] }
  const pool = {
    calls,
    async exec(_host, command, options = {}) {
      calls.exec.push({ command, options })
      if (!behavior.exec) return { stdout: '', stderr: '', code: 0 }
      return await behavior.exec({ command, options, calls })
    },
    async run(_host, command, options = {}) {
      calls.run.push({ command, options })
      if (!behavior.run) return { stdout: '', stderr: '', code: 0 }
      return await behavior.run({ command, options, calls })
    },
    async writeFile(_host, path, data, mode) {
      calls.writeFile.push({ path, data, mode })
      if (behavior.writeFile) return await behavior.writeFile({ path, data, mode, calls })
      return undefined
    },
    async upload(_host, local, remote) {
      calls.upload.push({ local, remote })
      if (behavior.upload) return await behavior.upload({ local, remote, calls })
      return undefined
    }
  }
  return pool
}

/** createNow 的通用桩：路径/home/preflight/运行时都短路；只保留被测的真实方法。 */
function makeCreateManager({ pool, store, host = makeHost(), runtime = {} } = {}) {
  const manager = new RemoteManager({ dshHome: 'C:\\Users\\tester\\.dsh', pool, store, log: () => {} })
  manager.hostHome = async () => '/home/deploy'
  manager.preflight = async () => ({ ok: true, checks: [] })
  manager.resolveRemotePath = async () => '/srv/proj'
  manager.ensureRuntime = async () => ({
    nodeBin: '/usr/bin/node',
    nodeDir: '/usr/bin',
    dshBin: '/home/deploy/.dsh-remote/runtime/dsh-0.6.0/node_modules/@deepseek-ai/dsh/lib/bin.js',
    dshVersion: '0.6.0',
    root: '/home/deploy/.dsh-remote',
    home: '/home/deploy',
    ...runtime
  })
  manager.installService = async () => ({ kind: 'setsid' })
  manager.startWorkspace = async () => ({ active: true, httpStatus: '200', state: 'running' })
  manager.status = async () => ({ state: 'running', active: true, httpStatus: '200', pid: '1234' })
  manager.host = host
  return manager
}

/** createNow 成功路径的假远端行为：目录已存在 + 端口都空闲。 */
function createPoolBehavior({ dirExists = true, port = () => 'free' } = {}) {
  return {
    exec: ({ command }) => {
      if (command.includes('test -d ')) return { stdout: dirExists ? 'yes\n' : 'no\n', code: 0 }
      const probe = /\[:\.\](?<port>\d+)\[/u.exec(command)
      if (probe) return { stdout: `${port(Number(probe.groups.port))}\n`, code: 0 }
      return { stdout: '', stderr: '', code: 0 }
    }
  }
}

/** 可用的 workspace 记录夹具（installService / cleanupFailedCreate 直接吃它）。 */
function makeWorkspace(overrides = {}) {
  const id = 'ws-test-1'
  const wsRoot = `/home/deploy/.dsh-remote/workspaces/${id}`
  return {
    id,
    name: 'demo',
    hostId: 'h1',
    targetKind: 'ssh',
    targetPort: 22,
    hostName: '构建机',
    host: 'build.example',
    username: 'deploy',
    port: 39080,
    remotePath: '/srv/proj',
    home: '/home/deploy',
    root: '/home/deploy/.dsh-remote',
    wsRoot,
    dshHome: `${wsRoot}/home`,
    logPath: `${wsRoot}/logs/web.log`,
    runDir: `${wsRoot}/run`,
    pidFile: `${wsRoot}/run/web.pid`,
    startPath: `${wsRoot}/run/start.sh`,
    stopPath: `${wsRoot}/run/stop.sh`,
    nodeBin: '/usr/bin/node',
    nodeDir: '/usr/bin',
    dshBin: '/home/deploy/.dsh-remote/runtime/dsh-0.6.0/node_modules/@deepseek-ai/dsh/lib/bin.js',
    dshVersion: '0.6.0',
    unit: `dsh-ssh-remote-${id}`,
    serviceKind: 'pending',
    desiredState: 'running',
    ...overrides
  }
}

// ---------------------------------------------------------------------------
// A. allocatePort
// ---------------------------------------------------------------------------

test('allocatePort 优先用用户指定的空闲端口，只探测一次', async () => {
  const pool = makePool(createPoolBehavior())
  const manager = new RemoteManager({ dshHome: 'x', pool, store: makeStore(), log: () => {} })
  const port = await manager.allocatePort(makeHost(), 48022)
  assert.equal(port, 48022)
  assert.equal(pool.calls.exec.length, 1, '首选端口空闲时不应继续扫描候选')
  assert.match(pool.calls.exec[0].command, /\[:\.\]48022\[/u)
})

test('allocatePort 首选端口被占时按 39080 起扫描并返回第一个空闲端口', async () => {
  const busy = new Set([48022, 39080])
  const pool = makePool(createPoolBehavior({ port: (value) => (busy.has(value) ? 'busy' : 'free') }))
  const manager = new RemoteManager({ dshHome: 'x', pool, store: makeStore(), log: () => {} })
  const port = await manager.allocatePort(makeHost(), 48022)
  assert.equal(port, 39081)
  assert.deepEqual(pool.calls.exec.map(({ command }) => /\[:\.\](?<port>\d+)\[/u.exec(command)?.groups.port), ['48022', '39080', '39081'])
})

test('allocatePort 跳过本设备库里已占用的端口，别的设备同端口不算冲突', async () => {
  const workspaces = [
    { id: 'ws-a', hostId: 'h1', port: 39080 },
    { id: 'ws-b', hostId: 'h1', port: 39081 },
    { id: 'ws-c', hostId: 'other', port: 39082 }
  ]
  const probes = []
  const pool = makePool(createPoolBehavior({ port: (value) => { probes.push(value); return 'free' } }))
  const manager = new RemoteManager({ dshHome: 'x', pool, store: makeStore({ workspaces }), log: () => {} })
  const port = await manager.allocatePort(makeHost(), 39080)
  assert.equal(port, 39082, '本设备用过的 39080/39081 必须跳过；39082 只属于别的设备')
  assert.deepEqual(probes, [39082], '被 store 占用的端口不做远端探测')
})

test('allocatePort 忽略非法首选端口（非数字/0/越界），从 39080 开始', async () => {
  for (const preferred of ['abc', 0, -1, 70000, Number.NaN]) {
    const probes = []
    const pool = makePool(createPoolBehavior({ port: (value) => { probes.push(value); return 'free' } }))
    const manager = new RemoteManager({ dshHome: 'x', pool, store: makeStore(), log: () => {} })
    const port = await manager.allocatePort(makeHost(), preferred)
    assert.equal(port, 39080, `preferred=${String(preferred)} 应被忽略`)
    assert.deepEqual(probes, [39080])
  }
})

test('allocatePort 全部候选都被远端占用时抛出可读错误（39080-39280 + 3080 共 203 个候选）', async () => {
  const pool = makePool(createPoolBehavior({ port: () => 'busy' }))
  const manager = new RemoteManager({ dshHome: 'x', pool, store: makeStore(), log: () => {} })
  await assert.rejects(
    () => manager.allocatePort(makeHost()),
    (error) => {
      assert.match(error.message, /远程没有可用的本地端口/u)
      assert.match(error.message, /39080-39280/u)
      return true
    }
  )
  // 首选未给 → 39080..39280（201 个）+ 3080（1 个）。
  assert.equal(pool.calls.exec.length, 202)
  assert.match(pool.calls.exec.at(-1).command, /\[:\.\]3080\[/u, '最后一个候选是 3080')
})

test('allocatePort 把节点探测命令限制在本地回环，不探测远端目标端口', async () => {
  const pool = makePool(createPoolBehavior())
  const manager = new RemoteManager({ dshHome: 'x', pool, store: makeStore(), log: () => {} })
  await manager.allocatePort(makeHost(), 39400)
  const command = pool.calls.exec[0].command
  assert.match(command, /s=net\.connect\(\{host:/u, 'node 兜底存在明确的 connect 调用')
  assert.match(command, /127\.0\.0\.1/u, 'node 兜底也只看回环地址')
  assert.match(command, /port:39400/u, '探测的就是这个候选端口')
  assert.match(command, /ss -ltn/u, '优先用 ss')
  assert.match(command, /netstat -ltn/u, '其次 netstat')
})

// ---------------------------------------------------------------------------
// B. installService
// ---------------------------------------------------------------------------

function installManager({ pool, onLog } = {}) {
  const logs = []
  const manager = new RemoteManager({ dshHome: 'x', pool, store: null, log: () => {} })
  manager.onLog = onLog || ((line) => logs.push(line))
  return { manager, logs }
}

/** 造一个按「远端是 systemd / 是不是 root」回答排查命令的 pool。 */
function servicePool({ systemd = true, uid = '0', failRun = () => false } = {}) {
  return makePool({
    exec: ({ command }) => {
      if (command.includes('ps -p 1')) return { stdout: systemd ? 'systemd\n' : 'init\n', code: 0 }
      if (command.trim() === 'id -u' || command.includes('id -u')) return { stdout: `${uid}\n`, code: 0 }
      return { stdout: '', code: 0 }
    },
    run: ({ command }) => {
      if (failRun(command)) throw new Error(`run failed: ${command.split('\n')[0]}`)
      return { stdout: '', code: 0 }
    }
  })
}

test('installService: systemd + root 写系统 unit 并 enable', async () => {
  const pool = servicePool()
  const { manager, logs } = installManager({ pool })
  const workspace = makeWorkspace()
  const result = await manager.installService(makeHost(), workspace, (line) => logs.push(line))

  assert.equal(result.kind, 'systemd')
  assert.equal(result.unitPath, `/etc/systemd/system/${workspace.unit}.service`)
  assert.equal(pool.calls.writeFile.length, 1)
  assert.equal(pool.calls.writeFile[0].path, result.unitPath)
  assert.equal(pool.calls.writeFile[0].mode, 0o644)
  assert.match(pool.calls.writeFile[0].data, /^\[Unit\]/u)
  assert.match(pool.calls.writeFile[0].data, /^User=deploy$/mu, '系统 unit 带 User=')
  assert.match(pool.calls.writeFile[0].data, /^ExecStart=/mu)
  assert.match(pool.calls.writeFile[0].data, /WantedBy=multi-user\.target/u)
  assert.ok(
    pool.calls.run.some(({ command }) => /systemctl daemon-reload && systemctl enable '.*'/u.test(command)),
    `应执行 enable 序列: ${JSON.stringify(pool.calls.run.map(({ command }) => command))}`
  )
  assert.deepEqual(logs, [], '成功时不打回退日志')
})

test('installService: systemd + 非 root 写 user unit、daemon-reload、enable-linger', async () => {
  const pool = servicePool({ uid: '1000' })
  const { manager } = installManager({ pool })
  const workspace = makeWorkspace()
  const result = await manager.installService(makeHost(), workspace, () => {})

  assert.equal(result.kind, 'systemd-user')
  assert.equal(result.unitPath, `/home/deploy/.config/systemd/user/${workspace.unit}.service`)
  assert.ok(
    pool.calls.run.some(({ command }) => command.includes('mkdir -p') && command.includes('/home/deploy/.config/systemd/user')),
    'user unit 目录要先建出来'
  )
  const unitWrite = pool.calls.writeFile.find(({ path }) => path === result.unitPath)
  assert.ok(unitWrite, '应写入 user unit')
  assert.equal(unitWrite.mode, 0o644)
  assert.doesNotMatch(unitWrite.data, /^User=/mu, 'user unit 不带 User=')
  assert.match(unitWrite.data, /WantedBy=default\.target/u)
  assert.ok(pool.calls.run.some(({ command }) => command.includes('systemctl --user daemon-reload')))
  assert.ok(pool.calls.exec.some(({ command }) => command.includes('loginctl enable-linger')), '非 root 要开 linger')
})

test('installService: systemd root 安装失败回退 setsid 并写 crontab', async () => {
  const pool = servicePool({ failRun: (command) => command.includes('systemctl daemon-reload') })
  const { manager, logs } = installManager({ pool })
  const result = await manager.installService(makeHost(), makeWorkspace(), (line) => logs.push(line))

  assert.equal(result.kind, 'setsid')
  assert.equal(result.unitPath, undefined)
  assert.ok(logs.some((line) => line.includes('systemd 安装失败，回退到 setsid')), `缺少回退日志: ${JSON.stringify(logs)}`)
  const cron = pool.calls.exec.find(({ command }) => command.includes('crontab'))
  assert.ok(cron, '回退后应写 @reboot crontab')
  assert.match(cron.command, /@reboot /u)
})

test('installService: user systemd 失败回退 setsid；没有 systemd 时直接 setsid', async () => {
  const failedUser = servicePool({ uid: '1000', failRun: (command) => command.includes('systemctl --user') })
  const userLogs = []
  const userManager = installManager({ pool: failedUser }).manager
  const userResult = await userManager.installService(makeHost(), makeWorkspace(), (line) => userLogs.push(line))
  assert.equal(userResult.kind, 'setsid')
  assert.ok(userLogs.some((line) => line.includes('user systemd 安装失败，回退到 setsid')))
  assert.ok(failedUser.calls.exec.some(({ command }) => command.includes('crontab')))

  const noSystemd = servicePool({ systemd: false })
  const noLogs = []
  const noManager = installManager({ pool: noSystemd }).manager
  const noResult = await noManager.installService(makeHost(), makeWorkspace(), (line) => noLogs.push(line))
  assert.equal(noResult.kind, 'setsid')
  assert.ok(noSystemd.calls.exec.some(({ command }) => command.includes('crontab')))
  assert.deepEqual(noLogs, [], '没有 systemd 不算「安装失败回退」，不刷回退日志')
})

test('addRebootCron: crontab 不可用/报错时安静降级，不阻断创建', async () => {
  const pool = makePool({ exec: () => { throw new Error('crontab: not found') } })
  const manager = new RemoteManager({ dshHome: 'x', pool, store: null, log: () => {} })
  await assert.doesNotReject(() => manager.addRebootCron(makeHost(), makeWorkspace()))
  assert.equal(pool.calls.exec.length, 1)
})

// ---------------------------------------------------------------------------
// C. cleanupFailedCreate
// ---------------------------------------------------------------------------

function cleanupManager(pool) {
  return new RemoteManager({ dshHome: 'x', pool, store: null, log: () => {} })
}

test('cleanupFailedCreate: systemd 停用并删除 unit、daemon-reload', async () => {
  const pool = makePool()
  const workspace = makeWorkspace({ serviceKind: 'systemd', unitPath: `/etc/systemd/system/dsh-ssh-remote-ws-test-1.service` })
  await cleanupManager(pool).cleanupFailedCreate(makeHost(), workspace)
  assert.equal(pool.calls.exec.length, 1)
  const command = pool.calls.exec[0].command
  assert.match(command, /systemctl stop 'dsh-ssh-remote-ws-test-1'/u)
  assert.match(command, /systemctl disable 'dsh-ssh-remote-ws-test-1'/u)
  assert.ok(command.includes(`rm -f '${workspace.unitPath}'`), '必须按记录的 unitPath 删 unit')
  assert.match(command, /systemctl daemon-reload/u)
})

test('cleanupFailedCreate: systemd 无 unitPath 时回退默认路径', async () => {
  const pool = makePool()
  const workspace = makeWorkspace({ serviceKind: 'systemd', unitPath: '' })
  await cleanupManager(pool).cleanupFailedCreate(makeHost(), workspace)
  assert.ok(pool.calls.exec[0].command.includes(`rm -f '/etc/systemd/system/${workspace.unit}.service'`))
})

test('cleanupFailedCreate: systemd-user 走 --user 分支', async () => {
  const pool = makePool()
  const workspace = makeWorkspace({ serviceKind: 'systemd-user', unitPath: '/home/deploy/.config/systemd/user/dsh-ssh-remote-ws-test-1.service' })
  await cleanupManager(pool).cleanupFailedCreate(makeHost(), workspace)
  const command = pool.calls.exec[0].command
  assert.match(command, /systemctl --user stop/u)
  assert.match(command, /systemctl --user disable/u)
  assert.ok(command.includes(`rm -f '${workspace.unitPath}'`))
})

test('cleanupFailedCreate: setsid 用 stop 脚本兜底，且清理失败不抛出', async () => {
  const pool = makePool()
  const workspace = makeWorkspace({ serviceKind: 'setsid' })
  await cleanupManager(pool).cleanupFailedCreate(makeHost(), workspace)
  assert.equal(pool.calls.exec.length, 1)
  assert.ok(pool.calls.exec[0].command.includes(`sh '${workspace.stopPath}'`))

  const failing = makePool({ exec: () => { throw new Error('channel closed') } })
  await assert.doesNotReject(() => cleanupManager(failing).cleanupFailedCreate(makeHost(), workspace))
})

test('cleanupFailedCreate: 还没确定 serviceKind（install 先失败）时用 stopPath 兜底', async () => {
  const pool = makePool()
  const workspace = makeWorkspace({ serviceKind: 'pending' })
  await cleanupManager(pool).cleanupFailedCreate(makeHost(), workspace)
  assert.equal(pool.calls.exec.length, 1)
  assert.ok(pool.calls.exec[0].command.includes(`sh '${workspace.stopPath}'`), '暂停服务也可能已被脚本拉起，要跑 stop.sh')
})

test('cleanupFailedCreate: 没有任何服务线索时是 no-op', async () => {
  const pool = makePool()
  const workspace = makeWorkspace({ serviceKind: 'pending', stopPath: '' })
  await cleanupManager(pool).cleanupFailedCreate(makeHost(), workspace)
  assert.equal(pool.calls.exec.length, 0)
})

// ---------------------------------------------------------------------------
// D. createNow — 成功路径
// ---------------------------------------------------------------------------

test('createNow 成功路径：一次入库、一次保存、端口/运行时/显示字段齐全', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior())
  const manager = makeCreateManager({ pool, store, host })
  const installed = []
  manager.installService = async (target, workspace) => {
    installed.push({ target: target.id, workspaceId: workspace.id })
    return { kind: 'setsid' }
  }
  const started = []
  manager.startWorkspace = async (target, workspace) => {
    started.push({ hostId: target.id, workspaceId: workspace.id })
    return { active: true, httpStatus: '200', state: 'running' }
  }

  const logs = []
  const workspace = await manager.createNow(host, {
    name: 'demo',
    remotePath: '/srv/proj',
    syncCredentials: false,
    createIfMissing: true
  }, (line) => logs.push(line))

  assert.equal(store.workspaces.length, 1, '成功后才入库，且只入一条')
  assert.equal(store.workspaces[0], workspace)
  assert.equal(store.saves, 1)
  assert.equal(store.patches.length, 0, '创建本身不额外 patch 记录')
  assert.equal(workspace.port, 39080, '无首选端口时取扫描到的第一个空闲端口')
  assert.equal(workspace.remotePath, '/srv/proj')
  assert.equal(workspace.home, '/home/deploy')
  assert.equal(workspace.root, '/home/deploy/.dsh-remote')
  assert.equal(workspace.wsRoot, `/home/deploy/.dsh-remote/workspaces/${workspace.id}`)
  assert.equal(workspace.name, 'demo')
  assert.equal(workspace.hostId, 'h1')
  assert.equal(workspace.targetKind, 'ssh')
  assert.equal(workspace.username, 'deploy')
  assert.equal(workspace.serviceKind, 'setsid')
  assert.equal(workspace.dshVersion, '0.6.0')
  assert.equal(workspace.syncedCredentials, false)
  assert.equal(workspace.lastStatus.state, 'running')
  assert.equal(installed.length, 1)
  assert.equal(started.length, 1)
  assert.ok(host.lastSuccessAt, '服务 running 时记录设备最近成功时间')
  assert.ok(host.lastOnlineAt)
  assert.ok(logs.some((line) => line.includes('正在读取 /srv/proj')))
  assert.ok(logs.some((line) => line.includes('远程端口: 39080')))
  assert.ok(logs.some((line) => line.includes('服务方式: setsid')))
  assert.ok(logs.some((line) => line.includes('远程工作区已就绪: demo (/srv/proj)')))

  // 远端落盘：两个脚本 + chmod；三个目录（logs/home/run）各自 mkdir。
  const scripts = pool.calls.writeFile.map(({ path }) => path)
  assert.deepEqual(scripts.sort(), [workspace.startPath, workspace.stopPath].sort())
  assert.ok(pool.calls.writeFile.every(({ mode }) => mode === 0o700), '启动/停止脚本必须是 0700')
  assert.ok(
    pool.calls.run.some(({ command }) => command.includes('chmod 700') && command.includes(workspace.startPath) && command.includes(workspace.stopPath)),
    'chmod 700 必须覆盖两个脚本'
  )
  assert.ok(pool.calls.run.filter(({ command }) => command.includes('mkdir -p')).length >= 3)
  assert.equal(pool.calls.upload.length, 0, 'syncCredentials:false 不上传凭据')
})

test('createNow 默认名称来自远端目录末段；目录不存在时先 mkdir', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior({ dirExists: false }))
  const manager = makeCreateManager({ pool, store, host })
  manager.resolveRemotePath = async () => '/srv/my-app'
  const workspace = await manager.createNow(host, { remotePath: '/srv/my-app', syncCredentials: false }, () => {})
  assert.equal(workspace.name, 'my-app', '没给名称时用目录名，而不是 ~')
  assert.ok(
    pool.calls.run.some(({ command }) => command.includes('mkdir -p') && command.includes('/srv/my-app')),
    'createIfMissing 默认 true，要先建远端目录'
  )
  assert.ok(pool.calls.exec.some(({ command }) => command.startsWith('test -d ')), '先探测目录是否存在')
})

test('createNow status 不是 running 时不更新设备最近成功时间', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior())
  const manager = makeCreateManager({ pool, store, host })
  manager.status = async () => ({ state: 'error', active: false, httpStatus: '' })
  const workspace = await manager.createNow(host, { remotePath: '/srv/proj', syncCredentials: false }, () => {})
  assert.equal(workspace.lastStatus.state, 'error')
  assert.equal(host.lastSuccessAt, undefined)
  assert.equal(store.workspaces.length, 1, '服务没起来也保留记录（面板可重试）')
})

// ---------------------------------------------------------------------------
// E. createNow — 失败与回滚
// ---------------------------------------------------------------------------

test('createNow 预检失败：带 code/checks/hint 抛出，且一条远端命令都不发', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior())
  const manager = makeCreateManager({ pool, store, host })
  manager.preflight = async () => ({
    ok: false,
    checks: [
      { state: 'error', title: '远端 Node 版本过低', hint: '允许安装便携 Node' },
      { state: 'error', title: '主目录磁盘空间不足' },
      { state: 'ok', title: '网络' }
    ]
  })
  await assert.rejects(
    () => manager.createNow(host, { remotePath: '/srv/proj' }, () => {}),
    (error) => {
      assert.equal(error.code, 'preflight-failed')
      assert.match(error.message, /远端 Node 版本过低/u)
      assert.match(error.message, /主目录磁盘空间不足/u)
      assert.match(error.hint, /允许安装便携 Node/u)
      assert.equal(error.checks.length, 3)
      return true
    }
  )
  assert.equal(pool.calls.exec.length, 0, '预检失败必须发生在任何远端命令之前')
  assert.equal(store.workspaces.length, 0)
  assert.equal(store.saves, 0)
})

test('createNow 运行时校验失败：code 透传、不入库、不做服务清理', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host], settings: { dshVersion: '' } })
  const pool = makePool(createPoolBehavior())
  const manager = makeCreateManager({ pool, store, host })
  let cleaned = 0
  manager.cleanupFailedCreate = async () => { cleaned += 1 }
  manager.ensureRuntime = async () => {
    throw Object.assign(new Error('dsh 版本格式无效'), { code: 'runtime-version-invalid' })
  }
  await assert.rejects(
    () => manager.createNow(host, { remotePath: '/srv/proj', syncCredentials: false }, () => {}),
    (error) => {
      assert.equal(error.code, 'runtime-version-invalid')
      return true
    }
  )
  assert.equal(cleaned, 0, '还没有写服务，不需要清理')
  assert.equal(store.workspaces.length, 0)
  assert.equal(store.saves, 0)
})

test('createNow 端口耗尽：抛错且不落库、不清理（还没有服务）', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior({ port: () => 'busy' }))
  const manager = makeCreateManager({ pool, store, host })
  let cleaned = 0
  manager.cleanupFailedCreate = async () => { cleaned += 1 }
  let startCalls = 0
  manager.startWorkspace = async () => { startCalls += 1 }

  await assert.rejects(
    () => manager.createNow(host, { remotePath: '/srv/proj', syncCredentials: false }, () => {}),
    /远程没有可用的本地端口/u
  )
  assert.equal(cleaned, 0, '端口阶段失败还没装服务，不应调清理')
  assert.equal(startCalls, 0)
  assert.equal(store.workspaces.length, 0, '端口不能随失败泄漏成一条 error 记录')
  assert.equal(store.saves, 0)
})

test('createNow installService 失败：cleanup 收到半成品并跑 stop 脚本，原错误优先', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior())
  const manager = makeCreateManager({ pool, store, host })
  const cleaned = []
  manager.cleanupFailedCreate = async (target, workspace) => {
    cleaned.push({ hostId: target.id, workspaceId: workspace.id, serviceKind: workspace.serviceKind, stopPath: workspace.stopPath })
  }
  manager.installService = async () => { throw new Error('install failed: unit rejected') }
  let startCalls = 0
  manager.startWorkspace = async () => { startCalls += 1 }

  await assert.rejects(
    () => manager.createNow(host, { remotePath: '/srv/proj', syncCredentials: false }, () => {}),
    /install failed: unit rejected/u
  )
  assert.equal(cleaned.length, 1, '安装失败必须回滚一次')
  assert.equal(cleaned[0].serviceKind, 'pending', '失败发生在 serviceKind 确定之前')
  assert.ok(cleaned[0].stopPath, '回滚仍能用 stopPath 兜底')
  assert.equal(startCalls, 0)
  assert.equal(store.workspaces.length, 0)
  assert.equal(store.saves, 0)
})

test('createNow startWorkspace 失败：真实 cleanup 停用/删除已装 unit，原错误抛出', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior())
  const manager = makeCreateManager({ pool, store, host })
  manager.installService = async () => ({
    kind: 'systemd',
    unitPath: '/etc/systemd/system/dsh-ssh-remote-ws-unknown.service'
  })
  manager.startWorkspace = async () => { throw new Error('start failed: health timeout') }

  await assert.rejects(
    () => manager.createNow(host, { remotePath: '/srv/proj', syncCredentials: false }, () => {}),
    /start failed: health timeout/u
  )
  assert.equal(store.workspaces.length, 0, '半途失败的工作区不能入库')
  assert.equal(store.saves, 0)
  const cleanup = pool.calls.exec.filter(({ command }) => command.includes('systemctl stop') && command.includes('systemctl disable'))
  assert.equal(cleanup.length, 1, 'install 成功后启动失败必须停用并删除 unit')
  assert.match(cleanup[0].command, /systemctl daemon-reload/u)
  assert.ok(cleanup[0].command.includes("rm -f '/etc/systemd/system/dsh-ssh-remote-ws-unknown.service'"), '按 install 返回的 unitPath 删除')
})

test('createNow 回滚本身抛错时不能掩盖原始失败', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const pool = makePool(createPoolBehavior())
  const manager = makeCreateManager({ pool, store, host })
  manager.installService = async () => { throw new Error('primary install error') }
  manager.cleanupFailedCreate = async () => { throw new Error('cleanup also blew up') }

  await assert.rejects(
    () => manager.createNow(host, { remotePath: '/srv/proj', syncCredentials: false }, () => {}),
    /primary install error/u
  )
  assert.equal(store.workspaces.length, 0)
})

// ---------------------------------------------------------------------------
// F. create() 串行化（withHostLock）
// ---------------------------------------------------------------------------

test('create() 同一设备串行：第二次 create 等第一次结束才进入 createNow', async () => {
  const manager = new RemoteManager({ dshHome: 'x', pool: makePool(), store: makeStore(), log: () => {} })
  const order = []
  let releaseFirst = () => {}
  const firstGate = new Promise((resolve) => { releaseFirst = resolve })
  manager.createNow = async (_host, input) => {
    order.push(`start:${input.name}`)
    if (input.name === 'a') await firstGate
    order.push(`end:${input.name}`)
    return { name: input.name }
  }
  const host = makeHost()
  const first = manager.create(host, { name: 'a' })
  const second = manager.create(host, { name: 'b' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(order, ['start:a'], '第二次 create 在第一次完成前不能开始')
  releaseFirst()
  const [a, b] = await Promise.all([first, second])
  assert.deepEqual(order, ['start:a', 'end:a', 'start:b', 'end:b'])
  assert.deepEqual([a.name, b.name], ['a', 'b'])
})

test('create() 不同设备可以并行；一次失败不堵住后面的队列', async () => {
  const manager = new RemoteManager({ dshHome: 'x', pool: makePool(), store: makeStore(), log: () => {} })
  let active = 0
  let maxActive = 0
  manager.createNow = async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise((resolve) => setTimeout(resolve, 15))
    active -= 1
    return {}
  }
  await Promise.all([manager.create(makeHost({ id: 'h1' }), {}), manager.create(makeHost({ id: 'h2' }), {})])
  assert.equal(maxActive, 2, '锁按设备 id 分键，不同设备应并行')

  manager.createNow = async (_host, input) => {
    if (input.name === 'bad') throw new Error('first failed')
    return { name: input.name }
  }
  const host = makeHost()
  await assert.rejects(() => manager.create(host, { name: 'bad' }), /first failed/u)
  const ok = await manager.create(host, { name: 'good' })
  assert.equal(ok.name, 'good', '前一个创建失败后，同一设备的队列必须能继续')
})

// ---------------------------------------------------------------------------
// G. POST /ssh-remote/workspaces/create 路由
// ---------------------------------------------------------------------------

function fakeResponse() {
  const out = { statusCode: 0, headers: {}, body: '' }
  out.setHeader = (key, value) => { out.headers[String(key).toLowerCase()] = value }
  out.end = (text) => { out.body = String(text ?? '') }
  return out
}

function fakeRequest({ method = 'POST', url = '/ssh-remote/workspaces/create', body = null } = {}) {
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (body !== null) yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
}

async function runRoute(handler, request) {
  const res = fakeResponse()
  await handler(request, res)
  return { status: res.statusCode, body: res.body, json: JSON.parse(res.body) }
}

function workspaceRouteHarness({ hosts = [makeHost()], workspaces = [], manager = {} } = {}) {
  const store = makeStore({ hosts, workspaces })
  const routes = new Map()
  const started = []
  const jobs = {
    start(label, fn, limits) {
      started.push({ label, fn, limits })
      return { id: `job-${started.length}` }
    }
  }
  const appends = []
  registerWorkspaceRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null, inject: (_names, callback) => callback({ get: () => null }) },
    store,
    pool: {},
    manager,
    jobs,
    bridge: { cancelWorkspace: async () => {} },
    log: () => {}
  })
  return { routes, store, started, appends }
}

test('POST /workspaces/create: 同设备同远端目录重复创建返回 400，且不启动 job', async () => {
  const harness = workspaceRouteHarness({
    workspaces: [{ id: 'ws-old', hostId: 'h1', name: '旧项目', remotePath: '/srv/proj' }]
  })
  const answer = await runRoute(
    harness.routes.get('/ssh-remote/workspaces/create'),
    fakeRequest({ body: { hostId: 'h1', remotePath: '/srv/proj', name: '重复' } })
  )
  assert.equal(answer.status, 400)
  assert.equal(answer.json.ok, false)
  assert.match(answer.json.error, /已经是工作区/u)
  assert.match(answer.json.error, /旧项目/u, '错误里给出已有工作区名')
  assert.equal(harness.started.length, 0, '重复创建不能进入 job（否则会二次装服务）')
})

test('POST /workspaces/create: 缺设备返回 400；GET 返回 405；未知路径不注册', async () => {
  const harness = workspaceRouteHarness()
  const create = harness.routes.get('/ssh-remote/workspaces/create')
  assert.ok(typeof create === 'function', '路由应注册在 /ssh-remote/workspaces/create')

  const missing = await runRoute(create, fakeRequest({ body: { hostId: 'missing-host', remotePath: '/srv/proj' } }))
  assert.equal(missing.status, 400)
  assert.match(missing.json.error, /请选择一台 SSH 主机/u)

  const wrongMethod = await runRoute(create, fakeRequest({ method: 'GET', body: null }))
  assert.equal(wrongMethod.status, 405)

  assert.equal(harness.routes.has('/ssh-remote/workspaces/createx'), false)
})

test('POST /workspaces/create: 合法请求起 job，job 内创建后写入显示标题并抛给原生投影', async () => {
  const host = makeHost()
  const harness = workspaceRouteHarness({ hosts: [host] })
  const created = {
    id: 'ws-new',
    hostId: 'h1',
    name: 'remote-abc',
    remotePath: '/srv/new-app',
    hostName: '构建机'
  }
  let createArgs = null
  const manager = {
    async create(target, input, onLog) {
      createArgs = { target, input, onLog }
      harness.store.state.workspaces.push(created)
      return created
    }
  }
  // 用带 manager 的 harness 重建（先前的 harness 已注册旧 manager）。
  const routes = new Map()
  registerWorkspaceRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null, inject: (_names, callback) => callback({ get: () => null }) },
    store: harness.store,
    pool: {},
    manager,
    jobs: {
      start(label, fn, limits) {
        harness.started.push({ label, fn, limits })
        return { id: 'job-create' }
      }
    },
    bridge: { cancelWorkspace: async () => {} },
    log: () => {}
  })

  const answer = await runRoute(
    routes.get('/ssh-remote/workspaces/create'),
    fakeRequest({ body: { hostId: 'h1', remotePath: '/srv/new-app' } })
  )
  assert.equal(answer.status, 202)
  assert.deepEqual(answer.json, { ok: true, jobId: 'job-create' })
  assert.equal(harness.started.length, 1)
  assert.equal(harness.started[0].label, '创建远程工作区 /srv/new-app', '未命名时 job 标题用远端路径')
  assert.deepEqual(harness.started[0].limits, WORKSPACE_JOB_LIMITS)

  // 真正执行 job 体：创建 → 写显示标题（本次未给名称，用 <设备> · <目录>）→ 原生投影降级不抛。
  const appends = []
  await harness.started[0].fn((line) => appends.push(line))
  assert.equal(createArgs.target.id, 'h1')
  assert.equal(createArgs.input.remotePath, '/srv/new-app')
  assert.equal(createArgs.input.syncCredentials, true, '默认同步凭据')
  assert.equal(createArgs.input.createIfMissing, true, '默认缺失目录自动创建')
  assert.ok(appends.some((line) => line.includes('主机: deploy@build.example:22')))
  assert.ok(appends.some((line) => line.includes('目录: /srv/new-app')))
  const titlePatch = harness.store.patches.find(({ patch }) => Object.hasOwn(patch, 'displayName'))
  assert.ok(titlePatch, '创建成功后要补显示标题字段')
  assert.equal(titlePatch.patch.displayName, '构建机 · new-app')
  assert.equal(titlePatch.patch.name, '构建机 · new-app', '本次未命名时标题取显示身份')
})

test('POST /workspaces/create: 用户给了名称时保留用户名称，不再用设备·目录覆盖', async () => {
  const host = makeHost()
  const store = makeStore({ hosts: [host] })
  const routes = new Map()
  const started = []
  const created = { id: 'ws-2', hostId: 'h1', name: '用户起名', remotePath: '/srv/app2' }
  registerWorkspaceRoutes({
    route: (path, handler) => routes.set(path, handler),
    ctx: { get: () => null, inject: (_names, callback) => callback({ get: () => null }) },
    store,
    pool: {},
    manager: {
      async create() {
        store.state.workspaces.push(created)
        return created
      }
    },
    jobs: { start: (label, fn, limits) => { started.push({ label, fn, limits }); return { id: 'j' } } },
    bridge: null,
    log: () => {}
  })
  await runRoute(routes.get('/ssh-remote/workspaces/create'), fakeRequest({ body: { hostId: 'h1', remotePath: '/srv/app2', name: '用户起名' } }))
  await started[0].fn(() => {})
  const titlePatch = store.patches.find(({ patch }) => Object.hasOwn(patch, 'displayName'))
  assert.equal(titlePatch.patch.name, '用户起名')
  assert.equal(titlePatch.patch.displayName, '构建机 · app2', 'displayName 仍是可读身份，可作为副标题')
})
