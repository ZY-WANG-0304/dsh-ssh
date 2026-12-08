# dsh-ssh-core Host service contract v1

状态：files 能力已在源码实现（`packages/host-core/files-access.js` 提供 §18 的 13 个方法，`capabilities.files` 由 files adapter 是否传入决定；`packages/files` 已按 capability 接线并注册 21 条 `/ssh-remote/{remote,local,files,transfer}` 路由，不再是 dormant 占位，见 §18）；§9 route registry、§10 最小只读 facade、§12 provider 生命周期、§13 私有 shared runtime、§15 Desktop/Web carrier hub 与 §16 Host entry 接线已有独立批准并落入仓库源码。§11 和 §14 记录隔离机制探针，不表示 live Host、profile 组合、功能包或完整拆分已验收。§17 与 §18 分别冻结 terminal、files consumer 所需的 Core API。files 的 Client 半与三包经生成式 `vendor/` 自包含已落地；发布、split 入口接线与目标 profile 激活仍未完成，§18.11 列出的未验证项继续成立。

## 1. 目标和运行时事实

`@looooong/dsh-ssh-core` 是唯一的 core service provider。terminal、files 等功能包只依赖该服务，不导入 core 的模块、Store、manager 或连接池。兼容聚合包可以组合 core 与功能包，但同一 profile 仍只能运行 legacy 单体或 split 组合中的一种。

依据 DSH 安装文档与已安装 Cordis 源码，Loader 每个 row 都会由 `registry.plugin(...)` 建立一个 plugin fiber。跨 row 的 `ctx.reflect.provide(name, value)`、`ctx.inject()` 和 `ctx.get(name)` 服务协作可行，但 provider 和所有 consumers 必须处于同一个服务 isolation realm：Loader 文档说明 `isolate` 控制 service instances，并要求服务提供者与消费者使用相同 realm；Cordis 源码显示 `get` 按 isolate key 查找服务，`provide` 在当前 fiber 注册实现并返回 disposer。

`inject` 表达必需服务依赖并使 fiber 在依赖可用时激活；它不保证 rows 按配置/声明顺序启动。Cordis 卸载时会等待 provider 服务的 dependents 释放，然后运行 provider disposables；dependent fiber 的卸载会移除依赖并释放等待中的 provider。因此消费者资源应在 consumer 自身生命周期清理，provider 的清理发生在消费者之后。

这些机制不证明当前 profile rows 已满足条件：**当前 profile 的 provider/consumer `isolate` 配置与组合仍未验证**，也未验证这些 split package 能成功激活。§3 的完整 facade（含 `targets`/`jobs`/`errors` 面与业务状态写入）仍是提案，不代表这些能力已经落地；§10、§12、§13、§17、§18 中已被实现的部分以各节记录的现状为准。

## 2. Canonical identity 与版本协商

- **唯一 service name：** `@looooong/dsh-ssh-core`。它与已存在的包名一致，避免将临时内部 key 提升为公共 API。
- **契约版本：** service 对象提供只读元数据 `contract: { name: '@looooong/dsh-ssh-core', version: 1 }`。整数 `version` 表示契约主版本；包自身 npm 版本不参与运行时 API 协商。
- **兼容规则：** v1 consumer 只接受 `version === 1`，并检查所需方法存在且为函数。缺失服务、不同版本或缺失方法均视为依赖不兼容；required consumer 明确失败并给出诊断，optional consumer 保持 dormant。禁止静默猜测、尝试临时别名或让 consumer 自行探测 core 私有字段。
- v1 内只增补可选方法/能力时保持 `version: 1`；移除、重命名、改变语义或收紧参数/返回值时升主版本。新主版本以新 service 实例/显式协商发布；同一 consumer 不得把 v2 当 v1 使用。

terminal 与 files 迁移入口按本契约冻结的 canonical name `@looooong/dsh-ssh-core` 查询服务，并检查 contract v1 与各自 capability。`packages/host-core/index.js` 现在注册的 service 已带 terminal 与 files 两个 capability（各自由对应 adapter 是否传入决定），terminal/files 两个功能包也都已按 capability 接线而不是固定 dormant。但没有用户 profile 启用或 runtime activation 证据；并且不得兼容性地同时注册多个别名。

## 3. v1 facade

下列形状仅为设计提案，不是已批准的 API。具体参数及响应 schema、错误 code、超时、取消选项和各操作所有权须由 root 在实现前逐项决策并冻结；所有异步 I/O 方法预期返回 Promise。不可变结果应返回 DTO/副本，不返回 manager、pool、Store 内部对象。

```js
{
  contract: { name: '@looooong/dsh-ssh-core', version: 1 },
  capabilities: { terminal: true, files: true },
  state: {
    getSettings(),             // 脱敏只读快照
    listHosts(),               // 公开字段的只读快照
    getHost(hostId),           // 公开字段的只读快照或 null
  },
  targets: {
    run(request),              // 通过 core 解析目标并执行受限命令
    listDirectory(request),    // 目标文件系统只读操作
    readFile(request),         // 有大小上限的只读操作
    writeFile(request),        // 明确授权路径的写操作
    mutateFile(request),       // v1 受限文件变更操作（如 mkdir/remove/rename）
  },
  jobs: {
    submit(request),
    get(jobId),
    cancel(jobId),
  },
  errors: {
    normalize(error),          // 返回稳定、脱敏的公开错误 DTO
  },
  routes: {
    register(featureId, definitions), // 注册该 feature 自己拥有的 HTTP routes；返回 disposer
  }
}
```

Feature 仅获得自己实际使用的能力；`capabilities` 表示当前 provider 可用的可选能力，consumer 还必须检查调用方法存在。此 facade 不提供 `store`、任意 `get/set`、Manager/Pool 实例、可变 Map、凭据明文、通用 shell 任意执行入口或可绕过目标授权的底层 transport。外部命令只能走 core 既有目标解析、策略校验、超时与清理边界。

### 只读与变更边界

| 资源 | consumer 可做 | 禁止事项 / 所有者 |
|---|---|---|
| settings、hosts | 读取脱敏 DTO 快照 | 直接改 Store 字段、读秘密原文；core 独占 schema、迁移及持久化 |
| SSH credentials、known-hosts、连接池 | 通过 core 已授权的 target 操作间接使用 | 读取凭据明文、持有 pool/client、改变连接生命周期；core 独占 |
| remote targets / files | 按能力调用 `targets` 方法；写入必须是明确的变更动作和受控路径 | 任意绕过 core 的 SSH/SFTP/TargetPool；terminal/files 各自不得构造第二套共享池 |
| jobs | 提交、查询、取消由该 feature 拥有且受限的工作 | 直接操作 JobManager、跨 feature 取消任务；core 管理共享执行生命周期 |
| routes | feature 只注册归属自己的路径和 handler | 修改 core dispatcher、覆盖别的 feature 路径、重复注册 legacy route |
| errors | 调用 `normalize` 获得公开 DTO | 暴露内部堆栈、秘密、主机凭据或本地绝对路径 |

Store 的业务状态变更不能通过通用写 API 开放。v1 不向 terminal/files 暴露主机配置写入口；未来 domain-specific mutation 方法及其授权/校验、事件副作用、错误和结果 schema 均待 root 决策并逐项冻结，不得由实现者自行推导。当前 core 目标包含 Store/secrets/SSH/Target/RemoteManager/Jobs/errors/dispatcher，但 RemoteManager 的命名操作清单也尚待决策。

`targets` 方法当前只是占位草案。实现前必须冻结每个 request/response schema、超时与取消语义、目标授权和本地文件系统行为，并分别明确 SSH、WSL、Docker 的能力边界；不得将 `run(request)` 解释为任意 shell 入口。

## 4. Routes 与生命周期归属

Core 拥有唯一 HTTP dispatcher、共同响应/错误包装、脱敏、路由冲突检查和共享 transport/Store/Job 生命周期。Core 自己只注册经 root 确认归 core 的 endpoints；当前已冻结的清单只有 `/ssh-remote/jobs`（§18 决策 1），其余尚未冻结。当前 `/overview` 混合 hosts/workspace 数据，`/jobs` 出现在 files 路由模块而 JobManager 属 core——该归属矛盾已由 §18 决策 1 解决：`/jobs` 归 core，不随可选 files 包启停；`/health` 包含 feature 细节，`/settings` 的 route/owner 需确认，这两项仍不得依本提案推定 owner。`/native/sync` 属 workspace projection，不归 core。

Terminal 拥有终端 route definitions、PTY/terminal manager、会话和专属清理；files 拥有文件/editor/transfer route definitions 及对应 manager/清理。功能包通过 `core.routes.register(featureId, definitions)` 注册路由，`featureId` 必须等于该包固定身份。注册器应验证路径归属、不允许重复、返回单 feature disposer；卸载时只移除该 feature 的 routes/handlers。功能包不能直接挂载另一套 dispatcher，也不能注册 core 或其他 feature 的路径。`packages/host-core/route-registry.js` 已实现 owner/path validator、重复检查与单 feature disposer，terminal 与 files 都已在用它注册自己的路由；仍未冻结的是 handler context/error/timeout schema（现在 handler 直接收 carrier 的 raw `req`/`res`，没有 core 包装的 context 或超时语义）。精确 core endpoint 清单已由 §18 决策 1 确定为 `/ssh-remote/jobs` 一条，其余 endpoint 归各自 feature 包。

host 删除的清理目前有两种实现：legacy 单体在 `lib/index.js` 里包装 `store.removeHost` 来触发 terminal/forward 清理；split 侧的契约已由 §17.2 冻结并由 `packages/host-core/terminal-access.js` 实现（core 包装 `store.removeHost`，按真实状态转换发布 `events.onHostRemoved(hostId)`，订阅返回 disposer）。仍存在一个未解决的接线问题：`events` 目前只在 terminal capability 可用时出现在 service 上，files 在 terminal 缺失时拿不到该事件（详见 §18.8）。legacy 与 split 不得共用同一个 runtime。

Provider 通过 `ctx.reflect.provide(CORE_SERVICE, service)` 暴露 facade，并在其生命周期结束时调用返回的 disposer。Cordis 等待 provider 的 dependents 释放后才运行 provider disposables（见 §6、§8）；每个 consumer 的 route / timer / listener / manager 都必须由其自己的插件生命周期清理，core 不代替 consumer 拥有 feature 资源。具体实现仍须验收各 consumer 确实注册并执行了所需清理。

## 5. Required / optional dependency semantics

- **Terminal 与 files：required core dependency。** 其正式 split 模式中，启动前必须有兼容的 v1 core，并且对应 capability 可用。缺少 core、版本不符或 capability 缺失时，不能静默 no-op 后宣称功能启用；应提供明确插件诊断/启动失败。迁移脚手架里 capability 缺失时的 dormant + 结构化 reason 仍是当前保留的降级策略（能力可用时两个包都已正常激活，不再整体 dormant）。
- 在 Cordis 插件定义中，consumer 应以 `ctx.inject()` 声明 canonical service 依赖，使其在服务可用时才激活，并获得依赖缺失/变化的处理；这不意味着 Loader row 声明顺序决定启动顺序。在 apply 阶段仍检查 facade 的 `contract` 与所需方法，防止版本/API 不兼容。不得只靠独立 `ctx.get()` 轮询服务存在性。
- **Workspace identity 为 optional。** terminal/files 若可在无 workspace service 时通过显式 host/path 请求工作，则可不声明 workspace 依赖或通过独立可选能力注入；只有需要“当前 workspace”语义时才使用它。core 不依赖 workspace/terminal/files。
- 兼容聚合包在 split 模式下提供 core 后再纳入所选 feature rows；legacy 模式不得同时载入这些 split Host providers/consumers。

## 6. 依赖等待与卸载顺序

```text
core fiber provides service
          |
          +--> terminal fiber injects service, activates when available
          +--> files fiber injects service, activates when available

unload: stop/clean consumers first → release provider dependents → clean provider
```

Cordis 的 `inject` 让 required consumer 在依赖服务可用时激活；不要把它解释为 Loader row 声明顺序就是启动顺序，也不要让 feature 靠轮询 `ctx.get()` 猜 provider 是否就绪。服务 realm 必须匹配（见 §1、§8）。卸载时 Cordis 等待 provider 实现的 dependents 被释放后才运行 provider disposables，因此 consumer 的 routes/resources 应由 consumer 生命周期先清理；再由 provider 清理服务。

## 7. staged migration

1. **冻结接口并验证运行时 seam。** 把本文件的 identity、v1 版本语义、方法责任和 route owner 作为实现前提；核对目标 profile 的 provider/consumer `isolate` 配置，并在目标组合验收 service realm、依赖等待和卸载清理行为。Cordis 4.1.0 的机制证据已列于 §8；若目标 realm 无法保证相通，暂停 service wiring，改用 DSH 支持的同 realm/显式桥接机制并更新本契约。
2. **抽 core facade。** 把 Store、秘密、SSH/Target、RemoteManager、Jobs、公共错误与 dispatcher 基础设施整理到 core 内部；内部模块继续私有。core 注册一个 v1 service，验证 disposer；provider 只持有一套共享状态和连接池。`packages/host-core` 已不再委托 legacy `lib/index.js` 的完整 Host apply，而是组合私有 shared runtime 与最小 provider；它的根 `lib/` 运行模块依赖已改由包内生成式 `vendor/` 提供（`scripts/vendor-packages.mjs` 生成，`npm run vendor` 重建，`test/vendor-freshness.test.mjs` 逐字节防漂移），源码层面已自包含；但发布与 profile 激活层面未完成。
3. **迁 terminal consumer。** 将临时键替换为 canonical name，声明 required injection，核验 v1/capability，迁入终端专属路由、PTY lifecycle 与清理；验证 core 缺失/不兼容时明确失败，且不与 legacy terminal routes 并行。
4. **迁 files consumer。** 同样替换临时键并声明 required injection；迁入文件、编辑、传输 routes 和资源管理，限制所有文件操作经 core targets facade；不得访问 core Store/transport 私有对象。
5. **组合和兼容切换。** 更新兼容聚合包选择 legacy 或 split 的唯一模式。按完整 route 清单、Store schema/状态兼容和启停 disposer 验收后切换；保留 legacy 回滚路径，不同时启用两套 Host 实现，不删除用户数据或远端目录。

本任务只定义文档契约；以上步骤不是已执行的迁移声明。后续进展（历史记录）：步骤 2、3、4 已在源码层面完成（core facade/shared runtime、terminal consumer、files consumer 均已落地），步骤 1 的目标 profile realm 验收与步骤 5 的组合/兼容切换仍未执行。

## 8. 事实来源、未验证项与风险

- DSH 安装文档：`dsh-doc/references/composition-reference.md:13-18` 说明 Loader row 字段和 `isolate` realm 语义；`dsh-doc/references/compositions.md:71-75` 要求服务提供者与所有消费者放在同一 realm，并指出 Host 服务应配置在 Host。
- 已安装 DSH 源码：`@deepseek-ai/cordis-plugin-loader/lib/index.js:449-452` 建立 Entry context，`:580-593` 通过 `registry.plugin(...)` 创建 row fiber。
- 已安装 Cordis `@deepseek-ai/cordis` 4.1.0 源码：`lib/index.js:600-638` 检查 required injections 并在服务可用时激活 fiber；`:693-719` 等待 dependents 释放后运行 provider disposables，并在 dependent 卸载时释放 provider；`:1347-1355` 以 isolate key 查询服务；`:1384-1414` 在当前 fiber 注册 service 并返回 disposer；`:1422-1438` 只向共享相同 isolate key 的 fiber 通知服务变化；`:1665-1677` 定义 required inject 的激活语义。Loader manifest 版本为 `@deepseek-ai/cordis-plugin-loader` 1.1.0，Cordis manifest 版本为 4.1.0。
- 仓库包职责和阶段约束依据：[`docs/plugin-architecture.md`](plugin-architecture.md)，尤其现有占位状态、路由归属、依赖方向、阶段 0–5 与单 profile 互斥规则。
- 迁移现状依据：`packages/host-core/index.js` 不再委托 `../../lib/index.js` 的完整 Host apply，而是组合私有 shared runtime、carrier hub 与最小 provider，并自行注册 core 自有的 `/ssh-remote/jobs`；terminal 的 `packages/terminal/index.js` 与 files 的 `packages/files/index.js` 均查找 canonical name `@looooong/dsh-ssh-core`，检查 contract v1 和对应 capability，只在 core 缺失/不兼容/能力不可用时保持 dormant 并报结构化 reason，能力可用时构造自己的 manager 并注册路由；files 的 Client 半也已在 `packages/files/client/` 落地（18 个分片 → 自包含 `client.js`），三包的根 `lib/` 依赖已由生成式 `vendor/` 提供。canonical name、v1 schema、能力检查与 files Client 半均已由源码实现，但没有任何 profile 接线或现场激活证据，split 组合也尚未验收。
- **仍未验证：当前 profile rows 的 `isolate` 配置及组合。** 文档/源码证明机制要求 provider 和 consumers 共用服务 realm，但没有 Inspect/live row config 证据证明本 profile 的配置已匹配；也没有证据证明这些 split package 已成功激活。§3 的完整 facade 仍为提案，落地前须确认 profile 配置并实际验收；§9–§18 已批准并落入源码的切片以各节记录的现状为准。
- 风险：如果 split rows 的服务 isolate 不同，`ctx.get()`/injection 将无法解析同一实现；若运行时 API 或路由 dispatcher 接口与提案不符，须在实现前调整契约，不能用隐式全局注册、临时别名或直接导入来绕过。

## 9. 第一阶段已批准切片：包内 route registry

本节由 root 冻结，仅批准 `packages/host-core/route-registry.js` 的 feature 路由归属、注册事务和生命周期基础设施。后续 §10、§12、§13、§15、§16 分别批准了最小 facade/provider/runtime/carrier/Host entry 切片；这不提升 §3 的完整终端/文件 facade 提案，也不授权安装或启用任何 live profile row。Phase F 后入口已不再委托完整 legacy Host apply；legacy/split 互斥规则继续适用。

### 9.1 输入、输出与挂载边界

```ts
type Dispose = () => void;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
type Handler = (req, res) => unknown | Promise<unknown>;
type RouteDefinition = {
  kind?: 'exact';
  path: string;
  methods: Method[];
  handler: Handler;
};
type MountedRoute = RouteDefinition & { kind: 'exact' };

createRouteRegistry({
  mount, // (definition: MountedRoute) => Dispose，同步挂载并返回清理函数
  ready, // Promise / thenable；省略时视为已就绪
}): {
  register(featureId: string, definitions: RouteDefinition[]): Dispose;
  dispose: Dispose;
};
```

输入的 `kind` 可以省略；提供时只接受 `'exact'`。无论输入是否包含 `kind`，mount 始终收到经过清理的 `kind: 'exact'`，不能挂载前缀或模式路由。

`register` 同步校验、预留并挂载一个非空批次，成功后返回该批次的幂等 disposer。同一 owner 可拥有多个批次，每个返回值只清理其自身批次。registry 的 `dispose()` 幂等，清理全部批次并永久关闭后续注册。注册参数中的 `methods` 必须复制；挂载器只收到经过校验的 `kind: 'exact'`、`path`、`methods` 和包装后的 `handler`，不能透传额外元数据成为 carrier 配置。

Handler 使用 carrier-neutral 的 `(req, res)` 参数。registry 等待就绪后原样转交这两个参数和 handler 的结果/异常；本切片不定义新的 core handler context、HTTP 错误 body、超时、取消或 transport API。（历史：当时共同响应、错误包装和各可用 carrier 的适配都还须由后续接线任务冻结及验收；carrier 适配已由 §15、§16 在源码层面实现，handler context 与超时语义仍未冻结，因此仍不能据此声称已可运行。）

### 9.2 Owner、精确路径与方法冲突

| 固定 featureId | 已分配路径范围 |
|---|---|
| `@looooong/dsh-ssh-terminal` | `/ssh-remote/terminal` 及其子路径 |
| `@looooong/dsh-ssh-files` | `/ssh-remote/files`、`/ssh-remote/editor`（预留，当前无 endpoint）、`/ssh-remote/transfer`、`/ssh-remote/remote`、`/ssh-remote/local` 及各自子路径 |
| `@looooong/dsh-ssh-core` | `/ssh-remote/jobs`（精确路径；见 §18 决策 1） |

表中 files 的五个前缀与 core 一行由 §18 冻结，并已同步到 `packages/host-core/route-registry.js` 的 `OWNERS`（core、terminal、files 三条，files 五个前缀）。本节其余校验语义不变。不分配这些前缀时，legacy 8 条 `lib/routes/files.js` 路由里有 7 条落在 `/ssh-remote/remote/*`（3 条）与 `/ssh-remote/local/*`（4 条），注册会抛 `Route path is not allocated to this feature`。

Owner 必须与表中身份完全相等，不接受别名或未分配 owner。路径归属以“等于前缀”或“前缀后紧接 `/`”判断，例如 `/ssh-remote/files-extra` 不属于 files。分配范围只允许 owner 注册范围内的精确路径，不会把该范围挂为前缀匹配器，也不批准任何具体 endpoint 的请求/响应业务 schema。其他路径及 core、devices、workspaces、forwards 的 endpoint 分配继续待定。

每个 definition 必须有函数 handler、规范的绝对字面路径和非空 `methods` 数组。路径每段只允许 `A–Z`、`a–z`、`0–9`、`.`、`_`、`~`、`-`，整段不得为 `.` 或 `..`；不接受空段、尾部斜杠、通配/参数、百分号转义、查询串或 fragment。方法仅接受上列大写值，不接受重复值、隐式全部方法或通配方法；不得将 GET 自动扩为 HEAD。

冲突键为 `(path, method)`。批次内及已有活动批次间的重复键均须在挂载前拒绝。同一路径允许注册互不重叠的方法；每种可用 carrier 的 mount adapter 都必须保留这个语义，不能因底层仅按路径索引而覆盖、遮蔽或误卸载另一个方法的 handler。后续真实接线必须验证这项行为；逻辑 registry 通过不等于实际 carrier 已通过。

### 9.3 原子注册、回滚与清理

1. 先验证整个批次的 owner、definitions、路径、方法和冲突；任一无效项都不调用 mount。
2. 挂载前预留整个批次的全部冲突键，防止同步 mount 回调重入时抢占尚未挂载的键。每项 mount 必须同步返回函数 disposer。
3. 任一次 mount 抛错或返回非函数，立即禁用本批次全部包装 handler，按逆序调用已取得的挂载 disposer，并释放本批次所有预留键；其他批次保持有效。重新抛出失败，清理失败也必须可观察，不能静默吞掉。
4. 批次 disposer 先使本批次 handler 全部失效，再逆序卸载并释放其键。即使一个卸载失败，也要尝试其余清理并释放预留；重复调用不再卸载。registry.dispose 同样尝试清理所有批次并汇总失败，不接受新注册。
5. mount adapter 必须保证自身单次挂载失败时不遗留未返回 disposer 的副作用，并使各 disposer 只移除自己挂载的路径/方法。registry 无法替一个未交回清理句柄的 carrier 回收其隐藏副作用；原子回滚须连同 adapter 验收。

### 9.4 就绪屏障与失效 handler

每次 dispatch 在等待 `ready` 前检查所属批次仍有效，等待完成后再次检查，再调用业务 handler。`ready` 拒绝时传播失败，不执行业务 handler；等待期间批次或 registry 已 dispose 时，旧 handler 必须拒绝，即使 carrier 仍持有其引用也不能进入业务代码。清理或注册回滚后的旧引用同样失效，重新注册相同路径也不能重新激活旧引用。

此失效规则约束尚未进入业务 handler 的 dispatch；已经进入 handler 的请求不会因此自动取消。进行中的 I/O、PTY、timer、listener 和 manager 仍由 feature 自身生命周期负责，具体取消策略待各功能契约冻结。本切片没有验证 live provider/consumer realm、required injection、profile 组合、carrier 挂载或 split 激活；§8 的未验证项与其余迁移步骤全部保留。

## 10. 第二阶段已批准切片：最小 facade 工厂

本节由 root 在 task-256 Phase B 中冻结，仅批准包内 `createCoreFacade({ state, routes }) => { service, dispose }` 基础模块。它不把 §3 的完整 facade 提案提升为已批准接口。后续 Phase F 已将 `route-registry.js`、`facade.js`、`provider.js`、`shared-runtime.js` 和 carrier hub 纳入 host-core 入口与 `package.json` files 清单；Phase F 当时的入口只注册最小只读 v1 service，之后的 terminal/files 切片让入口同时传入 `terminal` 与 `files` adapter，`capabilities` 因此由适配器是否存在决定，不再是固定 `false`。该包的根 `lib/` 运行模块依赖已由包内生成式 `vendor/` 提供（源码层面自包含），但未在 live profile 接线或验收，也未作为 npm 包独立发布。facade 上的 `targets`、`jobs`、`errors` 面与业务状态写入仍未实现（`/ssh-remote/jobs` 路由本身已由 core 持有，但它不经 facade 暴露，见 §18 决策 1）。

### 10.1 Adapter 与公开形状

工厂创建时必须校验 `state.getSettings`、`state.listHosts`、`state.getHost` 和 `routes.register` 均为函数；缺失或非函数时抛出 `TypeError`。Adapter 留在工厂闭包内，公开对象不得暴露 Store、manager、pool、凭据或可变内部引用。

```ts
type SettingsDTO = Readonly<{
  defaultHostId: string;
  dshVersion: string;
  nodeVersion: string;
  localEditor: string;
}>;
type HostDTO = Readonly<{
  id: string;
  name: string;
  kind: 'ssh' | 'wsl' | 'docker';
}>;

createCoreFacade({ state, routes }): {
  service: {
    contract: { name: '@looooong/dsh-ssh-core'; version: 1 };
    capabilities: { terminal: false; files: false };
    state: {
      getSettings(): Promise<SettingsDTO>;
      listHosts(): Promise<ReadonlyArray<HostDTO>>;
      getHost(id: string): Promise<HostDTO | null>;
    };
    routes: {
      register(featureId: string, definitions: RouteDefinition[]): Dispose;
    };
  };
  dispose: Dispose;
};
```

`service`、`contract`、`capabilities`、公开 `state` 和 `routes` 容器均冻结。上例是 Phase B 基础切片（历史）的形状：当时工厂还不接受 `terminal`/`files` adapter，两个 capability 固定为 `false`。现在工厂已接受可选 `terminal`/`files` adapter，`capabilities` 按适配器是否存在取值（传了就是 `true`，不传才是 `false`，见 §18.1、§18.9）；能力启用仍须另行冻结接口并验收，不能以工厂存在为依据宣称功能包可用。公开 surface 仅含上述成员；`dispose` 不属于 service，而是由创建者持有的工厂生命周期句柄。

### 10.2 DTO、只读与参数规则

所有 state 方法均异步调用相应 adapter。settings 只允许输出上列四个字符串字段；host 只允许输出 `id`、`name`、`kind`。字符串字段的 adapter 值不是字符串时输出空字符串；`kind` 仅保留 `wsl` 或 `docker`，其余值归为 `ssh`。不得用展开对象透传未知字段；auth、秘密、routes、paths 等其余字段全部丢弃。这是输出字段白名单，不是对允许字符串内容的通用脱敏器；adapter 仍负责字段本身符合业务公开语义。

每次成功读取都构造并冻结新 DTO；列表也构造并冻结新数组，数组中每个 DTO 均冻结。修改 adapter 原始记录不得改变已返回快照，consumer 不能通过快照改回原始记录。`listHosts` 的 adapter 结果必须是数组，否则拒绝并给出 `TypeError`。`getHost` 要求非空且非纯空白的字符串 ID；非法 ID 在调用 adapter 前拒绝，有效字符串原样传入 adapter；adapter 返回 `null` 或 `undefined` 时结果为 `null`。本切片没有新增写 API。

### 10.3 Facade 关闭与资源所有权

`dispose()` 幂等，仅关闭 facade 的访问门，不关闭 adapter 或 registry，不代替功能包的 route disposer。已关闭后的 state 调用拒绝，`routes.register` 同步抛错，均不得访问 adapter；state 方法在 await adapter 完成后再次检查关闭状态，因此关闭期间仍未返回的读取不能交出快照。已经发起的 adapter I/O 不会因此自动取消。

开放状态下，`routes.register` 将参数和返回的 disposer 转交给注入的 registry adapter；路由 owner、校验、冲突和挂载清理由 §9 负责。工厂创建者仍须明确安排 facade gate、已有 route registrations、provider 和共享资源的清理顺序；本切片不自动卸载已注册路由，也不验证真实 carrier。

## 11. 已安装 Cordis 的离线 canonical realm 证据

2026-12-05 的本地隔离探针使用已安装运行时 Electron 44.7.0 / Node 24.21.0，解析实际安装的 Cordis 4.1.0。探针在独立 Electron-as-Node 子进程创建全新的内存 Context，不连接 GUI、profile 或真实主机，没有安装、网络或重启动作。仓库普通 Node 的依赖查询为 `MODULE_NOT_FOUND`，因此这项证据不是仓库 mock 测试或新增依赖的结果。

后续 canonical 探针使用确切 service key `@looooong/dsh-ssh-core` 和拟用 API `ctx.inject([KEY], callback)`、`ctx.get(KEY)`、`ctx.reflect.provide(KEY, value)`，退出码为 0、结果为 PASS，观察到：

- provider 出现前，先挂载的 required consumers 保持未激活。
- provider 与 consumer 共享同一服务 isolation Symbol 后，consumer 恰好激活一次，并解析到 `{ contract: { name: KEY, version: 1 } }`；不同 Symbol 的 consumer 保持未激活、lookup 无服务。
- provider dispose 时，顺序为 `consumer-start → consumer-cleanup-start → consumer-cleanup-end → provider-resource-cleanup`；consumer 的异步 cleanup 期间仍能访问 live service，随后 lookup 无服务、consumer 回到未激活状态。

探针先注册 provider resource cleanup，再调用 `reflect.provide`；effect 逆序释放会先释放 provision、等待 consumers，再关闭 provider 资源。**该注册顺序是已验证条件，不能推广为任意 disposer 注册顺序都安全。** 初次探针使用合成短名称，canonical 后续探针才验证上述确切 service name 和 API。

证据报告为 [`analysis/core-realm-probe/report.md`](../analysis/core-realm-probe/report.md)，执行工件与命令保留在同一分析目录，不属于发布 API。该证明仅覆盖已安装 Cordis 的内存依赖、realm 和清理机制：探针直接使用 Context plugins，没有加载用户 profile 的 Loader rows。当前 profile 的 isolate 配置、split package 激活、最小 facade 的 provider 注册、HTTP carrier 挂载、功能资源清理以及现场 `/compact` 和图标渲染仍未验证；这些限制不得被离线 PASS 替代。

## 12. 第三阶段已批准切片：独立 provider 生命周期适配器

root 在 task-256 Phase C 中批准包内 `provideCore(ctx, { state, mount, ready })`，由 `packages/host-core/provider.js` 组合 §9 registry 和 §10 facade。该模块只接入调用方提供的 adapter，不构造 Store、凭据、SSH/Target pool 或 manager，不创建网络连接，不代表 Host 入口或完整 core provider 已完成迁移（在 Phase C 当时尚未接入）。Phase C 当时未改入口及 manifest；后续 Phase F 已将该模块接入 core-only Host entry，terminal/files 切片又为它增加了可选的 `terminal`/`files` 入参。legacy/split 互斥规则继续适用。

### 12.1 注册与返回值

调用前验证 `ctx.effect` 和 `ctx.reflect.provide` 都是函数，否则抛出 `TypeError`，不得开始挂载。内部 registry/facade 仍执行各自 adapter 校验。成功路径顺序固定为：

1. 创建 registry，再创建最小 facade；此时没有功能路由注册，也没有构造共享状态或连接池。
2. 通过 `ctx.effect(() => cleanup)` 先注册自有资源清理 effect。
3. 以 facade 的 canonical contract name 调用 `ctx.reflect.provide('@looooong/dsh-ssh-core', service)`。
4. 返回 §10 定义的冻结 service；Phase C 时其 feature capabilities 固定为 `false`（历史），现在 `provideCore` 已接受可选 `terminal`/`files` adapter 并转交 facade，capability 按适配器是否存在取值。

函数不向调用方返回提前释放资源的 disposer，也不在正常路径自行提前调用服务 provision 的 disposer。服务释放由 Cordis 所属 fiber 管理；外部只能按 Cordis 插件生命周期卸载，不能在 consumers 仍依赖服务时绕过它关闭 facade 或 routes。

### 12.2 清理顺序和失败路径

资源 cleanup 幂等：第一次先关闭 facade 访问门，再 dispose registry，即使前一步失败也尝试后一步，清理异常以 `AggregateError` 汇总；后续调用不重复清理。只关闭本切片拥有的 facade 与 registry，不关闭调用方的 state adapter 或共享池。

§11 证明的安装运行时按逆序释放 effects。必须先注册资源 cleanup、后 provision，使 Cordis 在释放后注册的服务时等待 dependents 清理完毕，再执行资源 cleanup。消费者异步 cleanup 因而可在资源关闭前完成必要的 service 调用。此契约依赖该 effect 顺序和 Cordis 的依赖等待机制；不能改成先关资源后释放服务。

如果 effect 注册或 provision 抛错，立即尝试本地 cleanup 后重抛原始错误；cleanup 也失败时将原始错误与清理错误一起汇总。已经登记的资源 effect 以后执行时只会幂等 no-op。注册失败不能被当作已成功提供服务；也不能借本地回滚跳过 Cordis 自身对已注册服务的生命周期管理。

### 12.3 验收范围

本节冻结生命周期适配器，不冻结其余 facade 方法或业务 endpoint。单元测试中的伪 context 可以验证调用顺序、参数、失败回滚、gate 和 route 清理，但不能证明真实运行时等待 dependents。§11 的 synthetic/canonical Context 探针提供机制证据；下面的实际模块探针进一步验证仓库实现，仍不等于当前 profile 的 Loader 配置或真实 carrier 验收。

### 12.4 实际 provider 模块的安装运行时探针

lead 确认模块 ready 并授权后，执行 [`actual-provider-probe.cjs`](../analysis/core-realm-probe/actual-provider-probe.cjs)。它通过 file URL 导入实际 `packages/host-core/provider.js` 及其 registry/facade 依赖，使用 §11 的安装 Electron/Cordis 运行时；state 和 mount adapter 是内存替身，没有使用 live Host 入口或 profile。执行退出码为 0、结果为 PASS，报告记录：

- 同 realm required consumer 激活 1 次，不同 realm consumer 激活 0 次。
- 挂载路由 2 条、卸载 2 条，最终剩余 0 条。
- 活动状态的 `listHosts` 以及 consumer 异步 cleanup 中的 `getHost('h1')` 均仅返回 `{ id, name, kind }`，丢弃输入的 auth/password 字段。
- consumer 在异步 cleanup 中成功读取 state 后，清理自己拥有的 terminal route；到 `consumer-cleanup-end` 之后，provider registry 才清理故意保留的 files route。
- provider 卸载后 canonical lookup 无服务、consumer 回到未激活状态；保留的 `getSettings`、`listHosts`、`getHost` 调用和挂载 handler 均以 disposed 错误拒绝，保留的 `routes.register` 同步抛出 disposed 错误，再次调用 route disposer 安全。

该结果验证实际 adapter 的 effect-before-provision 顺序可在安装 Cordis 4.1.0 中等待依赖消费者异步清理，并在关闭后封住旧 facade/handler 引用。完整事件顺序及计数保留于 [`report.md`](../analysis/core-realm-probe/report.md)。挂载替身不是真实 HTTP carrier，state 替身也不证明真实 Store/凭据/连接池的所有权或清理；探针没有加载 Loader rows，不证明当前 profile realm 或 split 激活。

（历史）当时尚需完整 Host provider 构造、入口与发布资源接入、功能包迁移、consumer required injection、目标 profile realm 配置与现场验收；其中完整 Host provider 构造与入口（§15、§16）、terminal/files 功能包迁移（§17、§18）已在后续切片中于源码层面完成，consumer required injection、目标 profile realm 配置与现场验收仍未完成。此模块本身不授权安装、切换 profile、重载或重启 DSH；本次探针没有建立现场 `/compact`、图标渲染或远端主机验收证据。

## 13. 第四阶段已批准切片：core 私有 shared runtime

root 在 task-256 Phase D 中批准 `createSharedRuntime({ dshHome, log, onRouteChanged, secretWrites, factories })`，实现位于 `packages/host-core/shared-runtime.js`。调用必须提供非空绝对 `dshHome`；工厂不自行选择默认 `dshHome` 或 profile，但底层 Store 仍保留 legacy 导入行为，可能探测 home 与旧配置覆盖项。测试必须同时隔离 `HOME`、`USERPROFILE` 和旧配置覆盖项，不能仅凭显式 `dshHome` 声称不会读取真实 home。`log` 默认空函数，`secretWrites` 默认 `true`，测试可替换 factories。此模块是内部资源所有权基础，不是 consumer API。

### 13.1 单套资源与内部接线

默认 factories 从包内 `./vendor/*` 导入（生成自根 `lib/`，改根 `lib/` 后跑 `npm run vendor` 重建）并依次构造各一个 RemoteStore、SSHPool、TargetPool、RemoteManager、JobManager，所有构造先同步完成，再安排 Store load。（Phase D 时仅此五个；后续 §17、§18 的切片在同一构造段追加了 `createTerminalAccess` 与 `createFilesAccess` 两个私有 adapter，它们复用同一套 Store/SSH/Target/Remote 引用。）共享引用固定为：

- Store 使用显式 `dshHome`、`log`、`secretWrites`；其 `secretStore` 原样交给 SSH pool。
- SSH pool 的 `resolveDevice(id)` 经关闭 gate 后查询同一 Store 的 host，供跳板解析使用。
- TargetPool 接收同一 SSH pool；RemoteManager 接收同一 TargetPool、Store 与 `dshHome`；JobManager 使用同一日志入口。
- `knownHostsPath` 为 Store root 下的 `known_hosts.json`。保存回调等待 ready、检查关闭状态，建立父目录并以 UTF-8、末尾换行和 mode `0600` 写入 JSON；异步写入被跟踪以便 dispose 等待。

`onRouteChanged` 只在 gate 开放时转交调用方 callback；线路健康、active route 的合并和持久化仍由调用方实现，本模块没有迁入 legacy 的 route persistence，也尚未接线。`resolveDevice` 与 `onRouteChanged` 在关闭后抛出 disposed 错误，不得继续调用 Store 或外部 callback。

模块不启动连接、probe、exec、job、轮询、timer、Agent hook 或原生 workspace 投影。构造资源和允许后续显式回调不等于已批准任何 domain 操作。

### 13.2 私有返回值与 ready/state gate

返回冻结的 `{ ready, state, dispose }`，其中 `state` 容器也冻结，只提供内部 adapter `getSettings`、`listHosts`、`getHost`。不返回 raw Store、manager、pool 或秘密对象。（Phase D 时返回面只有这三个键；后续 §17、§18 的切片又追加了 `jobs`、`terminal`、`files` 三个键，`jobs` 只供 core 自有的 `/ssh-remote/jobs` 读取，两个 feature adapter 经 §10 facade 白名单透传。）**这些内部 state 方法的读取结果仍可能是 Store 原始记录引用，并非公开 DTO 或不可变快照；只能交给 §10 facade 做白名单与副本隔离，不能直接暴露给 consumers。**

`ready` 通过 microtask 延迟调用 Store load；如果立即 dispose 在 load 开始前关闭 gate，load 被跳过、ready 拒绝。ready 有内部 rejection sink 防止未观察的后台拒绝，但调用方拿到的 ready 仍保留原始拒绝。state 读取在等待 ready 前、后检查 gate；load 失败或等待中关闭时拒绝，不交出读取结果。

### 13.3 正常 dispose 与 known-hosts 写入

`dispose()` 立即关闭 gate，并始终返回同一个 Promise。它等待已经开始的 load settle，再等待当前跟踪的 known-hosts 写入 settle，最后按逆依赖顺序尝试清理 jobs、remote、target。target 拥有 SSH pool；target 不存在或其清理失败时回退清理 SSH。同步及异步清理都按顺序等待；即使一项失败也尝试剩余项，最后以 `AggregateError` 报告清理失败。Store 无 dispose。load 或写入的失败不阻止清理，其自身 Promise 仍是观察这些操作失败的入口。

保存回调在等待 ready 后、mkdir 后再次检查 gate，关闭后不能发起新保存。dispose 会等待已开始且仍被跟踪的保存；这不提供文件写事务或自动取消已经进入文件系统的 write。正常资源清理和 facade/registry/provider 的组合顺序在 Phase D 当时仍须由后续接线任务负责；该组合已由 §14、§16 的切片在源码与隔离测试中完成，但未在 live profile 验收。

### 13.4 构造失败与异步 rollback

任一同步 factory 构造失败时，不返回可用 runtime、不安排 Store load，立即关闭 gate 并按同样的逆依赖顺序回收已经构造的资源。全部清理为同步且成功时原样抛出构造错误；同步清理也失败时，抛出的 `AggregateError` 保留原始构造错误与已观察到的清理错误。

同步工厂不能等待异步 disposer。如果回滚遇到 Promise 或 thenable，则同步抛出表示 rollback pending 的 `AggregateError`，其中只包含原始错误和**此时已经观察到**的同步错误，不包含尚未 settle 的清理失败。该异常带只读的 `error.rollback` Promise：它等待当前异步清理，再串行尝试剩余步骤，最终拒绝为包含原始错误与全部已观察清理错误的 `AggregateError`。调用方必须 await/catch `error.rollback` 才能取得完整回滚结论；即使清理最终全成功，构造本身仍失败，因此 rollback 仍拒绝。内部 rejection sink 防止无人观察时的 unhandled rejection，不把失败改为成功。

### 13.5 过渡状态与未完成项

shared runtime 的依赖已由包内生成式 `vendor/` 提供（源码层面自包含），但仍未验证可独立发布与 live profile 激活；Phase F 的 `packages/host-core/index.js` 已把它接入 Host provider，后续 terminal/files 切片又让入口把 `runtime.terminal`、`runtime.files` 交给 provider 并注册 core 自有的 `/ssh-remote/jobs`，但该入口未在 live profile 启用或验收。本切片（Phase D）没有实现业务操作、route persistence、功能包迁移或完整关闭时序集成，不暴露 raw transport 给 consumers；其中功能包迁移已由后续 §17、§18 切片在源码层面完成，route persistence 与 live profile 验收仍未完成。现有 RemoteManager.dispose 只标记 disposed，JobManager.dispose 的调用也不能证明运行中 I/O 已 abort；本模块不启动 domain work，因此其资源清理测试不得被描述为完整业务取消验证。

共享 runtime 测试覆盖构造引用、state/load gate、正常清理、异步 rollback 和 known-hosts 保存；真实默认 factories 冒烟仅在 `scripts/sandbox-env.mjs` 创建的临时 home 中执行，关闭 secret writes 并隔离 legacy home override。它没有运行网络或 domain 命令。临时隔离环境中的构造/清理测试不能替代真实网络、用户 profile、持久状态兼容、split 激活或现场 `/compact` / 图标验收，也不授权这些现场动作。

## 14. 基础模块组合与最终门禁证据

### 14.1 实际 shared runtime 与 provider 组合

[`shared-provider-probe.cjs`](../analysis/core-realm-probe/shared-provider-probe.cjs) 在已安装 Electron/Cordis 4.1.0 运行时中导入实际 `createSharedRuntime` 与 `provideCore`，使用全部真实默认 factories，执行一次后退出码 0、结果 PASS，随后输出 `TEMP_CLEANED_ENV_RESTORED`。报告保留于 [`report.md`](../analysis/core-realm-probe/report.md)。

探针在导入共享 runtime 前，将 `HOME`、`USERPROFILE`、`DSH_HOME` 和 legacy 迁移覆盖项设到唯一临时根内，并断言 `os.homedir()` 指向临时 home；显式关闭 secret writes。真实 Store load 在该沙箱写出临时 state 文件，没有调用连接、probe、exec 或其他 domain 操作。消费者通过 canonical service 读取空 host 列表、缺失 host 的 null 和仅含四个批准字段的冻结 settings；公开 facade 与私有 runtime 的顶层成员也分别按契约检查。

组合 provider 先登记 runtime cleanup effect，再调用 `provideCore`，实际事件顺序为：`runtime-ready → consumer-start → consumer-cleanup-start → consumer-cleanup-read → runtime-dispose-start → runtime-dispose-end`。consumer 异步 cleanup 中的 state 读取成功；到 runtime-dispose-start 时，保留的 facade 已拒绝 disposed，证明该组合先完成消费者清理、关闭 facade，再清理共享资源。最后保留的 facade 与 runtime state 读取均拒绝 disposed。环境变量恢复、临时根删除后 stat 得到 ENOENT。

此探针没有挂载功能路由，mount adapter 明确拒绝任何挂载；它证明隔离组合的基础生命周期，不证明真实 HTTP carrier、Loader rows、用户 profile realm、功能包激活或运行中业务取消。Phase F 后 core-only 入口源码已组合这些模块，但这不改变探针本身的范围，也不证明其在 live profile 生效或完成终端/文件迁移；此证据不构成现场 `/compact`、图标或真实主机验收。

### 14.2 root 观察到的最终仓库门禁

本轮首次 `npm run verify` 为 1920 通过、1 失败、1 跳过。唯一失败在 E3 soak teardown 的真实 home 快照检查：运行中的 DSH 原子写入产生的 `state.json.*.tmp` 在两次快照间消失，形成外部写入竞争。未修改快照规则、测试或门禁，未停止、重载或重启 DSH；同一 E3 专项原样复跑 1/1 通过，随后全量原样重跑结果为 **1921 通过、0 失败、1 跳过，全部 gates passed**。

该结果是 root 对本轮仓库状态的自动化门禁观察，不将首次失败隐去，也不把自动化通过扩展为 live profile 或整个目标已完成。完整 core 业务 API、独立发布打包、功能包迁移与现场问题验收仍按前述未完成项推进（功能包迁移此后已在源码层面完成，独立发布打包与现场验收仍未完成）。

## 15. 第五阶段已批准切片：Desktop/Web 可选 carrier

本节由 root 冻结，修正 §9 中“两个 carrier 同时可用”的接线前提；不改变 route registry 的 owner、path/method 校验和资源清理规则。具体 Host entry 接线见 §16；本节本身不表示功能包已接线。

### 15.1 运行模式与依赖

- 安装源码证据：Electron 使用 `connection.fetch` 提供 Desktop 客户端 IPC route surface；Web 使用 `webServer.register`。当前安装的 Desktop Next Host patch 另提供 `desktop-next-webserver`，并配置 `connection`。这说明 Desktop 发行版可同时提供两个 service，但上游 WebServer 文档也记录 Electron/file IPC 模式，不能将两者在所有发行版、Web 模式或 profile 中都视为必需。
- core Host entry 按运行时选择**一个必需平台 carrier**：`process.versions.electron` 存在时 required 为 `connection`，否则 required 为 `webServer`。不得把 `['webServer', 'connection']` 同时列为 Loader row 的 required injections。此选择只区分 Desktop Electron Host 与 Web Host，不读取或推测用户 profile 配置。
- Desktop 模式可通过独立的嵌套 `ctx.inject(['webServer'], callback)` 接入可选 Web carrier；该依赖缺失或晚到不得阻止 core/connection 启动。Web 模式不要求 `connection`。父 core fiber 必须在 Host 默认 isolate；carrier 子 fiber 不得覆盖 isolate。现有离线 Cordis 探针验证的只是同 isolate 机制，不是用户 profile 的实际 row 配置。**Wave 5B 起**，Web 模式在宿主发布 `connection` 时会以独立的可选 `ctx.inject(['connection'], …)` 附着该 carrier（晚到回放已注册路由、detach 时撤销其 `trustedHosts` 授权、服务缺失/注入失败只记诊断 warn 不阻塞启动），仅用于与宿主 `/api` 的 Host 围栏对齐（`dsh web --trusted-host` 对 split 路由生效）；「Web 模式不要求 `connection`」的契约不变。
- Cordis 4.1.0 的 `ctx.inject` 会将声明的每个 service 都作为 required dependency；对单个服务的嵌套 `ctx.inject` fiber 可独立等待该服务，不会让父 apply 的 Loader row 声明同时依赖两个 carrier。

### 15.2 可选 carrier hub 行为

Core 私有 carrier hub 的内部形状固定如下，不把 hub 暴露给 feature consumers：

```ts
createCarrierMount(): {
  mount(definition: MountedRoute): Dispose;
  attachWebServer(webServer): Dispose;
  attachConnection(connection): Dispose;
  dispose(): void;
}
```

hub 支持平台 required carrier 与晚到/缺失的可选 carrier。

- 至少一个平台 carrier 必须在 core service 发布给消费者前附着；否则 core provider 明确保持未就绪/不提供 feature service，不能把 route 注册伪装成成功。运行模式依赖与加载顺序必须用实际安装 Cordis 机制测试，不能仅用 mock 假定。
- 路由批次挂载到当前已附着的所有 carrier。初次注册跨多个 carrier 时按事务处理：任一 mount 失败，回滚该批次在其他 carrier 上的成功挂载并保留原始与清理错误。
- 迟到 carrier 附着时，先将全部现有活动路由挂载到该 carrier；任一失败即逆序回滚该 carrier 本次所有挂载，拒绝附着并记录可观察诊断，不能误卸载已有 carrier 上仍正常工作的 routes。
- 某个 carrier 卸载时，只清理其自身所拥有的挂载句柄；其他 carrier 上的同一路由继续可用。feature disposer 清理该 feature 在全部 carrier 上的挂载；hub dispose 先封闭路由，再清理所有 carrier 和路由资源。Wave 5B 起 `connection` carrier detach 时同时清掉 hub 持有的 `connectionService` 引用（含替换服务守卫），旧 `trustedHosts` 授权不会被后续请求继续读取（F6）。
- 单 carrier 的 Desktop-only `connection` 与 Web-only `webServer`、双 carrier、可选 carrier 迟到/卸载、冲突/回滚和关闭后旧 handler 失效均须有测试。测试替身不等于 live Desktop/Web Host 验收。

### 15.3 当前适用边界

这一阶段只接通 `packages/host-core` 最小只读 Core service；terminal/files capability 当时保持 `false`，且尚无消费者路由（这是本阶段的适用边界，后续 §17、§18 已分别让 terminal、files capability 可用并接入消费者，当前状态以那两节和 §18.9 为准）。Phase G 已把 `connectionRoute` 与 body-size 常量提取至轻量 `lib/connection-route.js` / `lib/http-constants.js`，因此 core carrier adapter 不再导入 `lib/routes.js` 或 `lib/routes/support.js` 及其 feature route graph；shared runtime 的根 `lib/` 依赖已改由包内生成式 `vendor/` 提供（`npm run vendor` 重建，`test/vendor-freshness.test.mjs` 逐字节防漂移）。不得据此宣称 Desktop/Web 用户 profile realm、split activation、carrier 实际 HTTP 表现、功能迁移或旧聚合包切换已通过。只有另行完成对应 consumer 的 required core injection、per-carrier 路由验证、全量功能覆盖及回滚验收，才可继续向终态拆分推进。

## 16. 第六阶段已批准切片：core-only Host entry

Phase F 已把 `packages/host-core/index.js` 从完整 legacy Host 委托改为最小 core-only provider；Phase G 已使 Desktop carrier adapter 不再静态导入 legacy route aggregator。此批准仅适用于当前源码 entry，不代表本机安装插件或启用 split profile。

### 16.1 Entry 组合

- 模块按 `process.versions.electron` 选择唯一 required injection：Electron Host 为 `connection`，其他 Node Host 为 `webServer`；禁止将两个 carrier 同时列为父 Loader row 的 required injections。Desktop 另以独立 `ctx.inject(['webServer'], callback)` fiber 附着可选 Web carrier。Entry 不覆盖 `isolate`，保持 Host 默认服务 realm。
- Entry 先创建 shared runtime 并注册 runtime cleanup effect，再创建 carrier hub 并注册 hub cleanup effect，之后 `provideCore` 注册 facade/registry cleanup 和 canonical service。Cordis 反向清理顺序为 consumers/service、facade/routes、hub、runtime。
- 服务 surface 仅含冻结的 state DTO、route registry、`contract` 元数据；Phase F 时 `capabilities.terminal` 和 `.files` 均为 `false`（历史）。后续 §17、§18 的实现让 Entry 改为把 `runtime.terminal` 与 `runtime.files` 交给 `provideCore`，两个 capability 随之由适配器是否存在决定，core 另外通过自己的 `routes.register` 注册 `/ssh-remote/jobs`（§18 决策 1）。禁止 Entry 同时创建 legacy feature routes、SessionBridge、Terminal/Files/Forward managers、polling、native workspace projection 或 Client UI。
- Entry 使用 DSH_HOME 或 `~/.dsh` 的 legacy 默认策略，shared runtime 和底层模块的根 `lib/` 依赖已改由包内生成式 `vendor/` 提供，源码层面已自包含；但包名、patch、client rows 仍未形成可用的 split/aggregate 组合，也没有独立发布/激活证据。

### 16.2 自动化证据与限制

core Host entry 针对 Electron/Web 运行模式选择、可选 carrier attach/detach、setup rollback 和隔离 home 的 state load 有 package-local 32 项专项测试；执行这些测试不加载 DSH Loader rows。Phase G 的 Desktop adapter、carrier hub、route registry 和兼容 connectionRoute 联测为 52 项通过。上述结果证明仓库源码和隔离测试替身行为，不证明 Electron/真实 Web Loader 激活、当前 profile 同 realm、实际 carrier HTTP 行为、真实 consumer route、功能 UI、legacy↔split 回滚或 `/compact`/workspace icon 现场验收。（历史：Phase F/G 当时未运行完整 `npm run verify` 来验证总体集成；§14.2 记录的全量门禁是仓库整体自动化结果，不改变本节的现场验收缺口。）

Terminal 与 files 的 Host 侧已不再是 dormant 占位：§17、§18 冻结了它们各自所需的最小 Core API，`packages/terminal`、`packages/files` 也已按 capability 构造自己的 manager 并注册路由（terminal 7 条 `/ssh-remote/terminal` 路由、files 21 条 `/ssh-remote/{remote,local,files,transfer}` 路由）。仍未完成的是消费者侧的 required injection 配置、每个 carrier 上的路由实测，以及 host 删除清理事件的接线问题：`service.events.onHostRemoved` 目前仍嵌在 `facade.js` 的 `terminalSurface` 里，只有 `terminal != null` 时才出现在 service 上，而 `createSharedRuntime` 里的 `terminalAccess` 是无条件构造的（详见 §18.8）。在解决之前，files 在 terminal capability 为 `false` 的组合下拿不到删除事件；不得为接线而暴露 raw SSH pool、Store、manager 或敏感 DTO。

## 17. 第七阶段已批准切片：Terminal consumer 的 Core PTY API

本节由 root 冻结，授权下一阶段实现 `capabilities.terminal=true` 所需的最小 Core private adapter 和对应 consumer 迁移。它不授权同时迁移文件、设备 UI、forwards、workspaces/bridge 或整个 Client monolith。Legacy 单体继续持有自己的独立 TerminalManager；同一 profile 不得同时启用 legacy 与 split Host 组合。

### 17.1 公开 facade

```ts
type Dispose = () => void;
type TerminalContext = Readonly<{
  hostId: string;
  cwd: string;
  title: string;
}>;
type TerminalStream = {
  on(event: 'data'|'exit'|'error'|'close', listener: (...args: any[]) => void): void;
  off(event: 'data'|'exit'|'error'|'close', listener: (...args: any[]) => void): void;
  removeListener(event: 'data'|'exit'|'error'|'close', listener: (...args: any[]) => void): void;
  listenerCount(event: 'error'): number;
  write(data: Uint8Array|string): boolean;
};
type PtyHandle = {
  stream: TerminalStream;       // opaque adapter, never the ssh2 channel/client
  setWindow(cols: number, rows: number): void;
  close(): void;
};

service.terminal = {
  resolveContext(request: { hostId: string; cwd?: string }): Promise<TerminalContext|null>;
  openPty(request: { hostId: string; cwd?: string; cols: number; rows: number; term: 'xterm-256color' }):
    Promise<{ context: TerminalContext; channel: PtyHandle }>;
};
service.events = {
  onHostRemoved(listener: (hostId: string) => void): Dispose;
};
```

`service.capabilities.terminal` 为 `true` 当且仅当上述方法均存在且可调用；否则为 `false`，Terminal consumer 是 required dependency，不得启动后静默 dormant。Version 1 本次只在既有 `@looooong/dsh-ssh-core` service 对象追加可选能力及方法，不移除或改变 state/routes 的既有语义。

`resolveContext` 只解析已保存且类型为 SSH 的 host，不接受调用方传入 host object。未知或非 SSH host 均返回 `null`；consumer 将其映射为现有 `terminal-offline` 错误。空 cwd 使用 host `defaultPath` 或 `~`；传入 cwd 原样保留。title 兼容旧规则：精确匹配 workspace 的 `(hostId, remotePath)` 时为 `<workspace name> · <device label>`，否则为 `<device label> · <cwd basename>`；设备 label 为 `host.name || host.host || host.id || '设备'`。返回对象新建并冻结，只包含 `hostId/cwd/title`，不返回 address、auth、凭据、defaultPath 字段集合、Store 或 workspace 列表。

`openPty` 在 Core 内再次按 hostId 解析当前记录，只允许 SSH host；进行既有 setNoDelay 优化并调用私有 SSHPool shellPty。Core 负责让 handle 的 write/resize/close 只委派给对应 PTY，所有 close 幂等；私有 SSH pool、client、原始 host 和连接配置绝不离开 Core。PTY data 仅由 TerminalManager 消费并按原协议传输给授权用户，Core 不记录输入或输出。输入字段必须验证：hostId 为非空字符串；cwd 为字符串；cols 1–500、rows 1–300 整数；term 固定 `xterm-256color`。未找到设备、设备非 SSH、连接失败均沿用已有 `terminal-offline` 码；core 不把堆栈或 host 凭据塞入 DTO。

### 17.2 租约、删除事件与清理

- Core 私有 terminal adapter 跟踪由它创建的 PTY handle。close、handle close event、core runtime dispose、成功删除对应 host 时均幂等释放 handle；delete 过程中阻止该 host 新开 PTY。`openPty` 等待期间若 host 被删或 runtime 已关闭，迟到的通道必须关闭且拒绝返回。
- Core 对 Store 的 `removeHost` 包装只处理真实状态转换：调用前 host 必须存在；调用结束后若 Store 中该 id 的记录已不存在或已替换为另一记录，无论持久化调用 resolve 还是 reject，都必须 close 旧 host 的 PTY leases 并以 hostId 发布 `events.onHostRemoved`，然后保持原 `removeHost` 的 resolve/reject 结果。该事件表示旧 host 记录在 Core 内存状态中已不可用，不声称磁盘持久化成功。若调用失败且原记录仍在，或调用前 host 不存在，则不发布。删除进行期间阻止该 host 新开 PTY，close 现存 handle 并等待 pending opens 收敛；hostId 不是永久 tombstone，同一 id 后续重新创建后必须允许再次 resolve/open。订阅必须有 disposer，卸载消费者先解除订阅；单个 listener 异常不能改变原删除操作结果。Payload 只含 hostId，不含 host record/credentials。
- Terminal Manager 保持会话表、PTY handle、字节 ring、headless xterm、waiter、重连、idle sweeper 与限制的所有权；其 Cordis disposer 必须清 sweeper、关闭本 feature 的 PTY handles、settle 读请求并 unsubscribe。Core 的 PTY lease 是第二道 owner fence，不代替 TerminalManager 的清理。
- 删除 host 的 feature routes 应调用由 Core 定义的 host-delete operation，使所有 `removeHost` 路径共用上述 hostId event；devices feature 还未落地前，不允许另建绕过该事件的 split 删除写路径。Legacy 单体继续使用自身原有 wrapper，不能让 legacy 和 split 共用一个 runtime。
- Terminal HTTP routes 继续保留现有 400/404/405 和 `sendError` `{code,hint,hintEn,retryable,stage,action}` contract。不得从新的 split Terminal route 静态导入 `lib/routes/support.js`，因为它会拉入 native/local/targets/SSH/route concerns。先将 `readBody`、`sendJson`、`sendError` 及共享 body-size 上限按现有实现抽至 `lib/http-routes.js`；该模块只可依赖 `lib/http-constants.js` 和 `lib/errors.js`，`lib/routes/support.js` 再从该轻量模块兼容导入/导出相同 bindings。

### 17.3 阶段边界与验收

（历史计划，已完成）先单独实现 Core private terminal adapter 和完全隔离的 tests（`HOME`、`USERPROFILE`、`DSH_HOME`、`ZCODE_HOME`），验证 private pool ownership、SSHPool factory sharing、目标类型/输入边界、迟到 PTY teardown、delete event/host lock、listener disposal 和 runtime close。之后再迁移 TerminalManager，使其只调用 service.terminal / service.events，并搬迁 terminal routes 到 `packages/terminal/`。这两步均已完成：adapter 为 `terminal-access.js`，`packages/terminal/manager.js` 与 7 条 `/ssh-remote/terminal` 路由已迁入 `packages/terminal/`，Client 侧的 10 个分片也已迁移成自包含 `client.js`。仍属未完成的是 required injection 的 profile 配置与现场验收。

此契约未验证当前用户 profile 的 loader realm/组合，未启用新 package，不证明实际 SSH server PTY、live Desktop/Web carrier、GUI、Terminal Client、host delete end-to-end 或完整 legacy↔split rollback。上述未验证项在实现之后仍然成立。

## 18. 第八阶段已批准切片：Files consumer 的 Core 文件 API

本节由 root 冻结，授权下一阶段实现 `capabilities.files=true` 所需的 Core private files adapter 与 `packages/files` 的 consumer 迁移。冻结时本节只定义契约、尚未实现（历史）：当时 `packages/host-core/facade.js` 把 `capabilities.files` 固定为 `false`，`packages/host-core/index.js` 调用 `provideCore` 时没有传 `files`，`packages/files/index.js` 在 capability 为 `false` 时报 `files-capability-unavailable` 并保持 dormant。这些都已按本节实现：`files-access.js` 提供 13 个方法，facade 按 adapter 是否存在给出 `capabilities.files`，Entry 把 `runtime.files` 传给 `provideCore`，`packages/files` 在能力可用时构造两个 manager 并注册 21 条路由（不再有 `files-contract-not-wired` 这种过渡 reason）。仍然没有 live profile 证据。Legacy 单体继续持有自己的 files/editor/transfer routes 与两个 manager；同一 profile 不得同时启用 legacy 与 split Host 组合。

`packages/files` 最终接管的 legacy 路由共 22 条：`lib/routes/files.js` 8 条、`lib/routes/files-extra.js` 9 条、`lib/routes/transfer.js` 5 条。按依赖来源分：10 条需要本节方法，4 条 `/ssh-remote/local/*` 只碰本机文件系统，7 条只读写进程内状态，1 条 `/ssh-remote/jobs` 按决策 1 归 core。因此 files 包实际注册 21 条，`/jobs` 由 core 注册（`packages/host-core/jobs-route.js`）。

### 18.1 总则与公开 facade

- `capabilities.files` 为 `true` **当且仅当** `createCoreFacade` 收到合法的 files adapter（本节 13 个方法全部为函数，缺一即 `TypeError`）、shared runtime 已构造 SSH/Target/Store/Remote 私有资源且 adapter 未关闭。不支持部分能力。
- 所有方法用 `hostId: string` 定位目标，**不接受调用方传入 host 记录**；core 内部按 `hostId` 重新解析当前记录，与 §17.1 `openPty` 同一规则。
- 所有方法异步返回 Promise，返回新建并冻结的 DTO 或副本；不返回 SFTP handle、ssh2 client、`TargetPool`、`RemoteManager`、Store 引用或可变 Map。runtime dispose 后调用一律 reject，不得静默返回空值。
- 远端路径解析沿用 legacy：`''`/`~` → host 的 home；`~/x` → home 下；绝对路径原样；其他相对路径 → home 下。规则原实现在 `lib/remote/runtime.js` 的 `resolveRemotePath` + `hostHome`（后者带 `homeCache`），已迁入 core 私有 adapter（`packages/host-core/files-access.js`），不暴露给 feature。
- 目标类型沿用 `TargetPool.kind(host)` 的 `'ssh' | 'wsl' | 'docker'` 三态。除两个流方法外，三种类型都必须支持；两个流方法只支持 SSH。
- 授权规则：`hostId` 必须指向已保存的设备；远端路径不做沙箱——用户对该 SSH 账号本就有完整权限，legacy 同样不做，core 不因为路径看起来敏感就拒绝。
- 错误码是码名约定：`file-too-large`、`file-binary` 已是 `ERROR_CATALOG` 条目；`file-missing`、`file-is-directory` 只在 `ERROR_STAGE_BY_CODE` 里出现（`lib/errors.js` 第 450–451 行），不在 catalog；`host-not-found` 也不是 catalog 条目，legacy `/remote/*` 抛的是裸 `Error('host not found')`（无 `code`），其他模块则用 `codedError('host-not-found')`。本节沿用这些码名，不声称它们已进 catalog；是否补齐是独立决策，不在本节冻结范围。

```ts
type RemoteEntry = Readonly<{ name: string; path: string; dir: boolean; hidden: boolean; size: number | null; mtime: string | null }>;
type RemoteListing = Readonly<{ path: string; home: string; parent: string | null; entries: ReadonlyArray<RemoteEntry> }>;
type RemoteStat = Readonly<{ path: string; dir: boolean; size: number | null; mtimeMs: number | null; mode: number }>;
type RemoteText = Readonly<{ path: string; text: string; bytes: number; truncated: boolean; binary: boolean; size: number | null; mtimeMs: number | null }>;
type RemoteBytes = Readonly<{ path: string; buffer: Buffer; size: number; mtimeMs: number | null; mode: number }>;
type RemoteStream = {
  on(event: 'data' | 'end' | 'error' | 'close', listener: (...args: any[]) => void): void;
  once(event: 'data' | 'end' | 'error' | 'close', listener: (...args: any[]) => void): void;
  off?(event: string, listener: (...args: any[]) => void): void;
  pipe(destination: any): any;
  destroy?(): void;
};
// 写流 DTO 在 RemoteStream 之上只多 `write`/`end`，这两个就是它能作为
// `pipe()` / `pipeline()` 目标的全部额外能力；读流 DTO 没有这两个键（最小暴露：
// 读调用方不该拿到写入能力）。`write()` 返回底层 `write()` 的布尔背压信号，
// `end()` 返回 DTO 自身。
// 另有不可枚举的 `emit`/`removeListener`/`listenerCount`/`destroyed`：Node 的
// 管道内部会直接调用它们（`listenerCount` 缺了会让中途写入失败变成未捕获异常），
// 它们不属于公开键集合，类型上不必暴露。
type RemoteWritableStream = RemoteStream & {
  write(chunk: any, encoding?: any, callback?: (error?: Error | null) => void): boolean;
  end(chunk?: any, encoding?: any, callback?: () => void): void;
};
type RemoteReadStream = Readonly<{ stream: RemoteStream; size: number | null; close(): void }>;
type RemoteWriteStream = Readonly<{ stream: RemoteWritableStream; close(): void }>;
type PublicErrorDTO = Readonly<{ code: string; message: string; hint: string; hintEn: string; retryable: boolean }>;

service.files = {
  listDirectory(request: { hostId: string; path?: string }): Promise<RemoteListing>;
  stat(request: { hostId: string; path: string }): Promise<RemoteStat>;
  readText(request: { hostId: string; path: string; maxBytes?: number }): Promise<RemoteText>;
  readBytes(request: { hostId: string; path: string; maxBytes: number; binaryCheck?: boolean }): Promise<RemoteBytes>;
  openReadStream(request: { hostId: string; path: string; start?: number }): Promise<RemoteReadStream>;
  makeDirectory(request: { hostId: string; path?: string; name: string }): Promise<Readonly<{ path: string }>>;
  writeBytes(request: { hostId: string; path: string; content: Uint8Array; mode?: number }): Promise<void>;
  openWriteStream(request: { hostId: string; path: string; mode?: number; flags?: 'w' | 'a' }): Promise<RemoteWriteStream>;
  moveIntoPlace(request: { hostId: string; from: string; to: string }): Promise<void>;
  chmod(request: { hostId: string; path: string; mode: number }): Promise<void>;
  unlink(request: { hostId: string; path: string }): Promise<void>;
  localScratchRoot(): Promise<string>;
  redactError(error: unknown, options: { paths?: ReadonlyArray<string> }): PublicErrorDTO;
};
```

`files` 与 `terminal` 同形：`files == null` 时 `capabilities.files` 为 `false` 且 service 上不出现 `files` 键（对照 `facade.js` 里 `terminalSurface` 的写法）。

### 18.2 只读远端方法

#### `listDirectory`

- 请求：`hostId` 非空字符串；`path` 省略或 `''` 等价于 `'~'`。
- 结果：`RemoteListing`；`parent` 在 `/` 为 `null`，否则为 `dirname(path)`。
- 排序沿用 legacy：目录优先、隐藏项靠后、同类按 `localeCompare`。客户端「显示隐藏目录」开关依赖这条排序，不能改成按名字统一排序。
- 错误码：`host-not-found`、`file-missing`（目录不存在或不可读）；传输类错误原样透传 `code`。
- 性质与授权：只读；`hostId` 必须是已保存设备；远端路径不受限制。

#### `stat`

- 请求：`path` 必填非空。
- 结果：`RemoteStat`；目录的 `size` 为 `null`；拿不到权限位时 `mode` 为 `0`（legacy `normalizeAttrs` 语义）。WSL/Docker 分支解析 `stat -c '%s|%Y|%a|%F'`，其中 `%a` 是八进制文本，core 负责转成整数，feature 只看到数字。
- 错误码：`host-not-found`、`file-missing`。
- 性质与授权：只读；同 `listDirectory`。
- 不为 legacy `exists()` 单开方法：它只是 `stat` 吞掉「不存在」错误，feature 用 `stat` + 判 `code === 'file-missing'` 即可。

#### `readText`

- 请求：`maxBytes` 省略时用 core 默认值；core 负责夹到安全区间，feature 不需要知道边界值。两个 legacy 调用点的区间不同（`TargetPool.readFile` 为 1 KiB–1 MiB，preview 路由为 1 KiB–256 KiB），迁移时各自保持。
- 结果：`RemoteText`；`text` 是 UTF-8 文本，`bytes` 是实际读到的字节数，`truncated` 表示文件在此之后还有内容，`binary` 表示头部含 NUL 字节。
- 错误码：`host-not-found`、`file-missing`、`file-is-directory`。
- 性质与授权：只读；同 `listDirectory`。
- 决策 7：`/ssh-remote/remote/read` 的响应字段集合与状态码保持今天的样子（`{ok, path, text, truncated, binary}`）；`readText` 可以多返回字段，由路由挑要发的。UTF-8 截断点必须与 legacy `readRemotePrefix` 用同一 helper（`utf8PrefixEnd` / `decodeUtf8Prefix`）。已知代价：legacy `/remote/read` 走的是 `pool.readFile`，截断是纯字节截断，恰好切到多字节字符时会产出 U+FFFD；改用同一 helper 后，这种边界上的 `text` 会差 0–3 个字符，字段与结构不变。这一处只能靠实现阶段比对确认。

#### `readBytes`

- 请求：`maxBytes` 必填；`binaryCheck` 默认 `false`，为 `true` 时若头部含 NUL 字节则抛 `file-binary`（编辑器打开文件走这条）。
- 结果：`RemoteBytes`；`buffer` 是副本；`size`/`mtimeMs`/`mode` 来自**同一次 SFTP 会话**内的 `stat`。这是硬要求而非实现细节：legacy `readRemoteForEdit`（`lib/editor.js` 第 894 行）就是为了一次拿到 attrs 和 bytes，避免两次独立取属性之间远端文件被换掉（检查与使用之间的竞态）；core 若拆成两次独立调用，编辑器的冲突判定会失去这个保证。
- 错误码：`host-not-found`、`file-missing`、`file-is-directory`、`file-too-large`、`file-binary`。
- 性质与授权：只读；这是唯一整块读取远端文件内容的只读方法，`maxBytes` 由 core 强制上限 25 MiB（legacy `MAX_REMOTE_READ_BYTES`）；编辑器路径传 10 MiB（`MAX_EDIT_BYTES`）。

#### `openReadStream`

- 请求：`start` 是续传偏移，省略或 `0` 表示从头读。
- 结果：core 包装过的只读字节流（同 §17.1 `PtyHandle` 的思路：包装过、不透出 ssh2 的 stream）+ `size`；`close()` 必须幂等；流自然结束、出错、runtime dispose 都必须释放底层 SFTP channel。
- 错误码：`host-not-found`、`file-missing`，以及传输类错误（连接断开、认证失败等，原样透传 `code`，不重新包装）。
- 性质与授权：只读；**仅 SSH 目标**。WSL/Docker 没有可复用的字节流通道（legacy 用 `base64 < path` 整块取，受 25 MiB 上限约束），需要流式下载时必须回退 `readBytes`；这条限制必须写进 capability 描述。
- 决策 8：**必须预 `stat`**，与 legacy 行为一致。legacy `lib/editor.js` 的 `openRemoteReadStream`（第 283–312 行）在打开流之前先 `stat`：`stat` 失败抛 `file-missing`，`attrs.dir` 为真抛 `file-is-directory`；`/ssh-remote/files/download` 的 SSH 分支正是走它（`lib/routes/files-extra.js` 第 230–231 行）。core 必须复现这两条响应，因为它们是客户端已依赖的可见行为。
- 预 `stat` 的代价是多一次 SFTP round-trip，这是保持现有错误语义必须付的成本，不能为了省这一次往返而改变 `/files/download` 的错误响应。
- `stat` 成功后打开的流，其底层错误仍原样透传 `code`（连接断开、认证失败等），不重新包装。

### 18.3 变更远端方法

以下 6 个方法**会修改远端文件系统**，必须只在明确的用户动作下调用。core 不做路径沙箱（legacy 也不做）：用户对该 SSH 账号本就有完整权限，假装沙箱只会产生「看起来安全、实际可绕」的假象。

#### `makeDirectory`

- 请求：`name` 必须是非空、不含 `/` `\`、且不为 `.` / `..` 的单段名字。legacy `makeRemoteDir`（`lib/remote/files.js`）实际做法是**先静默剥离**分隔符（`replace(/[\\/]+/gu, '')`），再对空串/`.`/`..` 抛裸 `Error('目录名不合法')`；core 沿用这套剥离语义，feature 不需要知道两种处理的分界。
- 语义：`mkdir -p <base>/<name>`，已存在不报错。
- 错误码：`host-not-found`、`file-missing`（名字非法；legacy 抛的是无 `code` 的裸 `Error`，迁移时把它归到 `file-missing` 是本节的决定，catalog 归属见 §18.1 末条）、传输类错误。
- 性质与授权：**变更**；同 `listDirectory`。

#### `writeBytes`

- 请求：`mode` 默认 `0o600`；`content` 由调用方持有，core 不得保留引用。
- 语义：整文件写入（legacy `writeRemoteBuffer` 走 SFTP `writeFile`）。
- 错误码：`host-not-found`、传输类错误。
- 性质与授权：**变更**；同 `listDirectory`。

#### `openWriteStream`

- 请求：`flags: 'a'` 用于续传时追加 `.part`，默认 `'w'` 截断。
- 结果：core 包装过的可写字节流 + `close()`。写流 DTO 的公开键是 `on/once/off/pipe/destroy/write/end`（读流只有前五个）；`write`/`end` 转发到底层通道，`write` 返回底层 `write()` 的布尔背压信号，因此该 DTO 可以直接作为 `pipe()` / `pipeline(source, counter, stream, { signal })` 的目标——`packages/files` 的传输队列上传正是这个形状（`flags:'a'` 追加续传，不能用整文件 `writeBytes` 顶替）。`close()` 之后调用 `write`/`end` 抛 `files-closed`，与 `pipe` 的既有行为一致；`close()` 必须幂等；流自然结束、出错、runtime dispose 都必须释放底层 SFTP channel。
- Node 的管道内部还会在 DTO 上调用 `emit`/`removeListener`/`listenerCount`（不可枚举，不算公开键）。其中 `listenerCount` 是**稳定性要求**而非便利：`pipe()` 的错误路径会问目标端有几个 `error` 监听器来决定是否重抛，缺了它，「管道运行中途写入失败」（断线、磁盘满、SFTP Failure）会在错误处理内部抛 `TypeError`，变成未捕获异常让 Host 进程退出，而不是把错误 reject 给传输队列。第一次写入就失败不会走到这条路径，所以回归测试必须让第二次写入失败。
- 错误码：`host-not-found`、传输类错误。
- 性质与授权：**变更**；仅 SSH 目标，理由同 `openReadStream`。

#### `moveIntoPlace`

- 语义：原子替换。core 内部判定目标平台（`uname -s`，失败再试 `cmd /c ver`，按 host 缓存）后执行 `mv -f` 或 `Move-Item -Force`；平台判定不暴露给 feature。
- 错误码：`host-not-found`、传输类错误；命令执行了但退出码非 0 时，错误对象带 `definitive: true`（「远端明确拒绝，目标文件可证明未被改动」）。这是 `EditorManager.failureOutcome` 区分 `not-executed` 与 `unknown` 的依据，必须保留。
- 性质与授权：**变更**；同 `listDirectory`。

#### `chmod`

- 请求：`mode` 为整数权限位。
- 错误码：`host-not-found`、传输类错误。
- 性质与授权：**变更**；同 `listDirectory`。

#### `unlink`

- 语义：**尽力而为**。文件本就不存在时正常返回，不抛错（legacy `unlinkRemote` 明确吞掉异常，因为临时文件 `.part` 可能从未创建）。
- 错误码：`host-not-found`。
- 性质与授权：**变更**；同 `listDirectory`。

### 18.4 本地路径与错误归一化

#### `localScratchRoot`

- 签名：`localScratchRoot(): Promise<string>`。
- 结果：core 保证存在、mode 为 `0700` 的绝对路径。对应 legacy `EditorManager.editRoot = join(store.root, 'edit')`，而 `store.root = join(dshHome, 'ssh-remote')`；feature 拿不到 `store.root`，所以这个窄方法是唯一入口。legacy 只对每个编辑会话子目录设 `0700`，scratch 根自身的创建属实现阶段要求。
- **返回值就是编辑目录本身，已含 `edit` 段**：`localScratchRoot()` 等价于 legacy 的 `this.editRoot`，不是它的父目录，也不是 `store.root`。feature 侧必须直接把它当作编辑根使用（`join(await localScratchRoot(), editId)`），**不得**再拼一次 `'edit'`，否则会得到 `<store.root>/edit/edit`。这条在移植 `EditorManager` 时极易搞错，故单列一行。
- 性质与授权：只读，不变更远端状态，与目标类型无关。
- 决策 4 的边界：该绝对路径**可以**进入 feature 的内存，但**不得**进入任何用户可见表面——DOM、截图、aria、`/health`、诊断输出，见 AGENTS.md §11。
- 「按 TTL 清理」不搬进 core：legacy `EDIT_TTL_MS` = 7 天属于编辑器业务策略，留在 files（与 §18.6 的分工一致）。

#### `redactError`

- 签名：`redactError(error, options: { paths?: ReadonlyArray<string> }): PublicErrorDTO`。
- 结果：冻结的公开错误 DTO，字段与 legacy `sendRedactedError`（`lib/routes/transfer.js` 第 87 行）实际透出的五个字段一致，本机路径按 `paths` 掩码；`stage`/`action` 不在其中，路由继续用现有 `sendError` 包装。
- 性质与授权：只读，不变更远端状态，与目标类型无关。
- 归属（决策 6）：脱敏留在 core。legacy 的 `redactText`/`redactValue`（`lib/util.js`）用 Store 的 root/anchors/workspaces 做掩码，files 包没有 Store。**不**新建 `service.errors` 面：目前只有 files 路由需要它，为一个消费者发明整个 surface 违反最小化；§3 的 `errors.normalize` 仍是独立的未来提案。
- **0.6.0 Wave 7B（审计 H-5）冻结：files 的 `/remote/*`、`/local/*` 失败体与 legacy 同形。** 七个失败出口（remote 的 list/read/mkdir、local 的 pick/list/list-files/mkdir）一律用上面的 5 字段 DTO 再加 `ok:false`，字段集合与 legacy 单体 `sendRedactedError` 的响应一致；带 `stage`/`action` 证据的 code 由路由按 `lib/errors.js` 追加。旧的 `{ok:false,error}` 两字段纯文本形状废弃：`sendJson` 的 `enrichFailure` 会按文案重新分类，本机 fs 的 `EACCES` 会因此被误套成 `runtime-permission` 的远端 hint。本机 errno（`EACCES`/`ENOENT`/`EEXIST`…）不是错误目录里的码，响应保留 errno 为 `code` 且不带 catalog hint；只有远端运行时类的 code（如 `runtime-permission`）才带远端 hint。core 关闭窗口的兜底句仍固定、无码，但形状同样是上面的 6 字段（`code`/`hint`/`hintEn` 为空、`retryable:false`）。`makeDirectory` 的非法名字错误按 §18.3 冻结为 `file-missing`，因此 `/remote/mkdir` 在该场景带 `file-missing` 与 `file/missing` stage；legacy 该场景抛的是无 code 裸错误，这是 core 契约冻结后的既定差异，不是回归。

### 18.5 方法总表

本节冻结 13 个条目，分三层：11 个远端方法（5 只读 + 6 变更）、1 个本地路径方法 `localScratchRoot`（决策 4）、1 个错误归一化方法 `redactError`（决策 6）。「12 个方法」的常见口径指前两层（11 + `localScratchRoot`），`redactError` 是决策 6 在同一 surface 上追加的第 13 个；三个数字都指同一个冻结对象，不构成分歧。

| 方法 | 只读/变更 | SSH | WSL | Docker | 主要错误码 |
| --- | --- | --- | --- | --- | --- |
| `listDirectory` | 只读 | ✓ | ✓ | ✓ | `host-not-found` `file-missing` |
| `stat` | 只读 | ✓ | ✓ | ✓ | `host-not-found` `file-missing` |
| `readText` | 只读 | ✓ | ✓ | ✓ | `host-not-found` `file-missing` `file-is-directory` |
| `readBytes` | 只读 | ✓ | ✓ | ✓ | `host-not-found` `file-missing` `file-is-directory` `file-too-large` `file-binary` |
| `openReadStream` | 只读 | ✓ | ✗ | ✗ | `host-not-found` `file-missing` |
| `makeDirectory` | **变更** | ✓ | ✓ | ✓ | `host-not-found` `file-missing` |
| `writeBytes` | **变更** | ✓ | ✓ | ✓ | `host-not-found` |
| `openWriteStream` | **变更** | ✓ | ✗ | ✗ | `host-not-found` |
| `moveIntoPlace` | **变更** | ✓ | ✓ | ✓ | `host-not-found` |
| `chmod` | **变更** | ✓ | ✓ | ✓ | `host-not-found` |
| `unlink` | **变更** | ✓ | ✓ | ✓ | `host-not-found` |
| `localScratchRoot` | 只读（本机） | — | — | — | — |
| `redactError` | 只读（本机） | — | — | — | — |

设备删除时的收敛复用已冻结的 `service.events.onHostRemoved(listener)`（§17.1），files 不新增事件。

### 18.6 明确不放进 `service.files` 的东西

- `resolveRemotePath` / `hostHome`：路径解析细节，作为每个方法的内部前置步骤，不单独暴露。
- `remotePlatform`：只服务于 `moveIntoPlace`，不暴露。
- 原始 SFTP handle、ssh2 client、`TargetPool`、`RemoteManager`、Store、`JobManager`。
- 任意 shell 执行入口（`run(command)`）：文件能力只需要固定的几条命令（`mkdir -p`、`stat -c`、`head -c`、`base64`、`mv -f`/`Move-Item`），由 core 内部拼装，不开放通用命令给 feature。
- 本地文件系统操作（`readdir`/`stat`/`mkdir`/`writeFile`）：`node:fs` 是 Node 内置模块，feature 包可以直接用，不需要 core 代理；例外只有本地 scratch 根这一个路径。
- `exists()`：见 `stat` 的说明。

### 18.7 core 与 files 的分工

判据只有一条：**这个方法是否必须触碰 core 独占状态**（SSH 连接池、Store、TargetPool、远端路径解析缓存）。

| 组件 | 归属 | 依据 |
| --- | --- | --- |
| 11 个远端方法 | core（`files-access.js` 私有 adapter + facade 转发） | 全部经 `SSHPool.client()` 或 `TargetPool` 的 `exec`/`listDirs`/`readFile`/`run`；§3 明令 feature 不得持有 pool/client 或另建第二套共享池 |
| `localScratchRoot` / `redactError` | core（同一个 adapter） | 两者都需要 Store（root 路径、脱敏用的本机路径清单），feature 没有 Store |
| HTTP route 定义与响应形状 | files | §4：feature 拥有自己的 route definitions |
| `EditorManager`（`lib/editor.js`） | files（决策 5：整体搬迁） | 编辑会话表、watcher、poll timer、本地临时目录、diff 计算、本机编辑器 spawn 只依赖 `node:` 内置模块；只有远端读写那组碰 core 状态 |
| `TransferManager`（`lib/transfer.js`） | files（决策 5：整体搬迁） | 队列、并发限制、`.part` 续传键、重试/取消状态机、进度估算是业务状态；只有 `createSshRemote` 这个 seam 碰 core |
| `/ssh-remote/local/*` 四条 | files | `node:fs`/`node:os`/`ctx.get('directoryPicker')`；`packages/files/index.js` 的 `apply(ctx)` 手上就有 `ctx`，与 legacy 用法一致，core 不需要新增方法 |
| `/ssh-remote/jobs` | core（决策 1） | 见 §18.9 |
| 脱敏 | core（`redactError`） | 需要 Store 的 root/anchors/workspaces |

两个 manager 都**整体**搬进 `packages/files`，只把远端 seam 换成 `service.files.*`：`EditorManager` 的 `statRemoteFile`/`readRemoteBuffer`/`writeRemoteBuffer`/`chmodRemote`/`unlinkRemote`/`moveRemoteIntoPlace`；`TransferManager` 的 `createSshRemote({ ssh, targets })` 提供 `stat`/`exists`/`openRead`/`openWrite`/`moveIntoPlace`/`unlink`/`platform`。拆一半会让两个包同时持有编辑会话状态，因此不采用分两步搬的写法。

客户端在决策 1、2、3 下**零改动**：`lib/client/` 里有 24 处 `api(...)` 调用命中这些路径，另有 1 处把 `/ssh-remote/files/download` 拼进 query 变量后交给 `fetch`，5 行注释提到同样的路径，全部不变。

### 18.8 私有 adapter：`packages/host-core/files-access.js`

对齐 `terminal-access.js` 的做法：core 不把 `ssh`/`store` 交给 feature，而是在本包内写一个只在本包可见的私有 adapter，接收 core 的私有依赖，返回冻结的、方法极少的对象。

- 构造入参与 `createTerminalAccess` 同形：`{ store, ssh, target, remote, ready, isRuntimeClosed, log }`。
- 返回冻结对象：11 个远端方法 + `localScratchRoot` + `redactError` + `dispose`。
- 0.6.0 迭代：SFTP 传输原语改为复用包内 vendor `sftp-io.js`（按连接复用的共享通道 + 窗口流水线读写，迁移自聚合侧 `lib/sftp-io.js`）；`sftp-primitives.js` 只保留薄封装与常量，不再维护第三份复制实现，调用方与冻结方法签名不变。
- 内部封装四件事，都不出现在 facade 上：
  1. **host 解析**：`hostId → store.host(id)`，拿到完整记录后交给 SFTP/TargetPool，不把记录交出去。
  2. **路径解析**：搬 `lib/remote/runtime.js` 的 `resolveRemotePath` + `hostHome`（含 `homeCache`）进来，作为每个方法的内部前置步骤。
  3. **按目标类型分派**：复用 `TargetPool.kind(host)` 的三态分派，SSH 走 SFTP，WSL/Docker 走固定 shell 命令（`stat -c`、`head -c`、`base64`、`mkdir -p`）；分派逻辑与命令字符串都留在模块内。
  4. **平台判定与原子替换**：搬 `remotePlatform`（`uname -s`，失败回退 `cmd /c ver`，按 host 缓存）与 `moveRemoteIntoPlace`（`mv -f` / `Move-Item -Force`），保留 `definitive` 标记。
- 设备删除事件不新增，但**存在一个必须先解决的接线问题**：`service.events.onHostRemoved` 目前嵌在 `facade.js` 的 `terminalSurface` 里（`terminalSurface` 内的 `events` 对象），只有 `terminal != null` 时才出现在 service 上；而 `createSharedRuntime` 里的 `terminalAccess` 本身是**无条件**构造的（`createSharedRuntime` 的构造段）。所以 files 若在 terminal capability 为 `false` 的组合下需要删除事件，今天就拿不到。两种实现选项留给实现阶段：把 `events` 从 `terminalSurface` 提到 service 顶层（不改变 terminal 侧行为，`capabilities.terminal` 仍单独判定），或让 files 从自己的 adapter 暴露一个同样由 core 包装的订阅方法。本节不预先选择，只记录 `events` 目前不是无条件可用。
- facade 侧只多一个可选入参：`createCoreFacade({ state, routes, terminal, files })`；`files == null` 时 `capabilities.files` 为 `false` 且 service 上不出现 `files` 键。这样「能力缺席」与「能力存在但内部坏掉」在类型层面就分开了。
- 清理挂在 `createSharedRuntime` 的 `cleanupSteps()` 里，位置在 `remote` 之后、`target`/`ssh` 之前，即 `jobs → remote → filesAccess → terminalAccess → target/ssh`。两者都只释放自己的租约，相对顺序没有语义要求，但一旦写入就固定。

### 18.9 `capabilities.files` 的启用条件与过渡状态

冻结时的事实（历史，本节冻结时的仓库状态；下列各项此后均已按本节实现，现状态见后文「实现后的仓库状态」）：

| 事实 | 位置 |
| --- | --- |
| `capabilities.files` 硬编码为 `false` | `packages/host-core/facade.js` 的 capabilities 字面量 |
| `provideCore` 没有 files 入参 | `packages/host-core/index.js` 调用 `provideCore` 处只传 `state`/`mount`/`ready`/`terminal` |
| `createSharedRuntime` 构造了 `jobs`/`remote`，但只导出 `ready`/`terminal`/`state`/`dispose` | `packages/host-core/shared-runtime.js` 的构造段与返回面；当时 `jobs` 无人可达 |
| files 包在 capability 为 `false` 时报 `files-capability-unavailable` 并 dormant | `packages/files/index.js` 的 capability 检查分支 |
| 即使 capability 为 `true`，files 包仍报 `files-contract-not-wired` 并 dormant | `packages/files/index.js` 当时的后续占位分支（该 reason 现已不存在于 `packages/`） |

实现后的仓库状态：

| 事实 | 位置 |
| --- | --- |
| `capabilities.files` 由 files adapter 是否存在决定（传 adapter 即 `true`） | `packages/host-core/facade.js` 的 capabilities 计算 |
| `provideCore` 接受可选 `files` 入参并转交 facade | `packages/host-core/index.js` 调用 `provideCore` 处传入 `runtime.files` |
| `createSharedRuntime` 构造并导出 `jobs`、`terminal`、`files`，`files` 来自 `createFilesAccess` | `packages/host-core/shared-runtime.js` 的构造段与冻结返回面 |
| files 包在 capability 为 `false` 时仍报 `files-capability-unavailable` 并 dormant（能力缺失降级路径） | `packages/files/index.js` 的 capability 检查分支 |
| capability 为 `true` 时 files 包构造 `EditorManager`/`TransferManager` 并以 `@looooong/dsh-ssh-files` 注册 21 条路由 | `packages/files/index.js` 与 `packages/files/routes.js` |
| core 自己持有 `/ssh-remote/jobs`（§18.10 决策 1），不经 facade 暴露 | `packages/host-core/index.js` 与 `packages/host-core/jobs-route.js` |

`capabilities.files === true` 的充分必要条件：

1. `createCoreFacade` 收到合法的 files adapter，且 §18.1 的 13 个方法全部为函数，缺一即 `TypeError`；
2. `createSharedRuntime` 成功构造 SSH / Target / Store / Remote 私有资源，并已建好 files adapter；
3. runtime 未关闭。

不满足任一条 → `capabilities.files === false`，service 上不存在 `files` 键。files 包是 core 的 required dependency（§5）：split 模式下缺 core、版本不符或 capability 缺失时不能静默 no-op 后宣称功能启用；能力缺失时的 dormant + 结构化 reason 仍是当前保留的降级策略（不是过渡期占位，能力可用时包已正常激活）。

| 阶段 | `capabilities.files` | files 包行为 | 谁在跑 |
| --- | --- | --- | --- |
| T0（历史，契约冻结时的状态） | `false` | dormant，reason `files-capability-unavailable` | legacy 单体持有全部 22 条路由与两个 manager |
| T1（历史，adapter 已实现、路由未迁） | `true` | dormant，reason `files-contract-not-wired` | legacy 单体仍持有路由；core 的 files adapter 只有测试在调 |
| T2（当前） | `true` | 正常激活，注册 21 条路由并持有两个 manager | split 组合；legacy 单体必须不载入 |

硬性约束：T1、T2 期间 **legacy 单体与 split 组合不得同时激活**，否则 `/ssh-remote/files/*` 会被注册两次，route registry 会拒绝第二批（`Duplicate route`），或在 legacy 侧静默遮蔽。回滚路径保留：把 files row 从 profile 移除即回到 legacy，不删用户数据、不删远端目录、不动 `store.root/edit` 下的临时文件。`packages/files/index.js` 里那句 `// Routes and file lifecycle remain unwired in this transitional scaffold.` 只有在 T2 才能删。

当前状态：源码已进入 T2——该注释已随实现删除，源码中不再出现；但 T2 的 split 组合仍无 profile 激活与现场验收证据。

### 18.10 root 决策记录

| # | 决策 | 结论 | 理由 |
| --- | --- | --- | --- |
| 1 | `/ssh-remote/jobs` 归属 | core 拥有该路由；owner 表新增 `['@looooong/dsh-ssh-core', ['/ssh-remote/jobs']]`，在 registry 内分配 | `jobs.start()` 的调用方在 `lib/routes/hosts.js`、`hosts-extra.js`、`workspaces.js`，没有一条在 files；`/jobs` 是基础设施，不能随可选包一起消失；在 registry 内分配保留重复注册与冲突检测，另一条「core 绕过 registry 直接挂载」的路会少一道检查 |
| 2 | `/ssh-remote/remote`、`/ssh-remote/local` 归属 | 追加到 files 分配，最终五个前缀 | 8 条 legacy files.js 路由里有 7 条落在这些前缀下，不属于任何 owner 时注册会抛 `Route path is not allocated to this feature`；它们是文件面板的一部分，且与 terminal/devices/workspaces 现有分配不冲突 |
| 3 | `/ssh-remote/editor` | 保持已分配但预留，当前无 endpoint | 零成本保留未来拆分编辑器路由的位置；当前 9 条编辑器路由实际都在 `/ssh-remote/files/*`，改路径要动客户端，本阶段不做 |
| 4 | 本地 scratch 根 | `files.localScratchRoot()` 返回 core 保证存在、mode `0700` 的绝对路径 | feature 拿不到 `store.root`；比 `createScratchDir(namespace)` 更小，不把 `EDIT_TTL_MS` 这类编辑器策略挪进 core；代价是本机绝对路径进入 feature 内存，但不得进入任何用户可见表面（AGENTS.md §11） |
| 5 | 两个 manager 的搬迁粒度 | `EditorManager`、`TransferManager` 整体迁入 `packages/files`，只换远端 seam | 拆一半会让两个包同时持有编辑会话状态 |
| 6 | 脱敏归属 | `files.redactError(error, { paths })` 在 files surface 上，不新建 `service.errors`；`service.errors.normalize` 仍是 §3 的独立未来提案 | 今天只有 files 路由需要它，为一个消费者新开一整个 surface 违反最小化 |
| 7 | `readText` 行为 | `/ssh-remote/remote/read` 的响应字段集合与状态码不变，`readText` 可多返回字段、由路由挑选；UTF-8 截断点与 legacy `readRemotePrefix` 用同一 helper | 合并两个近似实现（`pool.readFile` 与 `readRemotePrefix` + `decodeUtf8Prefix`）能少一个方法；代价是多字节字符边界上的 `text` 差 0–3 个字符 |
| 8 | `openReadStream` 是否预 `stat` | **预 `stat`**，复现 legacy 的 `file-missing` / `file-is-directory` | legacy `openRemoteReadStream`（`lib/editor.js` 第 283–312 行）先 `stat` 再开流，`/files/download` 的 SSH 分支依赖这两条错误响应。多一次 round-trip 是保持可见行为不变的必要成本；若为省往返而跳过，下载目录会从 `file-is-directory` 退化成没有具体码的读失败 |
| 9 | `DEFAULT_TRANSFER_LIMITS` 归属 | 留在 files 包 | 它们是队列调度策略（`perHost`/`global`/`maxTasks`/超时/速率），不是连接池约束 |
| 10 | 「目标类型不支持该能力」由谁判 | feature 用 `state.getHost(id).kind` 自己判，不新增错误码 | feature 已拿到 `kind`；新增 `target-unsupported` 一类码只会把一个可判定的情况变成新的错误语义 |

### 18.11 阶段边界与未验证

（历史计划）先单独实现 Core private files adapter 和完全隔离的 tests（`HOME`、`USERPROFILE`、`DSH_HOME`、`ZCODE_HOME`），验证 host 解析、路径解析与 `homeCache`、三态分派、`definitive` 语义、stream close 幂等与 runtime close；之后再迁移 `EditorManager`/`TransferManager` 与 22 条路由，并同步 §9.2 的 owner 表与 `route-registry.js` 的 `OWNERS`。这两步均已完成：adapter 为 `files-access.js`/`sftp-primitives.js`，两个 manager 与 21 条路由在 `packages/files`，owner 表与 `OWNERS` 已同步（core 另持有 `/ssh-remote/jobs`，故 files 实际是 21 条而非 22 条）。manifest/locale/icon/detail 包资源已随包落地；files 的 Client 半已迁移：`packages/files/client/` 18 个分片 → 自包含 `packages/files/client.js`（**190,592 B / 4,312 行**（非空行；含空行 4,580 行）；构建期按类名证据**规则级**裁剪复制来的聚合样式（Wave 4B 起不再按行），源分片仍与聚合逐字一致，产物上限 196,608 B、余量仅 6,016 B，唯一 Loader module `@looooong/dsh-ssh-files`），注册 2 个 tab 类型与 4 个 sidebar slot、文件 tab 关闭处理器，提供客户端服务 `sshRemoteFiles` 并导出 `open`，由 `test/files-client-static.test.mjs`（14）与 `test/files-client.test.mjs`（11）覆盖。已知限制：split 模式暂无 UI 入口（聚合侧栏按钮在 `50-panel-store.js`/`86-row-decoration.js`）、`useBackendPlatform()` 恒空、未搬 W9-2 全局 unhandled 监听；仍缺真实 profile 激活验收。

此契约未验证当前用户 profile 的 loader realm/组合，未启用新 package，不证明以下任何一项：`service.files` 在 live Host 中的真实调用；WSL/Docker 目标上 `stat -c` 的输出在非 GNU coreutils 环境（如 BusyBox）下是否同形；本机绝对路径交给 feature 之后脱敏是否仍然完整；实际 SSH/SFTP 文件读写、live Desktop/Web carrier、GUI、编辑与传输 end-to-end、host delete 收敛或完整 legacy↔split rollback。以上都需要实现阶段的独立验收，不能由本节推定。
