# 虚拟环境测试（一条命令跑完）

> 一句话：`node scripts/sandbox.mjs` 证明「插件在**完全虚拟的 dsh home** 里，能被假 DSH 宿主
> 用真 `apply()` 启动、72 条路由真的走 loopback 应答、并发洪泛下无 5xx / 无 fatal / 无竞态、
> **固定种子的故障注入（处理器抛错 / 传输被掐断 / 半截响应 / 并发混合）不把宿主搞崩、解除后能
> 恢复基线**、**可逆写往返（写 → GET 回读副作用 → 反操作 → GET 回基线）不写脏状态**、反复
> Apply/Close 不泄漏（活动句柄回到基线 + 内存无趋势性增长）、跑完开发机的真 `~/.dsh` 一个字节
> 没变」；它**不证明**客户端渲染、真机 SSH、DSH 真实事件顺序、真实网络分区/远端崩溃语义、内存的
> 精确走势，也**不是** OS 级沙箱。

## 1. 证明什么 / 不证明什么

证明：

- 真 `apply(ctx)` 能在沙箱 env 里跑起来，且 `import` 时读到的 `DSH_HOME` 就是沙箱（启动日志里的
  dsh home 会被断言成沙箱路径）。
- web 载体登记了 **72** 条路由，其中 **63** 条可 GET 的走真 `http`（`127.0.0.1`，系统分配端口）
  应答，**没有 5xx**。
- 同一批路由再用桌面载体（`connection.fetch`，进程内 `Request`/`Response`）打一遍，状态码相同。
- **可逆写往返不写脏**：在假宿主 + 沙箱 store 上真发写请求，**每次都用 GET 回读验证副作用**（只
  看 200 不算数），反操作后再 GET 与进入前的投影深比较一致；覆盖设备新建/删除、设置项改回、
  端口转发规则 add/remove（9 条 POST-only 里唯一能闭环的 1 条）、设备线路 add/remove，外加
  「重复删除同一个未知 id 两次都 404 + JSON `code`」的幂等路径与「缺字段 POST 400 + `code`」的
  错误路径。结束时重打全量 GET，63 条状态码逐条与 `sweep` 基线一致，活动句柄与 `%TEMP%` 沙箱根
  无新增。见 §5.3。
- **并发洪泛无 5xx / 无 fatal / 无竞态**：把 63 条 GET 路由按 `--load-concurrency`（默认 8，
  上限 32）连打 `--load-rounds`（默认 3）轮（默认 189 次路由命中），每轮每条路由的状态码与
  `sweep` 基线**逐条一致**（同一路由不同轮给不同答案就是竞态证据）；其中最后一轮**同时**用
  web（`fetch`）与桌面（`connection.fetch`）两个载体并发打同一批路由，断言两侧状态码一致。
- **注册/注销竞态**：5 轮 `apply` → 立刻并发打 5 条 → `close` → 再打同 5 条；断言无 fatal、
  无 `transportErrors`，关闭后只接受**连接被拒/404**（500 或挂起都算失败，挂起由 2s 超时兜底
  并标 `closed-hang`）。
- **固定种子故障注入（chaos）**：用自写 mulberry32 PRNG（默认种子 `0x5EED`）确定性地制造四类
  故障——① 处理器抛错 → 客户端必须拿到 **500 + JSON 错误体（含 `code`）**；② 传输被掐断 →
  请求必须**以错误结束**；③ 200 头 + 半截 body 后断流 → 必须 **2s 内 settle、不许 hang**；
  ④ 并发混合（一半正常一半失败）→ 正常的一半**全部**拿到基线状态码（不串味）。每一类都在
  **解除注入后立刻重打同一条路径**，断言恢复基线状态码；整轮断言进程/宿主没崩、没有
  `unhandledRejection`/`uncaughtException` 逃逸、注入的 socket/timer 全部关闭、chaos 宿主
  close 后活动句柄回到基线 ±1。见 §5.2。
- 反复 `apply()` → 发请求 → `close()`（默认 10 轮，`--soak=30` 可加压）之后，活动句柄
  （`process.getActiveResourcesInfo()` 里的 `Timeout`/`TCPServerWrap`/`TCPSocketWrap` 等）
  回到基线 **±1**，且注册数 == 释放数（`close()` 后路由镜像归零、`ctx.effect` 全部 disposed）。
- soak 期间每 N 轮（`--mem-every`）采一次 `process.memoryUsage()` 的 **heapUsed / RSS**，用
  「前 1/4 采样中位数 vs 后 1/4 采样中位数」判趋势：只有**绝对量（24 MiB）与相对量（50%）
  两条阈值同时超限**才判泄漏（见 §5.1）。无论 pass/fail，`detail` 与 `--json` 都带
  `mem={base,tail,growthBytes,growthRatio,rssBase,rssTail,samples}` 绝对值，阈值没触发也能看趋势。
- 静置 1.5s 后没有任何进程级 `fatal`（`unhandledRejection`/`uncaughtException`/监听器抛错）
  与 `transportErrors`。
- 跑完真 `~/.dsh/ssh-remote` 零改动（见 §4），失败就红，不会 skip。

不证明（这些必须由别的门禁/人工覆盖）：

- **不证明客户端渲染**：浏览器半、DOM、样式、i18n、交互都没有跑，这里只有宿主半。
- **不证明真机 SSH / 真 DSH 运行时**：除了 loopback 没有出站连接，不装 DSH、连不上任何设备；
  SSH 拒绝/超时/主机指纹等真实错误路径不在本命令里。
- **不证明 DSH 真实事件顺序**：`agents`/`llm`/`sessions` 等默认是 `null`，跑的是**降级路径**；
  真 DSH 的 service 就绪顺序、compose 生命周期都比假宿主复杂。
- **不是 OS 级沙箱**：没有容器/虚拟机/ACL 隔离。同用户下的其它进程、`ssh`/`git` 等外部命令
  看到的仍是真文件系统；网络也不隔离。
- **不覆盖真实 SSH 下的写语义**：`write` phase 只在假宿主 + 沙箱 store 上证明「写→回读→还原」
  的契约；真实 SSH 设备、真实 SFTP、远端文件系统、并发写、部分不可逆操作（如删除远端 workspace）
  都不在这里。9 条 POST-only 路由里有 8 条因缺少真实远端通道而显式跳过（见 §5.3、§6）。
- **不证明真实故障语义**：chaos 注入的是假宿主上的**进程内等价物**（handler 抛错 / socket
  destroy / 半截响应），不是真的网络分区、远端进程崩溃、内核丢包或 DSH 客户端在故障下的表现
  （见 §5.2「不证明什么」）。
- **不证明内存不涨**：soak 的内存判定刻意很宽（见 §5.1），只能抓住「每轮都在涨、涨到 24 MiB
  以上且相对基线超过 50%」的明显慢漏，**不是**泄漏的精确定量。浏览器端、真机 SSH、真 DSH
  运行时的内存都不在这个进程里，本命令一概不覆盖。

## 2. 怎么跑

| 命令 | 用途 |
| --- | --- |
| `node scripts/sandbox.mjs` / `npm run sandbox` | 全套十个 phase，人读输出（stdout 是报告） |
| `node scripts/sandbox.mjs --json` | stdout **恰好一行** JSON，给 CI 解析；诊断信息全走 stderr |
| `npm run sandbox:soak` | `--soak=30 --json`，加压版 |
| `node scripts/sandbox.mjs --keep` | 保留沙箱目录，路径回在结果 `keptAt`，排查完手动删 |
| `node scripts/sandbox.mjs --only=boot,sweep` | 只跑选中的 phase（env/teardown 会自动带上） |
| `node scripts/sandbox.mjs --only=write --json` | 只跑可逆写往返（自动带上 env/boot/sweep 前置） |
| `node scripts/sandbox.mjs --only=chaos --json` | 只跑故障注入（自动带上 env/boot/sweep 前置） |
| `node scripts/sandbox.mjs --soak=30` | soak 轮数，1..200，默认 10 |
| `node scripts/sandbox.mjs --mem-every=8` | soak 内存采样间隔：每 8 轮采一次 heapUsed/RSS；默认 `max(1, floor(soak/20))`，范围 1..200 |
| `node scripts/sandbox.mjs --load-concurrency=16 --load-rounds=5` | load 加压：16 并发 × 5 轮（并发 1..32，轮数 1..200） |
| `node scripts/sandbox.mjs --chaos-seed=0x5EED` | chaos 的 PRNG 种子（默认 `0x5EED`=24301；支持 0x 前缀） |
| `node scripts/sandbox.mjs --chaos-rounds=12` | chaos 逐轮注入轮数，1..200，默认 12 |
| `node scripts/sandbox.mjs --chaos-concurrency=6` | 并发混合任务数（一半正常一半失败），2..32，默认 6 |
| `npm run sandbox:stress` | 压力档：`--soak=200 --load-concurrency=32 --load-rounds=5 --json`（见 §2.1） |

退出码：**0** 全过；**1** 有断言失败（5xx、双载体不一致、泄漏、fatal、真环境被改）；
**2** 环境或前置失败 —— fail-closed：`createSandbox`/`installEnv`/`assertIsolated()` 抛错、
参数错误、插件 import 失败、假宿主 listen 失败都算，**不会**带着没证明的隔离继续跑。

`--json` 顶层字段：`ok`、`exitCode`、`durationMs`、`sandboxRoot`、`phases[{name,status,ms,detail}]`、
`sweep{total,requests,ok,fail,statuses,results,skipped}`、`parity{checked,mismatched}`、
`write{created,updated,deleted,roundTrips,skippedWrites,residue}`、
`load{requests,concurrency,rounds,statuses,mixedParityMismatched,closedHang,races}`、
`chaos{rounds,seed,concurrency,injected{throw,abort,half},escapes,timeouts,mismatched,processAlive,recovery}`、
`soak{cycles,memEvery,baseline,leaks,release,sequence,memSamples,memory}`、
`realState{ok,diffs,target,ignored,jitter}`；`--keep` 时另加 `keptAt`。`phases[].status` 只有
`pass`/`fail`/`skip` 三种。

`soak.memory` 全是数字：`base`/`tail`（前 1/4 与后 1/4 采样的 heapUsed 中位数，字节）、
`growthBytes`（`tail - base`）、`growthRatio`（`growthBytes / base`）、`rssBase`/`rssTail`
（同样口径的 RSS 中位数）、`samples`（采样点数）。`soak.memSamples` 是原始采样点
（`[{cycle,heapUsed,rss}]`，只留数字），`soak.memEvery` 是实际生效的采样间隔；soak 没跑时
`soak.memory` 为 `null`。语义见 §5.1。

`write.created/updated/deleted` 是本 phase 实际写入并已反操作还原的对象数（设备/转发规则/线路
各算一个 created + deleted，设置项算 updated）；`write.roundTrips` 是 `ok`/`skipped`（未选中）/
失败时 phase 直接 fail（不会出现 `failed` 值）；`write.skippedWrites=[{path,reason}]` 列出**没有
闭环**的写路由（不是静默忽略）；`write.residue` 是 `none`/`skipped`/`dirty`。语义见 §5.3。

### 2.1 三档测试档位（快 / 中 / 压）

同一套十个 phase、同一套断言，只有 soak 轮数与 load 压力不同（chaos 默认 12 轮、6 并发混合，
三档一样，约 +0.7–0.8s；write 三档都跑同一组往返，约 +0.6s）。三档都是 fail-closed（见 §2 退出码），
选档只看「现在要证明到哪一步」。

| 档位 | 命令 | 本机实测耗时（2026-11-28，墙钟 / 报告 `durationMs`） | 什么时候跑 |
| --- | --- | --- | --- |
| 快速 | `npm run sandbox` | ~8.4s（8,396 ms；soak 10 轮、load 8 并发 × 3 轮、chaos 12 轮、write 4 条可逆往返） | 每次改服务端 `lib/**` 或 `scripts/**` 之后 |
| 中等 | `npm run sandbox:soak` | ~12.5s（12,617 ms；soak 30 轮、chaos 12 轮） | 每次提交前 |
| 压力 | `npm run sandbox:stress` | ~56s（56,018 ms；soak 200 轮、load 32 并发 × 5 轮、chaos 12 轮） | 合并到主分支前 / 发布前 / 怀疑泄漏或竞态时 |

- **快速档**：`boot routes=72`；`sweep requests=63 ok=63 fail=0 statuses=200:13,400:10,404:13,405:27 skipped=9`；
  `parity checked=63 mismatched=0`；`write created=3 updated=1 deleted=3 roundTrips=ok
  skippedWrites=8 residue=none`；`load requests=189 concurrency=8 rounds=3
  statuses={200:39,400:30,404:39,405:81} races=0`；`chaos rounds=12 seed=24301
  injected={throw:6,abort:5,half:4} escapes=0 timeouts=0 mismatched=0 processAlive=true
  recovery=ok`；`soak cycles=10 baseline={"TCPServerWrap":1}
  leaks=0 release=clean memEvery=1 mem={base:37488736,tail:29601232,growthBytes:-7887504,
  growthRatio:-0.210,rssBase:108163072,rssTail:109641728,samples:10}`；`realState ok=true
  ignored=["state.json"] jitter=true`。
- **中等档**：`soak cycles=30 leaks=0 release={cyclesRun:30,routesAfterClose:0,effectsDisposed:"all"}
  memEvery=1 mem={base:25910204,tail:30389892,growthBytes:4479688,growthRatio:0.173,
  rssBase:110815232,rssTail:111718400,samples:30}`；`chaos injected={throw:6,abort:5,half:4}`；
  `realState ok=true ignored=["state.json"] jitter=true`。
- **压力档**：`load requests=315 concurrency=32 rounds=5 statuses={200:65,400:50,404:65,405:135}
  races=[] closedHang=[] mixedParityMismatched=[]`（315 = 63 × 5，状态码正好是 sweep 基线各 × 5）；
  `soak cycles=200 ms=50837 leaks=[] release={cyclesRun:200,routesAfterClose:0,effectsDisposed:"all"}
  memEvery=10 mem={base:29334168,tail:40770320,growthBytes:11436152,growthRatio:0.390,
  rssBase:116846592,rssTail:122355712,samples:20}`；`chaos injected={throw:6,abort:5,half:4}`；
  `realState ok=true ignored=["state.json"] jitter=true attempts=2 firstAttemptDiffs=["~ state.json (mtime)"]`。

三档的 `memEvery` 默认都按 `max(1, floor(soak/20))` 算（10/30 轮 → 每轮；200 轮 → 每 10 轮），
所以采样点数不同：快速档 10 点、中等档 30 点、压力档 20 点。表里压力档的 `mem=` 数字来自
本次实测的 `node scripts/sandbox.mjs --soak=200 --load-concurrency=32 --load-rounds=5 --json`；
要更多采样点可显式传 `--mem-every=8`（25 个点），数字会略有不同。注意压力档那次
**heap 尾部中位数比头部涨了 11,436,152 字节（10.9 MiB、0.390 倍）**：绝对量没到 24 MiB，
**双阈值不同时满足 → 判 pass**。这正是刻意的取舍（见 §5.1），原始绝对值照样打印出来供人判断；
更早一次同参数实测涨过 17.1 MiB / 0.706 倍也照样 pass，原因同样是绝对量没到线。

选档规则：**默认跑快速档**；动过共享状态/生命周期代码再跑中等档；动过连接池、定时器、并发路径，
或准备合并/发布时跑压力档。压力档只是把同一批断言跑得更久、并发更高——它不替代快速档，也不替代真机验收。

耗时口径：表里是**墙钟 / 报告 `durationMs`**，都是直接跑 `node scripts/sandbox.mjs` 测得；经 `npm run`
起时还要加 npm 自身的启动开销（同一台机器上新一轮实测压力档 56,018 ms；更早一次 57,718 ms，
那一次同时有别的任务在占 CPU，选代表值时取较低者）。选档看数量级，不要拿 ±2s 当判据。

**复跑数据（2026-11-28 23:40 起，HEAD `6720c01`）**：`npm run sandbox` 连跑 **6 次**，6/6 全 pass、墙钟 **8.2–8.4 s**（8,253–8,373 ms）；这 6 次不红只说明**本次复跑范围内**没失败，不证明它不会偶发红——沙箱自身抖动的已知类别（句柄/资源异步释放造成的采样时机误判）见 §5.3「有界等待（2s / 25ms）」，端口冲突、时间敏感断言、真实网络/外部命令这些形态仍未建模。

**这些都不等于真机验收。** 三档全绿只说明 §1「证明什么」那几条仍然成立，它依旧**不证明**客户端渲染、
**不证明**真机 SSH 与真 DSH 运行时、**不证明** DSH 真实事件顺序、**不证明**真实网络故障语义，
也**不是** OS 级沙箱（见 §1 与 §6）。
绿灯之后，设备连接、终端、文件保存与端口转发仍要在真机上验一遍。

## 3. 隔离三判据

`scripts/sandbox-env.mjs` 的 `assertIsolated()` 只有下面几条全部成立才算通过，任何一条不满足就
抛带 `code` 的错误（驱动把它变成 exit 2）：

1. 沙箱根在系统临时目录之下（`<tmp>/dsh-ssh-sandbox-XXXX/`）。
2. `DSH_HOME` = `<沙箱>/dsh-home`，`HOME` = `USERPROFILE` = `<沙箱>/home`，且 `os.homedir()`
   解析出来就是 `<沙箱>/home`。
3. 沙箱根不得是真 `~/.dsh`（或其子目录），也不得包含真家目录。

比路径时同时看**字面值**与 `realpath` 两种形态（Windows 临时目录是 8.3 短名，只比字面会误判）。
fail-closed 的含义是：证明不了在沙箱里就算失败 —— 不降级、不 warn 后继续。

## 4. 真环境零改动怎么证明

跑任何插件代码**之前**先做只读快照：`snapshotRealState(realHome)` 递归读取真
`~/.dsh/ssh-remote` 的路径集合与每个文件的 `size`/`mtimeMs`（目录不存在记 `missing`，读不到记
`error`，都不抛）；整轮跑完在 teardown 里用 `verifyRealStateUnchanged(before)` 重取并逐项比对，
新增/消失/大小/mtime 任何变化都是 diff，**只有 `ok:true` 才算过**。

快照读的是**创建沙箱时存下的真家目录**，所以即使 `HOME`/`USERPROFILE` 已被改成沙箱路径，比对
的仍然是真目录。驱动还会额外断言：插件确实把 `state.json` 写进了**沙箱**的
`dsh-home/ssh-remote/`（证明 `DSH_HOME` 解析走的是沙箱，而不是真 `~/.dsh`）。

已知外部写者（见 §6）：真 DSH 实例会持续重写自己的 `state.json` 和 `bridge.json`。驱动先按最严格口径比对；只有差异全部属于这两个文件的大小/mtime 变化，或顶层 `state.json.<数字pid>.<数字ts>.tmp`、`bridge.json.<数字pid>.<数字ts>.tmp` 时，才进入显式重比。其它新增、消失或改动仍然失败。

### 4.1 明确列出的状态文件和原子写临时文件

底座 `scripts/sandbox-env.mjs` 的 `verifyRealStateUnchanged` 提供两项显式选项：`jittery` 允许指定主文件的大小/mtime 变化；`atomicWrites` 只允许对应的顶层数字 `pid.ts.tmp` 临时文件。默认不启用这些例外。驱动仅为 `state.json`、`bridge.json` 传入这两项。

1. **严格优先**：首次比对通过就返回，不启用例外。
2. 首次差异全部属于明确列出的形状，才重新取快照并严格比较其余路径和文件；重比时出现未知差异也必须失败。
3. 生效时报告必须保留 `ignored`、`jitter`、`firstAttemptDiffs`；`atomicTemps` 记录具体临时文件名，不得静默吞掉这些证据。
4. 主文件删除、未知文件、嵌套路径、非数字名称、额外后缀、整体目录变化和快照读取错误均失败，并保留原始差异。`C6b`、`C6c`、`C6d` 包含这些反证。

快照遍历中若某条目刚被其它进程删除或重命名，`lstat`/`readdir` 的 `ENOENT` 只表示该条目现在不存在；快照继续读取后续条目，并在 `skipped` 中记下相对路径。目录消失时也撤回对应目录条目。其它读取错误仍使快照失败。`A9` 在独立子进程精确注入消失点和读取错误，验证后续清单完整、实际持久删除仍会被前后比较发现，不依赖调度碰运气。

## 5. 每个 phase 断言什么

1. `env` —— 建一次性沙箱、装 env、`assertIsolated()` 过、取真环境只读快照；任何一步失败退出码 2。
2. `boot` —— `installEnv()` **之后**才 `import` 插件（`resolveDshHome()` 是 import 时求值），
   `apply(host.ctx)` 不抛；`webServer`/`connection` 两个注入 `resolved:true`；路由数 > 0；
   `ctx.effect` 已注册；启动日志里的 dsh home 是沙箱。
3. `sweep` —— 枚举路由，可 GET 的逐条真 `http` `fetch`（5s 超时），断言**没有 5xx**；
   400/404/405 是预期拒绝，非 GET 路由跳过并记 `skipped` 原因。
4. `parity` —— 每条 sweep 成功的路由再用 `host.connectionFetch('/api' + path)` 发一次，
   断言**状态码相同**，不一致就列出两侧码。
5. `write` —— 四条可逆写往返 + 一条幂等路径 + 一条错误路径，**每条都要求 GET 回读**：
   设备 `POST /ssh-remote/hosts/save` → `GET /ssh-remote/hosts` 可见新设备 →
   `POST /ssh-remote/hosts/delete` → GET 回到进入前投影；设置
   `POST /ssh-remote/settings {pollIntervalMs}` → GET 读回新值 → 改回原值 → GET 深比较回基线；
   端口转发（POST-only）`POST /ssh-remote/forwards/action op=add`（不启动隧道）→ GET 可见 →
   `op=remove` → GET 回基线；设备线路 `POST /ssh-remote/hosts/routes op=add` → GET 可见 →
   `op=remove` → GET 回基线。幂等：同一个不存在的任务连续 `POST /ssh-remote/transfer/cancel`
   两次都必须 `404` + `code=transfer-not-found`，且两次响应体一致；错误路径：缺 `hostId` 的
   POST 必须 `400` + `code=missing-host-id`。结束时重打全量 GET，63 条状态码逐条与 sweep 基线
   一致；活动句柄与 `%TEMP%` 沙箱根数量必须回到 phase 开始时。细节见 §5.3。
6. `load` —— 三条一起：
   - **并发洪泛**：63 条 GET 路由按 `--load-concurrency`（默认 8）并发跑 `--load-rounds`
     轮（默认 3），每条带 `AbortSignal.timeout(5000)` + `connection: close`；每轮每条路由的
     状态码与 `sweep` 基线逐条比对（不同轮给不同答案 → `races`，即竞态证据）。
   - **双载体并发一致**：最后一轮同一条路由**同时**用 web `fetch` 与
     `host.connectionFetch('/api' + path)` 打，两侧状态码必须相同（`mixedParityMismatched`）。
   - **注册/注销竞态**：5 轮 `apply` → 立刻并发打 5 条 → `close` → 再打同 5 条；关闭后只能是
     连接被拒/404，`500`/`200`/挂起都记进 `closedHang`（挂起由 2s 超时兜底）。
   四条硬断言：**无 5xx**（打印 `path + status + body 前 200 字符`）、`host.fatal` 为空、
   `host.transportErrors` 为空、每轮状态码与基线一致。任一不满足即 fail，不因 Windows 抖动放宽。
7. `chaos` —— 在**独立的假宿主**上做固定种子故障注入（不动 boot 建的主宿主，避免把预期内的
   注入错误留给 soak/dwell 当噪声）。四类注入 + 每类都验恢复：
   - **throw**：arm 一条真实 GET 路由，命中时宿主在分派层真抛再兜住 → 客户端必须拿到
     `500` + JSON 错误体且 `code` 非空；
   - **abort**：命中时立刻销毁两侧 socket → 请求必须**以连接错误结束**（拿到正常响应算注入没生效）；
   - **half**：先写 `200` 头 + 半截 JSON body，再断流 → 客户端必须拿到头、body 读一半报错，
     整体在 `CHAOS_SETTLE_TIMEOUT_MS`（2s）内 settle，**记进 `timeouts` 就是失败**；
   - **mixed**：`--chaos-concurrency`（默认 6）个请求并发，一半正常、一半注入失败（throw/abort
     轮换），正常的一半**全部**拿到 sweep 基线状态码 → 任何一条正常路由被误伤（串味）都记
     `mismatched`。
   每一轮/每一批注入**解除后立刻重打同一条路径**，断言恢复基线状态码；整轮断言 `host.fatal`
   为空、驱动收集的 `escapes`（`unhandledRejection`/`uncaughtException`）为空、宿主侧
   `transportErrors` 只允许注入自身的 `chaos:` 记录、chaos 宿主 close + settle 后活动句柄回到
   基线 ±1、health 仍 200。失败信息必须带注入类别、路径、期望/实际（不只印 `chaos failed`）。
8. `soak` —— 每轮建新假宿主 → `apply` → health/未知路径/connection health → `close`，比对轮前轮后
   活动句柄计数（任一 kind 超过 ±1 即泄漏）；同时断言 `close()` 后路由镜像归零、effect 全部
   disposed、无 fatal。每 N 轮还采一次 `heapUsed`/`RSS` 做趋势判定（见 §5.1）。任一轮失败打出
   该轮 delta 与整串计数序列，内存失败另打 `mem=`/`memLeak=` 绝对值。
9. `dwell` —— 静置 1.5s（给 detached 定时器/落盘机会）后，假宿主 `fatal` 与 `transportErrors`
   必须仍为空。
10. `teardown` —— `close()` → settle → `restore()` → `dispose()` → 真环境零改动比对；额外检查
   `%TEMP%` 无 `dsh-ssh-sandbox-*` 残骸（`--keep` 除外）、进程级监听回到基线。**失败必须 fail**。

### 5.1 soak 的内存基线（慢漏检测）

soak 除了数句柄，还看**内存趋势**。这是单测抓不到、而「跑几小时开始报错/OOM」最典型的那类问题；
它也是本命令里**唯一一条带容差**的断言，所以口径必须写死在这里。

**测什么**：每个采样点（第 N 轮 `close()` + settle 之后）读一次 `process.memoryUsage()` 的
`heapUsed` 与 `rss`，**只留数字**（不保留 `memoryUsage()` 返回对象，那本身就是一块常驻内存）。
采样间隔 `--mem-every`，默认 `max(1, floor(soak 轮数 / 20))`：10 轮 → 每轮（10 个点），200 轮
→ 每 10 轮（20 个点）。**不加 `--expose-gc`**：驱动保持 `node scripts/sandbox.mjs` 直接可跑，
只看原始数字，不主动干扰 V8。

**怎么判**（`scripts/sandbox.mjs` 导出的纯函数 `memoryVerdict(samples)`，单测直接 import 真实现）：

1. 取采样序列**前 1/4** 与**后 1/4**（各至少 1 个点）的 `heapUsed` **中位数**：`base` / `tail`。
   用中位数 + 两端分位而不是首尾单点，单个尖峰（GC 没跑、临时缓冲）不会直接判红。
2. `growthBytes = tail - base`，`growthRatio = growthBytes / base`。
3. **只有两条同时满足才判泄漏**：`growthBytes > 24 MiB`（`MEMSOAK_ABS`）**且**
   `growthRatio > 0.5`（`MEMSOAK_REL`）。泄漏时 soak phase **fail**，`detail` 里带
   `memLeak={baseMedian,tailMedian,growthBytes,growthRatio}`；不泄漏时带 `mem={...}` 且 pass。
4. 采样点 < 2（例如句柄泄漏提前中断）没有趋势可言：`samples` 会报出来，**不判泄漏**。
5. RSS 的 `rssBase`/`rssTail` **只记录、不判定**：RSS 受分配器与页面回收影响更大，拿来判定更
   容易误红；它是给人看的复核值。

**为什么阈值必须这么宽**：V8 的 GC 时机不确定，同一段代码不同次跑 heapUsed 能差十几 MiB；
阈值必须宽到常规运行**永不误红**。宁可漏报，也不要制造「压测绿不绿看心情」——那比不测更糟
（人开始忽略红灯之后，所有断言都等于没有）。所以 24 MiB / 50% 是一条**下限报警线**，不是
精度承诺。

**字段**（`detail` 与 `--json` 都有）：`base`/`tail`（heapUsed 中位数，字节）、`growthBytes`、
`growthRatio`、`rssBase`/`rssTail`（RSS 中位数）、`samples`（采样点数）；`--json` 里还有原始
`soak.memSamples=[{cycle,heapUsed,rss}]` 与实际生效的 `soak.memEvery`。**无论 pass/fail 都打印
绝对值**——阈值没触发时，「基数在涨但还没到线」这种信息只有绝对值看得出来（压力档实测就是
heap 涨 17.1 MiB / 0.706 倍、绝对量没过 24 MiB，判 pass，见 §2.1）。

**不证明什么**：

- **不证明浏览器端内存**：`lib/client/**` 在另一个进程里跑，本命令一次都没执行客户端代码。
- **不证明真机/真 DSH 运行时的内存**：没有真 SSH 连接、没有真 DSH 服务生命周期、没有长轮询。
- **不是泄漏的精确定量**：阈值宽 → **会漏报**小慢漏；它只能回答「有没有明显到 24 MiB + 50%
  的趋势」。要更细的定量得靠 `--soak=200` 长跑 + 人工看 `soak.memSamples` 趋势，或用专门的
  堆快照工具。
- **不证明「跑几小时不会 OOM」**：一次 soak 最多 200 轮、约 50s，长时间漂移不在覆盖范围内。

### 5.2 chaos 的固定种子故障注入（出错之后不塌）

**为什么要有**：其余 phase 证明「正常流量不出错」，但生产里的报错往往来自远端重启、网络抖动、
磁盘满。用户最怕的是「跑着跑着就报错，然后整个插件塌掉」。chaos 只回答一个问题：**一次致命
故障发生之后，宿主进程还在不在、接口契约破没破、故障消失后能不能立刻恢复**。

**注入在哪**：`scripts/sandbox-host.mjs` 的 `host.chaos` 钩子（`arm(kind, path, times)` /
`clear()` / `injected` / `timers`），在假宿主把请求分派给插件路由**之前**拦截；只影响被 arm
的那条路径与那一次命中，**不修改插件的任何代码**，也**不改变既有路由的默认行为与状态码**
（不 arm 时走原逻辑，`close()` 负责清空未消费的计划与挂着的断流定时器）。chaos 用**独立假宿主**，
跑完 `close()`，不把注入副作用留给 soak/dwell。

**四类注入**：

| 注入 | 宿主侧做法 | 客户端侧断言 | 解除后断言 |
| --- | --- | --- | --- |
| `throw` | 分派层真抛异常再兜住 → `500` + `{ok:false,code:"SANDBOX_CHAOS_INJECTED",error}` | 状态码 `500`、JSON 可解析、`code` 非空 | 同路径恢复基线状态码 |
| `abort` | 请求一进来就 `req.destroy()` 两侧 socket | 请求以连接错误结束（不是正常响应、不是超时） | 同路径恢复基线 |
| `half` | 写 `200` 头 + 半截 JSON body，40ms 后断流 | 头到了、body 读一半报错；**2s 内 settle，timeout 即失败** | 同路径恢复基线 |
| `mixed` | 并发 `--chaos-concurrency` 个请求，一半正常、一半 throw/abort | 正常的一半全部拿到基线状态码；失败的一半拿到 500/连接错误；**零串味** | 全批次路径恢复基线 |

**为什么用固定种子**：注入目标（哪条路由、混合并发里哪一半失败）由**自写 mulberry32 PRNG**
（`createChaosRandom(seed)`，默认 `0x5EED`）决定，**不用 `Math.random()`**，也不依赖耗时/请求
完成顺序。门禁的绿必须是「同一输入同一输出」：同一 seed + 同一 `--chaos-rounds` /
`--chaos-concurrency` 跑两次，注入类别、路径、计数逐位相同。否则「这次刚好没抽到出问题的组合」
就会变成假绿，红灯也会变成「重跑一下试试」——那比不测更糟。单测 F1 直接 import 真 PRNG 锁住
「同 seed 序列相同、不同 seed 不同」；F2/F3 锁住真 driver 的 `--json` 形状与注入非空跑。

**断言什么**：进程没崩（health 仍 200、`escapes=[]`）、宿主没崩（`fatal=[]`，`transportErrors`
只有注入自身的 `chaos:` 记录）、接口契约没破（500 一定是 JSON 且带 `code`；半截响应一定 settle；
正常请求零误伤）、故障消失瞬间恢复（每类注入后同路径重打 = 基线状态码）、资源没漏（独立 chaos
宿主 close + settle 后活动句柄回到基线 ±1，注入 timer/socket 全关）。

**不证明什么**：

- **不证明真实网络故障语义**：注入是假宿主进程内的等价物，不是网络分区、内核丢包、远端 SSH
  进程崩溃、半开连接或 TCP RST 的真实现；真机上的重连/退避策略不在这里覆盖。
- **不证明客户端在故障下的表现**：浏览器半（`lib/client/**`）一次都没跑；客户端如何展示 500、
  如何重试/降级不在本命令范围。
- **不证明 DSH 运行时行为**：真 DSH 的 service 生命周期、cancel 传播、路由中间件栈都比假宿主复杂。
- **不证明「任何异常都不崩」**：只覆盖上表四类；handler 内异步抛错、事件监听器抛错、OOM、
  `process.exit` 等不在这里。

**最容易假绿的地方 / 怎么堵的**：① 请求本来就 500（例如缺参数路由）被当成「注入生效」——用
`host.chaos.injected` 的**真实注入记录**断言「恰好发生了一次」，并且注入目标全部来自 sweep
基线里可应答的真实路由（避开 health 这种探针，避免循环论证）；② 半截响应其实 hang 住，被
`fetch` 的默认长超时掩盖——每个被注入请求都带 2s `AbortSignal.timeout`，timeout 单独记
`timeouts` 并**判失败**；③ 正常请求被注入路径误伤（串味）——混合批次里正常/失败路由
**互不重复**（PRNG 洗牌切片），正常请求拿到非基线状态码立刻记 `mismatched` 并带路径/实际值；
④ 注入 timer/socket 漏掉，被后面 phase 的句柄基线掩盖——chaos 在独立宿主上跑、finally 必关，
并单独断言 close 后句柄回到基线 ±1。

### 5.3 write 的可逆写往返（写→回读→还原）

**为什么要有**：`sweep`/`parity`/`load` 只发 GET，非 GET 路由的写语义此前被整体跳过；而
「写成功返回 200」本身**不能**证明写入生效（可能被静默丢弃）、更不能证明状态可还原。`write`
phase 因此把「写请求 + GET 回读 + 反操作 + 再回读」当成一个不可拆的判定单元，位置在 `parity`
之后、`load` 之前——先证写入正确，再拿并发去压。

**四条闭环往返**（`--only=write` 时自动带 `env`/`boot`/`sweep` 前置；`created=3 updated=1
deleted=3`）：

1. **设备**：`POST /ssh-remote/hosts/save` 建一条临时设备（`127.0.0.1:2222`，假宿主上不存在
   SSH）→ `GET /ssh-remote/hosts` 的稳定投影（id/name/kind/host/port/username）里必须出现它 →
   `POST /ssh-remote/hosts/delete` → GET 投影必须回到进入前。这是 created+1/deleted+1。
2. **设置**：`GET /ssh-remote/settings` 取 `pollIntervalMs` 基线 → 改成另一个值（7777/7778
   交替，固定不随机）→ GET 必须读回新值且整体深比较与基线不同 → 改回原值 → GET 与基线深比较
   一致。这是 updated+1。改完立刻还原，后台可见性轮询来不及按新间隔跑一轮。
3. **端口转发（9 条 POST-only 里唯一能闭环的 1 条）**：`POST /ssh-remote/forwards/action`
   `op=add`（`autoStart:false`，**从不启动隧道**，所以不需要真实 SSH）→ GET
   `/ssh-remote/forwards?hostId=` 的稳定投影里必须出现新规则 → `op=remove` → GET 回到基线。
   created+1/deleted+1。
4. **设备线路**：`POST /ssh-remote/hosts/routes op=add` 加一条线路 → GET 的
   `{activeRouteId,routes[]}` 投影里必须出现 → `op=remove` → GET 回到基线（设备默认线路不允许删，
   所以只删自己加的那条）。created+1/deleted+1。

**两条非闭环但必测的写路径**：

- **幂等删除**：对同一个**不存在**的任务 `POST /ssh-remote/transfer/cancel` 连续两次，必须都是
  `404` + JSON `code=transfer-not-found`，且两次响应体逐字段一致（不是 500、不是第一次 404
  第二次崩、也不是偷偷创建任务）。
- **错误路径**：缺 `hostId` 的 `POST /ssh-remote/hosts/routes` 必须 `400` + JSON
  `code=missing-host-id`（不是 500、不是裸文本）。写路由的失败形状与成功形状一样是契约。

**判定为什么不能只看 200**：驱动里导出的纯函数 `evaluateWriteRoundTrip(record)` 三条同时成立
才 pass——① 写请求返回契约码（默认 200）；② **写后 GET 回读与基线不同**（相同即判「副作用不可
见 / 只验 200 是假绿」）；③ 反操作后 GET 回读与基线**深比较一致**（`canonicalJson`，字段顺序
无关）。任何一条不成立都直接 fail，并在错误里带路由、实际请求、期望/实际状态码、基线/写后/
还原后三份投影。单测 G2 用合成数据证明「写 200 但回读没变」确实被判失败，防止判定器本身退化成
只看 200。

**结束残留断言**（`residue=none` 的三个条件，任一不满足即 fail）：

1. **全量 GET 状态分布**：重打 `sweep` 基线里的每一条 GET（63 条），逐条状态码必须相同
   （`statusDrift` 纯函数；比的是进入 write 前 vs 结束后两张 map，不是只看总数对得上）。
2. **活动句柄**：`process.getActiveResourcesInfo()` 的计数必须回到 phase 开始时；判定是**有界
   等待**（最长 2s、每 25ms 采样一次），不是 sleep 一次就下结论——原因见下面「有界等待与
   请求器」。
3. **`%TEMP%` 沙箱根**：`dsh-ssh-sandbox-*` 目录数量不变（write 不新建任何磁盘沙箱；store 写的是
   `env` phase 已经建好的那个沙箱里的 `state.json`）。

**有界等待（2s / 25ms）——判定标准没有放宽**：句柄与 `%TEMP%` 沙箱根合成为一份
`{key: number}` 快照，交给 `waitForBaseline`：从阶段结束开始**最长等 2s、每 25ms 采样一次**，
只有某次采样与基线的 delta 全为 0 才写 `residue=none`。为什么不是「sleep 后单次比较」：负载下
OS 释放 socket / 计时器是异步的（连接关到一半时 `TCPSocketWrap`/`Timeout` 还在），单次采样会
把「还在关」误判成「写没回基线」——这正是此前 write 在压测下偶发假红的原因。要说清楚的是：
**2s 内始终没回到基线仍然判失败**，真实泄漏（没关的句柄、没删的临时根）一样会红；改的只是
「什么时候算最终结论」，判定标准一点没放宽。单测 G4–G6 用注入的 `now`/`sleep` 钉死三种情形：
第一次就干净、第 3 次才干净（证明不是单次采样）、一直不干净必 `clean:false`。

**请求器为什么从 `fetch` 换成 `node:http`**：之前用全局 `fetch`（undici），即使发
`connection: close`，undici 仍会把连接放进 keep-alive 池，socket 和它的超时计时器要等事件循环
稍后异步释放——于是单次采样抓到孤零零的 `TCPSocketWrap:1`/`Timeout:N`（实测复现，就是误红
来源）。现在 `writeRequest` 用 `node:http` + 一次性 `http.Agent({keepAlive:false})` +
`Connection: close`，response 读完 body 后显式 `socket.destroy()` 并**等 socket 的 `close`
事件**再 resolve，`finally` 里 `clearTimeout` + `agent.destroy()`：请求器返回时连接**已经关
了**，而不是「还在关」。

**探针设备为什么保存为「已断开」**：`hosts/save` 只验证设备投影、不建隧道，但插件的可见性轮询
会在写窗口里对**未断开**设备做健康探测；开发机的 2222 可能正被别的服务占着（本机实测是一个无关的
python 监听），一旦连上就会留下半开的 SSH socket + 计时器（没人监听时也会留下 1.8s 的重试 sleep），
把「后台轮询的尾部」误报成 write 残留。驱动把探针设备直接以 `disconnectedAt` 保存，轮询在
`lib/index.js` 的设备过滤阶段就跳过它；`save/delete` 投影与判定标准都没有因此变松。

**做不了闭环的写路由**（从真实路由表推导，8 条，全部进 `skippedWrites=[{path,reason}]`，绝不
静默忽略）：

| 路由 | 为什么跳过 |
| --- | --- |
| `/ssh-remote/terminal/open`、`input`、`resize`、`close` | 需要真实 SSH PTY 会话；沙箱没有远端通道，开不出可关闭的终端 |
| `/ssh-remote/transfer/enqueue`、`retry` | 需要真实 SFTP 通道才能入队/重试；成功路径无法闭环（`cancel` 的未知 id 幂等路径已单独断言） |
| `/ssh-remote/transfer/cancel` | 取消真实传输任务要先有 SFTP 任务；本 phase 只断言「同一个不存在 id 连续两次 404 + code」 |
| `/ssh-remote/runtime/visibility` | 只改后台轮询可见性开关，没有可回读的 GET 投影；且会启动对假事件的 SSH 轮询，不写 |

**不证明什么**：

- 不证明**真实 SSH 下的写**：所有写都落在假宿主 + 沙箱 store，没有真实设备、真实 SFTP、
  远端文件系统；`hosts/save` 也不会真的去连 `127.0.0.1:2222`。
- 不证明**并发写**：4 条往返是串行的；并发写/交错写的竞态不在本 phase（`load` 只压 GET）。
- 不证明**不可逆操作**：删除远端 workspace、清理远端数据这类无法还原的写，一律不做（宁少测，
  不许写脏）。
- 不证明**客户端表单**：浏览器半的提交、校验、乐观更新、错误提示都没有跑；这里只到 HTTP 契约。
- 不证明**影子状态**：`write` 只比较 GET 投影与句柄/目录；内存增长、后台轮询的长期副作用不在
  这里（soak 管内存，但那是另一套断言）。

---

## 6. 已知边界 / 残余

- `close()` 只能给插件 detached 工作一个**固定长度**的落盘窗口（假宿主默认 100ms），不是
  「等它们结束」。真 `apply()` 的 `store.load()` 首次写 `state.json` 就是这种游离工作；驱动在
  teardown/每轮 soak 里自己再等一会儿（teardown 150ms）兜底。万一 dispose 之后目录又被重建，
  驱动会**再次清理并明确告警**（`lateWrite`），不静默留残骸。
- 开发机上**正在跑的真 DSH 实例每约 5s 重写** `~/.dsh/ssh-remote/state.json`（内容是连接健康
  计数）。这是 §4 里那条「显式排除 state.json + 重新严格比对」的来源；如果某个非 `state.json`
  的文件也在变，命令会失败并让你停掉实例后重跑 —— 抖动要上报，不许改阈值消化。
- `sweep` 只断言「没有 5xx」：`400`（缺参数）、`404`（未知 id）、`405`（方法不符）是预期拒绝；
  目前实测 `200:13, 400:10, 404:13, 405:27`。
- 非 GET 路由（当前 9 条 POST-only）：`/ssh-remote/forwards/action` 由 `write` phase 闭环
  （add→remove），其余 8 条显式跳过并逐一给出原因（见 §5.3）；`write` 的写全部落在沙箱 store，
  仍**不证明**真实 SSH/SFTP 下的写语义。
- 假宿主只按 `kind: 'exact'` 精确分派，参数化路由在两条载体上都给 404 —— 双载体一致，但不代表
  真实 DSH 的参数路由行为。
- 长轮询/流式路由若将来出现，会以 5s 超时暴露成 `sweep` 失败（当前没有这类路由）。
- `soak` 的活动句柄基线取自 soak 开始时（sweep/parity 用 `connection: close` 收干净，不留下
  keep-alive 空闲 socket 污染基线）。若本机有别的进程抖动，计数可能 ±1，属于允许范围的上限；
  连续多轮单向增长才算泄漏。
- `soak` 的内存判定是**宽阈值防抖**，不是泄漏定量（§5.1）：存在真实但缓慢的堆增长时它会
  **漏报**。本机 200 轮实测 heap 尾部中位数涨了 17.1 MiB（0.706 倍）照样判 pass，因为绝对量没到
  24 MiB；看到 `mem=` 里 `growthBytes`/`growthRatio` 持续为正且 `rssTail` 单调上行时，应手工跑
  更长 soak（`--soak=200 --mem-every=5`）复看趋势，不要因为「判 pass」就当作内存没问题。
- 内存采样点的数量取决于 `--mem-every` 与 `--soak`：soak 因句柄泄漏提前中断时可能一个点都
  没采到，此时 `soak.memory.samples=0`（不判泄漏，因为无从判断），不当成「内存通过」的证明。
- 内存数字受**同时运行的其它进程**影响（本机并行跑测试/构建会抬高 heap 与 RSS）；同一台机器
  上新旧两次绝对值不可直接对比，趋势判定只用同一次运行内的前/后分位。
- `load` 的并发全部在**假宿主进程内**：web 侧走 `127.0.0.1` loopback，桌面侧走进程内
  `Request`/`Response`，**没有任何 SSH 连接、没有真设备**。它证明「路由与共享状态在并发下不炸、
  两个载体并发一致、关闭即拒」，**不证明**真机并发下的 SSH 连接池行为。关闭后的探测也只在
  `127.0.0.1` 上做，连接被拒本身就是预期结果之一。
- `chaos` 的故障是假宿主上的**进程内注入**（分派层抛错 / socket destroy / 半截响应），不是真实
  网络故障；只覆盖 §5.2 表里的四类，**不证明**真实网络分区、远端崩溃、客户端重试退避，也不
  证明 handler 内部异步异常或监听器抛错（那些仍要靠单测/真机）。注入只按 `path` 精确命中真实
  路由，参数化路由的 404 也被当作基线参与恢复断言（不证明参数路由在故障下的行为）。

## 7. 加新 phase / 新断言的规矩

1. **先在本文件写「证明什么」**，并写清「不证明什么」的边界；没有文字说明的断言不许进驱动。
2. 再加代码：每个 phase 必须有 `name`/`status`/`ms`/`detail`，失败不许标 `skip`（skip 只留给
   「`--only` 未选中」或「前置 phase 失败」）。
3. **不允许**为了让 Windows 抖动过去而静默放宽阈值（例如把 ±1 改成 ±2、把 5xx 改成白名单）。
   抖动要上报给 root 并在本文件记录原因；放宽必须有本机证据 + 这里的一句解释。
4. `--json` 形状只许**新增字段**，不许改已有字段的含义；改形状要同步本文件 §2。
5. 新增 phase 的默认执行顺序放在 teardown 之前；依赖用 `requires` 声明，让 `--only` 能自动补前置。

## 8. 相关文件

- `scripts/sandbox.mjs` —— 本命令的驱动（十个 phase + 退出码 + JSON 报告）。
- `scripts/sandbox-env.mjs` —— 环境隔离层（一次性沙箱、`assertIsolated()`、真环境快照比对）。
- `scripts/sandbox-host.mjs` —— 假 DSH 宿主（真 loopback + 进程内 connection 载体 + `ctx` 动词
  + `host.chaos` 故障注入钩子）。
- `test/0.6.0-sandbox-harness.test.mjs` —— 两个底座的回归锁（当前 46 例；含 W8-E 的 3 例 soak 内存
  基线：`memoryVerdict` 双阈值判定、采样点公式、真 driver 的 `--json` 形状；含 W8-F 的 3 例 chaos：
  PRNG 确定性、`--only=chaos` 快速跑、注入非空跑 + 恢复；含 W8-G 的 3 例 write：真 driver 的
  `--only=write` 形状、判定器拒绝「只验 200」、全量 GET 分布比较器与残留；含 W11-3 的 5 例 write
  抗抖动：`waitForBaseline` 首次采样就干净 / 第 3 次才干净 / 一直不干净必失败（判定没放宽）、
  `numericDelta` 的零项省略形状、静态断言「`runWrite` 的残留判定必须用有界等待且窗口 ≥1000 ms」；
  42 = 37（W8-G 时点）+ 这 5 例，为历史计数；当前另外包含 C6b/C6c 严格例外反证、A9 确定性快照消失点与 C6d 真驱动反证，共 46 例）。
- `package.json` —— `sandbox` / `sandbox:soak` / `sandbox:stress` / `check:fire` 四个脚本行。