// 一条命令的「完全虚拟环境」测试驱动：把 sandbox-env（环境隔离层）与 sandbox-host
// （假 DSH 宿主 + 真 loopback）串成十个 phase，退出码给 CI 用。
//
// 这个命令**证明什么 / 不证明什么**见 `docs/sandbox-testing.md` —— 先读文档再改这里。
// 任何新 phase、新断言都要先在文档里写清「证明什么」；**不允许**为了让 Windows 上的
// 抖动过去而静默放宽阈值（抖动要上报，不能悄悄吞掉）。
//
// 用法：
//   node scripts/sandbox.mjs                  # 全套 phase，人读输出（stdout 是报告）
//   node scripts/sandbox.mjs --json           # stdout 恰好一行 JSON，诊断信息走 stderr
//   node scripts/sandbox.mjs --keep           # 保留沙箱目录，路径回在结果 keptAt 里
//   node scripts/sandbox.mjs --only=boot,sweep
//   node scripts/sandbox.mjs --only=write --json     # 只跑可逆写往返（依赖 sweep 的 GET 基线）
//   node scripts/sandbox.mjs --soak=30        # soak 轮数（默认 10，允许 1..200）
//   node scripts/sandbox.mjs --mem-every=5    # soak 内存采样间隔（默认 max(1, floor(soak/20))）
//   node scripts/sandbox.mjs --load-concurrency=16 --load-rounds=5   # load 加压
//   node scripts/sandbox.mjs --only=chaos --chaos-rounds=4 --chaos-concurrency=4 --json  # 只跑故障注入
//   node scripts/sandbox.mjs --chaos-seed=0x5EED --chaos-rounds=12  # 固定种子故障注入（默认值即此）
//
// chaos phase（固定种子、完全确定性）用 sandbox-host 的注入钩子制造四类故障——处理器抛错
// （500 + JSON 错误体）、传输被掐断、半截响应后断流、并发混合（一半正常一半失败）——每一类
// 都断言「进程/宿主不崩、没有未处理异常逃逸、注入解除后立刻恢复基线状态码」。**禁止**
// `Math.random()`：门禁结果不许随运气变（见 `createChaosRandom` / docs/sandbox-testing.md）。
//
// 退出码：0 全过 / 1 有断言失败 / 2 环境或前置失败（fail-closed：assertIsolated() 抛错必须 2，
// 不许「先跑跑看」）。
//
// write phase（插在 parity 之后、load 之前）在**假宿主 + 沙箱 store** 上做可逆写往返：
// 每写一次都用 GET 回读验证副作用、反操作后与基线深比较一致，最后重打全量 GET 断言状态码
// 分布与进入前完全一致，并检查活动句柄与 %TEMP% 无新增。做不了可逆闭环的写路由列进
// `skippedWrites`（宁少测，不许写脏；见 docs/sandbox-testing.md `write` 一节）。
//
// soak 除了数活动句柄，还采 `process.memoryUsage()` 的 heapUsed/RSS 并做「前 1/4 中位数 vs
// 后 1/4 中位数」的趋势判定（`memoryVerdict()`，纯函数、可单测，阈值见 MEMSOAK_ABS/MEMSOAK_REL）。
// 阈值刻意宽：V8 的 GC 时机不确定，宁可漏报也不让压测结果「看心情变红」；它**不**是泄漏的
// 精确定量（见 docs/sandbox-testing.md「soak 的内存基线」）。
//
// 红线（本文件自己遵守）：只读真 `~/.dsh`（snapshotRealState / verifyRealStateUnchanged
// 快照比对）；除 127.0.0.1 loopback 外不建任何网络；插件只经真 `apply()` 进来，不 import
// `lib/ssh.js`；不碰 `scripts/sandbox-env.mjs` / `scripts/sandbox-host.mjs` 的语义。
import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  TMP_ROOT_PREFIX,
  createSandbox,
  installEnv,
  snapshotRealState,
  verifyRealStateUnchanged
} from './sandbox-env.mjs'
import { createFakeHost } from './sandbox-host.mjs'

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const PHASE_NAMES = ['env', 'boot', 'sweep', 'parity', 'write', 'load', 'chaos', 'soak', 'dwell', 'teardown']
const DEFAULT_SOAK_CYCLES = 10
const MAX_SOAK_CYCLES = 200
/** load 并发 GET 洪泛：默认 8 并发、3 轮（63 条 GET 路由 × 3 = 189 次路由命中）。 */
const DEFAULT_LOAD_CONCURRENCY = 8
const MAX_LOAD_CONCURRENCY = 32
const DEFAULT_LOAD_ROUNDS = 3
const MAX_LOAD_ROUNDS = 200
/**
 * chaos 的固定种子：0x5EED（十进制 24301）。PRNG 是自写的 mulberry32（见
 * `createChaosRandom`），**绝不用 `Math.random()`** —— 每轮注入哪条路由、混合并发里哪一半
 * 失败都必须逐位可复现，否则这条门禁就变成「看运气绿不绿」。
 */
const DEFAULT_CHAOS_SEED = 0x5eed
const DEFAULT_CHAOS_ROUNDS = 12
const MAX_CHAOS_ROUNDS = 200
/** 并发混合：一半正常、一半注入失败；默认 6（3 正常 + 3 失败），最少 2。 */
const DEFAULT_CHAOS_CONCURRENCY = 6
const MAX_CHAOS_CONCURRENCY = 32
/** 半截响应的硬超时：超过它还没 settle 就记 `timeouts`（注入后的请求绝不许把驱动挂死）。 */
const CHAOS_SETTLE_TIMEOUT_MS = 2000
const CHAOS_KINDS = ['throw', 'abort', 'half']
/** load 的注册/注销竞态组：apply → 立刻打 → close → 再打，重复轮数。 */
const LOAD_CHURN_CYCLES = 5
/** 关闭后再打请求的硬超时：挂起必须可观测（标 closed-hang），不能把驱动挂死。 */
const CLOSED_REQUEST_TIMEOUT_MS = 2000
/** 单条 http 请求的硬超时：路由挂住必须是可观测的失败，而不是把驱动一起挂死。 */
const REQUEST_TIMEOUT_MS = 5000
/**
 * `host.close()` 只能给插件 detached 工作一个**固定长度的落盘窗口**（假宿主默认自带
 * 100ms settle），不是「因果等待它们结束」。真 `apply()` 里的 `store.load()` 首次写
 * `dsh-home/ssh-remote/state.json` 就是这种游离工作：关闭后立刻 `sandbox.dispose()`
 * 会让那次写在 rmSync 之后把沙箱根重建出来，在 %TEMP% 留下 `dsh-ssh-sandbox-*` 残骸。
 * 驱动自己再留一道 > 任务书要求的 100ms 窗口兜底（不依赖底座是否带 settle 钩子）。
 */
const SETTLE_MS = 150
/** soak 每轮 close() 之后的 settle 窗口（同上，给每轮的 detached 工作留出落盘时间）。 */
const SOAK_SETTLE_MS = 120
/**
 * soak 内存基线的失败阈值：**两条同时满足**才判泄漏。
 *   - `MEMSOAK_ABS`（24 MiB）：heapUsed 尾部中位数比头部中位数涨了这么多以上；
 *   - `MEMSOAK_REL`（0.5，即 50%）：相对头部中位数的增长比例也超过它。
 * 为什么必须这么宽：V8 的 GC 时机不确定，同一段代码不同次跑 heapUsed 能差十几 MiB；
 * 阈值宽到常规运行永不误红，宁可漏报也不制造「压测绿不绿看心情」。这不是泄漏的精确定量。
 */
export const MEMSOAK_ABS = 24 * 1024 * 1024
export const MEMSOAK_REL = 0.5
/** 取「前 1/4 采样 / 后 1/4 采样」做中位数比较：单点噪声不参与判定。 */
const MEM_QUARTERS = 4
/** `--mem-every` 默认值 = max(1, floor(soak 轮数 / 20))：10 轮 → 每轮；200 轮 → 每 10 轮 20 个点。 */
const DEFAULT_MEM_EVERY_DIVISOR = 20
/** dwell：静置观察窗。 */
const DWELL_MS = 1500
/**
 * 真 DSH 实例会持续重写自己的 `~/.dsh/ssh-remote/` 下两个文件：
 *   - `state.json`：每约 5s 重写（连接健康计数）；
 *   - `bridge.json`：每约 10s 重写（本机实测 56842 B，mtime 12s 内跳两次）。
 * 这两个文件的 stat 抖动及其严格数字 pid.ts.tmp 临时文件才走「显式排除 + 重新严格比对」；
 * 其它新增/消失文件、以及其它任何文件的改动一律按失败处理。见 docs/sandbox-testing.md。
 *
 * 为什么不能只排除 state.json：本机开着 DSH 时 bridge.json 的抖动会让 teardown
 * 稳定误报「真环境被改动」，把 5–6 个沙箱用例长期拖红，等于让门禁失去意义。
 * 排除范围严格限定在这两个文件名，不用通配符，避免把真回归一起放过去。
 */
const KNOWN_STATE_JITTER = /^(?:~ (?:state|bridge)\.json \((?:mtime|size \d+ → \d+)\)|[-+~] (?:state|bridge)\.json\.\d+\.\d+\.tmp(?: \((?:mtime|size \d+ → \d+)\))?)$/u

const USAGE = `用法: node scripts/sandbox.mjs [--json] [--keep] [--only=<phase,...>] [--soak=<N>]
       [--load-concurrency=<N>] [--load-rounds=<N>] [--mem-every=<N>]
       [--chaos-seed=<N>] [--chaos-rounds=<N>] [--chaos-concurrency=<N>]

phase（按顺序）: ${PHASE_NAMES.join(', ')}
  env       一次性临时沙箱 + env 隔离判定 + 真环境只读快照
  boot      真 apply() 进假宿主（import 必须在 installEnv 之后）
  sweep     枚举 web 载体 GET 路由逐条 fetch，断言没有 5xx
  parity    同一路由再用 connection 载体发一次，断言状态码相同
  write     可逆写往返：写→GET 回读副作用→反操作→GET 回基线；结束时全量 GET 状态分布不变
  load      并发 GET 洪泛 + 双载体并发一致 + 注册/注销竞态，断言无 5xx/无 fatal/无竞态
  chaos     固定种子故障注入（500 / 断连 / 半截响应 / 并发混合），断言不崩且解除后恢复基线
  soak      反复 apply → 请求 → close，断言资源计数回到基线 ±1，且内存无趋势性增长
  dwell     静置 ${DWELL_MS}ms 后 fatal / transportErrors 仍为空
  teardown  close → restore → dispose → 真环境零改动（核心证据）

  --soak=<N>         soak 轮数，1..${MAX_SOAK_CYCLES}（默认 ${DEFAULT_SOAK_CYCLES}）
  --mem-every=<N>    soak 内存采样间隔（每 N 轮采一次 heapUsed/RSS），
                     默认 max(1, floor(soak/${DEFAULT_MEM_EVERY_DIVISOR}))
  --chaos-seed=<N>   chaos 的 PRNG 种子（默认 0x5EED = ${DEFAULT_CHAOS_SEED}，支持 0x 前缀）
  --chaos-rounds=<N> chaos 逐轮注入轮数，1..${MAX_CHAOS_ROUNDS}（默认 ${DEFAULT_CHAOS_ROUNDS}）
  --chaos-concurrency=<N>  并发混合任务数（一半正常一半失败），2..${MAX_CHAOS_CONCURRENCY}（默认 ${DEFAULT_CHAOS_CONCURRENCY}）

退出码: 0 全过 / 1 断言失败 / 2 环境或前置失败（fail-closed）`

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/** 诊断/进度一律走 stderr：stdout 只留给最终报告（--json 时就是那一行）。 */
function err(line) {
  process.stderr.write(`${line}\n`)
}

function stringify(value) {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || value.message
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function sleep(ms) {
  // 结构性豁免：句柄在调用方 await 的 Promise 里 fire-and-forget，没有可清理的 timer。
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** console.* → stderr，并留一份最近日志尾巴给断言用（插件 apply() 的启动行要能查）。 */
const LOG_TAIL = []
const LOG_TAIL_LIMIT = 400
function redirectConsoleToStderr() {
  const write = (args) => {
    const line = args.map(stringify).join(' ')
    LOG_TAIL.push(line)
    if (LOG_TAIL.length > LOG_TAIL_LIMIT) LOG_TAIL.shift()
    process.stderr.write(`${line}\n`)
  }
  console.log = (...args) => write(args)
  console.warn = (...args) => write(args)
  console.error = (...args) => write(args)
  console.debug = (...args) => write(args)
}

/** 带回调的整段写入：确保 --json 那一行在 process.exit 之前真的落到 stdout。 */
function writeAll(stream, text) {
  return new Promise((resolve, reject) => {
    stream.write(text, (error) => (error ? reject(error) : resolve()))
  })
}

class UsageError extends Error {}
/** 环境/前置失败 → 退出码 2（fail-closed，不再继续跑）。 */
class PreconditionError extends Error {}
/** 断言失败 → 退出码 1。 */
class PhaseError extends Error {}

// ---------------------------------------------------------------------------
// 参数与 phase 依赖
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {
    json: false,
    keep: false,
    only: null,
    soak: DEFAULT_SOAK_CYCLES,
    memEvery: null, // null = 按 soak 轮数自动取（见 resolveMemEvery）
    loadConcurrency: DEFAULT_LOAD_CONCURRENCY,
    loadRounds: DEFAULT_LOAD_ROUNDS,
    chaosSeed: DEFAULT_CHAOS_SEED,
    chaosRounds: DEFAULT_CHAOS_ROUNDS,
    chaosConcurrency: DEFAULT_CHAOS_CONCURRENCY,
    help: false
  }
  for (const raw of argv) {
    if (raw === '--json') {
      opts.json = true
    } else if (raw === '--keep') {
      opts.keep = true
    } else if (raw === '--help' || raw === '-h') {
      opts.help = true
    } else if (raw.startsWith('--only=')) {
      const names = raw.slice('--only='.length).split(',').map((name) => name.trim()).filter(Boolean)
      if (names.length === 0) throw new UsageError('--only= 需要至少一个 phase 名')
      const unknown = names.filter((name) => !PHASE_NAMES.includes(name))
      if (unknown.length > 0) {
        throw new UsageError(`--only 里有未知 phase: ${unknown.join(',')}（可选: ${PHASE_NAMES.join(',')}）`)
      }
      opts.only = [...new Set(names)]
    } else if (raw.startsWith('--soak=')) {
      const text = raw.slice('--soak='.length)
      const cycles = Number(text)
      if (!Number.isInteger(cycles) || cycles < 1 || cycles > MAX_SOAK_CYCLES) {
        throw new UsageError(`--soak 需要 1..${MAX_SOAK_CYCLES} 的整数，收到 ${JSON.stringify(text)}`)
      }
      opts.soak = cycles
    } else if (raw.startsWith('--mem-every=')) {
      const text = raw.slice('--mem-every='.length)
      const value = Number(text)
      if (!Number.isInteger(value) || value < 1 || value > MAX_SOAK_CYCLES) {
        throw new UsageError(`--mem-every 需要 1..${MAX_SOAK_CYCLES} 的整数，收到 ${JSON.stringify(text)}`)
      }
      opts.memEvery = value
    } else if (raw.startsWith('--load-concurrency=')) {
      const text = raw.slice('--load-concurrency='.length)
      const value = Number(text)
      if (!Number.isInteger(value) || value < 1 || value > MAX_LOAD_CONCURRENCY) {
        throw new UsageError(`--load-concurrency 需要 1..${MAX_LOAD_CONCURRENCY} 的整数，收到 ${JSON.stringify(text)}`)
      }
      opts.loadConcurrency = value
    } else if (raw.startsWith('--load-rounds=')) {
      const text = raw.slice('--load-rounds='.length)
      const value = Number(text)
      if (!Number.isInteger(value) || value < 1 || value > MAX_LOAD_ROUNDS) {
        throw new UsageError(`--load-rounds 需要 1..${MAX_LOAD_ROUNDS} 的整数，收到 ${JSON.stringify(text)}`)
      }
      opts.loadRounds = value
    } else if (raw.startsWith('--chaos-seed=')) {
      const text = raw.slice('--chaos-seed='.length)
      // Number() 同时接受十进制与 0x 前缀（默认种子就是 0x5EED）。
      const value = Number(text)
      if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
        throw new UsageError(`--chaos-seed 需要 0..4294967295 的 32 位整数，收到 ${JSON.stringify(text)}`)
      }
      opts.chaosSeed = value >>> 0
    } else if (raw.startsWith('--chaos-rounds=')) {
      const text = raw.slice('--chaos-rounds='.length)
      const value = Number(text)
      if (!Number.isInteger(value) || value < 1 || value > MAX_CHAOS_ROUNDS) {
        throw new UsageError(`--chaos-rounds 需要 1..${MAX_CHAOS_ROUNDS} 的整数，收到 ${JSON.stringify(text)}`)
      }
      opts.chaosRounds = value
    } else if (raw.startsWith('--chaos-concurrency=')) {
      const text = raw.slice('--chaos-concurrency='.length)
      const value = Number(text)
      if (!Number.isInteger(value) || value < 2 || value > MAX_CHAOS_CONCURRENCY) {
        throw new UsageError(
          `--chaos-concurrency 需要 2..${MAX_CHAOS_CONCURRENCY} 的整数（要能一半正常一半失败），收到 ${JSON.stringify(text)}`
        )
      }
      opts.chaosConcurrency = value
    } else {
      throw new UsageError(`未知参数: ${raw}`)
    }
  }
  return opts
}

/**
 * 展开「实际要跑」的 phase：选中的 phase + 它的前置（env 永远是前置；teardown 也永远跑，
 * 因为它是「完全虚拟」的核心证据，不能因为 --only 就跳过；boot 是 sweep/parity/soak/dwell
 * 的前置，因为 import 必须发生在 installEnv 之后）。
 */
function expandNeeded(selected) {
  const needed = new Set(selected)
  needed.add('env')
  needed.add('teardown')
  let grew = true
  while (grew) {
    grew = false
    for (const phase of PHASES) {
      if (!needed.has(phase.name)) continue
      for (const requirement of phase.requires ?? []) {
        if (!needed.has(requirement)) {
          needed.add(requirement)
          grew = true
        }
      }
    }
  }
  return needed
}

// ---------------------------------------------------------------------------
// 资源计数（soak 的泄漏判据）
// ---------------------------------------------------------------------------

/** `process.getActiveResourcesInfo()` → `{Kind: count}`（只含还在活动句柄里的种类）。 */
function countResources() {
  const counts = {}
  for (const kind of process.getActiveResourcesInfo()) counts[kind] = (counts[kind] ?? 0) + 1
  return counts
}

function resourceDelta(before, after) {
  const delta = {}
  for (const kind of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const change = (after[kind] ?? 0) - (before[kind] ?? 0)
    if (change !== 0) delta[kind] = change
  }
  return delta
}

// ---------------------------------------------------------------------------
// soak 的内存基线判定（纯函数；单测直接 import，不要复制这里的逻辑）
// ---------------------------------------------------------------------------

/** 中位数：空数组返回 0（调用方先用 samples 数量判断有没有可比的数据）。偶数个取中间两个均值。 */
export function median(values) {
  const list = Array.isArray(values) ? values.filter((value) => Number.isFinite(value)) : []
  if (list.length === 0) return 0
  const sorted = [...list].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** `--mem-every` 的生效值：显式给了就用它，否则 max(1, floor(cycles/20))。 */
export function resolveMemEvery(cycles, requested) {
  if (Number.isInteger(requested) && requested > 0) return requested
  const total = Number.isInteger(cycles) && cycles > 0 ? cycles : 1
  return Math.max(1, Math.floor(total / DEFAULT_MEM_EVERY_DIVISOR))
}

/**
 * 采样点（1-based 的 cycle 序号）：每 `memEvery` 轮采一次 —— 第 N 个 cycle 结束后采。
 * `--soak=8 --mem-every=4` → [4, 8]，即 2 个采样点（判定至少要 2 个点才有趋势可言）。
 */
export function memSampleCycles(cycles, memEvery) {
  const total = Number.isInteger(cycles) && cycles > 0 ? cycles : 0
  const step = resolveMemEvery(total, memEvery)
  const points = []
  for (let cycle = 1; cycle <= total; cycle += 1) {
    if (cycle % step === 0) points.push(cycle)
  }
  return points
}

/**
 * 内存趋势判定（纯函数，单测喂合成采样）。
 *
 * `samples`：`[{heapUsed, rss}, ...]`，按 cycle 升序（只留数字，不持有 memoryUsage() 返回对象）。
 * 取**前 1/4 采样**与**后 1/4 采样**（各至少 1 个点）的 heapUsed 中位数比较，避开单点噪声；
 * 两条阈值**同时**满足才判泄漏：
 *   1. `growthBytes > MEMSOAK_ABS`（24 MiB 绝对量）；
 *   2. `growthRatio > MEMSOAK_REL`（相对头部中位数 50%）。
 * 采样点 < 2 时没有趋势可言（`samples` 会报出来），一律不判泄漏。
 */
export function memoryVerdict(samples) {
  const heap = []
  const rss = []
  for (const sample of Array.isArray(samples) ? samples : []) {
    if (Number.isFinite(sample?.heapUsed) && Number.isFinite(sample?.rss)) {
      heap.push(sample.heapUsed)
      rss.push(sample.rss)
    }
  }
  const count = heap.length
  const quarter = Math.max(1, Math.ceil(count / MEM_QUARTERS))
  // 取整到字节：中位数在偶数窗口下是 x.5，取整后 base/tail/growth 才自洽（growth = tail - base）。
  const base = count > 0 ? Math.round(median(heap.slice(0, quarter))) : 0
  const tail = count > 0 ? Math.round(median(heap.slice(-quarter))) : 0
  const rssBase = count > 0 ? Math.round(median(rss.slice(0, quarter))) : 0
  const rssTail = count > 0 ? Math.round(median(rss.slice(-quarter))) : 0
  const growthBytes = tail - base
  const growthRatio = base > 0 ? growthBytes / base : 0
  const leak = count >= 2 && growthBytes > MEMSOAK_ABS && growthRatio > MEMSOAK_REL
  return { samples: count, base, tail, growthBytes, growthRatio, rssBase, rssTail, leak }
}

/** `memoryVerdict()` 结果 → `--json` 的 `soak.memory`（全是数字，字段名按文档 §2）。 */
export function memoryReport(verdict) {
  return {
    base: verdict.base,
    tail: verdict.tail,
    growthBytes: verdict.growthBytes,
    growthRatio: verdict.growthRatio,
    rssBase: verdict.rssBase,
    rssTail: verdict.rssTail,
    samples: verdict.samples
  }
}

// ---------------------------------------------------------------------------
// chaos 的固定种子 PRNG（纯函数；单测直接 import，不复制算法）
// ---------------------------------------------------------------------------

/**
 * 32 位 mulberry32 PRNG。返回的序列只由 seed 决定：同一 seed 逐位相同、不同 seed 不同，
 * 因此 chaos phase 的注入计划（哪条路由、混合并发里哪一半失败）完全可复现。
 *
 * **禁止 `Math.random()`**：故障注入是门禁的一部分，结果不许随运气变；也不许依赖耗时/
 * 请求完成顺序（随机只用于**选路**，断言与判定都不看时间）。
 *
 * @param {number} seed 0..0xFFFFFFFF 的整数
 */
export function createChaosRandom(seed) {
  const initial = Number(seed)
  if (!Number.isInteger(initial) || initial < 0 || initial > 0xffffffff) {
    throw new TypeError(`chaos seed 需要 0..4294967295 的整数，收到 ${JSON.stringify(seed)}`)
  }
  let state = initial >>> 0
  const nextUint32 = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
  return {
    seed: initial >>> 0,
    nextUint32,
    /** [0, maxExclusive) 的整数；maxExclusive 必须是正整数。 */
    int(maxExclusive) {
      if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
        throw new TypeError(`chaos random.int 需要正整数上限，收到 ${JSON.stringify(maxExclusive)}`)
      }
      return nextUint32() % maxExclusive
    },
    /** 不放回地打乱列表副本（Fisher-Yates）：用来挑互不重复的路由，避免并发注入串味。 */
    shuffle(list) {
      const copy = [...list]
      for (let index = copy.length - 1; index > 0; index -= 1) {
        const swap = nextUint32() % (index + 1)
        const value = copy[index]
        copy[index] = copy[swap]
        copy[swap] = value
      }
      return copy
    }
  }
}

// ---------------------------------------------------------------------------
// http / 载体小工具
// ---------------------------------------------------------------------------

/**
 * 走真 loopback 取一条路由。带 `connection: close`：不留下 undici keep-alive 的空闲
 * 连接，soak 的基线才不会被前一个 phase 的池化连接干扰（否则那些 socket 会在 soak
 * 中途按 4s keep-alive 自己关掉，资源计数出现无意义的 -1/-2）。
 */
async function httpGet(host, path) {
  const { status } = await httpGetDetailed(host, path)
  return status
}

/** 同 httpGet，但连 body 一起读回来（load 的 5xx 证据要 `path + status + body 前 200 字符`）。 */
async function httpGetDetailed(host, path) {
  const response = await fetch(`http://127.0.0.1:${host.port}${path}`, {
    headers: { connection: 'close' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
  // 必须把 body 读完：不读的话 socket 不算释放，计数会飘。
  let body = ''
  try {
    body = await response.text()
  } catch {
    body = ''
  }
  return { status: response.status, body }
}

async function connectionGet(host, path) {
  const { status } = await connectionGetDetailed(host, path)
  return status
}

/** 同 connectionGet，但连 body 一起读回来（双载体并发混合里桌面侧也要能记 5xx 证据）。 */
async function connectionGetDetailed(host, path) {
  const response = await host.connectionFetch(path.startsWith('/api/') ? path : `/api${path}`)
  let body = ''
  try {
    body = await response.text()
  } catch {
    body = ''
  }
  return { status: response.status, body }
}

/**
 * 等 socket 的 `close` 事件（而不是 `destroyed`/`closed` 标志）。
 *
 * `destroy()` 会**同步**把 `destroyed`/`closed` 置为 true，但 `close` 事件（以及句柄从
 * `getActiveResourcesInfo()` 里消失）是之后由事件循环异步补上的。旧逻辑在 response `end`
 * 时看到 `socket.destroyed === true` 就直接返回，正好落在这个「已置标志、`close` 还没发」
 * 的窗口里：把还没释放的 socket 当成已释放，负载下下一次采样就抓到 `TCPSocketWrap`，
 * write 残留误红（本函数就是这道竞态的正面回归锁）。
 *
 * 必须在 `close` 可能发生**之前**调用（writeRequest 在拿到 response headers 时就挂监听），
 * 否则会漏掉已经发出的事件。`socket` 为空（无连接）直接 resolve。
 */
export function awaitSocketClose(socket) {
  if (!socket) return Promise.resolve()
  return new Promise((resolve) => {
    socket.once('close', () => resolve())
  })
}

/**
 * write phase 的请求器：GET / POST(JSON) 都走真 loopback，并且**返回前把 socket 真的关掉**。
 *
 * 之前用全局 `fetch`（undici）：即使发 `connection: close`，undici 仍把连接放进 keep-alive
 * 池，socket 和它的超时计时器要等事件循环稍后异步释放——write 结尾只 sleep(50) 单次采样时，
 * 负载下就会抓到孤零零的 `TCPSocketWrap:1`/`Timeout:N`，把「写没回基线」误判成产品 bug
 * （实测复现，见 docs/sandbox-testing.md §5.3）。这里改用 `node:http` + 一次性 agent
 * （keepAlive:false）+ `Connection: close`，response 结束后显式 `socket.destroy()` 并等
 * socket 的 `close` 事件再 resolve：请求器返回时连接**已经关了**，而不是「还在关」。
 * body 必须读完（不读 socket 不算释放）。失败原样抛出（phase 收口成「哪条路由、发了什么、
 * 期望什么、实际什么」）。
 */
async function writeRequest(host, path, { method = 'GET', body } = {}) {
  const payload = method === 'POST' ? JSON.stringify(body ?? {}) : null
  const headers =
    method === 'POST'
      ? { connection: 'close', 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
      : { connection: 'close' }
  // 一次请求一个 agent（keepAlive:false）：不复用连接；finally 里 destroy 兜底。
  const agent = new http.Agent({ keepAlive: false, maxSockets: 1 })
  let timer = null
  try {
    return await new Promise((resolve, reject) => {
      let settled = false
      const settle = (fn, value) => {
        if (settled) return
        settled = true
        fn(value)
      }
      const req = http.request({ host: '127.0.0.1', port: host.port, path, method, headers, agent }, (res) => {
        // 在 headers 阶段就挂 close 监听：`close` 可能比 response `end` 更早发，晚挂会漏。
        const socket = res.socket
        const socketClosed = awaitSocketClose(socket)
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          text += chunk
        })
        res.on('error', (error) => settle(reject, error))
        res.on('end', () => {
          const status = res.statusCode ?? 0
          let json = null
          try {
            json = JSON.parse(text)
          } catch {
            json = null
          }
          const result = { status, text, json }
          // 关键：即使 `socket.destroyed` / `closed` 已经是 true，也要等 `close` 事件再 resolve；
          // 认标志就返回会把「句柄还没释放」的 socket 当成已关（这正是负载下 write 误红的根因）。
          if (socket && !socket.destroyed) socket.destroy()
          socketClosed.then(() => settle(resolve, result))
        })
      })
      req.on('error', (error) => settle(reject, error))
      timer = setTimeout(() => {
        req.destroy(new Error(`write 请求超时 > ${REQUEST_TIMEOUT_MS}ms`))
      }, REQUEST_TIMEOUT_MS)
      req.end(payload ?? undefined)
    })
  } finally {
    if (timer) clearTimeout(timer)
    agent.destroy()
  }
}

function methodList(methods) {
  return Array.isArray(methods) ? methods.map((method) => String(method).toUpperCase()) : []
}

/** `methods` 缺省（ANY）或包含 GET 才主动发 GET；其余算「非 GET 路由」。 */
function isGetAllowed(methods) {
  const list = methodList(methods)
  return list.length === 0 || list.includes('GET')
}

function requireHost(state) {
  if (!state.host) throw new PhaseError('假宿主未建立（boot 没跑或没跑成）')
  return state.host
}

/**
 * 固定宽度并发池：`width` 个 worker 从共享游标里取下一个下标，直到取完。
 * 纯 async、不建 timer 或句柄；worker 抛错会让 Promise.all reject，由 phase 捕获成 fail。
 */
async function runPool(items, width, worker) {
  let cursor = 0
  const size = Math.max(1, Math.min(width, items.length))
  const runners = []
  for (let slot = 0; slot < size; slot += 1) {
    runners.push(
      (async () => {
        while (true) {
          const index = cursor
          cursor += 1
          if (index >= items.length) return
          await worker(items[index], index)
        }
      })()
    )
  }
  await Promise.all(runners)
}

/**
 * `close()` 之后再打一条请求：只接受「连接被拒」或 404。
 * 2s 硬超时兜底挂起（`kind:'timeout'`），由 load 标成 closed-hang。
 */
async function probeAfterClose(port, path) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(CLOSED_REQUEST_TIMEOUT_MS)
    })
    const status = response.status
    await response.arrayBuffer().catch(() => {})
    return { kind: 'status', status }
  } catch (error) {
    if (error.name === 'TimeoutError') return { kind: 'timeout' }
    return { kind: 'refused', error: stringify(error) }
  }
}

/**
 * 打一条「被注入的」请求，把结束方式归一成可断言的形状（chaos phase 用）：
 *   {kind:'response', status, body}     完整拿到了响应（被注入 throw 时应是 500 + JSON）
 *   {kind:'body-error', status, error}  响应头到了、body 读一半断流（半截响应的预期形状）
 *   {kind:'request-error', error}       连接层失败（传输被掐断的预期形状）
 *   {kind:'timeout', error}             `timeoutMs` 内没 settle（必须记 `timeouts`，不是 pass）
 * 所有分支都在硬超时内 settle，绝不把驱动挂死；超时默认 2s（CHAOS_SETTLE_TIMEOUT_MS）。
 */
async function chaosRequest(host, path, timeoutMs = CHAOS_SETTLE_TIMEOUT_MS) {
  const startedAt = Date.now()
  try {
    const response = await fetch(`http://127.0.0.1:${host.port}${path}`, {
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(timeoutMs)
    })
    try {
      const body = await response.text()
      return { kind: 'response', status: response.status, body, ms: Date.now() - startedAt }
    } catch (error) {
      return {
        kind: 'body-error',
        status: response.status,
        error: stringify(error),
        ms: Date.now() - startedAt
      }
    }
  } catch (error) {
    const timeout = error.name === 'TimeoutError' || error.name === 'AbortError'
    return {
      kind: timeout ? 'timeout' : 'request-error',
      error: stringify(error),
      ms: Date.now() - startedAt
    }
  }
}

/** 把 chaos 断言失败收口成一条能定位的消息：哪一类注入、哪条路径、期望/实际各是什么。 */
function formatChaosFailure(chaos) {
  const parts = []
  if (chaos.escapes.length > 0) {
    parts.push(`进程级未处理异常逃逸 ${chaos.escapes.length} 条: ${JSON.stringify(chaos.escapes.slice(0, 5))}`)
  }
  if (chaos.timeouts.length > 0) {
    parts.push(
      `注入后 ${CHAOS_SETTLE_TIMEOUT_MS}ms 内没 settle ${chaos.timeouts.length} 条（疑似 hang）: ` +
        `${JSON.stringify(chaos.timeouts.slice(0, 5))}`
    )
  }
  if (chaos.mismatched.length > 0) {
    parts.push(
      `断言不符 ${chaos.mismatched.length} 条（注入类别/路径/期望/实际）: ${JSON.stringify(chaos.mismatched.slice(0, 10))}`
    )
  }
  return `chaos 断言失败: ${parts.join('；')}`
}

// ---------------------------------------------------------------------------
// 真环境零改动：strict 一次，已知 state.json / bridge.json 抖动才走显式排除
// ---------------------------------------------------------------------------

/**
 * 已知抖动的文件名。必须与 `KNOWN_STATE_JITTER` 保持一致：正则决定「哪些 diff
 * 算已知」，这份清单决定「重新比对时排除谁」。两处漏一处就会出现「第一次判定
 * 是已知抖动、第二次严格比对仍然报同一个 diff」的自相矛盾失败。
 */
const KNOWN_JITTER_FILES = ['state.json', 'bridge.json']

function checkRealState(before) {
  const first = verifyRealStateUnchanged(before)
  if (first.ok) {
    return { ok: true, diffs: [], target: first.target, ignored: first.ignored, jitter: false, attempts: 1 }
  }
  const knownJitter = first.diffs.length > 0 && first.diffs.every((diff) => KNOWN_STATE_JITTER.test(diff))
  if (!knownJitter) {
    return { ok: false, diffs: first.diffs, target: first.target, ignored: first.ignored, jitter: false, attempts: 1 }
  }
  // 已知来源：开发机上**正在跑的真 DSH 实例**持续重写自己的 state.json（每约 5s，
  // 连接健康计数）与 bridge.json（每约 10s），mtime/大小会变，和本沙箱动作无关。
  // 这里不是「放宽阈值」：把这两个文件显式排除后，**其余全部文件与整个路径集合**
  // 重新严格比对一遍；排除项、首次 diff 都写进结果和报告
  // （docs/sandbox-testing.md「已知边界 / 残余」）。
  const second = verifyRealStateUnchanged(before, {
    jittery: KNOWN_JITTER_FILES,
    atomicWrites: KNOWN_JITTER_FILES
  })
  return {
    ok: second.ok,
    diffs: second.diffs,
    target: second.target,
    ignored: second.ignored,
    atomicTemps: second.atomicTemps,
    jitter: true,
    attempts: 2,
    firstAttemptDiffs: first.diffs,
    diagnostic:
      '真 DSH 实例持续重写 ~/.dsh/ssh-remote/{state,bridge}.json（mtime/size 抖动，与沙箱无关）；' +
      '已显式排除这两个文件的 stat 比对及其严格数字 pid.ts.tmp 临时文件，其余文件与路径集合仍严格比对。'
  }
}

// ---------------------------------------------------------------------------
// phase 1: env
// ---------------------------------------------------------------------------

function runEnv(state) {
  try {
    state.sandbox = createSandbox({ keep: state.opts.keep })
    state.restore = installEnv(state.sandbox)
    // fail-closed 的关键一跳：三条隔离判据（root 在 tmpdir 下、env 指向沙箱、
    // homedir() 解析到沙箱家目录）任何一条不满足都在这里抛错 → 退出码 2，不再往下跑。
    state.sandbox.assertIsolated()
    state.before = snapshotRealState(state.sandbox.realHome)
  } catch (error) {
    throw new PreconditionError(
      `${error.code ? `[${error.code}] ` : ''}${error.message}`
    )
  }
  if (state.before.error) {
    throw new PreconditionError(`真环境快照读取失败（跑前就无法证明零改动）: ${state.before.error}`)
  }
  const snapshot = state.before.missing ? 'missing' : `${state.before.entries.length} entries`
  return [
    `root=${state.sandbox.root}`,
    `dshHome=${state.sandbox.dshHome}`,
    `realHome=${state.sandbox.realHome} (${state.sandbox.realHomeSource})`,
    `snapshot=${snapshot}`
  ].join(' ')
}

// ---------------------------------------------------------------------------
// phase 2: boot —— 真 apply() 进假宿主
// ---------------------------------------------------------------------------

async function runBoot(state) {
  const mark = LOG_TAIL.length
  let plugin
  try {
    // 必须在 installEnv 之后：`lib/index.js:27` 的 resolveDshHome() 在 import 时
    // 就把 process.env.DSH_HOME 读成了常量，import 早了会指向真 ~/.dsh。
    plugin = await import(new URL('../lib/index.js', import.meta.url).href)
  } catch (error) {
    throw new PreconditionError(`插件 import 失败: ${error.message}`)
  }
  state.plugin = plugin
  try {
    state.host = await createFakeHost()
  } catch (error) {
    throw new PreconditionError(`假宿主无法 listen 127.0.0.1: ${error.message}`)
  }
  const host = state.host
  try {
    plugin.apply(host.ctx)
  } catch (error) {
    throw new PhaseError(`真 apply(ctx) 抛错: ${error.message}`)
  }

  const carrier = (name) => host.injections.find((entry) => entry.names.includes(name))
  const unresolved = ['webServer', 'connection'].filter((name) => carrier(name)?.resolved !== true)
  if (unresolved.length > 0) {
    throw new PhaseError(
      `注入载体未 resolved: ${unresolved.join(',')}（injections=${JSON.stringify(host.injections)}）`
    )
  }
  if (!(host.routes.length > 0)) throw new PhaseError('apply() 之后 web 载体没有登记任何路由')
  if (host.effects.length === 0) {
    throw new PhaseError('apply() 没有注册 ctx.effect：close() 时插件资源不会被释放')
  }
  if (host.fatal.length > 0) {
    throw new PhaseError(`apply() 期间出现进程级 fatal: ${JSON.stringify(host.fatal)}`)
  }
  // 直接证据：插件自己打印的 dsh home 必须是沙箱里的那个（证明 import 时读的是沙箱 env）。
  const startLine = LOG_TAIL.slice(mark).find((line) => line.includes('starting (dsh home: '))
  if (!startLine) {
    throw new PhaseError(
      `apply() 没有输出 dsh home 启动行，无法证明 import 时读了沙箱 env（日志: ${LOG_TAIL.slice(mark, mark + 3).join(' | ') || '空'}）`
    )
  }
  if (!startLine.includes(state.sandbox.dshHome)) {
    throw new PhaseError(`插件解析出的 dsh home 不是沙箱: ${startLine}`)
  }
  state.bootRan = true
  const resolvedNames = host.injections
    .filter((entry) => entry.resolved)
    .map((entry) => entry.names.join(','))
    .join(' ')
  return [
    `routes=${host.routes.length}`,
    `effects=${host.effects.length}`,
    `carriers=webServer:true,connection:true`,
    `resolvedSet=[${resolvedNames}]`,
    `dshHome=sandbox`
  ].join(' ')
}

// ---------------------------------------------------------------------------
// phase 3: sweep —— 每条 GET 路由真 http 打一遍，断言没有 5xx
// ---------------------------------------------------------------------------

async function runSweep(state) {
  const host = requireHost(state)
  const sweep = { total: host.routes.length, requests: 0, ok: 0, fail: 0, statuses: {}, results: [], skipped: [] }
  state.sweep = sweep
  const getRoutes = []
  for (const route of host.routes) {
    if (isGetAllowed(route.methods)) {
      getRoutes.push(route)
    } else {
      sweep.skipped.push({
        path: route.path,
        methods: methodList(route.methods),
        reason: '非 GET 路由：不主动发写请求，方法语义由降级用例覆盖'
      })
    }
  }
  if (getRoutes.length === 0) {
    throw new PhaseError(`没有可 GET 的路由（routes=${host.routes.length}）`)
  }

  for (const route of getRoutes) {
    const startedAt = Date.now()
    sweep.requests += 1
    try {
      const status = await httpGet(host, route.path)
      sweep.results.push({ path: route.path, method: 'GET', status, ms: Date.now() - startedAt })
      sweep.statuses[status] = (sweep.statuses[status] ?? 0) + 1
      // 断言只有「没有 5xx」：400/404/405 是缺参数、未知 id、方法不符的预期拒绝。
      if (status >= 500) sweep.fail += 1
      else sweep.ok += 1
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? `timeout>${REQUEST_TIMEOUT_MS}ms` : stringify(error)
      sweep.results.push({ path: route.path, method: 'GET', status: 0, error: reason, ms: Date.now() - startedAt })
      sweep.fail += 1
    }
  }

  const http2xx = Object.keys(sweep.statuses).some((code) => Number(code) >= 200 && Number(code) < 300)
  if (sweep.fail > 0) {
    const bad = sweep.results.filter((row) => row.status === 0 || row.status >= 500).slice(0, 5)
    throw new PhaseError(`sweep 有 ${sweep.fail} 条 5xx/请求失败: ${JSON.stringify(bad)}`)
  }
  if (!http2xx) throw new PhaseError('sweep 一条 2xx 都没有：所有路由都不可用')
  const histogram = Object.entries(sweep.statuses).map(([code, count]) => `${code}:${count}`).join(',')
  return [
    `total=${sweep.total}`,
    `requests=${sweep.requests}`,
    `ok=${sweep.ok}`,
    `fail=0`,
    `skipped=${sweep.skipped.length}`,
    `statuses=${histogram}`
  ].join(' ')
}

// ---------------------------------------------------------------------------
// phase 4: parity —— 双载体对同一路由给同一状态码
// ---------------------------------------------------------------------------

async function runParity(state) {
  const host = requireHost(state)
  if (!state.sweep) throw new PhaseError('没有 sweep 结果可比对')
  const parity = { checked: 0, mismatched: [] }
  state.parity = parity
  const swept = state.sweep.results.filter((row) => typeof row.status === 'number' && row.status > 0)
  for (const row of swept) {
    try {
      const status = await connectionGet(host, `/api${row.path}`)
      parity.checked += 1
      if (status !== row.status) {
        parity.mismatched.push({ path: row.path, web: row.status, connection: status })
      }
    } catch (error) {
      parity.mismatched.push({ path: row.path, web: row.status, connection: null, error: stringify(error) })
    }
  }
  if (parity.checked === 0) throw new PhaseError('parity 没有可比对的成功请求')
  if (parity.mismatched.length > 0) {
    throw new PhaseError(
      `双载体状态码不一致 ${parity.mismatched.length} 条（web vs connection）: ` +
        `${JSON.stringify(parity.mismatched.slice(0, 8))}`
    )
  }
  return `checked=${parity.checked} mismatched=0`
}

// ---------------------------------------------------------------------------
// phase 5: write —— 在假宿主 + 沙箱 store 上做可逆写往返（真实写语义）
// ---------------------------------------------------------------------------
//
// 证明什么（每条都要求 GET 回读，不是只看 200）：
//   1. 设备：POST /ssh-remote/hosts/save 建一条 → GET /ssh-remote/hosts 看得到 →
//      POST /ssh-remote/hosts/delete → GET 回到进入前的投影。
//   2. 设置：POST /ssh-remote/settings 改 pollIntervalMs → GET /ssh-remote/settings 读回新值 →
//      改回原值 → GET 与进入前深比较一致。
//   3. 端口转发（9 条 POST-only 路由里的 1 条）：POST /ssh-remote/forwards/action op=add
//      （add 从不启动隧道，所以不需要真实 SSH）→ GET /ssh-remote/forwards 看得到 →
//      op=remove → GET 回到基线。
//   4. 设备线路：POST /ssh-remote/hosts/routes op=add → GET 看得到 → op=remove → GET 回到基线。
//   5. 幂等删除：POST /ssh-remote/transfer/cancel 对同一个不存在的任务连续两次都必须是
//      404 + JSON code=transfer-not-found（不是 500，也不是第一次 404 第二次崩）。
//   6. 错误路径：缺字段的 POST /ssh-remote/hosts/routes（没有 hostId）必须是 400 + JSON code。
//   7. 结束残留：重打全量 GET，状态码逐条与 sweep 基线一致；活动句柄与 %TEMP% 沙箱根无新增。
//
// 不证明什么：真实 SSH 下的写、并发写、不可逆操作、客户端表单。做不了可逆闭环的写路由
// 不硬做，列进 `skippedWrites`（宁少测，不许写脏）。
const WRITE_SETTLE_MS = 50
/**
 * write 结束残留判定：句柄/临时根要「回基线」可能是 OS 异步释放（负载下 socket 关得慢），
 * 所以不是 sleep 一次就下结论，而是**有界等待**——最长 2s、每 25ms 采样一次。超时仍判失败：
 * 判定标准一点没放宽，只是把「什么时候算最终结论」从「50ms 后」延到「最多 2s 内」。
 */
const WRITE_BASELINE_TIMEOUT_MS = 2000
const WRITE_BASELINE_EVERY_MS = 25
/** 残留快照里代表 %TEMP% 沙箱根数量的伪 key（不会与 getActiveResourcesInfo 的 kind 撞名）。 */
const SANDBOX_ROOT_KEY = '%TEMP% 沙箱根'

/** 写后回读的深比较：字段顺序无关；只用于 JSON 可表达的值（这里全是 GET 投影）。 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  const text = JSON.stringify(value)
  return text === undefined ? 'null' : text
}

/**
 * 一次可逆写往返的判定（纯函数，单测直接 import，不复制逻辑）。
 *
 * `record`：
 *   route                 人读的路由串（失败信息用）
 *   request               实际发出的写请求（失败信息用）
 *   writeStatus           写请求的实际状态码
 *   expectedWriteStatus   契约规定的成功码（默认 200）
 *   baseline              进入写之前的 GET 投影
 *   afterWrite            写后立刻 GET 的投影
 *   afterRestore          反操作后 GET 的投影
 *
 * 三条判定缺一不可：
 *   1. 写请求返回契约码；
 *   2. **写后回读必须与基线不同**——只验 200 而回读没变化，说明写被丢弃/没生效，判失败；
 *   3. 反操作后回读必须与基线深比较一致（写脏了状态判失败）。
 */
export function evaluateWriteRoundTrip(record = {}) {
  const {
    route = '(未命名路由)',
    writeStatus,
    expectedWriteStatus = 200,
    baseline,
    afterWrite,
    afterRestore
  } = record
  if (writeStatus !== expectedWriteStatus) {
    return { ok: false, reason: `写请求状态码期望 ${expectedWriteStatus}（路由契约），实际 ${writeStatus}` }
  }
  const base = canonicalJson(baseline)
  const written = canonicalJson(afterWrite)
  const restored = canonicalJson(afterRestore)
  if (written === base) {
    return { ok: false, reason: '写后 GET 回读与基线完全相同：副作用不可见（只验 200 是假绿）' }
  }
  if (restored !== base) return { ok: false, reason: '反操作后 GET 回读未回到基线（状态被写脏）' }
  return { ok: true, reason: '' }
}

/** 写路由没有闭环时的人读原因：按路径前缀给确切理由，未知的一律保守跳过。 */
function skippedWriteReason(path) {
  if (/^\/ssh-remote\/terminal\//u.test(path)) {
    return '需要真实 SSH PTY 会话：沙箱没有远端通道，开不出可关闭的终端，无法做可逆往返'
  }
  if (/^\/ssh-remote\/transfer\/(?:enqueue|retry)$/u.test(path)) {
    return '需要真实 SFTP 通道才能入队/重试；成功路径无法在沙箱闭环（cancel 的未知 id 幂等路径已单独断言）'
  }
  if (path === '/ssh-remote/transfer/cancel') {
    return '取消一条真实传输任务需要先有 SFTP 任务；本 phase 只断言了「同一个不存在 id 连续两次 404 + code」的幂等删除路径'
  }
  if (path === '/ssh-remote/runtime/visibility') {
    return '只改后台轮询的可见性开关，没有可回读的 GET 投影；且会启动对假事件的 SSH 轮询，不做写入'
  }
  return '需要真实远端运行时/文件系统才能完成可逆闭环，沙箱不硬做'
}

/** 设备列表的稳定投影：只留身份字段，忽略后台轮询可能改写的连接状态。 */
function projectHosts(hosts) {
  return (Array.isArray(hosts) ? hosts : [])
    .map((row) => ({
      id: String(row?.id ?? ''),
      name: String(row?.name ?? ''),
      kind: String(row?.kind ?? ''),
      host: String(row?.host ?? ''),
      port: Number(row?.port) || 0,
      username: String(row?.username ?? '')
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
}

/** 端口转发列表的稳定投影（忽略 state/boundPort/error 这些运行时字段）。 */
function projectForwards(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      id: String(row?.id ?? ''),
      direction: String(row?.direction ?? ''),
      localPort: Number(row?.localPort) || 0,
      remoteHost: String(row?.remoteHost ?? ''),
      remotePort: Number(row?.remotePort) || 0,
      label: String(row?.label ?? ''),
      autoStart: row?.autoStart === true
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
}

/** 设备线路的稳定投影（GET /ssh-remote/hosts/routes 的 wire 形状）。 */
function projectHostRoutes(payload) {
  const rows = Array.isArray(payload?.routes) ? payload.routes : []
  return {
    activeRouteId: String(payload?.activeRouteId ?? ''),
    routes: rows
      .map((row) => ({
        id: String(row?.id ?? ''),
        name: String(row?.name ?? ''),
        host: String(row?.host ?? ''),
        port: Number(row?.port) || 0,
        username: String(row?.username ?? ''),
        priority: Number(row?.priority) || 0
      }))
      .sort((left, right) => left.id.localeCompare(right.id))
  }
}

/**
 * 全量 GET 状态码分布比较（纯函数，单测直接 import）：`before`/`after` 可以是 Map，也可以是
 * `{"/path":200}` 这种普通对象。返回逐条漂移；空数组才允许报 `residue=none`。
 */
export function statusDrift(before, after) {
  const read = (value) => {
    if (value instanceof Map) return new Map(value)
    return new Map(Object.entries(value ?? {}).map(([path, status]) => [path, Number(status)]))
  }
  const expectedMap = read(before)
  const actualMap = read(after)
  const drift = []
  for (const [path, expected] of expectedMap) {
    const actual = actualMap.get(path)
    if (actual !== expected) drift.push({ path, expected, actual: actual === undefined ? 0 : actual })
  }
  return drift
}

function sandboxRootCount() {
  try {
    return readdirSync(tmpdir()).filter((name) => name.startsWith(TMP_ROOT_PREFIX)).length
  } catch {
    return 0
  }
}

/**
 * 两份 `{key: number}` 快照的差（只保留非零项）。纯函数。
 * 语义与 `resourceDelta` 相同，只是不绑定「资源」概念——句柄计数和 %TEMP% 根计数都能用。
 */
export function numericDelta(baseline, snapshot) {
  const base = baseline ?? {}
  const next = snapshot ?? {}
  const delta = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(next)])) {
    const change = (next[key] ?? 0) - (base[key] ?? 0)
    if (change !== 0) delta[key] = change
  }
  return delta
}

/**
 * 有界等待「快照回到基线」（纯函数，单测直接 import，不复制逻辑）。
 *
 * 每次 `sample()` 拿一份 `{key: number}` 快照，用 `numericDelta` 与 `baseline` 相减；
 * **全部为 0 才算回基线**。为了不被负载下 OS 异步释放句柄骗成假红，这里不是「sleep 一次
 * 再比」，而是**轮询**：最长 `timeoutMs`，每 `everyMs` 采样一次。
 *
 * 只有超时仍不干净才返回 `clean:false`——**判定标准不变**（超时仍然失败），只是把「什么
 * 时候算最终结论」从单次采样延到有界窗口；真实泄漏在 2s 后仍未回基线一样会红。
 *
 * 返回 `{ clean, attempts, lastDelta, firstCleanAtMs, elapsedMs }`：
 *   - `attempts`：采样了多少次；
 *   - `lastDelta`：最后一次采样的 delta（超时时即「最后还差什么」，可诊断）；
 *   - `firstCleanAtMs`：第一次采到干净的时刻（相对开始，毫秒）；从未干净则 `null`。
 * 注入 `now`/`sleep` 便于单测不需要真等待。
 */
export async function waitForBaseline({
  sample,
  baseline,
  timeoutMs = WRITE_BASELINE_TIMEOUT_MS,
  everyMs = WRITE_BASELINE_EVERY_MS,
  now = () => Date.now(),
  sleep: sleepFn = sleep
} = {}) {
  if (typeof sample !== 'function') throw new TypeError('waitForBaseline 需要 sample 函数')
  const startMs = now()
  let attempts = 0
  let lastDelta = {}
  let firstCleanAtMs = null
  for (;;) {
    attempts += 1
    const snapshot = (await sample()) ?? {}
    lastDelta = numericDelta(baseline, snapshot)
    const elapsedMs = now() - startMs
    if (Object.keys(lastDelta).length === 0) {
      if (firstCleanAtMs === null) firstCleanAtMs = elapsedMs
      return { clean: true, attempts, lastDelta, firstCleanAtMs, elapsedMs }
    }
    if (elapsedMs >= timeoutMs) {
      return { clean: false, attempts, lastDelta, firstCleanAtMs: null, elapsedMs }
    }
    await sleepFn(Math.min(everyMs, Math.max(0, timeoutMs - elapsedMs)))
  }
}

async function runWrite(state) {
  const host = requireHost(state)
  if (!state.sweep) throw new PhaseError('没有 sweep 基线，write 无法证明「结束后全量 GET 分布与进入前一致」')

  // sweep 的逐条状态码就是进入 write 前的 GET 基线（parity 只加打了 connection 载体，
  // 不改 web 状态码；write 自己会先等一小段，让上一个 phase 的 close 尾包收干净）。
  const getBaseline = new Map()
  for (const row of state.sweep.results) {
    if (typeof row.status === 'number' && row.status > 0) getBaseline.set(row.path, row.status)
  }
  if (getBaseline.size === 0) throw new PhaseError('sweep 基线为空，write 没有可回读的 GET')

  await sleep(WRITE_SETTLE_MS)
  const resourcesBefore = countResources()
  const rootsBefore = sandboxRootCount()
  const write = {
    created: 0,
    updated: 0,
    deleted: 0,
    roundTrips: 'pending',
    loops: [],
    skippedWrites: [],
    residue: 'pending',
    checks: []
  }
  state.write = write

  const getJson = async (path) => {
    const response = await writeRequest(host, path)
    if (response.status < 200 || response.status >= 300 || !response.json) {
      throw new PhaseError(`write 前置 GET 失败: GET ${path} → ${response.status} ${response.text.slice(0, 200)}`)
    }
    return response.json
  }
  const loop = (record) => {
    const verdict = evaluateWriteRoundTrip(record)
    if (!verdict.ok) {
      throw new PhaseError(
        `write 断言失败 [${record.route}]: ${verdict.reason}；请求=${record.request ?? '(GET)'}；` +
          `期望=${record.expectedWriteStatus ?? 200}；实际=${record.writeStatus}；` +
          `基线=${canonicalJson(record.baseline)}；写后=${canonicalJson(record.afterWrite)}；` +
          `还原后=${canonicalJson(record.afterRestore)}`
      )
    }
    write.loops.push({ route: record.route, readBack: record.readBack })
    return true
  }
  const mustBe = (label, condition, detail) => {
    if (!condition) throw new PhaseError(`write 断言失败 [${label}]: ${detail}`)
    write.checks.push(label)
  }

  // ── 1) 设置：改一个可回读的设置项 → 读回新值 → 改回原值 → 读回原值 ──────────────
  const settingsBefore = (await getJson('/ssh-remote/settings')).settings
  const pollBefore = Number(settingsBefore?.pollIntervalMs)
  const pollNext = pollBefore === 7777 ? 7778 : 7777
  const settingsWrite = await writeRequest(host, '/ssh-remote/settings', {
    method: 'POST',
    body: { settings: { pollIntervalMs: pollNext } }
  })
  const settingsAfter = (await getJson('/ssh-remote/settings')).settings
  mustBe(
    'settings.pollIntervalMs 回读新值',
    Number(settingsAfter?.pollIntervalMs) === pollNext && canonicalJson(settingsAfter) !== canonicalJson(settingsBefore),
    `POST /ssh-remote/settings {pollIntervalMs:${pollNext}} 后 GET 回读=${JSON.stringify(settingsAfter?.pollIntervalMs)}，基线=${JSON.stringify(pollBefore)}`
  )
  const settingsRestore = await writeRequest(host, '/ssh-remote/settings', {
    method: 'POST',
    body: { settings: { pollIntervalMs: pollBefore } }
  })
  const settingsRestored = (await getJson('/ssh-remote/settings')).settings
  loop({
    route: 'POST /ssh-remote/settings',
    request: JSON.stringify({ settings: { pollIntervalMs: pollNext } }),
    writeStatus: settingsWrite.status,
    expectedWriteStatus: 200,
    baseline: settingsBefore,
    afterWrite: settingsAfter,
    afterRestore: settingsRestored,
    readBack: 'GET /ssh-remote/settings（settings.pollIntervalMs）'
  })
  mustBe(
    'settings 还原请求 200',
    settingsRestore.status === 200,
    `还原 pollIntervalMs=${pollBefore} 期望 200，实际 ${settingsRestore.status}`
  )
  write.updated += 1

  // ── 2) 设备：新建 → GET 列表可见 → 删除 → GET 回基线 ───────────────────────────
  const hostsBefore = projectHosts((await getJson('/ssh-remote/hosts')).hosts)
  // 探针设备保存为「已断开」：只影响投影，不建隧道；插件的可见性轮询
  // （`lib/index.js` 只轮询未断开、未停服务的设备）会跳过它。否则后台健康轮询会在
  // 写窗口里真的对 2222 发起 SSH 连接——真实服务在 2222 上时留下半开 socket，没人
  // 监听时也留下 1.8s 的重试 sleep，二者都会被算进 write 的「结束后活动句柄回基线」
  // 而误报成残留。
  const devicePayload = {
    host: {
      name: 'sandbox-write-probe',
      kind: 'ssh',
      host: '127.0.0.1',
      port: 2222,
      username: 'sandbox',
      auth: { kind: 'password', password: '' },
      disconnectedAt: new Date().toISOString()
    }
  }
  const deviceCreate = await writeRequest(host, '/ssh-remote/hosts/save', { method: 'POST', body: devicePayload })
  const deviceId = String(deviceCreate.json?.host?.id ?? '')
  mustBe(
    'hosts/save 创建成功',
    deviceCreate.status === 200 && deviceCreate.json?.ok === true && Boolean(deviceId),
    `POST /ssh-remote/hosts/save 期望 200 + host.id，实际 ${deviceCreate.status} ${deviceCreate.text.slice(0, 240)}`
  )
  const hostsAfterCreate = projectHosts((await getJson('/ssh-remote/hosts')).hosts)
  mustBe(
    'hosts 回读可见新设备',
    hostsAfterCreate.some((row) => row.id === deviceId),
    `GET /ssh-remote/hosts 看不到新建设备 ${deviceId}: ${JSON.stringify(hostsAfterCreate)}`
  )

  // ── 3) 端口转发（POST-only 写路由）：add 不启动隧道 → GET 可见 → remove → GET 回基线 ──
  const forwardsPath = `/ssh-remote/forwards?hostId=${encodeURIComponent(deviceId)}`
  const forwardsBefore = projectForwards((await getJson(forwardsPath)).forwards)
  const forwardPayload = {
    op: 'add',
    hostId: deviceId,
    patch: {
      direction: 'local',
      localPort: 0,
      remoteHost: '127.0.0.1',
      remotePort: 22,
      label: 'sandbox-write',
      autoStart: false
    }
  }
  const forwardAdd = await writeRequest(host, '/ssh-remote/forwards/action', { method: 'POST', body: forwardPayload })
  const forwardId = String(forwardAdd.json?.forward?.id ?? '')
  mustBe(
    'forwards/action add 创建成功',
    forwardAdd.status === 200 && forwardAdd.json?.ok === true && Boolean(forwardId),
    `POST /ssh-remote/forwards/action op=add 期望 200 + forward.id，实际 ${forwardAdd.status} ${forwardAdd.text.slice(0, 240)}`
  )
  const forwardsAfterAdd = projectForwards((await getJson(forwardsPath)).forwards)
  mustBe(
    'forwards 回读可见新规则',
    forwardsAfterAdd.some((row) => row.id === forwardId),
    `GET ${forwardsPath} 看不到新规则 ${forwardId}: ${JSON.stringify(forwardsAfterAdd)}`
  )
  const forwardRemove = await writeRequest(host, '/ssh-remote/forwards/action', {
    method: 'POST',
    body: { op: 'remove', hostId: deviceId, id: forwardId }
  })
  const forwardsRestored = projectForwards((await getJson(forwardsPath)).forwards)
  loop({
    route: 'POST /ssh-remote/forwards/action（add→remove，POST-only 写路由）',
    request: JSON.stringify(forwardPayload),
    writeStatus: forwardAdd.status,
    expectedWriteStatus: 200,
    baseline: forwardsBefore,
    afterWrite: forwardsAfterAdd,
    afterRestore: forwardsRestored,
    readBack: `GET /ssh-remote/forwards?hostId=（规则 id=${forwardId}）`
  })
  mustBe('forwards 删除请求 200', forwardRemove.status === 200, `op=remove 期望 200，实际 ${forwardRemove.status}`)
  write.created += 1
  write.deleted += 1

  // ── 4) 设备线路（GET+POST 写路由）：add → GET 可见 → remove → GET 回基线 ─────────
  const routesPath = `/ssh-remote/hosts/routes?hostId=${encodeURIComponent(deviceId)}`
  const routesBefore = projectHostRoutes(await getJson(routesPath))
  const routePayload = {
    hostId: deviceId,
    op: 'add',
    route: { name: 'sandbox-write-line', host: '127.0.0.2', port: 2222, username: 'sandbox' }
  }
  const routeAdd = await writeRequest(host, '/ssh-remote/hosts/routes', { method: 'POST', body: routePayload })
  const routeId = String(routeAdd.json?.route?.id ?? '')
  mustBe(
    'hosts/routes add 创建成功',
    routeAdd.status === 200 && routeAdd.json?.ok === true && Boolean(routeId),
    `POST /ssh-remote/hosts/routes op=add 期望 200 + route.id，实际 ${routeAdd.status} ${routeAdd.text.slice(0, 240)}`
  )
  const routesAfterAdd = projectHostRoutes(await getJson(routesPath))
  mustBe(
    'hosts/routes 回读可见新线路',
    routesAfterAdd.routes.some((row) => row.id === routeId),
    `GET ${routesPath} 看不到新线路 ${routeId}: ${JSON.stringify(routesAfterAdd)}`
  )
  const routeRemove = await writeRequest(host, '/ssh-remote/hosts/routes', {
    method: 'POST',
    body: { hostId: deviceId, op: 'remove', route: { id: routeId } }
  })
  const routesRestored = projectHostRoutes(await getJson(routesPath))
  loop({
    route: 'POST /ssh-remote/hosts/routes（add→remove）',
    request: JSON.stringify(routePayload),
    writeStatus: routeAdd.status,
    expectedWriteStatus: 200,
    baseline: routesBefore,
    afterWrite: routesAfterAdd,
    afterRestore: routesRestored,
    readBack: `GET /ssh-remote/hosts/routes?hostId=（线路 id=${routeId}）`
  })
  mustBe('hosts/routes 删除请求 200', routeRemove.status === 200, `op=remove 期望 200，实际 ${routeRemove.status}`)
  write.created += 1
  write.deleted += 1

  // ── 5) 幂等删除：对同一个「不存在的任务」连续 cancel 两次，都必须是 404 + 同一 code ──
  const missingTaskId = 'sandbox-write-no-such-task'
  const cancelFirst = await writeRequest(host, '/ssh-remote/transfer/cancel', {
    method: 'POST',
    body: { id: missingTaskId }
  })
  const cancelSecond = await writeRequest(host, '/ssh-remote/transfer/cancel', {
    method: 'POST',
    body: { id: missingTaskId }
  })
  mustBe(
    'transfer/cancel 重复删除幂等',
    cancelFirst.status === 404 &&
      cancelSecond.status === 404 &&
      cancelFirst.json?.code === 'transfer-not-found' &&
      cancelSecond.json?.code === cancelFirst.json?.code,
    `POST /ssh-remote/transfer/cancel ${missingTaskId} 两次：` +
      `${cancelFirst.status}/${JSON.stringify(cancelFirst.json?.code)}、` +
      `${cancelSecond.status}/${JSON.stringify(cancelSecond.json?.code)}（期望两次 404 + code=transfer-not-found）`
  )
  mustBe(
    'transfer/cancel 两次响应体一致',
    canonicalJson(cancelFirst.json) === canonicalJson(cancelSecond.json),
    `同一个不存在的 id 两次响应体不同：${cancelFirst.text.slice(0, 200)} vs ${cancelSecond.text.slice(0, 200)}`
  )

  // ── 6) 错误路径：缺字段的 POST 必须 400 + JSON code（不是 500、不是崩溃） ─────────
  const badWrite = await writeRequest(host, '/ssh-remote/hosts/routes', {
    method: 'POST',
    body: { op: 'add', route: { name: 'sandbox-write-missing-host' } }
  })
  mustBe(
    '缺字段 POST 400 + JSON code',
    badWrite.status === 400 && badWrite.json?.ok === false && badWrite.json?.code === 'missing-host-id',
    `POST /ssh-remote/hosts/routes 缺少 hostId 期望 400 + code=missing-host-id，` +
      `实际 ${badWrite.status} ${badWrite.text.slice(0, 240)}`
  )
  write.checks.push('error-path:missing-host-id')

  // ── 7) 反操作：删除临时设备 → 设备列表必须回到进入前的投影 ─────────────────────
  const deviceDelete = await writeRequest(host, '/ssh-remote/hosts/delete', {
    method: 'POST',
    body: { id: deviceId }
  })
  const hostsAfterDelete = projectHosts((await getJson('/ssh-remote/hosts')).hosts)
  loop({
    route: 'POST /ssh-remote/hosts/save → POST /ssh-remote/hosts/delete',
    request: JSON.stringify(devicePayload),
    writeStatus: deviceCreate.status,
    expectedWriteStatus: 200,
    baseline: hostsBefore,
    afterWrite: hostsAfterCreate,
    afterRestore: hostsAfterDelete,
    readBack: 'GET /ssh-remote/hosts（设备列表投影）'
  })
  mustBe('hosts/delete 请求 200', deviceDelete.status === 200, `POST /ssh-remote/hosts/delete 期望 200，实际 ${deviceDelete.status}`)
  write.created += 1
  write.deleted += 1
  // 到这一步四条可逆往返与幂等/错误路径都过了，才允许对外报 roundTrips=ok。
  write.roundTrips = 'ok'

  // ── 8) 做不了闭环的写路由：从真实路由表推导，逐条给出原因（不许静默漏掉） ────────
  const closedLoop = new Set([
    '/ssh-remote/hosts/save',
    '/ssh-remote/hosts/delete',
    '/ssh-remote/settings',
    '/ssh-remote/forwards/action',
    '/ssh-remote/hosts/routes'
  ])
  for (const route of host.routes) {
    if (!methodList(route.methods).includes('POST')) continue
    if (closedLoop.has(route.path)) continue
    write.skippedWrites.push({ path: route.path, reason: skippedWriteReason(route.path) })
  }

  // ── 9) 结束残留：全量 GET 状态码逐条与 sweep 基线一致 + 句柄/临时目录无新增 ───────
  const finalStatuses = new Map()
  for (const [path] of getBaseline) {
    const response = await writeRequest(host, path)
    finalStatuses.set(path, response.status)
  }
  // GET 状态分布是纯请求结果，直接比；句柄 / %TEMP% 沙箱根要「回基线」在负载下可能是 OS 异步
  // 释放（socket 关得慢），所以用有界等待（最长 2s、每 25ms 采样），而不是 sleep 一次就下结论。
  const baselineWait = await waitForBaseline({
    sample: () => ({ ...countResources(), [SANDBOX_ROOT_KEY]: sandboxRootCount() }),
    baseline: { ...resourcesBefore, [SANDBOX_ROOT_KEY]: rootsBefore }
  })
  const drift = statusDrift(getBaseline, finalStatuses)
  const residueProblems = []
  if (drift.length > 0) residueProblems.push(`GET 状态码漂移 ${drift.length} 条: ${JSON.stringify(drift.slice(0, 8))}`)
  if (!baselineWait.clean) {
    // 失败信息必须可诊断：采样了几次、最后一次还差什么、第一次采到干净是什么时候（超时时为从未）。
    const lastDelta = { ...baselineWait.lastDelta }
    const rootsChange = lastDelta[SANDBOX_ROOT_KEY]
    delete lastDelta[SANDBOX_ROOT_KEY]
    const diagnostics =
      `有界等待 ${WRITE_BASELINE_TIMEOUT_MS}ms 未回基线（采样 ${baselineWait.attempts} 次，` +
      `最后 delta=${JSON.stringify(baselineWait.lastDelta)}，` +
      `首次干净=${baselineWait.firstCleanAtMs === null ? '从未' : `${baselineWait.firstCleanAtMs}ms`}）`
    if (Object.keys(lastDelta).length > 0) residueProblems.push(`活动句柄未回基线: ${JSON.stringify(lastDelta)}；${diagnostics}`)
    if (rootsChange !== undefined && rootsChange !== 0) {
      residueProblems.push(`%TEMP% 沙箱根数量变化: ${rootsBefore} → ${rootsBefore + rootsChange}；${diagnostics}`)
    }
    if (residueProblems.length === 0) {
      // 兜底：delta 非空却既不认句柄也不认临时根（理论上不会发生），仍然失败，绝不静默放过。
      residueProblems.push(`残留未回基线: ${JSON.stringify(baselineWait.lastDelta)}；${diagnostics}`)
    }
  }
  if (residueProblems.length > 0) {
    write.residue = 'dirty'
    throw new PhaseError(`write 结束后状态不干净: ${residueProblems.join('；')}`)
  }
  write.residue = 'none'

  const skippedPaths = write.skippedWrites.map((row) => row.path)
  return [
    `created=${write.created}`,
    `updated=${write.updated}`,
    `deleted=${write.deleted}`,
    'roundTrips=ok',
    `skippedWrites=${JSON.stringify(skippedPaths)}`,
    'residue=none',
    `checks=${write.checks.length}`
  ].join(' ')
}

// ---------------------------------------------------------------------------
// phase 6: load —— 并发 GET 洪泛 / 双载体并发一致 / 注册注销竞态
// ---------------------------------------------------------------------------

async function runLoad(state) {
  const host = requireHost(state)
  if (!state.sweep) throw new PhaseError('没有 sweep 基线，load 无法逐条比对状态码')

  // 基线就是 sweep 里每条真 GET 路由的状态码；load 每轮逐条比对，漂移即竞态证据。
  const baseline = new Map()
  for (const row of state.sweep.results) {
    if (typeof row.status === 'number' && row.status > 0) baseline.set(row.path, row.status)
  }
  if (baseline.size === 0) throw new PhaseError('sweep 基线为空，load 没有可打的路由')

  const concurrency = state.opts.loadConcurrency
  const rounds = state.opts.loadRounds
  const routes = [...baseline.keys()]

  const load = {
    requests: 0,
    concurrency,
    rounds,
    statuses: {},
    mixedParityMismatched: [],
    closedHang: [],
    races: [],
    // 以下仅用于失败诊断，不进 --json 的 load 形状。
    fiveHundreds: [],
    requestErrors: [],
    churnErrors: [],
    churnCycles: 0
  }
  state.load = load

  const recordStatus = (status) => {
    load.statuses[status] = (load.statuses[status] ?? 0) + 1
  }
  const recordFiveHundred = (carrier, path, status, body) => {
    load.fiveHundreds.push({ carrier, path, status, body: String(body ?? '').slice(0, 200) })
  }
  const checkBaseline = (path, status, where) => {
    const expected = baseline.get(path)
    if (status !== expected) load.races.push({ path, where, expected, actual: status })
  }

  // 1) 并发 GET 洪泛：rounds 轮，每轮覆盖全部基线路由；最后一轮是双载体并发混合。
  for (let round = 1; round <= rounds; round += 1) {
    const mixed = round === rounds
    await runPool(routes, concurrency, async (path) => {
      if (!mixed) {
        load.requests += 1
        try {
          const { status, body } = await httpGetDetailed(host, path)
          recordStatus(status)
          if (status >= 500) recordFiveHundred('web', path, status, body)
          checkBaseline(path, status, `flood-round-${round}`)
        } catch (error) {
          const reason = error.name === 'TimeoutError' ? `timeout>${REQUEST_TIMEOUT_MS}ms` : stringify(error)
          load.requestErrors.push({ path, round, carrier: 'web', error: reason })
        }
        return
      }
      // 混合轮：同一条路由同一时刻用 web fetch 与桌面 connection 各打一次。
      load.requests += 1
      try {
        const [web, desktop] = await Promise.all([
          httpGetDetailed(host, path),
          connectionGetDetailed(host, path)
        ])
        recordStatus(web.status)
        if (web.status >= 500) recordFiveHundred('web', path, web.status, web.body)
        if (desktop.status >= 500) recordFiveHundred('connection', path, desktop.status, desktop.body)
        checkBaseline(path, web.status, `mixed-round-${round}:web`)
        checkBaseline(path, desktop.status, `mixed-round-${round}:connection`)
        if (web.status !== desktop.status) {
          load.mixedParityMismatched.push({ path, web: web.status, connection: desktop.status })
        }
      } catch (error) {
        const reason = error.name === 'TimeoutError' ? `timeout>${REQUEST_TIMEOUT_MS}ms` : stringify(error)
        load.requestErrors.push({ path, round, carrier: 'mixed', error: reason })
      }
    })
  }

  // 2) 注册/注销竞态：apply → 立刻并发打 5 条 → close → 再打同 5 条（只能 404/连接拒绝）。
  const churnPaths = [...baseline.entries()]
    .filter(([, status]) => status === 200)
    .map(([path]) => path)
    .slice(0, 5)
  for (const [path] of baseline) {
    if (churnPaths.length >= 5) break
    if (!churnPaths.includes(path)) churnPaths.push(path)
  }

  for (let cycle = 1; cycle <= LOAD_CHURN_CYCLES; cycle += 1) {
    let cycleHost = null
    try {
      cycleHost = await createFakeHost()
      state.plugin.apply(cycleHost.ctx)
      // 立刻并发打：就在 apply 返回、路由刚登记的那一刻。
      await runPool(churnPaths, churnPaths.length, async (path) => {
        try {
          const { status, body } = await httpGetDetailed(cycleHost, path)
          if (status >= 500) recordFiveHundred(`churn-${cycle}`, path, status, body)
          checkBaseline(path, status, `churn-${cycle}:apply`)
        } catch (error) {
          const reason = error.name === 'TimeoutError' ? `timeout>${REQUEST_TIMEOUT_MS}ms` : stringify(error)
          load.requestErrors.push({ path, round: `churn-${cycle}`, carrier: 'churn', error: reason })
        }
      })
    } finally {
      if (cycleHost) await cycleHost.close()
    }
    load.churnCycles += 1
    // 关闭后：只能是连接拒绝或 404；500 / 200 / 挂起都算失败。
    const port = cycleHost?.port
    for (const path of churnPaths) {
      if (typeof port !== 'number' || port <= 0) {
        load.closedHang.push({ cycle, path, kind: 'no-port' })
        continue
      }
      const outcome = await probeAfterClose(port, path)
      if (outcome.kind === 'refused') continue
      if (outcome.kind === 'timeout') {
        load.closedHang.push({ cycle, path, kind: 'hang' })
        continue
      }
      if (outcome.status === 404) continue
      load.closedHang.push({ cycle, path, kind: 'status', status: outcome.status })
    }
    if (cycleHost && (cycleHost.fatal.length > 0 || cycleHost.transportErrors.length > 0)) {
      load.churnErrors.push({
        cycle,
        fatal: cycleHost.fatal,
        transportErrors: cycleHost.transportErrors
      })
    }
  }

  // 3) 四条断言的收口：任一不满足都 fail（不许「Windows 抖动」放宽）。
  const problems = []
  if (load.fiveHundreds.length > 0) {
    problems.push(`出现 ${load.fiveHundreds.length} 条 5xx: ${JSON.stringify(load.fiveHundreds.slice(0, 5))}`)
  }
  if (load.requestErrors.length > 0) {
    problems.push(`请求失败 ${load.requestErrors.length} 条: ${JSON.stringify(load.requestErrors.slice(0, 5))}`)
  }
  if (host.fatal.length > 0) problems.push(`主宿主进程级 fatal: ${JSON.stringify(host.fatal)}`)
  if (host.transportErrors.length > 0) {
    problems.push(`主宿主 transportErrors: ${JSON.stringify(host.transportErrors)}`)
  }
  if (load.races.length > 0) {
    problems.push(`跨轮/跨载体状态码漂移 ${load.races.length} 条: ${JSON.stringify(load.races.slice(0, 8))}`)
  }
  if (load.mixedParityMismatched.length > 0) {
    problems.push(
      `双载体并发不一致 ${load.mixedParityMismatched.length} 条: ${JSON.stringify(load.mixedParityMismatched.slice(0, 8))}`
    )
  }
  if (load.closedHang.length > 0) {
    problems.push(
      `关闭后异常 ${load.closedHang.length} 条（应为 404/连接拒绝）: ${JSON.stringify(load.closedHang.slice(0, 8))}`
    )
  }
  if (load.churnErrors.length > 0) {
    problems.push(`注册/注销组出现 fatal/transportErrors: ${JSON.stringify(load.churnErrors.slice(0, 5))}`)
  }
  if (problems.length > 0) throw new PhaseError(`load 断言失败: ${problems.join('；')}`)

  const histogram = Object.entries(load.statuses).map(([code, count]) => `${code}:${count}`).join(',')
  return [
    `requests=${load.requests}`,
    `concurrency=${concurrency}`,
    `rounds=${rounds}`,
    `statuses {${histogram}}`,
    `races=${JSON.stringify(load.races)}`,
    `closedHang=${JSON.stringify(load.closedHang)}`,
    'fatal=0',
    'transportErrors=0'
  ].join(' ')
}

// ---------------------------------------------------------------------------
// phase 7: chaos —— 固定种子故障注入 + 恢复验证
// ---------------------------------------------------------------------------

/**
 * 四类注入（全部在假宿主的 `host.chaos` 钩子上做：不改插件代码，也不改既有路由的默认
 * 行为与状态码）：
 *   1. throw  处理器抛错 → 客户端必须拿到 500 + JSON 错误体（含 code）；
 *   2. abort  传输被掐断 → 请求必须以错误结束；
 *   3. half   200 头 + 半截 body 后断流 → 必须在 CHAOS_SETTLE_TIMEOUT_MS 内 settle，不许 hang；
 *   4. mixed  并发混合（一半正常、一半注入失败）→ 正常的一律拿到基线状态码（不串味）。
 * 每一类/每一轮都在**解除注入后立刻重打同一条路径**，断言恢复基线状态码；跑完断言：
 * 进程/宿主没崩、没有 unhandledRejection/uncaughtException 逃逸、注入用的 socket/timer 全部
 * 关闭、chaos 宿主 close + settle 后活动句柄回到基线 ±1。注入计划只由固定种子 PRNG 决定
 * （`createChaosRandom`），同一 seed + 参数的结果逐位可复现，**不依赖耗时/请求完成顺序**。
 *
 * 为什么用独立假宿主：主宿主（boot 建的）后面还要给 soak/dwell 用；把故障注入在它身上
 * 会把「预期的注入错误」留进 host.transportErrors，让后续 phase 把噪声当回归。独立宿主
 * 在 finally 里 close()，正好也验证「注入用的资源全关掉了」。
 */
async function runChaos(state) {
  const plugin = state.plugin
  if (!plugin) throw new PhaseError('插件未加载（chaos 需要 boot 先跑）')
  if (!state.sweep) throw new PhaseError('没有 sweep 基线，chaos 无法验证「解除注入后恢复基线状态码」')

  const baseline = new Map()
  for (const row of state.sweep.results) {
    if (typeof row.status === 'number' && row.status > 0) baseline.set(row.path, row.status)
  }
  // 注入目标刻意避开 health：它是「进程/宿主还活着」的探针，拿它当故障靶会让恢复断言
  // 变成循环论证（health 被注入成 500 后再拿 health 证明活着）。
  const targets = [...baseline.keys()].filter((path) => path !== '/ssh-remote/health')
  if (targets.length === 0) throw new PhaseError('sweep 基线里没有可注入的路由（health 除外）')

  const rounds = state.opts.chaosRounds ?? DEFAULT_CHAOS_ROUNDS
  const concurrency = state.opts.chaosConcurrency ?? DEFAULT_CHAOS_CONCURRENCY
  const seed = state.opts.chaosSeed ?? DEFAULT_CHAOS_SEED
  const random = createChaosRandom(seed)

  const chaos = {
    rounds,
    seed,
    concurrency,
    injected: { throw: 0, abort: 0, half: 0 },
    escapes: [],
    timeouts: [],
    mismatched: [],
    processAlive: false,
    recovery: 'pending'
  }
  state.chaos = chaos

  // 进程级逃逸收集：假宿主自己也有监听（记 host.fatal），驱动再挂一组独立监听；跑完必须
  // 为空，并且**一定**在 finally 里移除（否则 teardown 的 listener 基线断言会红）。
  const onUnhandledRejection = (reason) => {
    chaos.escapes.push({ kind: 'unhandledRejection', message: stringify(reason) })
  }
  const onUncaughtException = (error) => {
    chaos.escapes.push({ kind: 'uncaughtException', message: stringify(error) })
  }
  process.on('unhandledRejection', onUnhandledRejection)
  process.on('uncaughtException', onUncaughtException)

  // 基线要在「稳态」取：先给前面 phase 收干净的 TCP socket / 池化连接一个落定窗口，
  // 否则它们会在 chaos 中途自己关掉，活动句柄出现 -1/-2，被误判成注入泄漏。
  await sleep(SOAK_SETTLE_MS)
  const resourcesBefore = countResources()
  let chaosHost = null
  let resourcesAfter = resourcesBefore

  /** 从宿主自己的注入记录里汇总计数（「真的注入了」的直接证据，不是计划数）。 */
  const syncInjectedCounts = () => {
    if (!chaosHost) return 0
    let total = 0
    for (const kind of CHAOS_KINDS) {
      const count = chaosHost.chaos.injected.filter((entry) => entry.kind === kind).length
      chaos.injected[kind] = count
      total += count
    }
    return total
  }

  const recordMismatch = (where, kind, path, expected, outcome) => {
    const received =
      outcome.kind === 'response'
        ? `${outcome.status} ${String(outcome.body ?? '').slice(0, 200)}`
        : `${outcome.kind}: ${String(outcome.error ?? '').slice(0, 200)}`
    chaos.mismatched.push({ where, kind, path, expected, received })
  }

  /** 解除注入 → 同一条路径立刻重打：必须回到 sweep 基线状态码。 */
  const expectRecovered = async (where, kind, path) => {
    chaosHost.chaos.clear()
    const expected = baseline.get(path)
    const recovered = await httpGetDetailed(chaosHost, path)
    if (recovered.status !== expected) {
      chaos.mismatched.push({
        where: `${where}:recover`,
        kind,
        path,
        expected,
        received: recovered.status,
        body: String(recovered.body ?? '').slice(0, 200)
      })
    }
  }

  /** throw 的契约：500 + JSON body，且 body.code 是非空字符串。 */
  const throwContractBroken = (outcome) => {
    if (outcome.kind !== 'response' || outcome.status !== 500) return true
    try {
      const body = JSON.parse(outcome.body)
      return !body || typeof body.code !== 'string' || body.code.length === 0
    } catch {
      return true
    }
  }

  try {
    chaosHost = await createFakeHost()
    try {
      plugin.apply(chaosHost.ctx)
    } catch (error) {
      throw new PhaseError(`chaos 的假宿主上 apply() 抛错: ${error.message}`)
    }
    if (chaosHost.fatal.length > 0) {
      throw new PhaseError(`chaos 宿主 apply() 期间出现进程级 fatal: ${JSON.stringify(chaosHost.fatal)}`)
    }

    // 1) 逐轮单点注入：三类故障轮换，每轮「注入 → 断言 → 解除 → 恢复基线」。
    for (let index = 0; index < rounds; index += 1) {
      const kind = CHAOS_KINDS[index % CHAOS_KINDS.length]
      const path = targets[random.int(targets.length)]
      const where = `round-${index + 1}`
      chaosHost.chaos.clear()
      chaosHost.chaos.arm(kind, path, 1)
      const injectedBefore = syncInjectedCounts()
      const outcome = await chaosRequest(chaosHost, path)
      if (syncInjectedCounts() !== injectedBefore + 1) {
        chaos.mismatched.push({ where, kind, path, expected: 'one-injection', received: 'none' })
      }
      if (outcome.kind === 'timeout') {
        chaos.timeouts.push({
          where,
          kind,
          path,
          error: String(outcome.error ?? '').slice(0, 200),
          ms: outcome.ms
        })
      } else if (kind === 'throw') {
        if (throwContractBroken(outcome)) recordMismatch(where, kind, path, '500 + JSON{code}', outcome)
      } else if (kind === 'abort') {
        // 传输被掐断 → 请求必须以错误结束；拿到正常响应说明注入没生效。
        if (outcome.kind !== 'request-error') recordMismatch(where, kind, path, 'request-error', outcome)
      } else if (outcome.kind !== 'body-error') {
        // 半截响应 → 响应头到了、body 读一半断流（body-error）；整体失败也算「不 hang」。
        // 唯一的失败形状是完整读到 200 body：说明半截注入没生效。
        recordMismatch(where, kind, path, 'truncated-body（head 到、body 断流，且不 hang）', outcome)
      }
      await expectRecovered(where, kind, path)
    }

    // 2) 并发混合：一半正常、一半注入失败，断言正常请求一条都没被误伤（不串味）。
    //    正常/失败各取**互不重复**的路由（PRNG 洗牌后切片）：注入按 path 命中，路由不重叠
    //    才能让「正常请求拿到 5xx」只可能是串味，而不是注入计划本身。
    const failCount = Math.max(1, Math.floor(concurrency / 2))
    const normalCount = concurrency - failCount
    const picks = random.shuffle(targets)
    if (picks.length < normalCount + failCount) {
      throw new PhaseError(`可注入路由不够分（${picks.length} < ${normalCount + failCount}）`)
    }
    const normalPaths = picks.slice(0, normalCount)
    const failPaths = picks.slice(normalCount, normalCount + failCount)
    // 失败的一半在 throw/abort 间轮换：混合并发里同时验证 500 与连接错误两种失败。
    const failKinds = failPaths.map((_, index) => (index % 2 === 0 ? 'throw' : 'abort'))
    chaosHost.chaos.clear()
    for (let index = 0; index < failPaths.length; index += 1) {
      chaosHost.chaos.arm(failKinds[index], failPaths[index], 1)
    }
    const injectedBeforeMixed = syncInjectedCounts()
    const tasks = [
      ...normalPaths.map((path) => ({ role: 'normal', path })),
      ...failPaths.map((path, index) => ({ role: 'fail', kind: failKinds[index], path }))
    ]
    // 正常/失败交错并发发出：任何「按连接/按顺序」的串味都会让正常请求拿到 5xx 或断连。
    const outcomes = new Map()
    await runPool(tasks, concurrency, async (task) => {
      outcomes.set(task.path, await chaosRequest(chaosHost, task.path))
    })
    if (syncInjectedCounts() !== injectedBeforeMixed + failPaths.length) {
      chaos.mismatched.push({
        where: 'mixed:injected',
        expected: failPaths.length,
        received: syncInjectedCounts() - injectedBeforeMixed
      })
    }
    for (const task of tasks) {
      const outcome = outcomes.get(task.path)
      if (!outcome) {
        chaos.mismatched.push({
          where: 'mixed',
          role: task.role,
          path: task.path,
          expected: 'settled',
          received: 'missing'
        })
        continue
      }
      if (outcome.kind === 'timeout') {
        chaos.timeouts.push({
          where: 'mixed',
          kind: task.kind ?? 'normal',
          path: task.path,
          error: String(outcome.error ?? '').slice(0, 200),
          ms: outcome.ms
        })
        continue
      }
      if (task.role === 'normal') {
        const expected = baseline.get(task.path)
        if (outcome.kind !== 'response' || outcome.status !== expected) {
          recordMismatch('mixed:normal', 'normal', task.path, expected, outcome)
        }
        continue
      }
      if (task.kind === 'throw') {
        if (throwContractBroken(outcome)) recordMismatch('mixed:throw', 'throw', task.path, '500 + JSON{code}', outcome)
      } else if (outcome.kind !== 'request-error') {
        recordMismatch('mixed:abort', 'abort', task.path, 'request-error', outcome)
      }
    }
    // 解除注入 → 混合批次的每条路径（正常的 + 失败的）都必须立刻回到基线。
    chaosHost.chaos.clear()
    for (const task of tasks) {
      const expected = baseline.get(task.path)
      const recovered = await httpGetDetailed(chaosHost, task.path)
      if (recovered.status !== expected) {
        chaos.mismatched.push({
          where: 'mixed:recover',
          kind: task.kind ?? 'normal',
          path: task.path,
          expected,
          received: recovered.status,
          body: String(recovered.body ?? '').slice(0, 200)
        })
      }
    }

    // 3) 进程/宿主存活：还能正常应答 health；宿主侧没有「注入以外的」传输错误。
    //    throw 注入会记一条 `chaos:` 前缀的 transportError（它真的抛了），是预期内的；
    //    其余任何 transportError（意外 5xx/解析错误/中断）都算失败。
    if (chaosHost.fatal.length > 0) {
      chaos.mismatched.push({ where: 'host:fatal', expected: '[]', received: JSON.stringify(chaosHost.fatal) })
    }
    const unexpectedTransportErrors = chaosHost.transportErrors.filter(
      (entry) => !/^chaos:/u.test(String(entry.message ?? ''))
    )
    if (unexpectedTransportErrors.length > 0) {
      chaos.mismatched.push({
        where: 'host:transportErrors',
        expected: '只有 chaos: 注入记录',
        received: JSON.stringify(unexpectedTransportErrors.slice(0, 5))
      })
    }
    const health = await httpGetDetailed(chaosHost, '/ssh-remote/health')
    if (health.status !== 200) {
      chaos.mismatched.push({
        where: 'alive:health',
        path: '/ssh-remote/health',
        expected: 200,
        received: health.status
      })
    }
  } finally {
    process.off('unhandledRejection', onUnhandledRejection)
    process.off('uncaughtException', onUncaughtException)
    if (chaosHost) {
      try {
        chaosHost.chaos.clear()
      } catch {
        // host 已释放
      }
      await chaosHost.close()
    }
    await sleep(SETTLE_MS)
    resourcesAfter = countResources()
  }

  // 4) 不泄漏：chaos 宿主 close + settle 之后，活动句柄回到基线 ±1（注入用的 timer/socket
  //    必须全关；轮数再多也不许每轮漏一个句柄）。
  const resourceDeltaAfter = resourceDelta(resourcesBefore, resourcesAfter)
  const overThreshold = Object.entries(resourceDeltaAfter).filter(([, change]) => Math.abs(change) > 1)
  if (overThreshold.length > 0) {
    chaos.mismatched.push({
      where: 'resources',
      expected: 'chaos 宿主 close 后回到基线 ±1',
      received: JSON.stringify(resourceDeltaAfter)
    })
  }

  chaos.processAlive = chaosHost ? chaosHost.fatal.length === 0 && chaos.escapes.length === 0 : false
  chaos.recovery = chaos.mismatched.length === 0 && chaos.timeouts.length === 0 ? 'ok' : 'failed'
  if (chaos.mismatched.length > 0 || chaos.timeouts.length > 0) {
    throw new PhaseError(formatChaosFailure(chaos))
  }

  const injected = chaos.injected
  return [
    `rounds=${rounds}`,
    `seed=${seed}`,
    `injected={throw:${injected.throw},abort:${injected.abort},half:${injected.half}}`,
    'processAlive=true',
    'recovery=ok',
    `escapes=${JSON.stringify(chaos.escapes)}`,
    `timeouts=${JSON.stringify(chaos.timeouts)}`,
    `resourceDelta=${JSON.stringify(resourceDeltaAfter)}`
  ].join(' ')
}

// ---------------------------------------------------------------------------
// phase 8: soak —— 反复 apply → 请求 → close，资源计数回到基线 ±1
// ---------------------------------------------------------------------------

async function runSoak(state) {
  const host = requireHost(state)
  const cycles = state.opts.soak
  // 内存采样间隔：默认 max(1, floor(cycles/20))；采样点序列与判定都是可导出的纯函数
  // （memSampleCycles / memoryVerdict），单测直接喂合成数据，不复制逻辑。
  const memEvery = resolveMemEvery(cycles, state.opts.memEvery)
  // 基线在 soak 开始时取：sweep/parity 用 connection:close 收干净了，boot 宿主还剩
  // 自己的 TCPServerWrap，属于「稳态」，不该被算成泄漏。
  await sleep(SOAK_SETTLE_MS)
  const baseline = countResources()
  const soak = {
    cycles,
    memEvery,
    baseline,
    leaks: [],
    release: null,
    sequence: [],
    // 只留数字：绝不把 memoryUsage() 返回的对象留在数组里（那本身就是一块常驻内存）。
    memSamples: []
  }
  state.soak = soak
  let completed = 0

  for (let index = 0; index < cycles; index += 1) {
    const before = countResources()
    let cycleHost = null
    try {
      cycleHost = await createFakeHost()
      state.plugin.apply(cycleHost.ctx)
      const health = await httpGet(cycleHost, '/ssh-remote/health')
      if (health !== 200) throw new PhaseError(`soak 第 ${index + 1} 轮 health 不是 200: ${health}`)
      const missing = await httpGet(cycleHost, `/ssh-remote/__sandbox_missing_${index}`)
      if (missing !== 404) throw new PhaseError(`soak 第 ${index + 1} 轮未知路径不是 404: ${missing}`)
      const bridged = await connectionGet(cycleHost, '/api/ssh-remote/health')
      if (bridged !== 200) throw new PhaseError(`soak 第 ${index + 1} 轮 connection 载体 health 不是 200: ${bridged}`)
    } finally {
      if (cycleHost) await cycleHost.close()
      await sleep(SOAK_SETTLE_MS)
    }
    completed += 1
    // 采样点放在 settle 之后：本轮 detached 的落盘/回收都发生过了，数字才代表「稳态」。
    if ((index + 1) % memEvery === 0) {
      const usage = process.memoryUsage()
      soak.memSamples.push({ cycle: index + 1, heapUsed: usage.heapUsed, rss: usage.rss })
    }
    const after = countResources()
    const delta = resourceDelta(before, after)
    soak.sequence.push({ cycle: index + 1, before, after })
    const overThreshold = Object.entries(delta).filter(([, change]) => Math.abs(change) > 1)
    // 注册数 == 释放数：close() 之后路由镜像必须归零、ctx.effect 必须全部 disposed。
    const released = cycleHost.routes.length === 0 && cycleHost.effects.length > 0 &&
      cycleHost.effects.every((record) => record.disposed)
    const cycleFatal = cycleHost.fatal.length > 0 || cycleHost.transportErrors.length > 0
    if (overThreshold.length > 0 || !released || cycleFatal) {
      soak.leaks.push({
        cycle: index + 1,
        delta,
        routesAfterClose: cycleHost.routes.length,
        effectsTotal: cycleHost.effects.length,
        effectsDisposed: cycleHost.effects.filter((record) => record.disposed).length,
        fatal: cycleHost.fatal,
        transportErrors: cycleHost.transportErrors
      })
      // 前 3 个泄漏点足够定位；--soak=30 时没必要把剩余轮次跑完。
      if (soak.leaks.length >= 3) break
    }
  }

  soak.release = {
    cyclesRun: completed,
    routesAfterClose: 0,
    effectsDisposed: 'all'
  }
  // 内存趋势判定：中位数 + 双阈值（见 memoryVerdict 注释与 docs/sandbox-testing.md）。
  // `soak.memory` 无论 pass/fail 都进 --json 与 detail，人可以直接看绝对值和趋势。
  const verdict = memoryVerdict(soak.memSamples)
  soak.memory = memoryReport(verdict)
  const memText = `mem=${JSON.stringify(soak.memory)}`
  if (soak.leaks.length > 0) {
    throw new PhaseError(
      `soak 有 ${soak.leaks.length} 轮超出基线 ±1 或释放不全: ${JSON.stringify(soak.leaks)}；` +
        `计数序列: ${JSON.stringify(soak.sequence)}；${memText}`
    )
  }
  if (verdict.leak) {
    // 只在「绝对量 + 相对量」两条同时满足时红：V8 的 GC 时机不确定，宽阈值宁可漏报。
    const memLeak = {
      baseMedian: verdict.base,
      tailMedian: verdict.tail,
      growthBytes: verdict.growthBytes,
      growthRatio: verdict.growthRatio
    }
    throw new PhaseError(
      `soak 内存趋势疑似泄漏（前 1/4 中位数 vs 后 1/4 中位数，双阈值 MEMSOAK_ABS=` +
        `${MEMSOAK_ABS} bytes（${MEMSOAK_ABS / 1024 / 1024} MiB）且 MEMSOAK_REL=${MEMSOAK_REL} 同时超限）: ` +
        `${memText} memLeak=${JSON.stringify(memLeak)}`
    )
  }
  return (
    `cycles=${completed} baseline=${JSON.stringify(baseline)} leaks=0 release=clean ` +
    `memEvery=${memEvery} ${memText}`
  )
}

// ---------------------------------------------------------------------------
// phase 9: dwell —— 静置后仍无进程级异常 / 传输层错误
// ---------------------------------------------------------------------------

async function runDwell(state) {
  const host = requireHost(state)
  await sleep(DWELL_MS)
  if (host.fatal.length > 0) {
    throw new PhaseError(`静置 ${DWELL_MS}ms 后发现进程级 fatal: ${JSON.stringify(host.fatal)}`)
  }
  if (host.transportErrors.length > 0) {
    throw new PhaseError(`静置 ${DWELL_MS}ms 后发现 transportErrors: ${JSON.stringify(host.transportErrors)}`)
  }
  return `idle=${DWELL_MS}ms fatal=0 transportErrors=0`
}

// ---------------------------------------------------------------------------
// phase 10: teardown —— close → restore → dispose → 真环境零改动
// ---------------------------------------------------------------------------

async function runTeardown(state) {
  const sandbox = state.sandbox
  const notes = []

  // 1) close()：释放插件在假宿主上登记的一切。
  if (state.host) await state.host.close()

  // 2) settle：close() 不等插件 detached 的 store.load() 首次写盘（见 SETTLE_MS 注释）。
  await sleep(SETTLE_MS)

  // 3) 沙箱里那份 state.json 必须存在：证明插件确实把 DSH_HOME 解析到了沙箱。
  if (state.bootRan) {
    const sandboxState = join(sandbox.dshHome, 'ssh-remote', 'state.json')
    if (!existsSync(sandboxState)) {
      throw new PhaseError(`插件没有把 state.json 写进沙箱 dshHome（${sandboxState}），DSH_HOME 解析可疑`)
    }
    notes.push('sandboxState=true')
  }

  // 4) restore() → dispose()：先显式收回 env，再删临时根（dispose 自己也会兜底 restore）。
  if (state.restore) {
    state.restore()
    state.restore = null
  }
  if (sandbox) sandbox.dispose()

  // 5) 残骸检查：settle 之后还冒出来的写属于已知的 detached 竞争，再清一次并明确报出来。
  let lateWrite = false
  if (sandbox && !sandbox.keep) {
    await sleep(60)
    if (existsSync(sandbox.root)) {
      lateWrite = true
      err(`[sandbox] 警告: dispose 之后沙箱根又被重建（detached 写晚于 settle），已再次清理: ${sandbox.root}`)
      rmSync(sandbox.root, { recursive: true, force: true })
    }
    if (existsSync(sandbox.root)) throw new PhaseError(`沙箱根清理失败，%TEMP% 有残骸: ${sandbox.root}`)
    notes.push(`sandboxRemoved=true${lateWrite ? ' (lateWrite)' : ''}`)
  } else if (sandbox) {
    notes.push(`kept=${sandbox.root}`)
  }

  // 6) 核心证据：真 ~/.dsh/ssh-remote 零改动。失败必须 fail，不许 skip。
  const realState = checkRealState(state.before)
  state.realState = realState
  if (!realState.ok) {
    const diagnostic = !realState.jitter
      ? '；诊断：若真 DSH 实例正在运行，它每约 5–10s 重写 state.json / bridge.json；本驱动只对这两个文件的 stat 抖动及严格数字 pid.ts.tmp 临时文件走显式排除，其它新增/消失文件一律失败。请停止该实例后重跑。'
      : ''
    throw new PhaseError(`真环境被改动: ${realState.diffs.join(', ') || '(ok=false 但没有 diffs)'}${diagnostic}`)
  }
  notes.push(
    `realState=ok ignored=${JSON.stringify(realState.ignored)} jitter=${realState.jitter} attempts=${realState.attempts}`
  )

  // 7) 进程级监听回到基线：假宿主 close() 必须摘掉 unhandledRejection/uncaughtException。
  const listenerLeaks = ['uncaughtException', 'unhandledRejection'].filter(
    (event) => process.listenerCount(event) !== state.listenerBaseline[event]
  )
  if (listenerLeaks.length > 0) {
    throw new PhaseError(`进程级监听未回到基线: ${listenerLeaks.join(',')}`)
  }
  notes.push('listeners=restored')
  return notes.join(' ')
}

// ---------------------------------------------------------------------------
// phase 表 / 执行器
// ---------------------------------------------------------------------------

const PHASES = [
  { name: 'env', run: runEnv, requires: [] },
  { name: 'boot', run: runBoot, requires: ['env'] },
  { name: 'sweep', run: runSweep, requires: ['boot'] },
  { name: 'parity', run: runParity, requires: ['sweep'] },
  { name: 'write', run: runWrite, requires: ['sweep'] },
  { name: 'load', run: runLoad, requires: ['sweep'] },
  { name: 'chaos', run: runChaos, requires: ['sweep'] },
  { name: 'soak', run: runSoak, requires: ['boot'] },
  { name: 'dwell', run: runDwell, requires: ['boot'] },
  { name: 'teardown', run: runTeardown, requires: [] }
]

function createState(opts) {
  return {
    opts,
    sandbox: null,
    host: null,
    plugin: null,
    restore: null,
    before: null,
    bootRan: false,
    sweep: null,
    parity: null,
    write: null,
    load: null,
    chaos: null,
    soak: null,
    realState: {
      ok: false,
      diffs: [],
      target: null,
      ignored: [],
      jitter: false,
      skipped: true
    },
    listenerBaseline: {
      uncaughtException: process.listenerCount('uncaughtException'),
      unhandledRejection: process.listenerCount('unhandledRejection')
    }
  }
}

/**
 * 按顺序跑 phase。返回退出码：0 / 1 / 2。
 * 失败语义：env（隔离判定）抛错 → 2 并立刻停（fail-closed）；其余断言失败 → 1 并继续跑
 * 不依赖它的 phase；被依赖的 phase 失败 → 后继 skip（不会把 skip 当 pass）。
 */
async function runPhases(state, report) {
  const selected = state.opts.only ? new Set(state.opts.only) : new Set(PHASE_NAMES)
  const needed = expandNeeded(selected)
  const failed = new Set()
  const blocked = new Set()
  let exitCode = 0

  for (const phase of PHASES) {
    const startedAt = Date.now()
    const record = { name: phase.name, status: 'skip', ms: 0, detail: '' }

    if (!needed.has(phase.name)) {
      record.detail = '未选中（--only）'
      report.phases.push(record)
      continue
    }
    const blocker = (phase.requires ?? []).find(
      (requirement) => failed.has(requirement) || blocked.has(requirement)
    )
    if (blocker) {
      // 前置没通过：这条 phase 的断言一条都没验证，必须标 skip（不能算 pass）。
      record.detail = `前置 phase 未通过: ${blocker}`
      report.phases.push(record)
      blocked.add(phase.name)
      continue
    }
    const prerequisite = !selected.has(phase.name) && phase.name !== 'env' && phase.name !== 'teardown'
    try {
      const detail = await phase.run(state)
      record.status = 'pass'
      record.ms = Date.now() - startedAt
      record.detail = [prerequisite ? '前置（被选中的 phase 需要）' : '', detail].filter(Boolean).join('；')
      err(`[sandbox] pass ${phase.name} (${record.ms}ms) ${detail}`)
    } catch (error) {
      record.status = 'fail'
      record.ms = Date.now() - startedAt
      const isPrecondition = error instanceof PreconditionError
      record.detail = isPrecondition ? `前置失败: ${error.message}` : stringify(error.message)
      report.phases.push(record)
      failed.add(phase.name)
      err(`[sandbox] FAIL ${phase.name} (${record.ms}ms) ${record.detail}`)
      if (isPrecondition) {
        exitCode = 2
        break // fail-closed：环境都证明不了，后面的断言没有意义。
      }
      if (exitCode === 0) exitCode = 1
      continue
    }
    report.phases.push(record)
  }
  return exitCode
}

/** 兜底清理：任何提前退出都把 env 收回、把沙箱（按 keep）处理掉。幂等。 */
async function settleAndDispose(state) {
  try {
    if (state.host) await state.host.close()
  } catch (error) {
    err(`[sandbox] 兜底 close 失败: ${stringify(error)}`)
  }
  if (state.host) await sleep(SETTLE_MS)
  try {
    if (state.restore) state.restore()
    state.restore = null
  } catch (error) {
    err(`[sandbox] 兜底 restore 失败: ${stringify(error)}`)
  }
  try {
    if (state.sandbox) state.sandbox.dispose()
  } catch (error) {
    err(`[sandbox] 兜底 dispose 失败: ${stringify(error)}`)
  }
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------

function formatHuman(report) {
  const lines = []
  const root = report.sandboxRoot ?? '-'
  lines.push(`dsh-ssh 虚拟环境测试  ${report.durationMs}ms  root=${root}`)
  if (report.error) lines.push(`error: ${report.error}`)
  for (const phase of report.phases) {
    const tag = phase.status === 'pass' ? '[pass]' : phase.status === 'fail' ? '[FAIL]' : '[skip]'
    lines.push(`${tag} ${phase.name.padEnd(8)} ${String(phase.ms).padStart(5)}ms  ${phase.detail}`)
  }
  if (report.sweep) {
    const statuses = Object.entries(report.sweep.statuses ?? {})
      .map(([code, count]) => `${code}:${count}`)
      .join(',')
    lines.push(
      `sweep   : total=${report.sweep.total} requests=${report.sweep.requests} ok=${report.sweep.ok} ` +
        `fail=${report.sweep.fail} skipped=${report.sweep.skipped?.length ?? 0} statuses=${statuses}`
    )
  }
  if (report.parity) {
    lines.push(`parity  : checked=${report.parity.checked} mismatched=${report.parity.mismatched?.length ?? 0}`)
  }
  if (report.write) {
    const skipped = (report.write.skippedWrites ?? []).map((row) => row.path)
    lines.push(
      `write   : created=${report.write.created} updated=${report.write.updated} ` +
        `deleted=${report.write.deleted} roundTrips=${report.write.roundTrips} ` +
        `skippedWrites=${JSON.stringify(skipped)} residue=${report.write.residue}`
    )
  }
  if (report.load) {
    const statuses = Object.entries(report.load.statuses ?? {})
      .map(([code, count]) => `${code}:${count}`)
      .join(',')
    lines.push(
      `load    : requests=${report.load.requests ?? 0} concurrency=${report.load.concurrency ?? 0} ` +
        `rounds=${report.load.rounds ?? 0} statuses=${statuses} ` +
        `races=${report.load.races?.length ?? 0} ` +
        `mixedParityMismatched=${report.load.mixedParityMismatched?.length ?? 0} ` +
        `closedHang=${report.load.closedHang?.length ?? 0}`
    )
  }
  if (report.chaos) {
    const injected = report.chaos.injected ?? {}
    lines.push(
      `chaos   : rounds=${report.chaos.rounds} seed=${report.chaos.seed} ` +
        `concurrency=${report.chaos.concurrency} ` +
        `injected={throw:${injected.throw ?? 0},abort:${injected.abort ?? 0},half:${injected.half ?? 0}} ` +
        `escapes=${report.chaos.escapes?.length ?? 0} timeouts=${report.chaos.timeouts?.length ?? 0} ` +
        `mismatched=${report.chaos.mismatched?.length ?? 0} processAlive=${report.chaos.processAlive} ` +
        `recovery=${report.chaos.recovery}`
    )
  }
  if (report.soak) {
    const mem = report.soak.memory ? ` mem=${JSON.stringify(report.soak.memory)}` : ''
    lines.push(
      `soak    : cycles=${report.soak.cycles} baseline=${JSON.stringify(report.soak.baseline)} ` +
        `leaks=${report.soak.leaks?.length ?? 0}${mem}`
    )
  }
  if (report.realState) {
    const ignored = report.realState.ignored?.length ? JSON.stringify(report.realState.ignored) : '[]'
    lines.push(`realState: ok=${report.realState.ok} diffs=${report.realState.diffs?.length ?? 0} ignored=${ignored}`)
    if (report.realState.jitter) lines.push(`  诊断: ${report.realState.diagnostic}`)
    for (const diff of report.realState.diffs ?? []) lines.push(`  ${diff}`)
  }
  if (report.keptAt) lines.push(`keptAt  : ${report.keptAt}（沙箱保留，排查后手动删）`)
  lines.push(report.ok ? 'RESULT: PASS (exit 0)' : `RESULT: FAIL (exit ${report.exitCode})`)
  return lines.join('\n')
}

function publicReport(state, startedAt, exitCode, phases = []) {
  const report = {
    ok: exitCode === 0,
    exitCode,
    durationMs: Date.now() - startedAt,
    sandboxRoot: state.sandbox?.root ?? null,
    phases,
    sweep: state.sweep ?? { total: 0, requests: 0, ok: 0, fail: 0, statuses: {}, results: [], skipped: [] },
    parity: state.parity ?? { checked: 0, mismatched: [] },
    write: state.write
      ? {
          created: state.write.created,
          updated: state.write.updated,
          deleted: state.write.deleted,
          roundTrips: state.write.roundTrips,
          skippedWrites: state.write.skippedWrites,
          residue: state.write.residue
        }
      : { created: 0, updated: 0, deleted: 0, roundTrips: 'skipped', skippedWrites: [], residue: 'skipped' },
    load: state.load
      ? {
          requests: state.load.requests,
          concurrency: state.load.concurrency,
          rounds: state.load.rounds,
          statuses: state.load.statuses,
          mixedParityMismatched: state.load.mixedParityMismatched,
          closedHang: state.load.closedHang,
          races: state.load.races
        }
      : {
          requests: 0,
          concurrency: 0,
          rounds: 0,
          statuses: {},
          mixedParityMismatched: [],
          closedHang: [],
          races: []
        },
    chaos: state.chaos
      ? {
          rounds: state.chaos.rounds,
          seed: state.chaos.seed,
          concurrency: state.chaos.concurrency,
          injected: state.chaos.injected,
          escapes: state.chaos.escapes,
          timeouts: state.chaos.timeouts,
          mismatched: state.chaos.mismatched,
          processAlive: state.chaos.processAlive,
          recovery: state.chaos.recovery
        }
      : {
          rounds: 0,
          seed: 0,
          concurrency: 0,
          injected: { throw: 0, abort: 0, half: 0 },
          escapes: [],
          timeouts: [],
          mismatched: [],
          processAlive: false,
          recovery: 'skipped'
        },
    soak: state.soak ?? { cycles: 0, baseline: {}, leaks: [], memEvery: null, memSamples: [], memory: null },
    realState: state.realState
  }
  if (state.opts?.keep && state.sandbox?.root) report.keptAt = state.sandbox.root
  return report
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const startedAt = Date.now()
  redirectConsoleToStderr()
  const argv = process.argv.slice(2)
  const jsonWanted = argv.includes('--json')

  let opts = null
  let exitCode = 2
  let state = createState({ keep: false, soak: DEFAULT_SOAK_CYCLES, only: null })
  let report = publicReport(state, startedAt, exitCode)

  try {
    opts = parseArgs(argv)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    err(`参数错误: ${error.message}`)
    err(USAGE)
    state = createState({ keep: false, soak: DEFAULT_SOAK_CYCLES, only: null })
    report = publicReport(state, startedAt, 2)
    report.error = error.message
    if (!jsonWanted) await writeAll(process.stdout, `${formatHuman(report)}\n`)
    else await writeAll(process.stdout, `${JSON.stringify(report)}\n`)
    return 2
  }

  if (opts.help) {
    await writeAll(process.stdout, `${USAGE}\n`)
    return 0
  }

  state = createState(opts)
  try {
    exitCode = await runPhases(state, report)
  } catch (error) {
    // 驱动自身崩了：把栈打到 stderr，退出码算断言失败（1），绝不把崩溃当通过。
    err(`[sandbox] 驱动内部错误: ${stringify(error)}`)
    report.error = `驱动内部错误: ${stringify(error)}`
    exitCode = 1
  } finally {
    await settleAndDispose(state)
  }

  report = publicReport(state, startedAt, exitCode, report.phases)
  if (jsonWanted) await writeAll(process.stdout, `${JSON.stringify(report)}\n`)
  else await writeAll(process.stdout, `${formatHuman(report)}\n`)
  return exitCode
}

/**
 * 本文件既是入口脚本，又被单测 import 取纯函数（`memoryVerdict`/`memSampleCycles` 等）。
 * 只有「真的作为入口被执行」时才跑 main()。比较同时用字面路径与 realpath，Windows 上再
 * 归一大小写 —— 否则短名/大小写差异会把入口误判成「被 import」而**静默跳过整套 phase**，
 * 那会变成一条假绿（比什么都糟）。
 */
function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  const forms = (target) => {
    const list = []
    for (const candidate of [target]) {
      try {
        list.push(resolve(candidate))
      } catch {
        // 不可解析的形态跳过，其余形态继续参与比较。
      }
      try {
        list.push(resolve(realpathSync.native(candidate)))
      } catch {
        // 路径不存在时只保留字面形态。
      }
    }
    return list.map((item) => (process.platform === 'win32' ? item.toLowerCase() : item))
  }
  const self = forms(fileURLToPath(import.meta.url))
  const argv = forms(entry)
  return self.some((item) => argv.includes(item))
}

if (isMainModule()) {
  const exitCode = await main()
  // 显式 exit：所有句柄都已在 teardown/兜底里收掉；用退出码而不是自然退出来保证 CI 语义。
  process.exit(exitCode)
}