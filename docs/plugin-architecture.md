# dsh-ssh 多插件架构提案

状态：目标架构与迁移约束（拆包脚手架、最小 core-only Host provider、core 私有 terminal 与 files 能力、core 自有 `/ssh-remote/jobs`，以及 terminal 与 files 两包的 Host 侧 manager + routes、terminal 与 files 的 Client 半、三包经生成式 vendor 自包含均已落地；根聚合客户端产物已拆成首屏主包 + 按需 xterm 分块（§4.1；Wave 5B 起分块可重复执行、构建/verify 原子写盘）；split Web 模式已可选接入宿主 `connection`（信任域声明对 split 路由生效）；其余 Client UI（devices/workspaces/forwards 等）、split 入口接线与真实 profile 激活验收尚未完成）

本文记录 `dsh-ssh-remote` 从单一插件包演进为一个仓库维护、多个可独立启用 DSH 插件包的目标架构。它是后续拆包任务的边界契约；实现任务必须先按本文划分所有权、服务接口和生命周期，再修改运行时代码。当前 `packages/` 目录已有 `@looooong/dsh-ssh-client`、`@looooong/dsh-ssh-core`、`@looooong/dsh-ssh-terminal`、`@looooong/dsh-ssh-files` 四个包：core 的 facade 与私有 terminal/files 适配器、terminal 与 files 两包的 Host 侧与 Client 半已落地，三包对根 `lib/` 的依赖已改由生成式 `vendor/` 自包含；但其余功能包与 split 入口接线尚未迁移，所有包也还没有真实 profile 独立安装/激活验收，所以这些包的存在仍不表示可以替代旧聚合包。

## 1. 目标与不变量

目标是保留一个仓库和统一的发布、测试、版本管理，同时让用户按能力启用或停用插件。目标形态不是把每个文件都变成插件，而是把具有独立生命周期、路由和 UI 入口的能力拆成包。

必须保持以下不变量：

- 现有包名 `@looooong/dsh-ssh`、`/ssh-remote/*` 路由前缀、工作区数据目录、`state.json`/凭据/known-hosts 语义和远端服务协议保持兼容。
- 同一个 DSH profile 只能启用 legacy 聚合包，或启用拆分后的包组合；两者不能同时启用。
- 核心服务只能有一个实例，路由和客户端注册不能重复，状态文件不能由两个包同时写入。
- 依赖方向只能从功能包指向核心服务，核心不能反向依赖终端、文件、工作区或 UI 包。
- 每个可独立启用的包必须有自己的 bundle patch、唯一 Loader row 和 Host 生命周期清理；提供 UI 的包还必须有自己的 Client 模块、显示元数据和 UI 资源。包之间不能通过读取对方 DOM 或共享 Client 闭包变量通信。
- 拆包过程中，旧版单包必须继续可安装、升级和卸载；已发布的 tag 不改写。

## 2. 已有拆包脚手架状态

当前 `packages/` 中的占位包是迁移阶段产物，后续边界和命名应优先沿用它们，除非 root 批准改名：

| 目录 | 已用 npm 名称 | 当前状态 | 目标职责 |
|---|---|---|---|
| `packages/host-core` | `@looooong/dsh-ssh-core` | 独立 Loader row；入口已由完整 legacy 委托改为组合 shared runtime、provider 和可选 carrier hub，并提供 v1 core service。**两个 capability 均已提供**：`terminal` 来自 Core 私有 PTY 适配器（`terminal-access.js`），经 facade 暴露 `service.terminal`（`resolveContext`/`openPty`）与 `service.events`（`onHostRemoved`）；`files` 来自 Core 私有 files 适配器（`files-access.js` + `sftp-primitives.js`；后者复用 vendored `sftp-io.js`，不再维护第三份 SFTP 实现），经 facade 暴露 §18 冻结的 13 个 `service.files` 方法。facade 只做只读透传，PTY/文件会话、删除与清理租约都由 core 私有适配器持有。`capabilities` 的取值由「适配器是否传入」决定：两者都传时为 `{"terminal":true,"files":true}`（当前 `index.js` 的接线就是这种），不传 files 适配器时才降级为 `{"terminal":true,"files":false}`——`files: false` 是能力缺失时的降级值，不是现状。core 另**自己持有 `/ssh-remote/jobs`**（`jobs-route.js`，按契约 §18 决策 1 归 core 而非 files），因此 core 自有路由数 = 1。carrier adapter 现从轻量 `connection-route.js`（包内 `vendor/connection-route.js`）取 Desktop 转换，不导入 `lib/routes.js` 的 feature 聚合模块。`route-carriers.js` 还**镜像 legacy `lib/routes.js` 的 Host 归属围栏（SEC-10）与 Origin/Sec-Fetch-Site 规则**：Host 只接受 loopback/IP 字面量或 `trustedHosts` 声明的 authority；用户声明来源只有环境变量 `DSH_SSH_TRUSTED_HOSTS` 与宿主 `connection.trustedHosts`（`dsh web --trusted-host`），构造参数 `trustedHosts` 是程序化集成/测试入口、不是插件配置来源。Wave 5B 起 Web profile 在宿主提供 `connection` 时会以独立可选 `ctx.inject` 附着该 carrier（晚到回放已注册路由、detach 撤销其 `trustedHosts` 授权、缺失不阻塞启动），因此 `dsh web --trusted-host` 对 split 路由同样生效；`test/0.6.0-w4-splitsec.test.mjs` 与 `test/0.6.0-w5b-split-fence.test.mjs` 的 parity/行为用例逐条比对两边判定，防镜像漂移；未来计划抽成可 vendored 的 `lib/route-guard.js` 再收敛（BACKLOG）。shared runtime 等模块的根 `lib/` 依赖已改由包内生成式 `vendor/` 提供（30 个 vendored 文件，含 files 适配器复用的 `sftp-io.js`；`scripts/vendor-packages.mjs` 生成，改根 `lib/` 后跑 `npm run vendor` 重建，`test/vendor-freshness.test.mjs` 逐字节防漂移），源码层面已自包含；仍无真实 profile 独立安装/激活验收。不得与 legacy Host 同启。 | core service provider，逐步把 Store/SSH/Target/RemoteManager/Jobs 抽为可版本化能力服务。|
| `packages/client` | `@looooong/dsh-ssh-client` | 独立 Client row，构建脚本仍从根 `lib/client/*.js` 拼出完整 monolith UI，仅替换 Loader module id；需要 legacy Host 提供全部 API。与 legacy Client 必须二选一。与根产物形态不同：**它仍内联 xterm vendor**（没有按需分块，也不发分块请求），当前 `client.js` 1,197,341 B / cap 1,258,291 B。根 `lib/client.js` 的 `05-vendor-xterm` 加载器契约不适用于它。 | 单独 Client UI 壳/入口，后续由 feature Client 模块逐步取代；不能假定它是终态全功能 UI 包。|
| `packages/terminal` | `@looooong/dsh-ssh-terminal` | 有唯一 row 与 optional core peer dependency；按已冻结的 `@looooong/dsh-ssh-core` contract v1 查询服务并检查 terminal capability。Host 侧已迁移：`manager.js` 是 legacy `TerminalManager` 的 1:1 移植，只经 `service.terminal`（`resolveContext`/`openPty`）与 `service.events.onHostRemoved` 访问 Core，自行持有 session/ring/headless xterm/waiter/reconnect/idle sweeper；`routes.js` 是 7 条 `/ssh-remote/terminal` 路由的移植，HTTP helper 取自包内 `vendor/http-routes.js`（4 个 vendored 文件：`errors.js`/`http-constants.js`/`http-routes.js`/`util.js`，由 `scripts/vendor-packages.mjs` 生成）；入口在 capability 为 true 时构造 manager 并以冻结 owner id 注册路由，缺失/不兼容时仍 dormant 上报。Client 侧也已迁移：`client/` 下 10 个分片构建成自包含 `client.js`，作为唯一 Loader module 注册右侧栏 tab、xterm 视图和轮询调度器。剩余限制：仍无真实 profile 独立安装/激活验收。 | terminal routes、PTY manager facade 的消费者、独立 UI/tab 和 xterm 资源。|
| `packages/files` | `@looooong/dsh-ssh-files` | 有唯一 row 与 optional core peer dependency；按同一 frozen core v1 identity 检查 files capability。**Host 侧已迁移，不再是 dormant 占位**：`editor.js` 是 legacy `lib/editor.js` 的忠实移植副本、`transfer.js` 是 `lib/transfer.js` 的忠实移植副本（两个 legacy 原文件保留未删，legacy 单体仍在用），二者只经 `service.files` 的 §18 冻结方法访问远端，自行持有编辑会话表/watcher/临时目录与传输队列/续传状态机；`routes.js` 是 21 条 `/ssh-remote/{remote,local,files,transfer}` 路由的移植，HTTP helper 取自包内 `vendor/http-routes.js`；入口 `index.js` 与 terminal 同形，在 capability 为 true 时构造两个 manager 并以冻结 owner id `@looooong/dsh-ssh-files` 注册路由，缺失/不兼容时仍 dormant 上报。`/ssh-remote/jobs` **不属本包**（归 core，契约 §18 决策 1）。已带 `locale/en.json`、`locale/zh.json`、`icon.svg`、`docs/DETAIL.md`、`docs/preview.svg` 展示资源。`routes.js` 的 7 个失败出口已按 core 的 5 字段脱敏 DTO + `ok:false`（共 6 字段）输出（模板/传输/编辑路径），日志同源脱敏（Wave 7 H-5 冻结）。**Client 半已迁移**：`packages/files/client/` 18 个分片 → 自包含 `packages/files/client.js`（**191,438 B / 4,341 行**（非空行；含空行 4,610 行）；构建期按类名证据**规则级**裁剪复制来的聚合样式（Wave 4B 起不再按行），源分片仍与聚合逐字一致，产物上限 196,608 B、余量仅 5,170 B；唯一 Loader module `@looooong/dsh-ssh-files`），注册 2 个 tab 类型与 4 个 sidebar slot、文件 tab 关闭处理器，提供客户端服务 `sshRemoteFiles`（`open`/`parseAddress`/`address`）并导出 `open`；`routes.js`/`editor.js`/`transfer.js` 的根 `lib/` 依赖已改由包内生成式 `vendor/` 提供（4 个文件，含脱敏复用的 `util.js`）。已知限制：split 模式下 files 暂无 UI 入口（侧栏按钮仍在聚合 `50-panel-store.js`/`86-row-decoration.js`）、`useBackendPlatform()` 恒空、未搬 W9-2 全局 unhandled 监听，且未做 profile 现场验收。 | files/editor/transfers routes、UI 和生命周期。|

terminal 与 files 占位入口现统一查找 [`docs/core-service-contract.md`](core-service-contract.md) 中冻结的 canonical service name `@looooong/dsh-ssh-core`，并检查 contract v1 与各自 capability。`packages/host-core` 现已在源码入口提供 v1 facade 与 `terminal`、`files` **两个** capability（core 私有 PTY 适配器见契约 §17，core 私有 files 适配器见契约 §18），并自己注册 `/ssh-remote/jobs` 这一条 core 路由。terminal 包已在 Host 侧完成迁移：`manager.js` + `routes.js` 只消费 `service.terminal`/`service.events`，入口按 capability 接线并在缺失/不兼容时保持 dormant 上报；其 Client 侧也已迁移（10 个分片 → 自包含 `client.js`）。files 包的 Host 侧也已完成迁移：`editor.js`/`transfer.js`/`routes.js` 只消费 `service.files`，入口以冻结 owner id `@looooong/dsh-ssh-files` 注册 21 条路由（不含 `/jobs`），缺失/不兼容时同样保持 dormant 上报；其 Client 半也已迁移（18 个分片 → 自包含 `client.js`）。两包的根 `lib/` 依赖都已改由生成式 `vendor/` 自包含，但仍无真实 profile 独立安装/激活验收；同一 profile 只能运行 legacy 单体或 split 组合之一。其余完整 targets/errors/API 仍为提案。当前用户 profile 的 isolate 配置和 split 激活尚未验证。

## 3. 当前单包基线

### 3.1 清单与加载

当前 `package.json` 只有一个入口 `lib/index.js`，并通过 `cordis.patch.yml` 插入一个 Loader 行 `@looooong/dsh-ssh`。`dsh.client` 声明一个浏览器模块，模块 ID 同样是 `@looooong/dsh-ssh`；`npm run build:client` 按文件名拼接 `lib/client/*.js`，生成 `lib/client.js` classic script。客户端分片共享一个 factory 作用域，因而当前跨功能变量并不是插件间 API。

`lib/index.js` 的 `apply(ctx)` 当前一次性构造并持有：

- `RemoteStore`：状态、迁移、凭据和设置。
- `SSHPool`、`TargetPool`：SSH、WSL、Docker 目标连接与传输抽象。
- `RemoteManager`：远端 dsh 服务安装、启动、状态和插件同步。
- `JobManager`：长任务状态。
- `SessionBridge`：本地会话到远端 SDK、流、恢复和 `/compact`。
- `TerminalManager`、`ForwarderPool`、`EditorManager`、`TransferManager`：终端、端口转发、编辑同步和传输队列。
- 路由总表、原生工作区投影、Agent 事件、状态轮询及统一 dispose。

### 3.2 当前 Host 路由清单

| 当前路由模块 | 主要路径/责任 | 目标包 | 主要依赖 |
|---|---|---|---|
| `routes/support.js` | 响应、错误、公开设置/主机/工作区、路径展开 | `dsh-ssh-core` | Store、脱敏规则 |
| `routes/hosts.js` | 主机增删改查、连接与部署动作 | `dsh-ssh-devices` | core service、RemoteManager、JobManager |
| `routes/hosts-extra.js` | 主机状态、服务与设备详情扩展 | `dsh-ssh-devices` | core service、RemoteManager、Bridge |
| `routes/known-hosts.js` | known_hosts 查询、指纹确认、凭据字段过滤 | `dsh-ssh-devices` | core Store、SSHPool |
| `routes/ssh-config-routes.js` | SSH config 读取、导入、应用 | `dsh-ssh-devices` | core Store、平台路径 |
| `routes/route-routes.js` | 跳板/线路列表、增删改和切换 | `dsh-ssh-devices` | core Store、TargetPool |
| `routes/metrics.js` | 主机与工作区诊断指标 | `dsh-ssh-devices` | core Store、MetricsCache |
| `routes/workspaces.js` | 工作区增删改、创建、部署和同步 | `dsh-ssh-workspaces` | core service、RemoteManager、JobManager、Bridge |
| `routes/misc.js` | 健康、概览、搜索和跨领域辅助动作；其中 `/health` 含 feature 细节；`/overview` 是 hosts/workspace 混合响应；`/settings` 当前为通用设置但精确 route/owner 待确认 | endpoint owner 待 root 决策；不得据模块名默认归 core | 多个 feature service |
| `routes/plugins.js` | 本地/远端 bundle 清单差异和同步 | `dsh-ssh-workspaces` | RemoteManager、远端 profile |
| `routes/terminal.js` | PTY 创建、输入、读取、调整大小、关闭 | `dsh-ssh-terminal` | core Target/SSH service |
| `routes/forwards.js` | 端口转发规则和运行状态 | `dsh-ssh-forwards` | core Target/SSH service |
| `routes/files.js` | 远程目录、文件读取和列表（原模块里的 `/jobs` 已按契约 §18 决策 1 改归 core） | `dsh-ssh-files`；`/jobs` 归 `dsh-ssh-core` | core files service、JobManager（仅 `/jobs`） |
| `routes/files-extra.js` | 编辑、保存、冲突和本地同步 | `dsh-ssh-files` | EditorManager、core service |
| `routes/transfer.js` | 上传、下载、队列、暂停、恢复 | `dsh-ssh-files`（后续可独立） | TransferManager、core SSH/Target |
| `routes/terminal.js` + `routes/files*.js` | 共享响应/路径/脱敏约束 | 各 feature 包 | `dsh-ssh-core` contract |

`routes.js` 仍是当前顺序敏感的组合器。拆包后由兼容聚合包集中组合，但每个 feature 包只能注册自己声明的精确路径；注册器必须返回独立 disposer，避免卸载一个包时影响其他包。

### 3.3 当前 Host 实现清单

| 当前实现 | 目标包 | 迁移说明 |
|---|---|---|
| `store.js`、`secrets.js`、`errors.js`、`util.js` | `dsh-ssh-core` | 首先抽稳定 facade；状态版本和迁移不能由 feature 包复制。|
| `ssh.js`、`targets.js`、`ssh-routes.js`、`ssh/helpers.js` | `dsh-ssh-core` | 暴露连接/目标/线路能力，不暴露内部池的可变状态。|
| `local/*`、`remote/*`、`dsh-version.js`、`credentials.js` | `dsh-ssh-core` | 作为目标执行与远端 runtime 的基础设施。|
| `remote.js`、`jobs.js` | `dsh-ssh-core` | 远端安装和通用长任务服务；按服务接口提供给 feature。|
| `native.js`、工作区原生注册与 anchor | `dsh-ssh-workspaces` | 读取 core Store，拥有原生 workspace registry 投影和清理。|
| `bridge.js`、`bridge/*` | `dsh-ssh-workspaces` | 与 Agent/session/远端 SDK 强耦合，最后拆；`/compact` 属于此包。|
| `terminal.js` | `dsh-ssh-terminal` | 自有 manager、路由、tab 注册和 xterm 资源。|
| `forwards.js` | `dsh-ssh-forwards` | 自有 manager、路由和面板。|
| `editor.js` | `dsh-ssh-files` | 已迁移：`packages/files/editor.js` 是 1:1 移植副本，legacy 原文件保留未删。|
| `transfer.js` | `dsh-ssh-files` | 已迁移：`packages/files/transfer.js` 是 1:1 移植副本；初期与文件包共享能力，稳定后可拆为 transfer 包。|
| `host-metrics.js` | `dsh-ssh-devices` | 设备诊断 API 和设备页使用。|
| `sync/plugins.js` | `dsh-ssh-workspaces` | 对远端 workspace profile 做同步，不修改 core 状态 schema。|

当前 `index.js` 对 `store.removeHost` 做包装，以关闭终端和停止转发。该跨域清理的事件或订阅契约及其 owner 待 root 决策；拆包前须定义显式、可清理的通知机制，避免 core 直接依赖 feature 包。

#### 路由、共享辅助与生命周期待决项

目前实际路由清单包括 hosts、hosts-extra、known-hosts、ssh-config、route-routes、metrics；workspaces、plugins、bridge/native sync；terminal；remote/local/files/editor/transfer；forwards。表中按领域列出候选 owner，不等同于 endpoint 级授权。`/jobs` 的归属已由 [`docs/core-service-contract.md`](core-service-contract.md) §18 决策 1 冻结为 core（legacy 里它虽写在 files 路由模块，但 `JobManager` 归 core，core 已用自己的 `/ssh-remote/jobs` 注册），不再是未决项。仍待 root 决定的是 `/overview`（混合 hosts 与 workspace 数据）、`/health`（暴露 feature 细节）与 `/settings`（当前通用设置）的精确 endpoint 所有权与拆分方式；`/native/sync` 是 workspace projection，不因共用 native helper 而归 core。

`native.js` helper 也被 Store 与设备路由导入。拆分时须先把通用 helper 与 workspace projection 分开，确定共享 helper 的唯一 owner/接口，不能把整个模块直接搬入 workspace 包。共享 timer 同样按功能拆分：route health persistence 属 core/transport；LLM routing retry 和 plugin sync 属 workspace/bridge；visibility polling 属 bridge/workspaces；背景设备与 workspace status polling 必须拆成各自 disposer 和 owner。

## 4. 客户端边界与资源归属

当前客户端 part 只是拼接顺序，不是独立模块。下表是第一版迁移归属，公共依赖必须在拆包时改成显式 service/props/API，而不能继续依赖同一 factory 的词法变量。

| 当前 Client part 范围 | 目标包 | UI/资源责任 |
|---|---|---|
| `00-header`、`05-vendor-xterm`、`10/11/12-i18n`、`20-api`、`30/31-styles-base`、`35-ui-primitives`、`99-footer` | 聚合包过渡层；最终按包复制最小公共基础 | Loader factory、React、locale/API/基础样式。拆分时每个 Client 包有唯一 module id；不得共享完整 monolith 闭包。`05-vendor-xterm` 在根产物里是**手写加载器 + 按需分块**（见 §4.1），不再是 vendor 正文。|
| `40-background-flow`、`45-device-ops`、`50/51/52/53/54/55/56/57/58/59` | `dsh-ssh-devices` | 设置页、设备列表/详情、导入、known-hosts、诊断、部署状态。|
| `61-terminal-tab`、`63-terminal-view`、`32-styles-terminal`、xterm vendor | `dsh-ssh-terminal` | 终端 tab、视图、轮询、剪贴板和 xterm 资源；xterm 依赖只进入该包。根聚合包由根构建写成按需分块 `lib/client.xterm.js`（terminal 包自己的 `client.js` 仍内联 xterm）。|
| `62-remote-browser`、`64-create-dialog`、`66/67/68/69/70` | `dsh-ssh-workspaces` | 远程目录选择、创建流程和对话流程。已删除的远程 DSH 浏览器镜像不得恢复。|
| `65-forward-pane`、`34-styles-ports` | `dsh-ssh-forwards` | 端口转发面板、规则和端口选择。|
| `71-quick-connect`、`36-styles-quick` | `dsh-ssh-devices` 或独立 `dsh-ssh-navigation` | 初期随设备包，依赖显式搜索 provider；不能读取其他包的 DOM。|
| `80-local-folder-browser`、`39-path-input` | `dsh-ssh-workspaces` | 本地/远程目录选择的共享规则。|
| `82-row-projection`、`86-row-decoration`、`87-hover-patch` | `dsh-ssh-workspaces` | 原生工作区投影、设备图标、菜单、hover 和路径显示。|
| `83-transfers`、`39-styles-transfers` | `dsh-ssh-files` | 传输队列面板和进度状态。|
| `84-remote-files`、`38-styles-files` | `dsh-ssh-files` | 文件树、预览、编辑器和右侧 tab。|
| `30-styles`、`31-styles-panel`、`33-styles-device`、`37-styles-dialogs` | 对应设备/工作区/文件包 | 样式必须随使用它的 UI 包迁移；不能留下一个隐式全局样式包。|
| `90-apply` | 聚合包过渡层，最终每包自己的 `apply` | 当前注册了 `settings.section`、`sidebar.panellist`、`main`、`shell.overlay`、`sidebar.workspaces.directoryFlow`、右侧文件 tab 和原生 workspace menu。拆分后每个 slot 由所属包注册并独立 disposer。|

每个 Client 包必须遵循 DSH UI 插件约束：`dsh.client` 的 module id 等于包名；factory 无副作用；注册 slot、style、timer、listener 时由 `ctx.effect`/slot disposer 管理；使用主题 token 和 locale；不能 `require` 其他 Harness Client 包，也不能向 `document.body` 追加第二个应用。

### 4.1 根客户端产物与终端 vendor 按需分块（0.6.0 W4 分块，W5B 加固，Wave 6 加载体验）

- 根构建产出两个 committed classic script：`lib/client.js`（首屏，**860,960 B / gzip 198,777 B**，cap 1,000,000 B）与 `lib/client.xterm.js`（xterm UMD 按需分块，**292,328 B / gzip 68,698 B**，cap 320,000 B；gzip 按 zlib level 9 实测）。分块由 `scripts/build-client.mjs` 识别 `// @vendor-chunk: client.xterm.js` 标记生成，`lib/client/05-vendor-xterm.js` 是手写加载器（不再含 vendor 正文）。当前余量：主包 139,040 B / 13.9%，分块 27,672 B / 8.6%。
- 注册契约：分块体是 `window.__ModuleLoader__.load({ id, chunk: 'client.xterm.js', factory })`（package-local chunk contract）；Host 从主包同目录按 `?rev=` 精确匹配提供（`/plugins/<package>/<file>?rev=<bundle rev>`），主包与分块必须是同一次构建的产物。
- 加载顺序：① 有 `require.async` 的壳 → `require.async('./client.xterm.js')`；② 没有 `require.async` 的旧壳 → 用启动图 `window.__DSH_BOOT__` 推导同款 URL、以普通 `<script>` 加载（分块同时挂全局兜底，两种路径拿到同一个对象）；③ 聚合包 `packages/client` 不参与分块（构建仍内联，`client.js` 不引用分块加载器）；④ 都失败时 `63-terminal-view` 显示「加载失败 + 重试」，终端之外的功能不受影响。Wave 6 起加载等待有 **20 s 上限**：分块请求悬挂时最多 20 s 后也落到可重试的「加载失败」（只改状态、不取消底层请求）；失败/等待中的 tab 订阅页面级 `onTerminalVendorReady`，同页其它 tab 或重试成功后自动重挂载。
- 重复执行（Wave 5B）：分块整文件包成一个 IIFE、顶层**零词法声明**（`const`/`let`/`class` 等一行都没有），所以 Web 端热重载（HMR）在同一页面 realm 重新拉取执行同一个分块时不会再抛「变量已声明」；`require.async` 失败后加载器回读全局 `__dshSshTerminalVendor` 兜底（已成功执行过一次的页面可恢复），vendor 形状不合法时返回 rejected Promise 而不是同步抛错。
- 构建原子性（Wave 5B）：主包与全部分块先渲染并用 `vm.Script` 校验，再统一经同目录临时文件 + rename 提交；任何校验/写盘失败都不会改动工作树里的两产物字节。`verify` 的产物门禁改为进程内 `build()`，构建失败或新鲜度失败时先还原两产物再报错（对 `rebuiltClientChunk=null` 这种「构建不再产出分块」的情况给出精确红文案）。
- 体积/收益口径：总字节基本不变（主包 + 分块 ≈ 旧单包）；省的是每次启动都下载/解析约 29 万字节，改成第一次打开终端才下载——从不用终端的用户全免。主包 cap 由 root 从 1,258,291 B 收紧到 1,000,000 B，分块 cap 320,000 B（`test/gate-client-chunk.test.mjs` pin 两个字面值）。
- 加载体验（Wave 6）：`63-terminal-view.js` 的等待看门狗常量 `TERMINAL_ENGINE_LOAD_TIMEOUT_MS = 20000` 可注入（`terminalEngineWatch({ load, subscribe, timeoutMs, onReady, onFailed })`，timer/订阅都有 disposer），超时只改状态、不取消底层请求；`05-vendor-xterm.js` 的 `onTerminalVendorReady(cb)` 是页面级订阅（首个成功者发布、只通知一次、单个 listener 抛错不影响其它），失败/等待中的 tab 靠它在别处成功后自愈；重试走 `terminalVendorRetryLoad()` 丢弃悬挂的单飞槽位并真正重发，晚到的旧成功不会覆盖新引擎（promise 身份守卫）。`terminal.engineHint` 中英改为「检查网络后重试；若一直失败，请刷新页面」/“Check the network and retry; if it keeps failing, refresh the page”。
- 门禁：`verify` 第 2 道重建两产物逐字节比对 + 双上限；`lib/client.xterm.js` 是生成物、整文件进 timers 白名单，`05-vendor-xterm.js` 已移出白名单、按手写代码审计；`test/0.6.0-xterm-chunk.test.mjs` 覆盖标记解析、加载与降级路径，Wave 6 起扩到 23 例（ready 通知契约、重试重发、20 s 看门狗四组行为、静态接线、中英文案）。

## 5. 目标包与依赖方向

建议的包名和职责如下：

```text
@looooong/dsh-ssh                  兼容聚合包（旧入口，组合以下插件）
  ├─ @looooong/dsh-ssh-core        （已落地）Host 状态、凭据、SSH/Target、RemoteManager、公共错误/API、私有 terminal/files 适配器、自有 /jobs 路由
  ├─ @looooong/dsh-ssh-client      （已占位）过渡 Client module；终态是否保留待定
  ├─ @looooong/dsh-ssh-terminal    （Host+Client 已落地）PTY、terminal routes/tab/xterm
  ├─ @looooong/dsh-ssh-files       （Host+Client 已落地，缺 split UI 入口与 profile 验收）文件、编辑、传输、文件 UI
  ├─ @looooong/dsh-ssh-devices     （拟新增）设备设置、SSH config、known-hosts、metrics、设备 UI
  ├─ @looooong/dsh-ssh-workspaces  （拟新增）工作区、native projection、目录流程、bridge/compact
  └─ @looooong/dsh-ssh-forwards    （拟新增）端口转发与 UI
```

依赖图中箭头由消费者指向提供者，必须保持无环：

```text
 devices ────────┐
 workspaces ─────┤
 terminal ───────┤──> core
 files ──────────┤
 forwards ───────┘

 terminal / files / forwards ──optional──> workspace identity contract
```

`workspaces` 可以提供稳定的 workspace selector/identity service，供 terminal/files/forwards 读取当前远程项目；只有实际需要该能力的消费者才声明可选依赖，不能反向导入 feature 实现。跨包接口必须是版本化的最小能力，例如：

- `ctx.sshRemote.core`：`store` 的只读查询、主机/目标执行、凭据引用、任务注册、错误分类。
- `ctx.sshRemote.workspace`：工作区身份、远端路径、在线状态、打开/选择工作区的事件和 disposer。
- `ctx.sshRemote.terminal`、`ctx.sshRemote.files`、`ctx.sshRemote.forwards`：各自公开能力，不暴露 manager 内部 Map 或可变 Store。

具体 service 名称、`ctx.inject` 形态和 isolate realm 必须在实现前通过当前 DSH 的 Inspect/API 和现有包源码核实；本文不把未验证的运行时方法当作既定 API。

## 6. 兼容聚合包策略

`@looooong/dsh-ssh` 在拆分完成前仍是可运行的单包。拆分完成后它成为兼容聚合包，保留：

- 原 package name、入口、`cordis.patch.yml` 行 ID、client module ID、CLI 命令和 npm 升级路径。
- 原 `/ssh-remote/*` 路由、公开响应字段、状态文件、凭据、known-hosts、anchor 目录和远端 service 协议。
- 一套组合 patch：插入 core 与所选 feature rows，并确保每个 row 只激活一次。

聚合包不能把旧 monolith 和新包同时载入。迁移时应有明确的模式标记或 Loader 行检测：

- legacy 模式：只加载旧 `@looooong/dsh-ssh` 实现。
- split 模式：加载 core + feature rows，禁用旧实现。
- 升级路径：先在旧版本完成状态备份和 schema 检查，再切到 split 模式；失败时回滚 Loader 组合，不删除用户远端目录或本地数据。

在 split 包尚未达到完整功能覆盖前，不把 `@looooong/dsh-ssh` 改成只剩空壳；旧版用户必须能够继续使用完整能力。

## 7. 分阶段迁移

### 阶段 0：盘点与契约冻结（脚手架已完成部分准备）

- 为每条路由、每个 Host manager、每个 Client slot 列出 owner、输入输出、错误和 disposer。
- 审核已存在的 `host-core`、`client`、`terminal`、`files` 占位包，统一 core service name、API contract、optional/required dependency 和激活顺序；不得继续扩展临时不一致的 service key。
- 抽取 core facade 的接口草案，禁止 feature 直接访问 Store 私有字段。
- 为 bundle/package、Client module、route registration 和 storage compatibility 增加结构检查。

### 阶段 1：核心服务抽取（host-core scaffold 已存在并已自包含，仍缺 profile 验收）

- 将 Store、秘密、SSH/Target、RemoteManager、Jobs、通用错误与脱敏规则收拢为 core；把当前 `packages/host-core/index.js` 对根 `lib/index.js` 的相对导入替换成包内自包含实现或生成产物。
- 不允许把当前 host-core 当作已通过 profile 验收的 core：它已不再委托完整 legacy Host apply（不再导入根 `lib/index.js`），`shared-runtime.js`、`route-carriers.js`、`files-access.js`、`jobs-route.js` 的根 `lib/` 依赖已改由包内生成式 `vendor/` 提供（30 个 vendored 文件，含 `sftp-io.js`），源码层面已自包含，但还没有真实 profile 独立安装/激活证据；启用时必须禁用 legacy Host row。
- 旧单包继续使用同一 facade，行为和状态文件不变。
- 把 host 删除时的终端/转发清理改为事件或可订阅 hook。

### 阶段 2：已有功能包落地和低耦合迁移

- terminal 包已落地：Host 侧为 `manager.js`（PTY 管理器）+ 7 条 `/ssh-remote/terminal` 路由，经 `core.routes.register('@looooong/dsh-ssh-terminal', …)` 注册；Client 侧由 `client/` 的 10 个分片构建成自包含 `client.js`，作为唯一 Loader module 注册右侧栏 tab、xterm 视图和轮询调度器。剩余限制：仍缺真实 profile 独立安装/激活验收（`routes.js` 的根 `lib/http-routes.js` 依赖已由包内 `vendor/` 提供）。
- files 包 Host 侧已落地：`editor.js`/`transfer.js` 是 legacy 两个 manager 的移植副本，`routes.js` 是 21 条 `/ssh-remote/{remote,local,files,transfer}` 路由的移植（`/jobs` 归 core，不在此包），入口以冻结 owner id `@looooong/dsh-ssh-files` 注册；Client 半已落地（`packages/files/client/` 18 个分片 → 自包含 `client.js`），`routes.js`/`editor.js`/`transfer.js` 的根 `lib/` 依赖已由包内生成式 `vendor/` 提供；剩余是 split 模式 UI 入口接线与真实 profile 验收。
- 每包带自己的 Host routes、Client module、locale/icon/detail、测试和 disposer；不得只保留 no-op 占位却将其描述成完成拆分。
- xterm vendor 的**源码与依赖**归 terminal 包（`61/63`、`32-styles-terminal` 同包）；根聚合包由根构建把 vendor 写成按需分块 `lib/client.xterm.js`（见 §4.1），terminal 包自己的 `client.js` 仍内联 xterm。bundle 体积与 cap 归各自构建脚本/门禁，不能互相借用上限。
- forwards 尚无包占位，按真实生命周期/route/UI 一致性评估后再新增；不要让它阻塞现存 packages 落地。

### 阶段 3：设备功能迁移

- 新增 devices 包，迁移 settings/known-hosts/SSH config/metrics 与设备 UI。
- 每个包可以独立禁用；缺少必需依赖时必须明确报告不可用，core 为 optional 的 dormant 策略只允许迁移过渡期并需诊断，不得静默丢功能或启动重复轮询。

### 阶段 4：工作区与桥接迁移

- 最后迁 native projection、目录流程、SessionBridge、远端 SDK、`/compact` 和 row decoration。
- 这是与 Agent/session、workspaceRegistry、远端 runtime 绑定最深的部分，必须先完成 service contract 和恢复测试。

### 阶段 5：聚合包与发布

- 聚合包组合 split rows，跑完整 verify、客户端构建、样式、打包文件清单和组合启停测试。
- 验证 legacy → split → legacy 回滚，确认没有双路由、双 timer、双状态写入和重复原生 workspace 行。
- 发布时不重写旧 tag；新包版本与聚合包版本关系由 root 另行决定，并记录在 release 文档。

## 8. DSH 独立插件约束清单

这些约束来自当前安装的 DSH 文档：

- bundle package 必须在 `package.json` 声明 `dsh.bundle.patch`；patch 的插入行有唯一 `id`/`name`。
- Host `apply(ctx, config)` 或 default service class 必须用 `ctx.effect`/`ctx.on` 注册资源并提供清理；可选服务通过 `inject` 表达，避免缺依赖时直接崩溃。
- UI package 需要 `dsh.client`、唯一 module id 和 lazy factory；slot registration 是功能边界，不能把整个 app root 替换掉。
- package 的 locale、icon、detail 文档和 runtime 文件必须列入 `files`；每个包即使只提供 Host 能力，也会出现在 Plugin Manager。`test/split-package-scaffold.test.mjs` 会按 `MIGRATED` 数组逐个检查这些资源与 `files` 清单（当前为 `terminal` 与 `files`），新增包必须加进该数组，否则这些检查不会覆盖它。
- patch override 会整体替换目标 row 的 `config`，不能依赖深合并；替换已安装 package 的代码可能需要重启，不能以不变的 slot id 推断浏览器代码已更新。
- Session 是唯一事实源；拆分后的包不能各自写未声明的 session event，也不能以内存 Map 代替持久状态。
- 跨包服务和消费者必须放在一致的 isolate realm；当前是否满足尚未验证，须在实现前通过 Inspect 或当前包源码核实。服务名与 schema 以评审通过的契约为准；[`docs/core-service-contract.md`](core-service-contract.md) 提供 proposed name 与 v1 schema，不代表运行时已实现或批准。

## 9. 尚未决策与风险

- monorepo 是使用 npm workspaces 还是仅以 `packages/` 目录和发布脚本管理，待 root 在不安装新依赖的前提下确定。
- core service 的 proposed canonical name `@looooong/dsh-ssh-core` 与契约主版本 `1` 见 [`docs/core-service-contract.md`](core-service-contract.md)，仍待阶段 0 API review 正式采纳；该文档是 proposed contract，不是已批准或已实现的运行时 API。是否发布为公开 npm 包仍待 root 决定。
- `/overview`、`/health`、`/settings` 等 endpoint 的精确归属和拆分方式待 root 决策（`/jobs` 已按契约 §18 决策 1 归 core）；`misc` 模块与 quick-connect 的最终归属须按 endpoint/能力的数据依赖确定，不能仅按文件名搬运。
- core facade 的领域化 Store mutation 方法、RemoteManager 命名操作、targets request/response schema、取消与超时、本地文件系统以及 WSL/Docker 行为，均须在实现前逐项冻结；当前 v1 方法草案不构成这些决定。
- route definitions schema、feature owner/path 校验，以及 native helper 与 workspace projection 的拆分合同，待实现前评审并由 root 决策。
- profile 中的独立启用体验、配置 schema、图标与详情页需要在包实现后逐个验证。`terminal` 与 `files` 都已带 `locale/en.json`、`locale/zh.json`、`icon.svg`、`docs/DETAIL.md`、`docs/preview.svg`，并由 `test/split-package-scaffold.test.mjs` 静态检查其存在性、格式和 `files` 清单；但 Plugin Manager 里的实际渲染、本地化元数据、详情页以及真机 split profile 激活仍未验证。当前调查未修改 profile，也未安装或启用任何包。
- 运行中的旧会话可能保留旧插件 revision；切换拆分模式必须用新会话验收，并保留旧会话可读性。

## 附录 A：分阶段验收清单

以下清单把静态/自动化证据（A）与目标 DSH profile 或 GUI 的现场证据（L）分开。A 项证明仓库产物和契约检查通过；不能单凭安装、链接、manifest 或 source test 推断插件已在 profile 中激活。L 项应使用独立、可回收的测试 profile 和新会话，不能修改现有用户 profile、状态文件或已发布 tag。

### A.1 契约与 service realm（阶段 0）

- [ ] **A：** 冻结 canonical service name、主版本、capability、required/optional 依赖、DTO/错误/清理语义；检查 package patch、Loader row、Client module、route owner 和 disposer 均唯一。
- [ ] **A：** 对 `ctx.inject`/`ctx.get` 使用、provider/consumer 依赖方向和重复 route 注册做结构测试；保留 `/overview`、`/health`、`/settings` 的 endpoint owner 未决状态（`/jobs` 已冻结归 core）。
- [ ] **A：** 在实现前冻结 `targets` 的 request/response、授权路径、超时/取消，以及 SSH、WSL、Docker 和本地文件系统边界；未冻结则不得开始 consumer 接线。
- [ ] **L：** Inspect 或目标 profile 证实 provider 与所有 consumer 使用相同 `isolate` realm，并观察 required injection 的等待、激活和 consumer-before-provider 卸载顺序。当前仓库尚无该 profile 证据。

### A.2 Core provider（阶段 1）

- [ ] **A：** core 只持有一套 Store、凭据、SSH/Target、RemoteManager、Jobs、错误归一化和 dispatcher；只返回 DTO/副本，不暴露 Store、manager、pool 或可变 Map。
- [ ] **A：** provider 注册 v1 facade、校验 capability/方法、拒绝不兼容 consumer，并为 routes 注册、共享 timer、事件和自身资源提供 disposer；host 删除清理事件的 owner、payload 和时序须先冻结。
- [ ] **L：** 在独立测试 profile 中启用 core，确认只启动一个 provider、服务可被同 realm consumer 解析，卸载后无残留 route、timer、listener、状态写入或第二套连接池。Phase F 仅接通并隔离测试 core-only 源码入口；没有安装、启用或验证 live profile，因此本项仍未通过。

### A.3 Terminal / files consumers（阶段 2）

- [ ] **A：** terminal/files 以 required canonical core service 激活；缺失、版本不符或 capability 缺失时明确失败，不以 dormant no-op 宣称已启用。
- [ ] **A：** terminal 独占 PTY、tab、xterm 和清理；files 独占 file/editor/transfer routes、manager 和清理；两者只能通过 facade/事件交互，不读取其他包的 Store 或 manager 私有数据。
- [ ] **A：** 分别测试 route/path 冲突、资源 disposer、locale/icon/detail/files 清单、bundle 体积和 legacy route 不重复。
- [ ] **L：** 在 core + 单一 consumer 的新 profile 中逐包启用/禁用，检查 Plugin Manager、terminal/file UI、代表性读写流程和禁用后的 route/UI/resource 消失；再验证 terminal 与 files 同启不重复初始化。

### A.4 Devices、forwards、workspaces/bridge（阶段 3–4）

- [ ] **A：** devices、forwards、workspaces/bridge 各自拥有 route、Client slot、timer/listener、事件订阅和 disposer；native helper 与 workspace projection 分离；不允许重复轮询或跨包 DOM/闭包依赖。
- [ ] **A：** host 删除、设备状态轮询、route health persistence、plugin sync、visibility polling 的 owner 和清理可由测试观察；`/native/sync` 保持 workspace 候选归属，不能因共用 helper 自动归 core。
- [ ] **A：** workspace/bridge 恢复测试覆盖 session/anchor/remote SDK 生命周期、`/compact` 模型采用和失败路径；未冻结的 endpoint owner 与 targets schema 仍阻塞迁移完成。
- [ ] **L：** 新会话中检查设备/线路/forward/workspace UI、原生 workspace projection 和远程行图标；实际 `/compact` 成功/失败提示及图标渲染必须在 GUI 观察，source test 或模拟 DOM 不算现场通过。

### A.5 聚合包与兼容回滚（阶段 5）

- [ ] **A：** legacy-only 与 split-only 组合分别通过 route 清单、公开字段、状态 schema、package files、Client module、重复 Host/provider/timer/state-writer 检查；禁止两种模式同时激活。
- [ ] **A：** 在临时副本上演练 legacy → split → legacy，确认 disposer、路由、状态和公开协议兼容；不删除用户数据、远端目录或重写旧 tag。
- [ ] **L：** 使用新测试 profile 验证 Plugin Manager 的组合启停、代表性功能和回滚后的旧会话可读性；现有 profile 仅做只读检查，不作为切换试验对象。

### A.6 非破坏性 profile 验证

- [ ] **A：** 只读报告已安装 package 版本、link/real path、manifest、patch row、module id、依赖和 realm 声明；明确这些证据不能证明 runtime activation、service resolution 或 GUI 渲染。
- [ ] **L：** 先保存 profile/package/state 的只读快照，再在独立测试 profile 中验证安装和启停；不得为取得证据而安装、启用、禁用、重启、reload、修改现有 profile，或连接真实主机。
- [ ] **A/L：** 每项报告都标注证据类型、profile/session、时间和未覆盖风险；不能取得 live DSH/GUI 证据时保持“未验证”，不得用自动化结果替代。
