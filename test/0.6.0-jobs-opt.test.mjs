// 0.6.0 Wave-1「任务（job）进度轮询与生命周期」回归测试。
//
// 覆盖四项验收：
// 1. 增量日志：带 since 只回新增行、不带参数行为不变（且老入口不会被误判为支持增量）。
// 2. 已完成任务回收：超过条数/时长上限被惰性删除，running 不回收。
// 3. dispose 会 abort 正在跑的任务并停掉 watchdog。
// 4. job 快照/日志出口脱敏（本机 store/tmp 路径不出现）。
//
// 另外把客户端两个轮询分片的纯逻辑函数抽出来单独驱动：URL 组装与增量合并。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { JobManager, JOB_RETENTION_MS, MAX_FINISHED_JOBS } from '../lib/jobs.js'
import { registerFileRoutes } from '../lib/routes/files.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate, timeoutMs = 2000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true
    await sleep(10)
  }
  return predicate()
}

/** 起一个可用外部信号推进的任务，返回追加函数与收尾钩子。 */
async function startControlled(manager, options = {}) {
  const control = { append: null, finish: null, fail: null, signal: null }
  const job = manager.start('测试任务', (append, { signal }) => new Promise((resolve, reject) => {
    control.append = append
    control.finish = resolve
    control.fail = reject
    control.signal = signal
  }), options)
  await waitFor(() => control.append !== null)
  return { job, control }
}

function makeManager(options = {}) {
  // 行窗口/游标语义与脱敏无关：默认用恒等函数，避免大日志测试把时间花在脱敏上。
  return new JobManager({ redact: (text) => text, ...options })
}

// ── 1. 增量日志（since / cursor） ───────────────────────────────────────────

test('带 since 只返回新增行；不带参数仍是最近 400 行（旧行为不变）', async () => {
  const manager = makeManager()
  const { job, control } = await startControlled(manager)
  try {
    // 1..450：不带参数的快照只给最后 400 行，与 0.6.0 之前完全一致。
    for (let index = 1; index <= 450; index += 1) control.append(`line ${index}`)
    const full = manager.snapshot(job)
    assert.equal(full.lines.length, 400)
    assert.equal(full.lines[0], 'line 51')
    assert.equal(full.lines[399], 'line 450')
    assert.equal(full.cursor, 450, '游标是历史写过的总行数')
    assert.equal(full.incremental, false, '没传 options 的入口不宣称支持增量')
    assert.equal(full.lost, false)

    // 带 since：只回它之后的行，游标不倒退。
    const delta = manager.snapshot(job, { since: 440 })
    assert.deepEqual(delta.lines, ['line 441', 'line 442', 'line 443', 'line 444', 'line 445', 'line 446', 'line 447', 'line 448', 'line 449', 'line 450'])
    assert.equal(delta.cursor, 450)
    assert.equal(delta.incremental, true)
    assert.equal(delta.lost, false)

    // 继续追加：同一个游标只回真正的新行。
    control.append('line 451')
    control.append('line 452')
    const next = manager.snapshot(job, { since: 450 })
    assert.deepEqual(next.lines, ['line 451', 'line 452'])
    assert.equal(next.cursor, 452)

    // 路由首包形态：{ since: null } 与旧快照同内容，但入口宣称支持增量。
    const first = manager.snapshot(job, { since: null })
    assert.deepEqual(first.lines, manager.snapshot(job).lines)
    assert.equal(first.incremental, true)
    assert.equal(first.cursor, 452)

    // 没有新行时返回空数组，而不是重复整包。
    assert.deepEqual(manager.snapshot(job, { since: 452 }).lines, [])
    // since 非数字时按“不带游标”处理，仍是整包，绝不报错。
    assert.equal(manager.snapshot(job, { since: 'oops' }).lines.length, 400)
  } finally {
    control.finish('ok')
    await waitFor(() => job.state === 'succeeded')
  }
})

test('MAX_LINES 截断后 cursor 落在已丢弃区间时 lost=true 并回整段保留窗', async () => {
  const manager = makeManager()
  const { job, control } = await startControlled(manager)
  try {
    for (let index = 1; index <= 4100; index += 1) control.append(`line ${index}`)
    const snapshot = manager.snapshot(job, { since: 50 })
    assert.equal(snapshot.cursor, 4100)
    assert.equal(snapshot.lost, true, '客户端游标比保留窗还旧，必须整段替换')
    assert.equal(snapshot.lines.length, 4000, '单任务保留 4000 行上限')
    assert.equal(snapshot.lines[0], 'line 101')
    assert.equal(snapshot.lines.at(-1), 'line 4100')
  } finally {
    control.finish('ok')
    await waitFor(() => job.state === 'succeeded')
  }
})

// ── 2. 已完成任务回收 ───────────────────────────────────────────────────────

test('结束任务超过 MAX_FINISHED_JOBS 条会被回收，内存有界', async () => {
  const manager = makeManager()
  const ids = []
  for (let index = 0; index < MAX_FINISHED_JOBS + 10; index += 1) {
    const job = manager.start(`任务 ${index}`, async (append) => {
      append('done')
      return index
    })
    ids.push(job.id)
  }
  assert.ok(await waitFor(() => manager.jobs.size <= MAX_FINISHED_JOBS))
  assert.ok(manager.jobs.size <= MAX_FINISHED_JOBS, `实际 ${manager.jobs.size} 条`)
  // 最早的一批确实被删，最新的一批还在。
  assert.equal(manager.get(ids[0]), null)
  assert.ok(manager.get(ids.at(-1)), '最新结束的任务必须还能读到')
})

test('正在跑的任务不参与回收', async () => {
  const manager = makeManager()
  for (let index = 0; index < MAX_FINISHED_JOBS + 5; index += 1) {
    manager.start(`短任务 ${index}`, async () => index)
  }
  const running = manager.start('长任务', async () => new Promise(() => {}))
  assert.ok(await waitFor(() => manager.jobs.size <= MAX_FINISHED_JOBS + 1))
  assert.equal(manager.get(running.id), running, 'running 的任务永远不回收')
  manager.dispose()
})

test('结束超过 JOB_RETENTION_MS 的任务在下次 get 时释放', async () => {
  const manager = makeManager()
  const first = manager.start('旧任务', async () => 'ok')
  const second = manager.start('新任务', async () => 'ok')
  await waitFor(() => first.state === 'succeeded' && second.state === 'succeeded')
  // 把 first 伪装成很久以前结束；不需要伪造时间源，直接改记录即可。
  first.endedAt = new Date(Date.now() - JOB_RETENTION_MS - 1000).toISOString()
  manager.get(second.id)
  assert.equal(manager.get(first.id), null, '过期任务应被释放')
  assert.ok(manager.get(second.id), '未过期任务保留')
})

// ── 3. dispose 中止正在跑的任务 ─────────────────────────────────────────────

test('dispose 会 abort 正在跑的任务、停掉 watchdog 并清空表', async () => {
  const manager = makeManager()
  const { job, control } = await startControlled(manager)
  let aborted = false
  control.signal.addEventListener('abort', () => { aborted = true })
  // 用 spy 证明 dispose 真的调用了 stopWatchdogs（否则 idle 定时器会留到进程退出）。
  let stopped = 0
  const stop = job.stopWatchdogs
  job.stopWatchdogs = () => {
    stopped += 1
    stop()
  }
  assert.equal(job.state, 'running')
  manager.dispose()
  assert.equal(aborted, true, 'AbortController 链路必须传到 run 的 signal')
  assert.equal(job.state, 'cancelled')
  assert.equal(stopped, 1, 'dispose 必须停 watchdog')
  assert.equal(manager.jobs.size, 0)
  // abort 会让 run 以 rejection 结束，但状态不能被改回 failed。
  control.fail(new Error('aborted'))
  await sleep(20)
  assert.equal(job.state, 'cancelled')
})

// ── 4. 快照/日志脱敏 ────────────────────────────────────────────────────────

test('job 日志与错误里的本机绝对路径在写入时就脱敏', async () => {
  const manager = new JobManager()
  const localPath = 'C:\\Users\\alice\\.dsh\\ssh-remote\\state.json.tmp'
  const job = manager.start('写入任务', async (append) => {
    append(`写入失败: EPERM '${localPath}'`)
    throw Object.assign(new Error(`EPERM: operation not permitted, open '${localPath}'`), {
      code: 'file-write-failed',
      hint: `检查 ${localPath} 的权限`
    })
  })
  assert.ok(await waitFor(() => job.state === 'failed'))
  const snapshot = manager.snapshot(job)
  const text = JSON.stringify(snapshot)
  assert.doesNotMatch(text, /alice/u, `本机用户名泄漏: ${text}`)
  assert.doesNotMatch(text, /state\.json\.tmp/u, `本机路径泄漏: ${text}`)
  assert.match(text, /\[local path\]/u)
  // 人话原因和错误码保留，任务弹窗仍能说清发生了什么。
  assert.match(snapshot.error, /EPERM/u)
  assert.equal(snapshot.errorCode, 'file-write-failed')
  assert.match(snapshot.errorHint, /\[local path\]/u)
})

test('setRedactContext 让 store 根（含非常规位置）也进脱敏词表', async () => {
  const manager = new JobManager()
  manager.setRedactContext({ root: '/srv/dsh-data', workspaces: [], hosts: [] })
  const { job, control } = await startControlled(manager)
  control.append('读取 /srv/dsh-data/logs/state.tmp 失败')
  const snapshot = manager.snapshot(job)
  assert.match(snapshot.lines[0], /\[local path\]/u)
  assert.doesNotMatch(snapshot.lines[0], /\/srv\/dsh-data/u)
  control.finish('ok')
  await waitFor(() => job.state === 'succeeded')
})

test('自定义脱敏函数可用；它抛错时退回原文，任务不受影响', async () => {
  const replaced = new JobManager({ redact: () => '***' })
  const { job, control } = await startControlled(replaced)
  control.append('secret line')
  assert.deepEqual(replaced.snapshot(job).lines, ['***'])
  control.finish('ok')
  await waitFor(() => job.state === 'succeeded')

  const broken = new JobManager({ redact: () => { throw new Error('redactor boom') } })
  const second = await startControlled(broken)
  second.control.append('plain line')
  assert.deepEqual(broken.snapshot(second.job).lines, ['plain line'])
  second.control.finish('ok')
  await waitFor(() => second.job.state === 'succeeded')
})

// ── 5. 路由出口：since 透传 + store 脱敏 ────────────────────────────────────

function jobsRoute(jobs, store = { root: 'C:\\Users\\alice\\AppData\\dsh-ssh', workspaces: [], hosts: [] }) {
  const handlers = new Map()
  registerFileRoutes({
    route: (path, handler) => handlers.set(path, handler),
    ctx: {},
    store,
    pool: {},
    manager: {},
    jobs,
    bridge: {},
    log: () => {}
  })
  const handler = handlers.get('/ssh-remote/jobs')
  assert.ok(handler, '/ssh-remote/jobs 必须注册')
  return handler
}

function routeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value },
    end(body) { this.body = body }
  }
}

async function getJson(handler, url, method = 'GET') {
  const res = routeResponse()
  await handler({ method, url, headers: {} }, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

test('/ssh-remote/jobs 带 since 只回新增行；不带参数仍是旧快照', async () => {
  const manager = makeManager()
  const handler = jobsRoute(manager)
  const { job, control } = await startControlled(manager)
  try {
    control.append('第一行')
    control.append('第二行')
    const legacy = await getJson(handler, `/ssh-remote/jobs?id=${encodeURIComponent(job.id)}`)
    assert.equal(legacy.status, 200)
    assert.deepEqual(legacy.body.job.lines, ['第一行', '第二行'])
    assert.equal(legacy.body.job.cursor, 2)
    assert.equal(legacy.body.job.incremental, true, '注册了 since 的入口要宣称支持增量')

    const delta = await getJson(handler, `/ssh-remote/jobs?id=${encodeURIComponent(job.id)}&since=1`)
    assert.deepEqual(delta.body.job.lines, ['第二行'])
    assert.equal(delta.body.job.lost, false)

    // 非法 since 退回整包，不报错。
    const invalid = await getJson(handler, `/ssh-remote/jobs?id=${encodeURIComponent(job.id)}&since=abc`)
    assert.equal(invalid.status, 200)
    assert.deepEqual(invalid.body.job.lines, ['第一行', '第二行'])
  } finally {
    control.finish('ok')
    await waitFor(() => job.state === 'succeeded')
  }
  const missing = await getJson(handler, '/ssh-remote/jobs?id=nope')
  assert.equal(missing.status, 404)
  const post = await getJson(handler, `/ssh-remote/jobs?id=${encodeURIComponent(job.id)}`, 'POST')
  assert.equal(post.status, 405)
})

test('/ssh-remote/jobs 出口不再出现 store/tmp 本机路径', async () => {
  const manager = new JobManager()
  const handler = jobsRoute(manager)
  const job = manager.start('安装任务', async (append) => {
    append('下载到 C:\\Users\\alice\\AppData\\dsh-ssh\\cache\\remote.tar.gz')
    throw new Error('解包失败: C:\\Users\\alice\\AppData\\dsh-ssh\\cache\\remote.tar.gz')
  })
  assert.ok(await waitFor(() => job.state === 'failed'))
  const { status, body } = await getJson(handler, `/ssh-remote/jobs?id=${encodeURIComponent(job.id)}`)
  assert.equal(status, 200)
  const text = JSON.stringify(body)
  assert.doesNotMatch(text, /alice/u, `本机用户名泄漏: ${text}`)
  assert.doesNotMatch(text, /remote\.tar\.gz/u, `本机路径泄漏: ${text}`)
  assert.match(text, /\[local path\]/u)
  assert.match(text, /解包失败/u)
})

// ── 6. 客户端轮询分片：纯逻辑 + 接线 ────────────────────────────────────────

const CLIENT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'client')
const POLLING = readFileSync(join(CLIENT_DIR, '36-job-polling.js'), 'utf8')
const FLOW = readFileSync(join(CLIENT_DIR, '40-background-flow.js'), 'utf8')

/** 从分片源码里切出一个顶层 function 声明（括号配对，跳过字符串/注释）。 */
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `${name} 不存在`)
  let depth = 0
  let quote = null
  for (let index = source.indexOf('{', start); index < source.length; index += 1) {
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
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  assert.fail(`${name} 括号不配对`)
}

const helpers = new Function(
  `${extractFunction(POLLING, 'jobPollUrl')}\n${extractFunction(POLLING, 'mergeJobLines')}\nreturn { jobPollUrl, mergeJobLines }`
)()

test('jobPollUrl：首包不带 since，之后只带 cursor', () => {  assert.equal(helpers.jobPollUrl('job-1', null), '/ssh-remote/jobs?id=job-1')
  assert.equal(helpers.jobPollUrl('job 1', undefined), '/ssh-remote/jobs?id=job%201')
  assert.equal(helpers.jobPollUrl('job-1', 450), '/ssh-remote/jobs?id=job-1&since=450')
  assert.equal(helpers.jobPollUrl('job-1', 0), '/ssh-remote/jobs?id=job-1&since=0')
})

test('mergeJobLines：增量续接、lost 整段替换、老 Host 整包替换、尾部限长', () => {
  // 首包（incremental 入口，不带 since）：整段收下。
  assert.deepEqual(
    helpers.mergeJobLines([], { lines: ['a', 'b'], cursor: 2, incremental: true }, 400),
    ['a', 'b']
  )
  // 后续增量：只续新行。
  assert.deepEqual(
    helpers.mergeJobLines(['a', 'b'], { lines: ['c'], cursor: 3, incremental: true }, 400),
    ['a', 'b', 'c']
  )
  // lost：服务端已丢弃旧行，客户端必须整段替换，不能续接出重复/错位。
  assert.deepEqual(
    helpers.mergeJobLines(['a', 'b'], { lines: ['x', 'y'], cursor: 99, incremental: true, lost: true }, 400),
    ['x', 'y']
  )
  // 老 Host（无 incremental）：保持旧行为，整包替换。
  assert.deepEqual(
    helpers.mergeJobLines(['stale'], { lines: ['a', 'b', 'c'] }, 400),
    ['a', 'b', 'c']
  )
  // 只保留最近 limit 行，客户端内存/渲染量与旧快照一致。
  const long = helpers.mergeJobLines(['a', 'b'], { lines: ['c', 'd', 'e'], incremental: true }, 3)
  assert.deepEqual(long, ['c', 'd', 'e'])
})

test('两个轮询分片都改用增量 URL/合并，700ms 间隔保持不变', () => {
  for (const [name, source, incrementalShape] of [
    ['36-job-polling.js', POLLING, /data\.job\.incremental === true/u],
    ['40-background-flow.js', FLOW, /job\.incremental === true/u]
  ]) {
    assert.match(source, /jobPollUrl\(jobId, cursor\)/u, `${name} 必须带 cursor 轮询`)
    assert.match(source, incrementalShape, `${name} 必须识别老 Host 并退回整包`)
    // 不再直接拼旧 URL：轮询入口统一走 jobPollUrl。
    assert.doesNotMatch(source, /api\('GET', `\/ssh-remote\/jobs\?id=/u, `${name} 还残留旧 URL`)
  }
  assert.match(FLOW, /mergeJobLines\(lines, job, 240\)/u)
  assert.match(POLLING, /JOB_TAIL_LIMIT = 400/u)
  // 没有新行且状态没变时不重渲染（轮询节奏不变，但 setState 次数降下来）。
  assert.match(POLLING, /if \(changed\) setJob/u)
  assert.match(FLOW, /if \(changed\) update\(\{ lines \}\)/u)
  // 频率不变：本次只缩小响应体，不改轮询节奏。
  assert.match(FLOW, /await sleep\(700\)/u)
})
