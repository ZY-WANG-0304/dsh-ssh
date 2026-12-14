# Changelog

## 未发布

- **从 `~/.ssh/config` 导入 ProxyJump**：跳板不再被标成不支持。导入带 `ProxyJump` 的主机时，每一跳会先按 `Host` 块（地址/端口/用户/IdentityFile）建成一台独立设备，再按连接顺序串成 `via` 链路，目标设备的线路自动指向最后一跳；超过 3 跳、跳板本身是 `ProxyCommand`、或跳板别名不支持时，整条导入会带原因跳过，不留半成品设备。`ProxyCommand` 依旧不支持。

## 0.6.0（正式版，2026-12-12）

> 本节是 **0.6.0 正式版**，包含 `0.6.0-next.6` 之后的迭代工作（Wave 1–7e，含 Wave 4A 复审补丁、Wave 5A 复审 / Wave 5B 修复与门禁加固、Wave 6 终端引擎加载体验修复、Wave 7/7d 真实浏览器 / 主机 / 拆分包审计驱动修复，以及 Wave 7e 收尾）。本版已发布到 npm 的 `latest` 频道（2026-12-12，run `48929514573`）；最终验收见 `docs/0.6.0-acceptance.md` 文首，以下 Wave 7d 及更早数字保留为历史快照。

- **Wave 7e 收尾（2026-12-08）**：完整插件与拆分 files 包的编辑状态消息在 HTTP 200 出口也隐藏本机路径和凭据，保留普通提示、远端路径和状态字段；拆分包自定义 POSIX store root 缺少上下文的边界继续记在 B-68。同步四处过时的语言来源注释并重建聚合客户端。测试辅助层修复目录列举与文件读取之间临时文件消失造成的半截快照，补确定性回归；驱动沿用显式、严格文件名形状的原子写临时文件例外，名单外变化与读取权限错误仍然失败。没有调整测试下限或产物上限。

- **门禁与 CI**：`npm run verify` 扩到 10 道门禁，按 fail-fast 顺序执行——全仓语法（`scripts/check.mjs` 现在覆盖 `packages/`，跳过 `vendor/` 与生成产物，并校验 client 分片首行）、根 bundle 重建后逐字节比对 + 体积上限、三个拆分包产物重建比对 + 各自体积上限（`scripts/verify-package-budgets.mjs`）、错误表、样式双向覆盖、fire-and-forget、timer/observer/listener 清理、单测、tarball 泄漏、tarball 体积趋势。CI 三个 job 加硬超时与同 ref 取消策略；ubuntu+windows 在 verify 后跑 `npm run e2e:fake`，macOS 仅 nightly 跑 verify + `npm run sandbox:soak`。`test/install-lock.test.mjs` 的真实 shell 用例并发化（本机约 19 s），断言收紧为「恰好一个赢家 + 失败方 fail-closed 到受控错误码」。
- **门禁加固（Wave 4）**：第 2 道改为根**两产物**（`lib/client.js` + 按需分块 `lib/client.xterm.js`）双新鲜度 + 双上限——根 bundle 上限由 root 批准从 1,258,291 收紧到 **1,000,000 B**、分块新增 **320,000 B** 上限（`test/gate-client-chunk.test.mjs` pin 住两个数字；收紧就是为了防止 vendor 字节悄悄回到首屏包）；第 8 道新增防假绿下限（套件 `tests >= 2600`、`skipped <= 15`；静态 corpus 文件数 `>= 185`、断言数 `>= 12,000`、静态 skip 点 `<= 15`，`test/gate-test-floors.test.mjs` pin）；第 10 道 tarball 上限改为字面值 pin（调大必须先让 `test/gate-tarball-budget.test.mjs` 红，属评审可见的预算变更）；`test/gate-*.test.mjs` 纳入 `check.mjs` 语法门禁（139 个文件）。**root 决策：`e2e:fake` 不并入 `verify`**——CI 已在 ubuntu+windows 的 4 个 leg 显式跑它，本地 verify 要保持 host-free、不引入 socket/子进程 flake 面。
- **Wave 7（真实浏览器 / 主机 / 拆分包审计驱动修复，2026-12-08）**：Wave 7A 用三条只读审计线（客户端运行时与按需分块、Host 路由/安全/状态与拆分包 parity、隔离实例 headless Chrome 真实 UI）找出问题，7B/7C 修复并补回归，7D 做死 key 清理、门禁登记与收尾（`analysis/optimize/reports/w7a-*.md`、`w7b-*.md`、`w7c-*.md`、`w7d-*.md`）。用户可见修复：
  - **真实 DSH 里恢复宿主设计系统控件**：设计系统可用性判据从「是不是函数」改为「存在即可渲染」——真实 DSH 的 `forwardRef`/`memo` 控件（React 返回的对象，不是函数）不再被误判为缺失，插件不再全量退化成手搓控件，也不再每页打 `DSH UI primitives unavailable` 警告；模块真的缺失时仍保留设计内降级。根、files、聚合共 4 份副本同步。
  - **界面与键盘可用性**：排序控件不再把当前排序值截成「需要..」；排序/下拉弹层不再超出窗口右缘；新建连接弹窗打开时焦点落在第一个输入框、关闭后回到触发按钮（fallback 控件路径同样修好）；详情页 `Esc` 返回列表、进出详情做焦点交接；搜索框 `Esc` 清空并失焦；新建连接表单提交前做客户端校验（字段级中文错误、红描边、错误码小标签、焦点跳到首个出错字段），不再把裸英文 400 显示在中文界面。
  - **语言跟随宿主界面**：插件默认跟随 DSH 界面语言（宿主公开维护的 `<html lang>` 信号），插件自己的语言覆盖优先；设置页新增「语言」一栏（跟随 DSH / 中文 / English），切换语言后可见界面立即跟随。
  - **终端与按需分块**：旧壳（无 `require.async`）的 `<script>` 分块降级请求加 20 s 请求级超时，重试不再逐个堆脚本节点；终端 tab 注册改为有界重试（瞬时异常不再让终端在本页永久缺失）；终端分块加载失败/等待中的 tab 在同页其它 tab 或重试成功后自动恢复；页面重新可见时先追平终端快照再继续长轮询，最后一个视图关闭时释放全局长轮询槽位。
  - **拆分包同步**：根客户端修好的 i18n 占位符替换（`$&` 等字符不再被当替换模式）与 tab 注册重试同步到拆分包并加 parity 测试；拆分包 terminal 的 HTTP 失败体/内部错误文本、files 的 `/files/*` 失败体不再把本机路径（如编辑器可执行文件路径）回给浏览器；files 的 `/remote/*`、`/local/*` 失败体统一成与单体同形的 6 字段（含错误码/hint），本机权限错误不再被套上「远端目录不可写」的错误建议。
  - **数据一致性**：保存/删除/改名/设置等写操作在写盘失败时回滚内存并返回 400；并发写失败的回滚不再覆盖另一个已成功（已返回 200）的改动；批处理改成真事务（失败整批还原），后台任务日志在一次提交里落盘。
  - **隐私脱敏**：Host 侧 25 个原始错误出口全部改走脱敏通道（HTTP 400 与控制台日志不再带 store 路径、`state.json`、`known_hosts.json`、本机用户目录、私钥/可执行文件路径）；拆分包 files/terminal 的日志出口补脱敏（此前真实 DSH 宿主下部分 manager 日志还会被静默丢弃）；日志不再出现 `[ssh-remote] [ssh-remote]` 双前缀；`file-missing` 的凭据语境误判收窄。
- **Wave 7d（复核收尾修复，2026-12-08）**：复核发现的收尾项一次修完——新建连接表单「聚焦第一个非法字段」的字段 id 映射修正（WSL 用户名非法、私钥路径为空、服务端裸英文私钥错误三种触发真正把焦点落到对应输入框）；诊断面板与连接向导日志不再直接读语言缓存、统一走 `isEnglishUi()`（宿主页面内切语言后立即跟随）；`endBatch` 写盘前等队列屏障（避免把仍在队列里、尚未提交/可能回滚的旧改动中间态写到磁盘）；删除线路路由外层的陈旧快照回滚（避免覆盖并发已成功提交的线路改动）；25 个 Wave 7 回归文件登记进 `REQUIRED_TEST_FILES`（17→42），corpus 下限无需放宽。
- **Wave 7d 收口数字（root 在最终工作树实测）**：`npm run verify` **all gates passed**、**3,027 tests / 3,026 pass / 1 skip / 0 fail**，10 道门禁全绿；`node scripts/check.mjs` 139 个文件；`test/` 共 **235** 个测试文件；静态 corpus **235 文件 / 15,481 条断言（剥注释后）/ 11 个静态 skip 点 / 0 个零断言文件**；`REQUIRED_TEST_FILES` **42**；真实浏览器 UI 冒烟 **15/15**（本机隔离 DSH 实例 + headless Chrome，未碰用户桌面实例与 `~/.dsh`）。产物：`lib/client.js` **860,960 B / gzip 198,777 B**（cap 1,000,000 B，余 139,040 B / 13.9%）+ `lib/client.xterm.js` **292,328 B / gzip 68,698 B**（cap 320,000 B，余 27,672 B / 8.6%）；`packages/client/client.js` **1,197,341 B**（cap 1,258,291 B，余 60,950 B / 4.84%）；files **191,438 B**（cap 196,608 B，余 5,170 B / 2.63%，最紧）/ terminal **358,597 B**（cap 376,832 B，余 18,235 B / 4.84%）；vendor **38 文件（host-core 30 / terminal 4 / files 4）正文 675,875 B（含 banner 679,469 B）**。
- **Wave 6（终端引擎加载体验修复，2026-12-08）**：修掉 Wave 5A 复审登记的 B-58 两个体验缺口——引擎分块请求悬挂时界面永久停在「正在加载终端引擎…」（没有重试入口），以及一个终端 tab 加载失败后不会在别处成功后自动恢复（`analysis/optimize/reports/w6-engine-ux.md`）：
  - **加载有界超时**：`63-terminal-view.js` 新增 `TERMINAL_ENGINE_LOAD_TIMEOUT_MS = 20000` 与可注入的 `terminalEngineWatch`（timer 与订阅都有 disposer）：挂载等待引擎时武装 20 s 看门狗；超时只把状态落到可重试的 `engineFailed`，**不取消底层请求**（`require.async` 没有可持有的 abort 句柄），之后成功仍会自愈。常量理由写进注释：远大于一次慢速首开（约 292 KB 分块），又短到悬挂请求能变成可见失败。
  - **失败 tab 自动恢复**：`05-vendor-xterm.js` 新增页面级订阅集合 `terminalVendorWaiters` + `onTerminalVendorReady(cb)`（返回幂等退订；已 ready 后订阅立即退化为 no-op）与 `terminalVendorNotifyReady()`（先快照再清空，单个 listener 抛错不影响其它 tab）。`terminalVendorPublish` 保证**第一个成功者**发布且只通知一次；等待/失败中的终端 tab 保持订阅，别的 tab 或重试成功后自动 `setEngineEpoch` 重挂载，无需逐 tab 点重试。
  - **重试真正重发请求**：新增 `terminalVendorRetryLoad()`，重试时只丢弃悬挂的单飞槽位、不取消底层请求；`loadTerminalVendor()` 的 `.finally` 加 promise 身份守卫（晚到的旧请求不会清掉新请求的槽位）。极端情况下可能并发两个分块请求，由「第一个成功者发布 + 只通知一次」保证语义。
  - **文案改正**：`terminal.engineHint` 中英成对改为「检查网络后重试；若一直失败，请刷新页面」/“Check the network and retry; if it keeps failing, refresh the page”。不再建议升级 DSH——Wave 5B 的 IIFE 修复后分块本身可重复执行，剩下的典型原因是旧页面。
  - **测试**：`test/0.6.0-xterm-chunk.test.mjs` 14 → **23** 例（ready 通知契约、失败后恢复、重试丢槽位重发、看门狗四组行为、静态接线、中英文案），`test/0.6.0-buildterm-opt.test.mjs` 两处静态断言跟随接线（19 例不变）。
  - **Wave 6 收口数字（root 在最终工作树实测）**：`npm run verify` **all gates passed**、**2,807 tests / 2,806 pass / 1 skip / 0 fail（58.3 s）**；`node scripts/check.mjs` 139 个文件；`test/` 共 **209** 个测试文件；`e2e:fake` **15/15 + 3 条文档化跳过**；tarball **102 files / 1,157,100 B packed / 3,180,146 B unpacked**（caps 130 / 1,310,720 / 3,407,872 不变）。产物：`lib/client.js` **845,582 B / gzip 194,605 B**（cap 1,000,000，余 154,418 B / 15.4%）+ `lib/client.xterm.js` **292,328 B / gzip 68,698 B**（cap 320,000，余 27,672 B / 8.6%；本次只改加载器/视图，未重新生成 vendor 正文字节）；`packages/client/client.js` **1,176,257 B**（cap 1,258,291，余 82,034 B / 6.5%）；files **190,592 B** / terminal **357,458 B** 不变；vendor 36 文件、正文 **617,947 B**（含 banner 621,363 B）不变。降级/真机边界不变：旧壳 `<script>` 路径与真机 Network 200 仍未验收（B-52）。
- **Wave 5（5A 只读复审 + 5B 修复 + 5B 门禁再加固，2026-12-08）**：Wave 5A 对 Wave 4 的修复点做只读复审与变异自证（`analysis/optimize/reports/w5a-*.md`），Wave 5B 修掉复审发现的 P0/P1/P2 问题再加固门禁（`analysis/optimize/reports/w5b-*.md`）：
  - **xterm 分块可重复执行（P1，w5b-chunk）**：生成的分块整文件包成一个 IIFE（立即执行函数，页面里不留任何顶层变量声明）；Web 端热重载（HMR：改代码后不刷新页面、重新拉取并执行同一个分块）不会因「变量已声明（already been declared）」整块报错。`require.async` 失败后回读全局兜底 `__dshSshTerminalVendor`（已成功执行过一次的页面可恢复）；vendor 形状不对时返回 rejected Promise 而不是同步抛错。
  - **构建/verify 原子性（P2）**：主包与全部分块先渲染并用 `vm.Script` 做语法校验，再统一经同目录临时文件 + rename 原子写盘；`verify` 的产物门禁改为进程内 `build()`，构建失败或新鲜度（提交产物与源码重建是否逐字节一致）失败时先还原两产物再报红，不会留下「新主包 + 旧分块」的半更新工作树；新增「构建失败时产物字节不变」测试与 `rebuiltClientChunk=null`（构建不再产出分块）红路径。
  - **注释剥离 fail-closed（P2）**：构建期剥离 JS 注释/空行时，操作数后的 `/` 后面跟反引号/模板定界符会产生「除法还是正则」的歧义；现在整件（整个模板）保留并把该行记进 `wholeLineSkipped`，不再静默删掉模板 payload；三个复用该 helper 的拆分包构建同时受益。
  - **拆分包门禁/接线（P0/P2，w5b-fence）**：carrier（拆分包 Host 侧把路由挂到宿主传输上的适配层）的 Origin/Sec-Fetch-Site 守卫补行为用例——删掉守卫现在测试必红；split Web 模式可选注入宿主 `connection` 服务（`dsh web --trusted-host` 声明的 trustedHosts 对 split 路由生效，服务晚到会回放已注册路由、detach 时撤销旧授权）；split 侧补 warn 日志通道；carrier parity 矩阵补 `x-forwarded-host`/端口/IP/尾点/Headers 样本与 403 逐字节对比。
  - **files 关闭态失败不再二次抛错（P2，w5b-files-err）**：路由层加 never-throws 的 `redactError` 兜底；运行时 dispose 后的失败请求仍返回可读 400（无 code 的 5 字段体或固定文本），不产生未处理 rejection（Node 15+ 视为致命错误，一条就能杀掉整个 DSH 进程）。
  - **错误/日志精度**：`file-missing` 的排除词从单字 lookbehind（回看断言）改为双字词——「数据/证据/说明书文件不存在」这类正常文件句重新归类到该码，凭据类语境（私钥/密钥/凭据文件）仍然不误判；SEC-08 的 store 日志 fallback 包 try/catch，脱敏失败时退化为固定安全行、绝不回退原始 message；`lib/remote/runtime.js` 注释术语统一为「本机」。
  - **门禁防假绿（P1，w5b-gates）**：SEC-09 静态门禁改为精确豁免表（25 个站点 pin）+ 未脱敏出口上界（8）；`logContext=store` 行锚定 + 行为断言；新增 17 个必需回归文件的逐文件存在性/测试数/断言数下限，断言计数先剥注释，零断言文件直接红；tarball 测量来源 pin（`files.length`/`size`/`unpackedSize`）；拆分包 cap 的 ±1 B 边界；prune timer 重复 arm、STAB-05、forward host-key 缓存、env 变量名字面量 pin；verify 构建改进程内。
  - **已知限制/后续（BACKLOG B-58…B-66）**：终端引擎加载无超时/失败 tab 不自动恢复已在 Wave 6 收口（B-58；首屏首次加载失败仍需人工重试/刷新，残余见 B-59）；HMR 场景下首屏已失败时仍需刷新页面（B-59）；文档数字没有自动测试（靠人工 review）；E10（floor 与 pin 分居两文件、同时改仍可能绿）；运行期/静态 skip 上限未收紧（E5/E6）；拆分包仍无真实 profile 激活验收；carrier 依赖宿主私有 `connection.trustedHosts` 字段；`redactError paths` 的 POSIX spy 待 CI；快速连接签名的 Date/getter 硬化。
  - **Wave 5 收口数字（Wave 5 时点，历史；Wave 6 时点值见上方 Wave 6 条目）**：`npm run verify` **all gates passed**、**2,798 tests / 2,797 pass / 1 skip / 0 fail（55.3 s）**；`node scripts/check.mjs` 139 个文件；`test/` 共 **209** 个测试文件；静态 corpus **209 文件 / 13,985 条断言（剥注释后）/ 10 个静态 skip 点 / 0 个零断言文件**；`REQUIRED_TEST_FILES` **17** 个；`e2e:fake` **15/15 + 3 条文档化跳过**；tarball **102 files / 1,153,583 B packed / 3,170,379 B unpacked**（caps 130 / 1,310,720 / 3,407,872 不变）。产物：`lib/client.js` **843,773 B / gzip 194,153 B**（cap 1,000,000，余 156,227 B / 15.6%）+ `lib/client.xterm.js` **292,328 B / gzip 68,698 B**（cap 320,000，余 27,672 B / 8.6%；gzip 按 zlib level 9 实测）；`packages/client/client.js` **1,170,307 B**（cap 1,258,291，余 87,984 B / 7.0%）；files **190,592 B** / terminal **357,458 B** 不变；vendor 36 文件、正文 **617,947 B**（含 banner 621,363 B）。
  - **文档口径修正（Wave 5B）**：Host 归属围栏的用户配置来源只有两个——环境变量 `DSH_SSH_TRUSTED_HOSTS` 与宿主启动参数 `dsh web --trusted-host`；**「插件选项 trustedHosts」不是用户配置来源**（`apply(ctx)` 不接收插件配置，该 options 只供程序化集成/测试传给 `registerTransports`）。README 中英、`docs/release.md`、`docs/0.5.0-spec.md` §0.7/门禁、`docs/plugin-architecture.md` 已按此口径改正，并补充「split Web 模式也会注入宿主 `connection`，`--trusted-host` 对 split 路由同样生效」。
- **任务（job）轮询**：`/ssh-remote/jobs` 新增可选 `since` 增量游标（400 行任务轮询响应体 34,355 B → 482 B），响应带 `cursor`/`lost`/`incremental` 能力位；旧入口与旧客户端保持整包读取。已结束任务内存有界（最多 20 条、10 分钟惰性回收），`dispose()` 会 abort 正在跑的任务并停 watchdog，任务日志/错误在写入时脱敏。
- **只读轮询瘦身**：`/hosts` 与 `/overview` 默认不再内联 `hosts[].logs`（`?logs=1` 兼容回退），设备详情页改在打开/手动刷新时读 `/hosts/info` 顶层 `logs`（最近 20 条、已脱敏、不轮询）；`/hosts/metrics` 支持可选 `minAgeMs` 共享窗口（自动轮询 8s 内复用同一次采样，手动刷新仍强制采样）；后台设备探测改为单次握手 + 10s 预算，离线/静置设备按失败与状态不变次数做有界轮询退避，用户动作立即恢复。
- **可见性与生命周期**：客户端可见性上报带每窗口 `clientId`，服务端按窗口合并并让 60s 无心跳的报告自动失效（旧客户端回退到固定 `legacy` 槽）；客户端在窗口可见期间每 30s 心跳上报一次（`PANEL_VISIBILITY_HEARTBEAT_MS`，小于宿主 60s TTL），修复“窗口明明开着、60s 后宿主却停掉轮询”；插件卸载先 `await` forwards/editor 的异步 dispose，再销毁池并 flush store。
- **客户端性能**：设备列表派生结果按快照缓存、启动请求 4 → 2、hover 路径补丁的地图按 rowMeta 版本缓存并对无关 DOM 变更零建图、行装饰器 5s tick 走 6s 新鲜度缓存、快速连接 `/forwards` 改为按需懒加载（首开 0 请求、30s TTL）、文件树行元素按模型 memo、传输队列/文件页 await 状态与英文错误文案修正。
- **构建期无损压缩与终端 vendor 按需分块（C7/F-02）**：客户端构建新增两道无损压缩——JS 注释/空行（同树约 18.5 KB）与 CSS 注释/空行（同树 −14,325 B / gzip −4,889 B），压缩只在能证明是静态样式表的模板上做、每块模板在空 vm 里验证「去注释后文本不变」且幂等；写盘前用 `vm.Script` 整包解析守卫，模板截断/未闭合注释会让构建失败而不是发出坏包。xterm vendor 不再进首屏包：`scripts/build-client.mjs` 识别 `// @vendor-chunk:` 标记，把 `@vendor:` 的 xterm UMD 写进独立生成物 `lib/client.xterm.js`，`05-vendor-xterm.js` 变成手写加载器。加载路径：新版壳用 `require.async('./client.xterm.js')`，分块用 `window.__ModuleLoader__.load({ id, chunk: 'client.xterm.js', factory })` 注册（Host 从主包同目录按 `?rev=` 精确匹配提供）；没有 `require.async` 的旧壳用启动图 `window.__DSH_BOOT__` 推导同款 URL 以普通 `<script>` 加载；聚合包 `packages/client` 仍内联 vendor（继续可用、不发分块请求）；都失败时终端视图显示「加载失败 + 重试」，插件其它功能不受影响。收益口径：**总字节基本不变**，省的是每次启动都下载/解析约 29 万字节，改成第一次开终端才下载——从不用终端的用户收益全部。**Wave 4 收口时产物**（历史时点；Wave 5 后为 843,773 + 292,328 B，见上）：`lib/client.js` **843,375 B / gzip 194,083 B**（cap 1,000,000 B，余量 156,625 B）+ `lib/client.xterm.js` **292,054 B / gzip 68,550 B**（cap 320,000 B，余量 27,946 B）；聚合包 `packages/client` 仍按原样构建、不含 CSS 压缩。
- **无障碍与键盘可用性**：Field 的 label 与控件程序化关联（`htmlFor`/`aria-describedby`/`aria-invalid`）；AnchoredMenu 增加 roving tabindex、方向键与 Esc；复制失败从静默改为可见 alert + live region 播报；禁用原因从只有 `title` 改为可读/可描述；toast 与转发面板改为常驻 `role=status` live region；转发规则删除改为确认框（取消不发请求）；终端新增屏幕阅读器模式（默认关、可持久化），终端后台轮询从 ~2s 放宽到 ~6s；安全提示统一说「主机密钥指纹」。
- **远端栈与传输**：SFTP 写流改为有界窗口流水线；续传走 O_APPEND 时改为串行写并在关闭前等在途写，避免取消/续传后内容错位；上传/下载的 `.part` 续传、取消重试语义不变。`e2e:fake` 当前 15/15 场景通过（另有 3 条文档化跳过）。
- **i18n 与术语收尾**：`z.hostKeySeen` 等上屏值统一为「主机密钥指纹」；终端 hint 按插件语言（`isEnglishUi()`）选择而不是宿主页面 `documentElement.lang`；英文文案去 dev 腔、删两处与基础字典逐字重复的 `panel.refresh` 覆盖；`12-i18n-lang.js` 经 root 授权一次性重构语言判断（新增 `normalizeLang`/`isEnglishUi`），`10/11` 字典分片仍冻结。
- **Wave 4 错误与文案修补**：`file-missing` 文案中性化为「文件或目录不存在或不可读」（该码被预览、本地目录列表与传输源检查复用，提示不再假设某一块界面）；`PATTERNS` 给 `file-missing` 加主语负向条件，私钥/凭据语境（如「私钥文件不存在」）不再被误判成文件面板错误；「本机下载后上传」术语修到错误 hint 与安装方式设置项；删除死 key（`device.status.needsUpdate`、`device.justNow/minutesAgo/hoursAgo/yesterday`、`health.duration*`），运行时间统一走共享 `fmtUptime`，中英单位不再漂移。
- **安全与脱敏收尾**：本机绝对路径不再进入 `/local/*`、`/remote/*` 失败体、插件控制台日志与 native/secrets 日志（失败体保留 `code`/`hint`，日志保留 errno 与文件名）；本地 API 对写方法与有副作用的 GET 拒绝跨站来源（403 `origin-rejected`，Web 与 Desktop 两个载体都覆盖）；**新增 Host 归属围栏（SEC-10，DNS 重绑定修复）**：`lib/routes.js` 对每个请求（不只写方法）校验 Host——`localhost`/`127.0.0.1`/`[::1]` 与任意 IP 字面量放行，其它域名默认 403，必须通过 `DSH_SSH_TRUSTED_HOSTS`（逗号分隔 `host` 或 `host:port`）或宿主 `dsh web --trusted-host` 显式声明（按请求合并；插件选项 `trustedHosts` 只是程序化集成/测试入口，`apply(ctx)` 不接收插件配置，**不是用户配置来源**）；拆分包 `packages/host-core/route-carriers.js` 镜像同款围栏（parity 门禁用例防漂移；Wave 5B 起 split Web 模式也会可选注入宿主 `connection`，`--trusted-host` 对 split 路由同样生效、detach 时撤销其授权），`packages/files/routes.js` 的 7 处错误体已脱敏；设备名/默认目录/私钥路径/线路名/项目名在写库前拒绝控制字符；Windows 终端 `cd` 拒绝换行与控制字符；设备保存/删除成功后清该设备的 `hostHome` 缓存；安全门禁按 `lib/routes.js` 注册表自动覆盖全部 14 个路由模块。**升级注意**：用自定义域名/反向代理访问 DSH 面板的部署，升级后读写都会 403，需用 `DSH_SSH_TRUSTED_HOSTS` 或 `dsh web --trusted-host` 显式声明受信任域名（Wave 5B 口径：插件选项 `trustedHosts` 不是用户配置来源）；`127.0.0.1`/`localhost` 与桌面 App 无影响。
- **测试补强**：新增 `test/0.6.0-remote-create.test.mjs`（32 例：远端创建/回滚/端口/串行化/创建路由）与 `test/0.6.0-plugins-hostlookup.test.mjs`（8 例：真 store + 路由的 host 查找等价）；Wave 4 又补 xterm 分块与双产物门禁（`test/0.6.0-xterm-chunk.test.mjs`、`test/gate-client-chunk.test.mjs`）、门禁下限与 tarball pin（`test/gate-test-floors.test.mjs`、`test/gate-tarball-budget.test.mjs`）、Host 围栏（`test/0.6.0-w4-origin-fence.test.mjs`）、journal 竞态/剪枝 timer/批量移动对抗/快速连接签名/拆分包安全等回归；`e2e:fake` 当前 **15/15 场景 + 3 条文档化跳过**，曾暴露的 `transfer-cancel-and-retry` 确定性回归（O_APPEND 续传与流水线写的交互）已修复。最终门禁快照：**Wave 4 收口时** **2,743 tests / 2,742 pass / 1 skip / 0 fail（约 55 s）**，`check` 139 个文件、`test/` 共 205 个测试文件（历史时点；Wave 5 后为 2,798 tests / 209 个测试文件，见上）。
- **状态与凭据**：`state.json` 启动不再同步水合系统凭据（入口默认 `secretsMode:'lazy'`，连接前按设备读一次）；状态读取 realpath 加进程内 30s 缓存；一次 batch/一次防抖窗口只写一份文件，原子写 fsync + rename 重试 + 临时文件清理；迁移先备份 `.bak-vN`、更高版本只读；`/overview` 的 workspace→host 查找改 Map。
- **安全加固**：`npmRegistry` 输入按 URL 形状校验；本机命令改为逐参数转义、去掉 `shell:true`；systemd unit/启停脚本在生成边界单行化；SSH 用户名/主机在输入边界拒绝控制字符；known-hosts 的 `hostKey` 限长/单行、错误体与日志截断；插件同步 diff 只返回 `localDirName`，不再返回本机绝对目录；脱敏计划/RegExp 按内容缓存（warm 调用约 731 µs → 64–98 µs），失败体与日志脱敏范围扩大。
- **协议向后兼容增量**：`/remote/list` 每项新增 `relPath`（旧客户端/旧 Host 回退 `path`）；`ERROR_CATALOG` 新增 `file-missing`/`file-is-directory`/`edit-not-found`，英文兜底 `FAILURE_EN` 补齐到与目录全量一致（55 条）；i18n 基础字典删除 172 对死 key、去掉重复定义并修正 7 条英文值，新增 `test/i18n-client-keys.test.mjs` 门禁（冻结文件改动为一次 root 显式授权）。
- **拆分包**：生成式 `vendor/` 从 35 个文件增至 **36** 个（host-core 30 / terminal 3 / files 3；host-core 新增 `sftp-io.js`，files 适配器复用而不再维护第三份 SFTP 实现），正文合计 **615,286 B**（含 banner 约 618.7 KB；Wave 4 收口时点，Wave 5 后为 617,947 / 621,363 B）；Wave 4 改过 `lib/errors.js`/`lib/store.js` 后 vendor 已由 root 统一重建；`packages/files/client.js` 改为构建期按类名证据**规则级**裁剪复制来的聚合样式（Wave 4B 起不再按行，源分片仍逐字一致），**229,699 → 190,592 B**（cap 196,608 B，余量仅 6,016 B / 3.06%，后续增长需预算评审）；Wave 4 收口时三个拆分包产物为 files 190,592 / terminal 357,458 / `packages/client` 1,168,073 B（Wave 5 后 `packages/client` 为 1,170,307 B），各有“临时目录重建逐字节新鲜度 + 硬体积上限”门禁（files 196,608 B、terminal 376,832 B、client 1,258,291 B）。
- **文档**：`docs/0.5.0-spec.md` 新增 §0.7 记录上述向后兼容增量并更新 §B/§E/§G/§H/§J/§L/§M/§P/§V 与附录 B；`AGENTS.md`、`README.md`、`README.en.md`、`docs/plugin-architecture.md`、`docs/core-service-contract.md`、`docs/release.md` 同步现状。Wave 3 收尾与 Wave 4A 复审后又补齐：`docs/terminology.md` 的「本机/本地」词条、E.2 无 code 404 与目录新增码的例外说明、i18n 冻结文件的一次性授权记录（`12-i18n-lang.js`）、README 术语与常见错误码表、`docs/0.6.0-acceptance.md`/`0.6.0-plan.md` 历史快照的当前门禁口径标注、`packages/*/README.md` 的产物尺寸/上限。**Wave 4 收口文档同步（w4-docs3）**：全部当前数字刷新为两产物（843,375 + 292,054 B）、根/分块新 cap、拆分包尺寸、2,743 tests / 139 check 文件 / 102 files tarball；新增 xterm 分块加载契约（§0.7、AGENTS §2/§11、plugin-architecture §4.1、README）、Host 归属围栏与 trustedHosts 升级注意（README 中英、release、spec）、门禁防假绿下限与 tarball 字面值 pin 口径、BACKLOG Wave 4 遗留项。**Wave 5 收口文档同步（w5b-docs）**：全仓当前数字刷新为 843,773 + 292,328 B、2,798 tests / 209 个测试文件 / 139 check 文件、tarball 102 files / 1,153,583 B packed / 3,170,379 B unpacked、`packages/client` 1,170,307 B、vendor 正文 617,947 B（含 banner 621,363 B）；Host 归属围栏用户来源口径改正为「`DSH_SSH_TRUSTED_HOSTS` + `dsh web --trusted-host`」并补 split Web 模式 `connection` 注入说明；`docs/0.6.0-plan.md` 新增 §二十一（Wave 5 收口记录）、`docs/0.6.0-acceptance.md` 顶部新增 Wave 5 快照并把 Wave 4 标为历史时点、`docs/0.5.0-spec.md` §0.7/附录 B 补 Wave 5 增量、`docs/plugin-architecture.md` §4.1 补分块可重入与构建原子性、`docs/BACKLOG.md` 新增 Wave 5 遗留项 B-58…B-66。**Wave 6 收口文档同步（w6-docs）**：全仓当前数字刷新为两产物 845,582 + 292,328 B、2,807 tests / 209 个测试文件 / 139 check 文件、tarball 102 files / 1,157,100 B packed / 3,180,146 B unpacked、`packages/client` 1,176,257 B；`docs/0.6.0-plan.md` 新增 §二十二（Wave 6 收口记录）、`docs/0.6.0-acceptance.md` 顶部新增 Wave 6 快照并把 Wave 5 标为历史时点、`docs/0.5.0-spec.md` §0.7/附录 B 补 Wave 6 增量、`docs/plugin-architecture.md` §4.1 补 20 s 有界等待与失败 tab 页级自愈、`docs/BACKLOG.md` 把 B-58 标为 Wave 6 已收口、B-59 更新为残余。**Wave 7 / 7d 收口文档同步（w7d-docs）**：全仓当前数字刷新为两产物 860,960 + 292,328 B、3,027 tests / 235 个测试文件 / 139 check 文件、静态 corpus 235 文件 / 15,481 断言、`REQUIRED_TEST_FILES` 42、拆分包 191,438 / 358,597 / 1,197,341 B、vendor 38 文件正文 675,875 B（含 banner 679,469 B）；`docs/0.6.0-plan.md` 新增 §二十三（Wave 7）与 §二十四（Wave 7d 当前快照）、`docs/0.6.0-acceptance.md` 顶部新增 Wave 7d 快照与 Wave 7 证据清单并把 Wave 6 标为历史时点、`docs/0.5.0-spec.md` §0.7/附录 B 补 Wave 7 增量、`docs/release.md` 更新发布前门禁口径与当前基准、`docs/plugin-architecture.md` / `docs/core-service-contract.md` / `packages/*/README.md` 同步拆分包尺寸与 files 失败体契约、`docs/BACKLOG.md` 关闭 B-65、新增 B-67…B-72 并刷新 B-18/B-53/B-47/B-60。
- **限制**：以上改动没有连接真实主机、没有在真实 split profile 激活（B-45），`npm run reload` 在打包 Desktop 上仍受 `browserAccess=false` 的 403 限制（B-46），`e2e:fake` 的 SFTP APPEND 行为不能替代真实 sshd 验收（B-39）；xterm 分块的旧壳 `<script>` 降级路径与真机 Network 200 尚未验收（见 BACKLOG）；Wave 3 的 CSS 注释压缩只作用于根 bundle（聚合包 `packages/client` 仍保留完整样式注释，体积差约 14 KB，属已记录的可选项）；以上门禁数字是 2026-12-08 最终工作树快照，发布前以 `npm run verify` 输出为准。Wave 5 登记的限制里，引擎加载超时与失败 tab 自动恢复已由 Wave 6 修复；其余（HMR 首屏失败、docs 数字无自动测试、E10、skip 上限、拆分 profile 验收、宿主私有字段依赖等）仍登记在 `docs/BACKLOG.md` B-58…B-66。Wave 7/7d 的新增限制：真实浏览器证据只来自本机隔离实例（独立 home + 127.0.0.1:50931）+ headless Chrome，不是用户桌面实例/真机 GUI；拆分包仍无真实 profile 独立安装/激活验收（B-45/B-49/B-63）；旧壳降级与真机 Network 200（B-52）、DNS 重绑定浏览器 PoC（B-56）仍未验收；文件编辑器 `edit-status.message` 未脱敏（B-68）、重叠 batch「先返回不保证落盘」（B-67）、W7C-12 loading 闪烁（B-69）、拆分包客户端不跟随宿主语言（B-70）、冻结 `10/11` 的 5 对死 key（B-71）、UI 术语/错误码 chip 等 P3 观感项（B-72）仍未修；真机/GUI 验收仍未做；发布已于 2026-12-12 完成（见下方发布记录）。
- **发布记录（2026-12-12，已公开发布）**：`0.6.0` 已公开发布到 npm `latest`。推 tag `v0.6.0`（提交 `a4e1823`）触发 GitHub Actions `publish.yml` 的直连 OIDC 自动发布，run [`48929514573`](https://github.com/longguanhong0755/dsh-ssh/actions/runs/48929514573) 的 job `publish v0.6.0` 全部步骤 success（含第 9 步 `dist-tag follows the version` 与第 10 步 `npm publish --access public --tag "$DIST_TAG"`），一次通过，不需要人工审批。npm 日志：`Publishing to https://registry.npmjs.org/ with tag latest and public access`、`Signed provenance statement with source and build information from GitHub Actions`、`+ @looooong/dsh-ssh@0.6.0`、`total files: 102`。发布后 `dist-tags` 为 `latest: 0.6.0` / `next: 0.6.0-next.6`（`latest` 由 `0.4.1` 前移）；`0.6.0` 版本记录 `gitHead = a4e18231149bf2595a97ab40cb77d88f78a0bf56`（即 `a4e1823`）、`_npmUser = GitHub Actions`、`time['0.6.0'] = 2026-12-12T04:18:40.299Z`。门禁 `npm run verify` 10 道全过，**3,043 tests / 3,042 pass / 1 skip / 0 fail**；`npm run pack:check` **102 文件**。**真机断网恢复与 8 小时 soak 未执行**，拆分包仍无真实 profile 激活验收（B-45/B-49/B-63）；这些是已知未验证项，不因本次发布改变。
- **发布前 CI 修正（2026-12-12）**：GitHub Actions 的 Ubuntu / Node 24 腿在 `transfer/list` 的脱敏用例上实测失败——快照失败消息把本机 `/tmp/...` 原样写进响应体，因为脱敏只认 store root、工作区路径、本机用户目录和 Windows 盘符，POSIX 临时目录既不在 home 下也不是盘符。修复把 `os.tmpdir()` 并入本机布局（独立 `tmp:false` 退出开关，`home:false` 语义不变），计划缓存签名加 `tmp` 一项，三个拆分包 `vendor/util.js` 由 `node scripts/vendor-packages.mjs` 重新生成，新增 `test/0.6.0-tmpdir-redaction.test.mjs`（7 条）覆盖。测试数由 **3,036 增至 3,043**。第一次 run `48928148721` 的 tag 指向提交 `9bd6e6c`，verify 因此红、没有执行发布；修复提交 `91e9755` 后重打 tag，第二次 run `48929514573` 一次通过。教训：tag 必须打在 verify 全绿的提交上。

## 0.6.0-next.6（预发布，已公开发布至 next）

- **发布状态与诊断更正（2026-12-04）**：远端 `main` 已快进到发布提交 `9f207f7`，与 `v0.6.0-next.6` 同源；`publish.yml` 的 run `47287972769` attempt 1 在 `npm publish` 失败。撤回此前「npm Trusted Publishing 只接受默认分支 tag」及将默认分支位置认定为根因的断言；同源后仍失败，不能将合并写成发布修复。
- **同一发布运行的明确错误**：用户在 npm Trusted Publisher 的 Allowed actions 中允许 `publish` 和 `stage` 后，root 通过 GitHub API 重跑 run `47287972769` attempt 2。发布前门禁全部 success，但官方日志明确记录 `npm error code E403`、`npm error 403 Forbidden - PUT https://registry.npmjs.org/@looooong%2fdsh-ssh - OIDC permission denied for this action`。已明确定位到 OIDC 直接发布（direct action）请求的认证/权限拒绝；具体 npm 配置为何未生效仍未确定；该次 direct 发布未成功，后续公开状态见下。
- 沿用 next.5 对 `publish.yml` 的调整：不设置 `actions/setup-node` 的 `registry-url`，减少它生成的 `.npmrc` 认证配置干扰。`registry-url`、占位 `_authToken` 与 `npm warn Unknown user config "always-auth"` 只能作为配置排查线索；警告本身不能证明 OIDC 交换被跳过、请求没有身份，更不能证明它是发布失败的唯一原因。移除该配置后 next.5、next.6 的直接发布仍失败；next.6 后续暂存结果见下。
- 移除临时的 `.github/workflows/oidc-doctor.yml`。它与 `publish.yml` 是不同工作流，身份与 publisher 匹配条件不能直接互代；其认证失败不能证明 `publish.yml` 的 OIDC 交换失败。本机或诊断运行中的 `npm whoami` 失败也不能作为可信发布交换失败的证据。多个工作流可以分别配置匹配的 trusted publisher，不是只能存在一个工作流。
- **暂存成功（历史记录）**：root 从 `main` 的 `publish.yml` 手动选择 stage 模式，检出不可变 tag `v0.6.0-next.6`。[run `47299577624`](https://github.com/longguanhong0755/dsh-ssh/actions/runs/47299577624) 的 job `144927461671` 全部步骤 success；npm 日志为 `+ @looooong/dsh-ssh@0.6.0-next.6 (staged with id 4f8d3280-218c-4f61-9e07-acc596457834)`，并确认暂存 tag 为 `next`。**已暂存不等于公开发布**：root 暂存后的首次公开 registry 查询当时仍只有 `0.0.0-stage`、`0.4.0`、`0.4.1`，dist-tags 仅 `latest: 0.4.1`，尚无公开 `next`；这是当时的快照，不是当前状态。
- **已公开发布至 `next`（2026-12-04 root 最新核对）**：公开 versions 为 `0.0.0-stage`、`0.4.0`、`0.4.1`、`0.6.0-next.6`，dist-tags 为 `latest: 0.4.1`、`next: 0.6.0-next.6`。公开包 `gitHead=9f207f7f7877d6777d67dd5608718a3f599fbfeb` 对应原 tag；npm 发布时间为 `2026-12-04T09:14:32.218Z`（UTC）。可用 `npm i -g @looooong/dsh-ssh@next` 安装，默认 `latest` 方式不变。实际公开发布来源仍待核对，不推断用户已完成审批；原 direct run 仍为 attempt 2 `completed/failure`，没有成功重跑证据，公开发布不能证明 direct OIDC 已修复或未来可用。仍是预发布、不是 GA，SSH 真机断网恢复与长跑验收仍未完成。
- 门禁分清快照：上述 stage 检出原 tag，verify 为 **1742 项 / 1741 通过 / 0 失败 / 1 跳过**；root 最终集成树 verify 全绿，为 **1859 项 / 1858 通过 / 0 失败 / 1 跳过**，不代表这些后续改动进入已暂存的原 tag 包。不升版本、不改 tag。stage 仍需要有效认证，不能无认证替代 OIDC；网页登录和审批由用户自己完成，不索取或记录一次性验证码。预发布目标已锁为 `next`，不改 `latest`；已推 tag 不改写、不删除重推。
- 安全辅助探针首次遇到未知端点，被端点守卫拒绝并安全停止（fail-closed）。该探针仅用于手动诊断，不用于判定 trusted publisher 是否有效；不替代上面的官方 direct 发布与 stage 日志证据。
- 版本号只改 `package.json`（仓库约定）；`package-lock.json` 的根版本保持 `0.6.0-dev.0` 不变，`npm ci` 不校验该字段。
- 本版源码与 next.5 相同，差异只有版本号、`publish.yml`、CHANGELOG 与文档。

## 0.6.0-next.5（候选版本，未发布）

- 为排查 npm 发布失败（`E404 Not Found - PUT https://registry.npmjs.org/@looooong%2fdsh-ssh`），`publish.yml` 里的 `actions/setup-node` 去掉了 `registry-url`，减少生成的 `.npmrc` 认证配置干扰。**事后更正**：这是一项排查调整，不是已证实的修复，也不能称为必要条件；`always-auth` 警告不能证明发布时的 OIDC 交换或请求身份。next.5 仍在发布步骤失败；next.6 在远端 `main` 同源后也失败，其 attempt 2 已明确报告 OIDC direct action 权限拒绝，具体配置原因仍未确定（见顶部）。
- 新增 `.github/workflows/oidc-doctor.yml`（仅 `workflow_dispatch`，只读、不发布）用于定位问题。**（该工作流在 next.6 已移除。）**
- 版本号只改 `package.json`（仓库约定）；`package-lock.json` 的根版本保持 `0.6.0-dev.0` 不变，`npm ci` 不校验该字段。
- 本版源码与 next.4 相同，差异只有发布工作流、新增的诊断工作流与版本号。next.4 与 next.5 均在 npm 发布步骤失败，具体原因未确认；当时 registry 仍只有 `0.0.0-stage`、`0.4.0`、`0.4.1`，`latest` 保持 `0.4.1`。

## 0.6.0-next.4（候选版本）

- 侧栏远程工作区现在按设备类型显示图标：SSH 为云朵、WSL 为显示器、Docker 为盒子；本地工作区仍显示原文件夹图标。图标叠加在原生图标槽内，不改变行布局或交互；插件卸载、远程行移除或转成本地行时会清理装饰。若槽内不是且仅不是一个原生 SVG，则跳过替换，避免遮挡未知图标。
- 侧栏远程工作区行尾的终端、文件、新建三个按钮改用 DSH 原生字形（`<svg data-icon><use href="#…">` 精灵引用），度量对齐原生 `.iconButton`：24px 方框、-4px 外拉、xs 圆角、13px 间距、20px 操作区，hover 只变色不加底色。
- 宿主没有终端字形，行内改用它的 code 字形。该映射只服务侧栏行：`terminal` 仍是 A.5 的手绘缺口，面板与设备详情里的终端图标保持手绘不变。
- 修复：桥接器在远程 runtime 重启、tail 重放时把本地 step 编号写回绕（或跳号），导致 anchor 会话日志被判 corrupt、历史打不开。同一 turn 内的 step 现在恒为「水位+1」，既不回退也不留空档。真实损坏样本里 turn 18 写入了 **2098** 个 `step/start`，而实际只有 **135** 个 step。
- 新增 `test/0.6.0-remote-row-icon.test.mjs`（本地行隔离、图标类型、假 DOM 生命周期清理、字形单源与降级、原生度量）与 `test/bridge-step-monotonic.test.mjs`（回绕与跳号两种场景）。
- 界面统一：字段标签原来有三种写法（`.rem-label` 12px 无字重、`.rem-create-label` 12px/500、Field primitive 13px/500），收敛到 `.sshR-fieldLabel`（13px、6px 间距、次要色），12 处调用点随之迁移；三种关闭按钮字形（12/14/16px）收敛到 `IconBtn`（14px 字形、28×28 盒）。`70-dialog-shell.js` 通过改基础规则修好，未编辑该文件。
- 补齐控件缺失状态：`.rem-folder-add:disabled`、文件夹列表 `:focus-visible`、`.rem-select-item` 的 hover 与选中分离、`chevronUp` 字形降级。`.rem-select-trigger` 由 36px / `radius-sm` / 1px 收敛到 `.rem-input` 的 32px / `radius-md` / 0.5px。
- `SegmentedControl` 新增 opt-in 的 `group` 模式（`role=group` + 每键 `aria-pressed`，对齐原生 `UP` 语义），三个手写 `.rem-seg` 站点迁移；该模式刻意不委托 DshUI，否则生产环境会拿到描边样式、等于偷偷换视觉语言。`Btn`/`IconBtn` 现在两条渲染通道都透传 `data-testid` 与 aria 词汇（此前 shell 通道会静默吞掉）。认证方式那一行因测试锁定源码形状而保持内联。
- 移除设计系统外的裸色 `--dsw-static-violet-400`，Docker 类型族改用 `--dsw-alias-state-done-primary`。删除已证明为死的样式规则；`.rem-device-menu` 经核实仍被 `51-panel-list.js` 渲染，保留。
- 文件面板从「树与传输队列共用一个滚动区」拆成上下两段：树自己滚动，队列钉在下方（45% 上限），传输进行中不会再被滚走。文件行采用原生 `e7` 度量（30px 行高、`radius-md`、16px 字形、每级 18px 缩进），当前预览的文件带 `aria-current`。此前队列的 `@container` 规则从未命中，因为文件页渲染在 `.sshR-panel-page` 之外、没有容器上下文。
- 设备详情头按原生 `Jot` 重排：裸 16px 状态色图标、可换行且不截断的名称、状态胶囊同处一行，去掉图标底块（底块让页面标题读起来像卡片）。传输进度条统一到设计系统的 4px 胶囊。
- 终端字体栈改为像原生终端那样追加应用栈（空值仍走默认栈），并按缺口去重；背景/前景改读 `--dsw-alias-bg-base` / `--dsw-alias-label-primary`，不再自带私有深色调色板。`TERMINAL_ANSI_PALETTE` 保留，并注明它是 xterm 的 16 色数据而非主题——外壳不发布 ANSI 颜色 token，删表会让所有彩色提示符被重绘。
- 英文界面的错误提示不再中英混杂（英文 hint 上方顶着一句中文）：23 个真正带中文产出的错误码映射到英文，其余回退一句通用英文。wire、规格与中文路径零改动，原文案保留在 `rawMessage`，仅在发生改写时设置；`docs/errors.md` 无 diff。
- README（中英）修正两处与实现不符的说法：快速连接没有默认快捷键（原写作 `Ctrl/Cmd+Shift+P`）；ssh-agent 已随包提供（原写作只有密码与密钥）。`docs/BACKLOG.md` 的 B-33 改为「已完成·条目不成立」，保留原文。
- 修复两处自文件创建起就存在的编码损坏：`lib/routes/support.js` 的看门狗注释与 `test/0.5.0-release-isolation.test.mjs` 的一条 unicode 载荷。真实字节是 `e2 80 3f`（em dash 的 UTF-8 前缀被截断成 `?`），文件在字节层面非法，且每个损坏序列还吞掉了后随空格；因 git 历史里不存在干净版本，按语义重建。全仓 307 个产品文本文件现均为合法 UTF-8，无 BOM / U+FFFD / PUA。
- 沙箱门禁不再误红：活 DSH 每约 5 秒重写 `state.json`、每约 10 秒重写 `bridge.json`，此前只放行前者，导致 teardown 稳定报「真环境被改动」并拖红 5–6 条用例。两个文件按名放行，忽略清单与匹配正则现在同源，不会再次漂移；规则对其它文件、以及新增/删除仍失败。
- npm 包收窄 `scripts/`：从 26 个文件 / 513 KB 收窄为三个用户可见恢复工具实际需要的 5 个，包内容 97 个文件；新增断言保证随包脚本的相对 import 闭包完整，并禁止空白名单式 `scripts` 条目。
- 新增 `test/0.6.0-ui-unification.test.mjs`、`test/0.6.0-files-terminal.test.mjs`、`test/0.6.0-client-error-locale.test.mjs`。
- 门禁快照：`npm run verify` 全绿（**1742 项 / 1741 通过 / 0 失败 / 1 跳过**）；`npm run build:client`、`node --check lib/client.js`、`npm run styles`（609 used / 654 styled / 0 without a rule）、`npm run docs:errors`（无 diff）、`npm run pack:check`（97 files）均通过；客户端 bundle **1,131,016 B**（上限 **1,258,291 B**）。
- npm `latest` 仍为 **0.4.1**；**0.6.0-next.3 从未发布**。SSH 真机验收（断网恢复与长跑）仍待完成。
- **发布状态（2026-12-04；next.4 历史记录）**：`v0.6.0-next.4` tag 已推送，`publish.yml` 的前 9 步（`npm ci`、`npm run verify`、tag 与 `package.json` 校验、`npm run pack:check`、dist-tag 推导）全部通过，仅在最后的 `npm publish` 步骤失败，与 next.3 是同一失败点。registry 当时仍只列出 `0.0.0-stage`、`0.4.0`、`0.4.1`，`latest` 保持 `0.4.1`，next.4 未发布。本机 `npm whoami` 返回 401，只说明本机未认证，不证明 `publish.yml` 的 OIDC 交换失败。需核对发布工作流实际身份、npm 上匹配的 trusted publisher 与账号或权限状态。**事后更正**：若修复只涉及 npm 侧配置或瞬时服务故障，且确认该版本未发布，可以重跑同一 tag；若要改 tag 快照内的工作流、代码或锁文件，则必须使用新版本与新 tag，不改写、不删除重推已推 tag。不能把 `registry-url` 或默认分支位置写成已证实根因，详见 next.6。

## 0.6.0-next.3（候选版本，npm 发布失败）

**next.3 tag 已推送，但未发布到 npm。** GitHub `publish.yml` 的 `npm ci`、`npm run verify`、tag 与 `package.json` 校验、`pack:check` 及 dist-tag 推导均通过；最后的 `npm publish` 收到 registry 错误 `E404: Not found or you do not have permission to access it`。该错误只能确认 registry 拒绝了发布，尚不能据此断定具体配置原因。`npm view` 仍只列出 `0.0.0-stage`、`0.4.0`、`0.4.1`，dist-tags 仅有 `latest: 0.4.1`；next.3 未发布，`latest` 未变。`npm owner ls @looooong/dsh-ssh` 显示维护者为 `looooong`，本环境 `npm whoami` 返回 E401，没有已认证的 npm 账号。需进一步核实 Trusted Publishing、账号或权限配置；也可按发布流程改走 staged publishing 并由用户在浏览器审批。next.3 的代码与测试修复已完成；使用 `npm@latest` 的 Ubuntu / Node 24 诊断工作流已通过 verify。以上保留 next.3 发布失败时的历史状态；当前 next.6 已公开发布至 `next`，见顶部最新核对。正式版仍需真机断网与长跑验收。

## 0.6.0-next.2（未发布，CI 失败）

**本版没有发布到 npm**：`v0.6.0-next.2` tag 已推送，GitHub Actions 的 `publish.yml` 两次均在 `npm run verify` 阶段失败，发布步骤没有执行。失败与 next.1 的 `-R` 转发故障无关；失败点是 verify 的打包输出解析：工作流安装 npm@latest（当时为 npm 12），`npm pack --dry-run --json` 返回包名键控对象，而 `scripts/verify.mjs` 只读取 npm ≤11 的数组形状，随后访问 `undefined.files` 并抛出 `TypeError`。兼容修复正在单独实施，尚不能视为完成。npm `latest` 保持 0.4.1。

### 修复：Linux 上 `-R` 转发可能丢失早到数据

- 修复反向端口转发竞态：本机服务连接完成前，提前安装的 `data` 监听器可能让 SSH 通道进入 flowing 模式，吞掉尚未接入管道的数据。先安装双向管道，再注册空闲活动监听；`-L` 同样调整监听顺序。
- 定向的三个转发测试文件 **41/41 通过**；修复提交 `3b0ee7c` 的本机 `npm run verify` **1676 项 / 1675 通过 / 0 失败 / 1 跳过**；含同一修复的 Linux 诊断提交 `3959a90` 在 Ubuntu / Node 24 上 verify 成功。
- 以上验证不等于 next.2 发布工作流成功：该工作流仍因 npm 12 的 pack JSON 形状兼容问题失败。正式版仍需真机断网与长跑验收。

## 0.6.0-next.1（未发布，2026-11-30）

**本版没有发布到 npm**：tag `v0.6.0-next.1` 已推送，但 GitHub Actions 的 Ubuntu / Node 24 `npm run verify` 在四个 `-R` 反向转发测试超时处失败。根因是本机服务连接完成前的 `data` 监听器会让 SSH 通道提前进入 flowing 模式，可能丢弃早到数据；修复与 Linux 验证记录见上方 0.6.0-next.2。保留本段作为失败发布尝试的记录。

### 修复：锁文件里的 npm 镜像地址被 CI 拒绝

- `v0.6.0-next.0` 的 tag 已经推送，但 `publish.yml` 在 `npm ci` 这一步失败：`package-lock.json` 有 8 条 `resolved` 指向 `registry.npmmirror.com`，托管运行器以 EALLOWREMOTE 拒绝了不在白名单里的 registry 主机。已推的 tag 不改写、不删除重推；next.0 从未出现在 npm 上。
- next.1 修复只替换这 8 条的 hostname（asn1、bcrypt-pbkdf、buildcheck、cpu-features、nan、safer-buffer、ssh2、tweetnacl）：`registry.npmmirror.com` → `registry.npmjs.org`。依赖版本、`integrity`、`license`、`engines`、`hasInstallScript` 与依赖树都没有改动；`npmmirror.com` 在锁文件中为 **0** 次。

### 新建对话的目录选择交回原生流程

- 修复：新建对话时 dsh-ssh 曾以 `priority: -100` 抢占 `conversation.hero.workspace.directoryFlow`。它那套目录流程要等用户再点「创建项目」并确认信任之后才把目录交给 DSH，所以选完文件夹界面仍提示没有选择，消息发不出去。现在这个槽不再注册，新对话的目录选择完全走 DSH 原生 picker；SSH 远程侧栏（`sidebar.workspaces.directoryFlow`）保留自带流程，远程目录浏览不受影响。
- 先红后绿：新增 `test/0.6.0-directory-flow-isolation.test.mjs`；修复前 **1 通过 / 1 失败**（新对话槽仍被注册），修复后 **2/2 通过**。
- 本机门禁快照：`npm run verify` **1676 项 / 1675 通过 / 0 失败 / 1 跳过**；`node --check lib/client.js`、`npm run styles`（610 used / 655 styled / 0 without a rule）、`npm run pack:check`（117 files）均通过；client bundle **1,116,743 B**（cap 1,258,291 B）。该快照不改变上文所述 Ubuntu / Node 24 CI 失败事实。
- 未覆盖：没有在运行中的 DSH 里点验新建对话的选目录与发送；本版未发布。

## 0.6.0-next.0（未发布，2026-11-30）

**本版没有发布到 npm**：tag `v0.6.0-next.0` 已推送，`publish.yml` 的 `npm ci` 因锁文件指向 `registry.npmmirror.com` 被 EALLOWREMOTE 拒绝而失败。保留本段作为该次失败发布尝试的记录。

## 0.6.0（未发布）

### W13d 远端 runtime 版本安全校验（2026-11-29；当前快照）

- 实现与安全复核：非法版本在 SSH/path 操作前拒绝；reinstall 在停止服务、创建 job 或读取日志前校验版本；安装复用必须读取并解析完整安装包 `package.json`、精确匹配根 `version`；grep 行只作线索，不作根版本证据。红阶段内联 `metadata` 数组首行反例对确认数组对象不能冒充 root version，后续实际 root version 仍能识别。`runtimeCheck` 预览按目录候选降序最多检查 **8** 个；只接受完整 manifest 根 `name`=`@deepseek-ai/dsh` / `version`、非空 entrypoint 且由现存兼容 Node 在清空 `NODE_OPTIONS` 后通过 `--check` 的候选，最高候选无效时可回退到较低有效版本。请求 `installPath` 与 `present` 语义不变；不安装 Node，无可用兼容 Node 时 fail closed、不显示回退版本。读取包时 `pool.exec` rejection 原样传播；远端 `cat` 非零退出或坏 JSON 视为无版本证据；`detectInstalledRuntime` 列表 rejection 同样传播。最后修复前 red-first 有 **4 个失败用例**，修复后 reviewer 复核相关安全问题已解决。
- 定向回归（task-204/205 前历史聚焦套件快照；非当前 W13d 定向计数）：精确五文件 W13d runtime/version guard suite（`runtime-version-validation.test.mjs`、`runtime-version-method.test.mjs`、`hosts-reinstall-version-guard.test.mjs`、`runtime-version-match.test.mjs`、`runtime-check-version.test.mjs`）**95/95 pass / 0 fail / 0 skipped / 0 cancelled**（`duration_ms 651.9508`）；近邻七文件 suite（加 `runtime-install-cleanup.test.mjs` 与 `bridge-runtime.test.mjs`）**110/110 pass / 0 fail / 0 skipped / 0 cancelled**（`duration_ms 852.9525`）；task-187 两文件 **88/88**；sandbox harness **43/43**。task-147 修复后 G1/G3 write-phase 问题不再复现。
- 之后唯一失败的锁测试由 task-189 确认为旧 timer fixture race：改前试验 **22/40** 成功、**18/40** 出现 guard-path errors，释放点落在协议重试 sleep 期间。task-189 只改 `test/install-lock.test.mjs` fixture 同步并新增 contention 发生断言，保留真实 POSIX 协议路径；新 fixture 孤立 **10/10**、并发 **4/4**，该文件 **39 total / 38 pass / 1 TERM skip**，race + cleanup 两文件 **3/3**。最终 lock contention case 通过（**5,572.2258 ms**）。
- 前一轮 W13d root 门禁（task-201 后）：`npm run verify` **EXIT=0 / all gates passed**；**1652 total / 1651 pass / 0 fail / 1 skip / 0 cancelled**（**64,157.1298 ms**），仅作历史快照。
- root 最新代码树门禁（task-203–205 后，文档同步前）：`npm run verify` **EXIT=0 / all gates passed**；**1674 total / 1673 pass / 0 fail / 1 skip / 0 cancelled**（**67,521.3523 ms**）。client bundle **up to date: 1,116,788 B**（cap **1,258,291 B**，headroom **141,503 B**）；package audit **117 files**。root 将在文档编辑后重跑完整门禁并单独报告。
- 前一轮 W13d root verify（task-199 后）：**1650 total / 1649 pass / 0 fail / 1 skip / 0 cancelled**（**76,768.1033 ms**）；仅作此前快照，当前值见上。
- SSH pending-handshake 清理（W13d follow-up；task-198/199）：task-198 red-first **5/6 pass、1 fail**，失败是握手未完成时 destroy count **0**（预期 **1**）。task-199 保留 graceful `end()`，随后在 `fail()` 中恰好一次 force-destroy pending-handshake client 自有 transport，覆盖 timeout 与非 timeout 路径并移除 timeout 重复销毁；连接所有权、凭据、known-host、jump-channel 行为保持不变。聚焦测试 **13/13**；SSH 文件 sweep **49/49**；`node scripts/check.mjs` 解析 **101 files**。无 staging/rollback。
- 运行时版本错误分类（W13d follow-up；task-201）：非法版本此前误报 `runtime-install-failed`（npm-install hint 不适用），而 `/hosts/action` catch 丢弃 typed `code`。新增 `runtime-version-invalid`：双语输入格式 hint、`retryable: false`、无 `stage`/`action`（远端调用前校验）；加入窄范围 fallback `PATTERN` 与生成的 `docs/errors.md` 行，原 `runtime-install-failed` 的 npm-install 语义保持不变。route catch 透传 typed code，未带 code 的响应 body 形状保持不变。route red-first **1 fail / 3 pass**（`undefined` vs `runtime-version-invalid`）；五文件 focused suite **87/87**；`node scripts/check.mjs` 解析 **101 files**。
- 锁保护目录竞态修复（W13d follow-up；task-203）：某次全量门禁 **1652 total / 1650 pass / 1 fail / 1 skip**，失败发生于 stale-lock contention：实际 `source-server-lock-operation-failed`，预期 `source-server-update-in-progress`。确定性回归 `@@GUARD-PATH-ERROR@@` 复现旧 guard race；修复后对 guard 已消失且父目录可写的情况重试，`install-lock.test.mjs` **40 total / 39 pass / 0 fail / 1 skip**。该失败是后续快照，不属于 0.5.0 M0 基线。
- 安装包完整性（W13d follow-up；task-204）：复用及安装后置条件检验根 `name`=`@deepseek-ai/dsh`、精确版本、非空 entrypoint，并使用已有兼容 Node、清空 `NODE_OPTIONS` 后做 `--check` 语法验证；不执行入口。task-204 两个目标文件 **55/55**。语法检查不证明来源、import 解析或运行时行为。
- 预览候选回退（W13d follow-up；task-205）：降序最多检查 **8** 个安装候选，逐个核验 manifest 与非空、语法有效入口；最高目录无效时可回退到较低有效根版本，不依赖目录名，保持请求 `installPath` 与 `present`/错误契约；不安装 Node，无已有兼容 Node 时 fail closed，候选读取/检查 transport rejection 传播。`runtime-check-version.test.mjs` **28/28**；`node scripts/check.mjs` 解析 **101 files**。均为 fake-pool 验证。
- 探针网络边界：旧 write 探针的插件可见性轮询曾向本机 loopback `127.0.0.1:2222` 的测试外 Python listener 建立 TCP 连接（不是测试 fake SSH 或远端主机；仅 fixture `sandbox` 用户与空密码，未用用户凭据），故改前压力试验不属完全网络隔离。最终探针新增 `disconnectedAt` 并按 `lib/index.js` 过滤跳过；task-147 同时收口 close-wait 并新增 G9 回归覆盖。
- 验证限 fake pool / 本机假 host 与上述 loopback fixture，不是 OS 级沙箱、真实 SSH/远端主机或 GUI 验收。仍无 staging/rollback；force reinstall 可能先删除既有 runtime，后续安装失败会留下缺失或部分 runtime。未 push、publish、安装、访问外网、连接真实远端主机或触碰用户 profile/凭据；0.6.0 未发布。

### W13c 安装锁恢复语义与围栏清理（2026-11-29；历史快照）

- 状态：`iter/0.6.0` 的 W13c 历史本地分支快照（`lib/remote/runtime.js`、`lib/errors.js`、`docs/errors.md`、`test/install-lock.test.mjs`、`test/runtime-install-cleanup.test.mjs`、`test/errors.test.mjs`、`test/install-lock-race.test.mjs`）；未 push/publish/install，未连真实主机、未碰 DSH 用户 profile 与凭据、未联网。不引用提交 SHA：本地提交与条目更新可能不同步，安全边界看「未推送/未发布/未安装/未做真机与 profile 操作」。
- 安装锁重写（Stage A + Stage B）：每次尝试生成 `owner` token，`acquire`、`heartbeat`、`release`、过期接管与清理都先抢保护目录（`guard`）再动锁目录；释放与清理按 `holder` 里的 `owner` 做 owner-fenced，失败时不误删别人的锁。错误从笼统的 update-in-progress 拆成四个码：可信 live owner + 新鲜心跳 → `source-server-update-in-progress`；缺元数据 / 旧版无 owner / 保护目录持续繁忙 → `source-server-lock-recovery-required`；创建、删除、读取或协议无效 → `source-server-lock-operation-failed`；安装已成功但释放未确认 → `source-server-lock-release-failed`。三个新码进 `ERROR_CATALOG` + `PATTERNS` + `ERROR_STAGE_BY_CODE`（均为 `remote/deploy`、`retryable: false`），`docs/errors.md` 已重新生成。
- 释放失败不再被 `catch(() => {})` 吞掉：成功路径把 typed 释放错误抛给调用方；主错误路径保留主错误，并在其挂 `lockReleaseFailure` 与一条 warn。本次刚建锁但 `holder`/`heartbeat` 写失败时，只在 token 证明所有权时删自己的文件，否则只 `rmdir "$lock"`，绝不递归删无主或非空目录；EXIT trap 做同样的尽力清理。
- root 集成门禁：`npm run verify` **EXIT=0 / all gates passed**，内含全量 `npm test` **1553 tests / 1552 pass / 0 fail / 1 skip / 0 cancelled / 0 todo**（67,413 ms）；POSIX `sh` 用例在 Windows 上改由 Git for Windows 的 MSYS2 `sh.exe` + `cygpath.exe` 在临时目录真实执行（TERM trap 1 条仍跳过，它依赖 POSIX 信号，Windows 只有 TerminateProcess），这不是 Linux/dash/真实 sshd 上的验证，也不是「通过」；包审计 **117 files**；client bundle **1,116,788 B**（cap **1,258,291 B**，headroom **141,503 B**，本波未改客户端）。
- 错误归类 fallback：`PATTERNS` 两轮收窄只修「谁会落到哪个码」——task-177 把安装锁正则限定到 `安装锁`/`install lock` 语境并从 9 pass / 4 fail 收到 13/13；task-180 再修 `dpkg`/`rpm`/`apt` 裸 `lock directory` 误判与 runtime recovery 文案回退，红阶段 13 pass / 3 fail → 16/16。catalog 文案、`retryable`、stage 均未变，`docs/errors.md` 不变、无需重生成。
- 本次假宿主沙箱：soak **EXIT=0 / 10 phases 全通过 / 30 cycles / leaks=0 / release clean**，heap growth **5,898,460 B / ratio 0.2198168887**，teardown **sandboxState=true / sandboxRemoved=true / realState=ok / ignored=[]**；stress **EXIT=0 / 10 phases 全通过 / 200 cycles / leaks=0 / release clean**，load **315 requests / concurrency 32 / rounds 5**、`races=[] / closedHang=[] / fatal=0 / transportErrors=0`，heap growth **7,989,504 B / ratio 0.2604062041**，teardown **sandboxState=true / sandboxRemoved=true / realState=ok / ignored=[]**。`leaks=0` 仅限假宿主被测指标与阈值，不证明普遍零泄漏，也不证明慢漏不存在。
- 不证明 / 仍未消除：① 竞态证据来自假 pool 状态模型（`test/install-lock-race.test.mjs` 两例）与 fake SSH client/VM，不是真实 POSIX shell 的并发、调度与文件系统语义；② POSIX shell 协议用例在 Windows 上改用 Git for Windows 的 MSYS2 `sh.exe` + `cygpath.exe`，在临时目录里**真实执行**（约 6 条 shell 集成用例），TERM trap 的 1 条仍被跳过——它验的是 POSIX 信号，Windows 只有 TerminateProcess；因此本机有真实协议执行，但**不等于 Linux/dash/真实 sshd** 上的行为已验证，TERM trap 与信号清理仍未验；③ 真实远端文件系统语义未验：`mkdir` 的原子性与 NFS/容器叠加层上的排他性只是假设，`realpath`/软链问题照旧；④ 真实 SSH、远端 sshd 启动噪声与发行版差异未验；⑤ 进程被 `SIGKILL` 或通道丢失时 `EXIT trap` 不会执行，锁与保护目录**仍可能滞留**，后续只能靠 age 启发式 + 人工检查；⑥ `age` 只是启发式、不是事实，宿主时钟偏移会让它失真；⑦ **客户端睡眠/进程被挂起/断网超过 stale 阈值（30 min）**时，心跳（客户端每 60 s 发一次请求）停发，而远端上一轮 detached npm/install 可能仍在运行，新客户端按年龄判 stale 后接管 → **可能双装**；心跳本身除 owner mismatch 外，写入失败与 transport error 只 warn 并继续，所以「心跳坏了」不会被当作失败上报，只会让年龄悄悄变旧；⑧ **`MaxSessions=1` 或只允许单条 SSH 会话的主机**会把 heartbeat 与保护目录获取串行延迟（排队或直接失败），`age` 随之越变越旧 → 同样可能被误判 stale 后接管；⑨ 采集状态的解析器要求**最后一行是已知状态标记**，远端 shell 启动脚本的横幅噪声会被判成 `source-server-lock-operation-failed`（宁失败不误判，但提示语不是真起因）；⑩ **0.5.x 旧客户端混跑**的 owner-blind 递归删除竞态**仍在**；⑪ 删除 canonical `dshRoot` 后**仍无运行时 staging/rollback**，force 路径照旧先删再装，后续安装失败可留下缺失或部分 runtime；detached npm 也可能在前台超时后继续运行。⑫ 保护目录 `rmdir` 失败会被映射成 `source-server-lock-recovery-required`，即使同时观测到 live holder 也是如此——这是刻意 fail-closed（宁可让用户人工检查，也不盲重试），代价是提示语不一定指向真正原因；⑬ `release` 闭包在现有调用点只调用一次，但**本身不幂等**：重复调用会报 owner mismatch，不能把它当作可重入清理；⑭ 主错误对象被 freeze 时，附在其上的 `lockReleaseFailure` 可能写不进去，二次失败细节只剩 warn 日志。sandbox 是假宿主，不是 OS 级沙箱；不是真实远端安装、OS 隔离或 GUI 验收，也不证明不会报错。

### W13b 本地临时 bundle 清理与验证（2026-11-29；历史快照）

- 本地代码/测试提交 `ff77f7b`（`iter/0.6.0`，未 push/publish）。仅修本地临时 bundle 清理：fallback catch 将 `localBundle` 置空前先捕获 bundle 目录，在 `finally` 对成功与失败路径尽力移除；远端 npm fallback 保持原样。没有远端 staging/rollback 或 runtime lock 竞态修复。
- 定向先红后绿：`node --test test/runtime-install-cleanup.test.mjs` 修正前 **1 failure**（缺失 `ENOENT` 清理断言），修正后 **1/1 pass**；lock + cleanup 组合定向测试 **11/11 pass**。fake pool 只证明建模的控制流程，不是真实远端文件系统/主机验收。
- root 集成：`npm run verify` **exit 0 / 1513 pass / 0 fail / all gates passed**；client **1,116,788 B**（cap **1,258,291 B**，headroom **141,503 B**），包审计 **117 files**；构建 **53 parts / 21,320 lines / 1,091 KiB**，styles **610 used / 655 styled / 0 unruled**。
- 本次假宿主沙箱：soak **10 phases / 30 cycles / leaks=0 / release clean**，heap growth **7,555,748 B / ratio 0.2938362181006347**，teardown **realState ok ignored=[]**；stress **10 phases / 200 cycles / leaks=0 / release clean**，load **315 requests / concurrency 32 / rounds 5**、statuses **{200:65,400:50,404:65,405:135}**、`races=[] / closedHang=[] / fatal=0 / transportErrors=0`，heap growth **7,723,640 B / ratio 0.22985299912030407**，teardown **realState ok ignored=[]**。`leaks=0` 仅限假宿主被测指标与阈值，非全局零泄漏。
- W13a 未解决的远端风险照旧：删除 canonical `dshRoot` 后没有 staging/rollback；stale takeover 双客户端竞态、释放时 TOCTOU/owner-token、detached npm 前台超时后可能继续运行，stale age 仅为启发式。没有真实文件系统/主机、OS 级沙箱、SSH、GUI 或远端安装验收；未触碰真实主机、DSH 用户 profile、凭据或网络，未 push/publish。

### W13a 远端强制重装顺序与验证（2026-11-29；历史快照）

- 强制重装现在先取得既有 runtime lock，再做 Node / portable-Node preflight；只有 preflight 通过后才删除 `dshRoot`。fake-pool install-lock 定向测试 10/10；新增两例先在旧顺序上失败（既有 8 例通过、2 例在既有版本完整性断言失败），按新顺序修正后通过。fake-pool 结果不是 OS 隔离或真实远端主机证明。
- root 集成证据：本地代码/测试提交 `d0a4bda`（`iter/0.6.0`，未 push/publish）；`npm test` 1512 pass / 0 fail；最终 `npm run verify` 全部 gates passed，client 1,116,788 B（cap 1,258,291 B，headroom 141,503 B），包审计 117 files。构建 53 parts / 21,320 lines / 1,091 KiB；styles 610 used / 655 styled / 0 unruled。
- W13 假宿主沙箱 soak 30 cycles、leaks=0，heap growth 7,743,092 B / ratio 0.30108298375252185，teardown realState ok ignored=[]；stress 200 cycles、leaks=0，315 requests / concurrency 32 / rounds 5，statuses {200:65,400:50,404:65,405:135}，races=[] / closedHang=[] / fatal=0 / transportErrors=0，heap growth 3,348,288 B / ratio 0.10077414856178646，teardown realState ok ignored=[]。这些只代表本次沙箱的被测指标，不证明普遍零泄漏。
- 未测试真实远端 FS/主机，未接触主机、DSH profile、凭据或网络，未发布/推送。仍未解决 stale takeover 双客户端竞态、释放时 TOCTOU/owner-token、可能超时后继续的 detached npm（stale age 仅启发式）及删除后无 staging/rollback（后续安装失败可能留下缺失或部分 runtime）。不宣称 GUI、OS 隔离或真实安装验收。

### W12 稳定性修正与本轮验证（2026-11-29；历史快照）

- SSH 连接池按连接 generation/entry 所有权隔离异步回调；迟到的旧 error/close/fail 不会误删新连接、清除新连接 secret 或 pending host-key。主机密钥清理 follow-up 同时覆盖当前握手失败。验证使用 fake SSH client/VM，不是真实主机。
- 卸载时跟踪并清理由插件拥有的 timeout；Cordis async disposer 先标记 disposed、清除待触发的计时器并阻止新回调，再等待合并的本地 route-health persistence，最后关闭其它资源。已启动的 detached syncNative/syncPlugins 没有 Abort/drain，因此这不表示取消或等待所有在途任务；其它 void disposer 也未声称 drain。生命周期抽取 VM 测试 5/5。
- 错误列表同时保留 stage/action 与 hint；`retryable=false` 不提供重试建议/控件；无缓存时只显示一个 alert，有缓存时保留旧列表并显示 stale error。错误详情 VM 测试从 2/4 失败到 4/4 通过。
- root 集成快照：`npm test` 1510 pass / 0 fail（46875.4396 ms）；`npm run verify` 全部 gates passed，client 1,116,788 B（cap 1,258,291 B，headroom 141,503 B），pack audit 117 files、无 local state / analysis notes。构建 53 parts / 21,320 lines / 1,091 KiB，语法检查成功；styles 610 used / 655 styled / 0 without a rule。`e2e:fake` 15/15 通过，另有 live-turn、remote-install、credentials-sync 三条已说明 skip。soak/stress 数字与边界见 `docs/0.6.0-acceptance.md` 的 W12 快照。
- fake VM、sandbox、fake ssh2.Server/loopback 不构成 OS 级隔离、真 SSH、真 DSH GUI/生命周期或远端安装验收；本轮未连真实主机、未触碰 DSH 用户 profile、未改凭据，未发布、推送或安装。本轮门禁通过不保证不会报错，也不证明超强稳定性。

### 新增

- **历史数字注记（截至 W10/W11，2026-11-28；W12、W13a、W13b 也都是旧快照）**：下面两条 sandbox 快速/中等/压力档的耗时、内存与用例细节是旧时点记录，不是本轮实测；当前 W13c 全量门禁与 soak/stress 数字见上方 W13c 验证条目和 `docs/0.6.0-acceptance.md` 文首快照。
- 虚拟环境测试：`npm run sandbox` 用一条命令证明「插件能在完全虚拟的 dsh home 里，被假 DSH 宿主用真 `apply()` 启动、路由真的走 loopback 应答、并发下不炸、一次故障注入之后宿主不塌、写能落盘并还原、反复启停不泄漏、跑完开发机真 `~/.dsh` 一个字节没变」。**十个 phase** 依次是 `env` → `boot` → `sweep` → `parity` → `write` → `load` → `chaos` → `soak` → `dwell` → `teardown`。本机实测快速档 exit 0、墙钟 **8,405 ms**（报告 `durationMs 8,203`）：登记 **72** 条路由，其中 **63** 条可 GET 的走 `127.0.0.1` 真 `http` 应答且**无 5xx**（`200:13,400:10,404:13,405:27`，9 条 POST-only 跳过），同一批路由再用桌面载体 `connection.fetch` 打一遍状态码一致（`mismatched=0`）；`write` 把「写→回读→还原」当成不可拆的判定单元，4 条可逆写往返（设备 create→read→delete、设置 update→read→restore、转发 add→read→remove、线路 add→read→remove）加幂等 404 与缺字段 400 两条边界路径，9 条 POST-only 里 8 条因缺真实 PTY/SFTP/可回读投影显式跳过并逐条列因，结束三项残留断言（63 条 GET 状态分布、活动句柄、`%TEMP%` 沙箱根）→ `created=3 updated=1 deleted=3 roundTrips=ok residue=none checks=15`；并发 load 8 并发 × 3 轮共 **189** 次命中，状态码与 sweep 基线逐条一致（`races=[]`、无 fatal、无 transport 错误），最后一轮两个载体同时打压同一批路由也一致；`chaos` 用**固定种子** `0x5EED`（24301）确定性注入四类**进程内**故障（handler 抛错必 `500` + JSON `code`、socket 断连、半截响应 2 s 内必 settle、并发混合一半正常一半失败且零串味），默认 `rounds=12 injected={throw:6,abort:5,half:4}`，每类注入后同路径恢复 `sweep` 基线、`escapes=[] timeouts=[] processAlive=true`；`soak` 10 轮 Apply/Close 后活动句柄回到基线 ±1、`close()` 后路由镜像归零、effect 全部 disposed，并且从 W8-E 起每 N 轮采一次 `heapUsed`/RSS 做「前 1/4 vs 后 1/4 中位数」趋势判定（`soak.memory={base,tail,growthBytes,growthRatio,rssBase,rssTail,samples}`，本次 `base:37375072,tail:47877600,growthBytes:10502528,growthRatio:0.28100355231422697,samples:10`）。
- 测试档位固化成三档，按耗时与时机选：**快速** `npm run sandbox` 约 8 秒（改服务端 `lib/**` 或 `scripts/**` 后，实测墙钟 8,405 ms / `durationMs 8,203`）、**中等** `npm run sandbox:soak` 约 13.5 秒（`--soak=30`，提交前，实测 13,507 / 13,308 ms）、**压力** `npm run sandbox:stress` 约 57 秒（`--soak=200 --load-concurrency=32 --load-rounds=5`，合并前/发布前/怀疑泄漏或竞态时，实测 57,126 / 56,911 ms，其中 `soak` phase 自身 51,189 ms）。三档是**同一套十个 phase、同一套断言**，chaos 都用默认 `rounds=12 concurrency=6`，差别只有 soak 轮数与 load 压力。压力档实测 `soak cycles=200 leaks=0 release=clean`、`soak.memory={base:36825800,tail:37963048,growthBytes:1137248,growthRatio:0.03088182741447572,rssBase:133738496,rssTail:123822080,samples:20}`、`load requests=315 concurrency=32 rounds=5 statuses={200:65,400:50,404:65,405:135} races=[] closedHang=[] fatal=0 transportErrors=0`（315 = 63 × 5）、`chaos injected={throw:6,abort:5,half:4}`。内存判泄漏是**双阈值同时满足**（`growthBytes > 24 MiB` 且 `growthRatio > 0.5`）才红，阈值刻意放宽、**会漏报慢漏**（BACKLOG B-44，W10-3 压力档 +9.5 MiB / 0.342 判 pass、W10-4 这次 +1.1 MiB / 0.031 判 pass 都是例子）。三档都 fail-closed：环境证明不了就 exit 2，不会带着没验证的隔离继续跑。
- 隔离三判据：沙箱根必须在系统临时目录下、`DSH_HOME`/`HOME`/`USERPROFILE`/`os.homedir()` 必须都指向沙箱（字面值与 `realpath` 两种形态都比）、沙箱不得是真 `~/.dsh` 或其子目录/父目录。真 `~/.dsh` 零改动是硬判据：跑前只读快照路径集合与每个文件的 `size`/`mtime`，跑完逐项比对，`ok:true` 才算过。唯一例外是活的 DSH 实例每约 5 秒重写的 `state.json`——它被排除后要**重新严格比对**其余全部文件与路径集合，且报告里必须显式出现 `ignored`/`jitter`；名单外的任何变化、或同时改了别的文件，一律判失败。

### 工程

- 新门禁 `check-fire-and-forget`（`npm run check:fire`，并已接进 `npm run verify`）：扫宿主每个出货模块里 `void asyncCall()` 与游离 `.then(` 语句链，缺 `.catch`（或 `.then(ok, err)` 第二参）就失败。实测 `74 file(s) scanned, 41 void handled, 0 void unhandled, 4 then-chains handled, 0 then unhandled, 11 reasoned exemption(s), 0 unhandled`（exit 0）。值得单独立门禁：Node 15+ 把未处理 rejection 当致命错误，**一条**游离调用就能杀掉整个 DSH 进程，不是只坏一个功能。回归 `test/0.6.0-fire-and-forget.test.mjs` 23 例（实测 23/23），含两条真子进程对照——同样的游离调用有 `.catch` 退出 0、无 `.catch` 退出 1。
- 客户端全局未处理守卫：`apply()` 最早期挂 `unhandledrejection` 与 `window.error` 两个监听，reason 脱敏（盘符与绝对路径、`Bearer`、`token=`/`password=`、URL userinfo）并截到 200 字符，落一条 30 秒节流的通知；**从不 `preventDefault`**（只观不吞），计数挂 `window.__dshSshUnhandled` 供诊断，`ctx.effect` 释放时摘除两个监听。
- 后台轮询失败降级：五处后台轮询（设备健康、端口转发、传输、远程编辑状态、行装饰）的 tick 原先都是裸 `void asyncCall()`，一次瞬时失败会落到 W9-2 的全局守卫上、给用户弹通知。现在统一走 `pollFailure(error, label)`：只记一次脱敏 `console.warn`（同 label 30 秒节流）、只加一个 `window.__dshSshPollFailures` 计数，**不弹用户通知**，因为下一个 tick 通常自愈；这些计入独立计数器，不污染 `__dshSshUnhandled`「真出事了」的语义，用户主动触发的调用仍照常报错。回归 `test/0.6.0-client-poll-resilience.test.mjs` 12 例（实测 12/12，6 行为 + 6 静态）。
- `test/0.6.0-sandbox-harness.test.mjs` **42** 例（实测 42/42）锁住两个底座与三块判定：一次性沙箱、隔离断言与真环境快照比对，假宿主的 loopback 与进程内 connection 载体，W8-E 的 soak 内存双阈值/采样点公式/`--json` 形状 3 例，W8-F 的 chaos PRNG 确定性/真 driver 形状/注入非空跑 3 例，W8-G 的 write 往返判定/200-only 假绿拒绝/残留比较 3 例；W11-3 再加 5 例（G4–G8：`waitForBaseline` 第一次采样就干净 / 第 3 次采样才干净 / 一直不干净必 `clean:false`、`numericDelta` 的增减形状、静态禁止退回单次采样或缩窄有界窗口）后为 **42 例**。
- 沙箱 `write` phase 抗抖动（W11-3 `7f343e3`）：`write` 在 CPU 负载下偶发假红（`活动句柄未回基线 {"TCPSocketWrap":1,"Timeout":2}`，随后两次复跑又全绿）。根因是 phase 自己的请求器与判定时机，**不是 lib 泄漏**：请求走全局 `fetch`（undici），即使发 `Connection: close`，socket 与它的超时计时器也在请求 resolve 之后才由 keep-alive 池异步释放；残留判定又只 sleep 50 ms 采样一次，于是把「还在关」判成「没回基线」。修法两条：请求器改 `node:http` + 一次性 `http.Agent({keepAlive:false})` + `Connection: close` + 等 socket 的 `close` 事件再 resolve（`finally` 里 `clearTimeout`/`agent.destroy()`）；残留判定改 `waitForBaseline` **有界等待**（最长 2 s、每 25 ms 采样），失败时打印采样次数、最终 delta 与首次干净时刻。**判定标准没有放宽**：2 s 内始终不干净仍判失败，真实泄漏（没关的句柄、没删的临时根）一样会红——改的只是「什么时候取最终结论」。实测（落地时）：3 个 CPU 占用进程下连跑 **10 次 0 失败**、无负载连跑 **3 次 0 失败**（同一 42 例）。**它只处理「已发现的这一类」**（句柄/资源异步释放造成的采样时机误判）；端口冲突、时间敏感断言、真实网络等其它形态的抖动没有做同样处理，**不声称沙箱从此不抖**。
- 真机档安全外壳（`scripts/realhost-guard.mjs`，W11-1 `56fe2ee`，回归 `test/0.6.0-live-guard.test.mjs` 实测 **33/33**）：真机执行从「`e2e-live.mjs` 自带一个 `/tmp` 守卫」升级成**四道独立前置 + 一层静态检查 + 前后双审计**。四道前置是：① 白名单文件 `analysis/live-host.json`（gitignore、不进 npm 包、文件不存在即永久拒绝）；② 环境变量 `DSH_ALLOW_REALHOST=1`（必须是字面 `1`）——**两把钥匙缺一不可**，缺任一条 `exit 1` 且不落任何本地产物；③ 本地身份隔离（`DSH_HOME` 已设置、在临时目录下、不等于真 `~/.dsh`；`HOME`/`USERPROFILE`/`os.homedir()` 都不指向真家目录，取不到真家目录时拒绝执行）；④ 目标 `host`/`port` 与白名单**逐字**相等（不做 DNS 解析、不许通配、不许 IP 别名与大小写变体）。静态检查是每一条要发到远端的命令/路径先过 `inspectLiveCommand`/`assertRemoteWritePath`：系统路径（`/etc`、`/boot`、`/var/lib`、`/usr`、`/lib`、`/lib64`、`/sbin`、`/bin` 与 `/` 本身）**永不豁免**，`--allow-remote-write` 也不豁免，写入只允许 `<remoteHome>/dsh-ssh-e2e/` 与 `/tmp/<tag>/`（默认模式真机运行只读，写这两处还要显式 `--allow-remote-write`）。双审计是连接**之前**写 `analysis/live-runs/<tag>/plan.json`（tag/主机/端口/用户/时间/`allowedRoots`/命令清单）、结束后写 `result.json`（`exitCode`/`elapsedMs`/输出尾/`wrotePaths`/`error`），失败也写，不留「不知道做了什么」。**默认禁用**：`--dry-run` 只打印计划、零连接（实测末行 `no remote connection was opened; exit 0`、墙钟 325 ms）。**本版一次真机连接都没建立过，这不是真机验收**；需要一台一次性、可销毁的测试机 + 用户授权才谈真跑。
- 明写这个外壳**不证明**什么（它是静态词法判断，不是沙箱）：`sh -c "$(...)"`、base64 payload、脚本文件内容、变量展开、别名、`busybox` 多调用名之类的**运行时拼接看不到**；远端没法 `realpath()`，本地只做词法规范化，`allowedRoots` 内的**远端软链**可能把写入带到别处（`<remoteHome>/dsh-ssh-e2e/` 恰好在家目录下，共享目录/软链仍可能影响该用户其它数据）；挡不住用户自己手敲 `ssh` 上去 `rm`/`>`，也不校验远端 `rm`/`tee` 等二进制是否被换过；**不走这个封装的连接**（`e2e:bridge`/`e2e:lock`、任何直连）不经过这些闸；它**不是 mount namespace 沙箱**，不限制子进程、不隔离网络。黑名单是下限不是证明，逐条边界见 `docs/realhost-testing.md` §9。

### 明写不证明

- 上面这些绿灯**不证明**客户端渲染（浏览器半、DOM、样式、i18n 一律没跑）、**不证明**真机 SSH 与真 DSH 运行时（除 loopback 无出站连接，`agents`/`llm`/`sessions` 为 `null`，跑的是降级路径）、**不证明** DSH 真实事件顺序与服务就绪顺序，也**不是** OS 级沙箱（同用户其它进程、`ssh`/`git` 等外部命令与网络仍是真实环境）。`chaos` 只注入**四类进程内等价物**（handler 抛错 / socket 断连 / 半截 body / 并发混合），**不证明**真实网络分区、TCP RST、半开连接、远端 SSH 进程崩溃、磁盘满/OOM，也**不证明**浏览器端在故障下的表现；`processAlive=true` 只说明这批请求、这个进程没塌。soak 内存判定故意放宽（24 MiB 绝对 + 0.5 相对同时满足才判泄漏），**会漏报慢漏**。真机验收仍按 `docs/0.5.0-spec.md` §W 执行。

## 0.5.0-beta.2 — 2026-11-26

0.5.0 候选版本：功能已封版，本版只修稳定性、可访问性与术语。

### 修复

- 桥接 v2：远端回合日志是唯一权威，每行一个带 `generation`/`seq`/`eventId` 的信封；按水位去重、缺口回补，断线从 `lastSeq + 1` 续读。同一会话任一时刻只有一个读者：v2 follow 是默认，v1 tail/poll 只作回退且互斥。旧 runtime 仍写 v1 日志时，由本地适配层按物理行号补信封，不要求远端升级。
- 强杀恢复：本地存在未闭合 turn/step 而通道已消失时，先按 `turnId` 向远端收养；收养不了就在 1 秒内写 `step/end` 与 `turn/end(interrupted)`，不再等下一条用户消息。心跳 15 秒未到只标记断开并重连，不判回合失败；未完成的工具调用写明结果未知，不伪造失败。
- 生命周期：传输断开与 runner 退出分开判断，传输抖动不 failTurn；轮询只在面板挂载且页面可见时运行，隐藏时退避，恢复后先刷一次；新增的 timer/observer/listener 都带清理函数，重载不留残留。
- 终端：每个会话一条常驻 PTY 通道，输出写入 256 KiB 环形缓冲，客户端按 cursor 读取；SSH 抖动时保留会话、屏幕与待发按键，按 500ms 到 4s 退避重连，按键在重连后按序补发，连接启用 `setNoDelay`。
- 文件保存：结果区分「未执行」（远端字节未变）与「未知」（可能已写入但无法确认）。未知结果不自动重试，界面提示先核对远端再决定是否覆盖；冲突仍以 409 拦截，写入走临时文件加原子 rename，权限保持不变。
- 端口转发：`lastActive` 只在真正开始/停止时写，自动启动只恢复上次真在跑的规则；SSH 传输升级后重新确认 `-R` 监听；远端端口被占用时保留原错误，不报告 listening。
- 原生工作区：悬浮、复制与 aria 的首帧就是远端路径，映射未就绪时宁可不显示也不露出锚点；工作区动作由原生菜单贡献，保留原生重命名与删除；原生菜单改过的标题同步回 store，不被旧显示名覆盖。
- 设置与对话框：补齐焦点陷阱、Esc 关闭、关闭后焦点归还、`aria-modal` 与标题/描述关联，焦点环可见；系统启用「减少动态效果」时不再循环动画。
- 错误呈现：连接类错误补 `stage` 与 `action`，凭据与主机密钥失败不再给无效重试；成功响应形状不变。

### 变更

- 界面与文档术语统一为「设备 / 工作区」；术语对照见 `docs/BACKLOG.md` B-35（术语表尚未落盘，暂以规格 A 章为准）。
- 客户端 bundle 仍在体积上限内；`npm run verify` 全绿。

### 发布

- 版本 0.5.0-beta.2，作为 0.5.0 候选；0.5.0 等真机验收通过后发布。

## 0.5.0-beta.2 追加修复（2026-11-27）

第二轮稳定化，同样只修问题、不加功能。

### 修复

- 面板底栏的「设置」按钮从死按钮修好：旧的 `ctx.layout.selectPanel('settings')` 必定抛 `main panel "settings" is not registered`（DSH 的 `main` 槽位里没有 `settings`，设置本身是独立 modal），异常被吞掉后按钮点了没反应。改为与规格 B.4 第 8 条一致：主路径是 `sidebar.settings` 条目的 store 句柄 `handle.create().actions.openSection('ssh-remote')`；不可用时走账号菜单兜底，仍不可用则隐藏入口，不再留下看得见却点不动的按钮。
- 快速连接面板的「设置」入口不再依赖不存在的 `[data-slot]` 标记定位按钮。
- 快速连接换成 DSH 的快捷键命令：不再抢占 `Ctrl+Shift+P`（macOS 为 `Cmd+Shift+P`），改由「快速连接」命令出现在 DSH 的快捷键设置里，默认不绑定按键，想要快捷键自己设一个。侧栏 SSH 面板标题行另加了搜索按钮，不设快捷键也能打开；设置页里不重复显示这个按钮。

### 变更

- 新增门禁：客户端 `setInterval`/`setTimeout`/`MutationObserver`/`addEventListener` 没有对应清理时 `npm run verify` 直接失败，不再是只写在文档里的约定。
- 工作区锚点路径的零泄漏检查从字符串黑名单升级成领域级测试：用合成 store 根跑真实的投影、健康、错误与响应函数，并带一条「故意泄漏必须判失败」的对照用例。

### 工程

- 新增假 SSH 服务端 e2e（`npm run e2e:fake`）：用 `ssh2` 起 loopback 服务端，覆盖连接池、终端回显、文件预览保存、`-L`/`-R` 转发、桥接事件顺序、缺口重连、强杀、传输抖动等场景，CI 上可跑，不需要真机。
- 真机 e2e 脚本（`e2e:live`/`e2e:bridge`/`e2e:lock`）加根目录守卫：远端只允许在 `/tmp` 下读写，禁止 `systemctl`/`crontab` 等改动系统的命令，并支持 `--dry-run` 先打印计划再执行。
- CI 扩为 Ubuntu + Windows 的 Node 22/24 矩阵，外加 macOS nightly；发布流程在 `npm publish` 前先跑 `npm run pack:check`。

## 0.5.0-beta.1 — 2026-11-26

0.5.0 首个测试版（内部骨架，未发布）。

### 新增

- 远程终端：项目行/侧栏可开终端 tab，vim 可用，断线重连，刷新页面恢复屏幕，超出上限时给出明确错误。
- 端口转发：设备内新增端口转发页，支持 `-L`/`-R`、仅监听本机、自动启动；连接断开时规则转错误态，删除设备时统一停止。
- 多线路：一台设备可保存多条地址/账号线路，按优先级切换，线路健康（`activeRouteId`/`lastOkAt`/`failCount`）随设备持久化。
- 远程编辑：项目文件交给本地编辑器打开，远端临时文件自动清理（仅 SSH 设备）。
- SSH 配置导入：扫描 `~/.ssh/config`，搜索、多选、预览后导入设备；已导入与地址变化会标注。
- 快速连接：`Ctrl+Shift+P` 打开设备/项目/端口搜索浮层，最近使用持久化。
- 设置页与侧栏双入口：设置 → SSH 远程 与侧栏面板共用同一套组件，侧栏点击默认落在列表。
- 手机桥接：项目标题可读，锚点路径不进入界面文案，同一目录反复开会话不新增重复行。
- 错误码：14 个新错误码（含 `known-host-not-found`），`docs/errors.md` 由 `npm run docs:errors` 生成。

### 变更

- 客户端 bundle 无损瘦身：删掉无引用的旧状态面板、去掉注释行，产物从 1,268,458 B 降到 1,182,249 B；1.2 MiB 硬上限写进 `npm run verify`。
- 面板与侧栏按 0.5.0 布局重排，272px 宽侧栏可读；样式统一 `sshR-` 前缀与 `--dsw-*` token，明暗主题跟随。
- 客户端路由与主机侧路由表拆分：新增终端、端口转发、线路、指标、known_hosts、ssh config 等模块，具体路径先于宽路径注册。

### 移除

- 删除「打开远程 DSH」浏览器镜像：不再把远端 Web 服务转发到本机固定端口再用系统浏览器打开。连带删除 `lib/view.js`、`lib/ssh-forward.js`、`/ssh-remote/workspaces/view*` 路由、`lib/client/88-view.js`、`view-*` 错误码、overview 的 `view` 字段与工作区 `viewPort`。设备页主按钮改为打开终端，项目行「打开」改为在 DSH 侧栏打开该远程工作区，快速连接的项目项改为打开该项目的远程文件浏览器。

### 修复

- 连接适配器把 `request.signal` 的 abort 桥到 `req.destroy()` 且只销毁一次，不再泄漏监听器或悬挂请求。
- `/ssh-remote/overview` 按规范化锚点路径去重，同一 `nativePath` 只投影一行；工作区带 `anchorPath` 供本地入口使用。

## 0.4.1 — 2026-11-25

### 修复

- 桌面端每个插件请求都失败，界面只显示「HTTP 400」：拆 `lib/routes.js` 时弄丢了一行 `node:stream` 的 import，请求适配器在进路由之前就抛 `Readable is not defined`。这行 import 补回来了，并新增一条直接打适配器的用例（先复现、后修复），同一个拆分提交里的其它模块也逐步核对过，此后「拆文件时丢了 import」会被测试挡住。
- 从侧栏删掉的项目几秒后自己回来：侧栏投影每 8 秒按保存的项目记录重建行，把用户的删除覆盖掉。现在在侧栏删掉即视为最终决定，记录打上 `nativeHidden` 后不再投影；行菜单新增「从侧栏隐藏」，「SSH 远程」面板的项目卡片在隐藏之后给出「在侧栏显示」，删错了可以拿回来。

## 0.4.0 — 2026-11-25

### 上手

- 空设备列表换成三步引导卡：填地址 → 选远端目录 → 点项目打开远程 DSH，并说明插件会在远端装什么、WSL 与 Docker 也能用。点「不再提示」写入 `settings.onboarded`，不再反复出现。
- 新建连接改为先测试再保存：主机解析、端口、账号和登录方式在保存前给出结论与下一步；首次连接显示主机指纹，确认后记住，指纹变化拒绝连接。
- 连通之后、写盘之前先跑环境检查（系统、架构、主目录、远程 Node、常驻方式、剩余空间、npm 可达性），在向导里逐条列出并中英双语；有阻塞项时就地给出处理办法并停止，不会把设备存下来再在装到一半时失败。诊断页显示的是同一份检查结果。
- 每个失败响应都带 `code` / `error` / `hint` / `retryable`，向导与诊断页在红字下面直接给出下一步；`docs/errors.md` 由 `lib/errors.js` 生成，`npm run docs:errors` 更新，测试与 `npm run verify` 会拦住忘记重新生成的情况。
- 启动时自动重连不再静默失败：收集失败的设备，用一条横幅说明「远端任务仍在运行，只是本机没接上」，可一键重试或忽略。

### 打开远程 DSH

- 新增「打开远程 DSH」：通过已有 SSH 连接开一条 `direct-tcpip` 通道（`SSHPool.forwardOut`），把远端 Web 端口映射到本机固定端口（每个工作区一个，重开不变），从当前进程日志取最新令牌地址，先用请求探一次令牌是否被接受，过期就重启一次远端服务换新令牌，再用系统浏览器打开。
- 固定端口是有意的：dsh 用 `?token=` 换 30 天 cookie，cookie 绑定 `127.0.0.1:<端口>`，端口一变就要重新登录。
- 通道断开时返回一段 502 说明页而不是静默复位；WSL 目标直接开自己的 `127.0.0.1`；Docker 目标提示需要发布端口（`view-docker-port-unpublished`）。
- 入口有三处：项目行上的 ↗、侧栏行行动作、设备页项目行；打开过程是后台 job，界面只用一条小提示显示进度，不阻塞。

### 诊断

- 新增 `GET /ssh-remote/diagnostics` 与「运行诊断」：只读地跑一遍向导同款环境检查，列出运行时版本、服务状态、本机入口端口、主机指纹与最近 40 行日志，可复制成报告、可重跑，也能直接跳到打开远程 DSH。
- `TargetPool` 补齐 `hostKeyFor` / `forgetHostKey` / `forwardOut`，路由与诊断看到同一套门面；本机（WSL/Docker）目标不再假装有指纹或通道。

### 状态与行操作

- 侧栏图标、侧栏文字与行菜单改用同一个状态模型（`workspaceStatusView`），同一时刻不会一处显示离线、另一处显示在线。
- 需要更新的设备在行内直接给「更新到 x.y.z」，走既有的重装流程（保留项目、任务与设置），不再只藏在菜单里。

### 发布

- 版本 0.4.0，第一次发到 npm：包名 `@looooong/dsh-ssh`（`dsh-ssh-remote` 已被别人的包占用）。插件 ID 就是包名，`bin/install.mjs` 与 `bin/uninstall.mjs` 会顺手清掉旧 ID 的清单项与链接，从旧安装升级不需要手动收拾。README 中英文重写，新增「打开远程 DSH」「诊断与错误码」两节。界面样式的类名前缀统一成 `rem-`，注释改成写我们自己的设计（为什么这样、尺寸与状态），不再引用另一款应用的内部符号；两份对照笔记移出仓库（npm 包与仓库都不再包含）。
- `npm run verify` 增加错误表校验；GitHub Actions 继续跑 Ubuntu（Node 22/24）与 Windows。

### 自 0.3.1 起的其它改动

#### 安全

- SSH 密码与私钥口令不再落盘：`lib/secrets.js` 在 Windows 用凭据管理器（PowerShell 内联 `CredWrite`/`CredRead`，密钥走 stdin）、macOS 用钥匙串（`security -i`，载荷不进 argv，写完读回校验）、Linux 用 libsecret（`secret-tool`，密钥走 stdin）。`RemoteStore` 首次加载把 `state.json` 里的明文迁进系统凭据库，文件只保留 `auth.secretBackend` 标记；进程内仍保留明文供 SSH 连接使用，`save()` 统一脱敏。系统没有凭据库或写入失败时保留原来的 0600 文件行为并记日志，不丢密码；凭据库读不到密码时连接直接提示「请重新输入密码」，而不是泛化的认证失败。`remoteStore({ secretWrites: false })` 供 e2e 只读克隆，不会改动用户的凭据库。`/ssh-remote/health` 新增 `secrets` 检查，报告后端与仍留在文件里的设备数；`publicHost.auth` 增加 `secretStorage`，取值为系统凭据库的后端 id（`windows`/`macos`/`libsecret`），没有标记时是字面量 `'file'`（0.6.0 起 agent 登录设备报 `'agent'`）；`'file'` 不是 `lib/secrets.js` `BACKEND_LABELS` 的键，它与空串 `''` 的标签 `state.json（0600）` 指同一状态。Windows 本机已实测写入/读取/删除往返（含中文与空格密码），macOS/Linux 命令行协议由单测覆盖。

#### 工具

- 状态轮询改为按主机批量：`statusMany` 用一台设备一次 exec 跑完该设备所有工作区（`@@WSS:<n>@@`/`@@SVC:<n>@@` 分段），不再按项目数开 SSH 通道；主机级失败只把该设备的工作区标成 `unreachable`，不影响其它设备。成功后 `markHostConnected`，失败 `markHostUnreachable`，只在状态变化时落盘。设备页与侧栏行装饰改用单请求 `GET /ssh-remote/overview`（hosts + workspaces + settings），设备行悬停预热 `POST /ssh-remote/hosts/warm`（按主机 60 秒节流）。`scripts/e2e-live.mjs` 增加 `health` 与 `status batch` 两步，真机实测 22/22 通过。
- `/ssh-remote/health` 从「只报版本号」改成真正的本地自检：store、anchor/registry、bridge 会话与 journal、SSH 连接、凭据存储；`?deep=1` 时按工作区探测远端运行态（带超时），不写任何状态。9 个单测覆盖健康/缺失/残留/SDK 失败/深探测/超时/跳过主机/连接计数。

- 新增真机稳定性矩阵：`scripts/e2e-live.mjs` 用临时 DSH home（克隆主机记录、不碰用户工作区）在专用远端目录走完 `连接 → 创建 → 连续探测 ×5 → SSH 掉线 → 停止 → 启动 → 重启 → 日志 → 删除`，可用 `--parallel` 并发创建两个工作区，产物写到 `analysis/e2e/<stamp>/`；`scripts/e2e-bridge.mjs` 用真实远端 dsh + 假本地 Agent 跑首轮、追问、排队、取消与「回合中 SSH 掉线」，失败时保留远端 `out.jsonl`/`err.log`/pid 与本地回合状态。两者都在 finally 里清理远端目录，并 `pool.dispose()` 让 Node 退出；`npm run e2e:live` / `npm run e2e:bridge` 直接复现（真机实测全绿）。另加 `scripts/reload.mjs`（`npm run reload`）：通过 pluginManager RPC 热重载插件并等到 `fiberPhase=active`，用于不重启应用地验证新代码。
- 新增 `npm run verify` 与 GitHub Actions：一条命令依次跑模块语法校验、185 个测试、`lib/client.js` 重新构建后逐字节比对（发现过期会还原并失败）、`npm pack --dry-run` 内容审计（拒绝 `analysis/`、`state.json`、`known_hosts.json`、`lib/client/` 等本机文件进入包）。CI 在 Ubuntu（Node 22/24）与 Windows（Node 22）各跑一遍。
- 新增 `npm run scan`（`scripts/session-scan.mjs`）：只读扫描 `DSH_HOME/sessions` 下的 `session.v4.jsonl.zstd`，逐份报告帧布局、解压、JSON 行完整性与最后一个事件类型；有问题的会话以退出码 1 结束，便于在「会话从侧栏消失」时先定位日志，而不是靠猜。

#### 修复

- 修复桥接会话在 SSH 掉线后永久卡在「运行中」、远端其实早已答完：tail 断开后走 polling 兜底，而兜底把每一行直接交给 `consumeEvent`；SDK 运行时写的是 JSON-RPC `session.event`，只有 `consumeFrame` 会解包。于是流式预览照常显示，但 assistant 消息、`step/end`、`turn/end` 全被丢弃，回合没有终点也不报错。现在 polling 与 tail 走同一个分发器，并补上 tail 早就有的「远端日志被重建」保护（文件小于偏移就从头读，而不是等一个永远长不到偏移的文件）；新增 2 个回归测试，130/132 实测掉线后 1.7–1.8 秒正常收尾。
- 修复同时创建两个项目时抢到同一个端口、其中一个以 `state=error` 结束且没有监听进程：`create()` 现在按主机串行（`RemoteManager.withHostLock`），运行时安装仍由 `ensureRuntime` 去重；新增 3 个并发回归测试，实测 130 并行创建拿到 39081/39082。
- 修复 SSH 通道在命令结束前断开却被当成成功：`exec()` 的 close 处理器用 `code ?? 0` 把「没有退出码」当 0，进行中的 `test -d`、端口探测或流式读取会拿到空 stdout 继续执行。现在没有退出码就以 `remote-connection-closed` 拒绝；新增 3 个回归测试（正常退出、非零退出、传输断开）。
- 修复远端状态探测把 PID 与进程运行时长拼成一个天文数字（实测 `3996629` + `338153` 被读成 `3996629338153`）：`pidCommand` 故意不输出换行，而 PID 区段一直读到 `@@HTTP@@`，把 `@@UPTIME@@` 里的数字也吞了进去；现在 PID 区段止于 `@@UPTIME@@`，并加了针对真实探测输出的回归测试（`test/remote-state.test.mjs`）。
- 新增「本地插件 → 远端插件」同步（`2026-11-11 plugin-sync`）：远端每个工作区都是一套完整的 dsh（`<dshHome>/profiles/web/package.json` 决定它组装哪些 bundle），所以在桌面端装好的插件以前**永远不会**出现在远端，直到远端缺路由才暴露成故障。现在 `GET /ssh-remote/plugins/diff` 只读比对两边清单（新增/升级/仅远端有的包/需要新增或移除的 bundle），`POST /ssh-remote/plugins/sync`（`{workspaceId?, dryRun?, prune?}`）写回合并清单并 `npm install`，写前备份 `package.json.bak-sync-<时间戳>`、装完逐个 `test -d node_modules/<bundle>` 验证，失败自动回滚到备份；`link:` / `file:` / `workspace:` / `portal:` 这类本机路径插件不会被搬运（`dsh-ssh-remote`、`dsh-rdp-wrapper` 因此在远端跳过）。启动 15 秒后按 `settings.pluginSync`（`off` / `check` 默认只记日志 / `apply` 直接安装）跑一遍，`/ssh-remote/health` 增加 `plugins` 版本探针。17 个回归测试（`test/plugin-sync.test.mjs`）覆盖清单代数、字节稳定渲染、dry-run 不写盘、回滚、无 node 运行时拒绝执行。实测：4 个工作区都是 `+9 package(s), +18 bundle(s)`，`ui-showcase` 已成功装机。
- 修复桥接会话的 `/compact` 可能从斜杠菜单里消失：该命令由本插件注册在**会话自己的命令层**（`agent.ctx.inject(['commands'])`），宿主重组命令层、或注册时机会话还没登记进 `bridge.sessions` 时，注册会静默失败，界面上就等于「命令被吞了」。现在每次发提示词（`lifecycle.submit`）、每次 `GET /ssh-remote/bridge` 轮询、以及按需调用都会自检并补注册（新增 `ensureCompactCommand()`：先释放旧注册再重装，日志写 `re-registered /compact`），`/ssh-remote/bridge` 的会话对象新增 `compact` / `compactStock` 两个字段可直接观测；新增 `POST /ssh-remote/bridge/compact`（`{sessionId, run}`，`run:true` 时真的执行一次远端压缩并返回结果），用于在不动界面的前提下自检。加了 4 个回归测试（`test/bridge-compact-selfcheck.test.mjs`）。实测：`GET /ssh-remote/bridge` 两个桥接会话都是 `compact:true / compactStock:false`（本插件注册的命令在、DSH 自带的已被第三方禁掉），`run:true` 压掉了 1658 条远端历史（约 712,914 tokens），随后的 anchor 日志 `before: OK / after: OK / rewrites=0`。
- 顺带查清（**不是本插件的问题**）：`billion-context` 激活后会用 `internal/config` 钩子把 preset 里的 `@deepseek-ai/dsh-compaction-basic` 与 `@deepseek-ai/dsh-command-compact` **一起**置 `disabled`（`dist/agent/dsh-compaction-gate.js` 的 `disableBasicCompaction()` 递归进 `cordis:group`；`dist/agent/dsh-native.js` 的 `declareDshCompactionActive()` 无条件把 `__BILI_DSH_COMPACTION_VERDICT__` 置 `active`，上游 #3354，且 #3666 已删掉 `allowDshCompaction` / `BILI_ALLOW_DSH_COMPACTION` 两个放行开关）。所以**本地会话**的 `/compact` 在 bili 激活时会消失，只能改用 bili 自己的压缩入口；桥接会话不受影响，因为命令注册在会话自己的层里。`docs` 里同步了这条排查结论。
- 修复桥接会话里 `/compact`（上下文压缩）报 `Remote compaction failed: no model selection resolved for this bridged chat`：压缩是空闲时执行的命令，此时没有任何回合跑过 `applyModel`，SDK 握手拿不到路由就先失败了。现在转发远端命令前先「采纳」锚点会话的模型选择（新增 `adoptModel()`：只解析、不 retire，因为 `launchSdk` 可能刚启动运行时，`applyModel` 的 retire 会把它杀掉），`sdkHandshake` 也做同样的兜底；profile 里的 `agent-default-model` 因此在启动前就有正确路由。加了 8 个测试（`test/bridge-adopt-model.test.mjs` 6 个 + `test/bridge-compact-route.test.mjs` 2 个，后者走真实入口 `runRemoteCompact`：无路由启动 → 采纳 → `initialize(model)` → `session/query`）。另新增 `POST /ssh-remote/bridge/probe`（`{sessionId}`，也支持 `GET ?sessionId=`）：把指定桥接会话推进到「能执行命令」的状态（重定向运行时 → 解析路由 → 启动/接管 SDK → 握手）并回报 `model/provider/sdkReady`，用于在不发送任何消息、不压缩任何上下文的前提下自检。
- 修复远程会话历史再次打不开、报 `stored session "…" is corrupt: SessionFormatError: turn/start does not open the expected turn`：一次失败的发送会先写下 `turn/end`，而重试沿用了同一个回合号，于是日志里出现两个 `turn/start 48`，之后每个回合都错开一位。现在重试只在「该回合还开着」时复用编号（继续往同一回合里追加步骤），否则取下一个编号；编号决策抽成 `planTurnNumber()`（`lib/bridge/turns.js`）并加了 5 个回归测试。已用 `npm run doctor -- repair --write` 把受影响的 anchor（`session-3628add6`）按位置平移回合号修好：194/194 份日志重新通过 harness 自身的恢复校验，真机再发一条消息后日志依旧 `before: OK / rewrites=0`。
- `npm run doctor` 的扫描模式不再对「能加载但需要修」的日志报成功：只要某份日志存在归一化改写（回合/步骤平移、丢弃未结算的 tool/call、补 `request/header.reason`）或帧布局问题，扫描就以退出码 1 结束，方便放进 CI 或开机自检。
- 修复远程会话发不出去、报 `远程会话发送失败：session/prompt: SDK server is not initialized`（以及伴随的 `session "…" is already owned by an active write handle`、`Session already exists`）：同一个 SDK 运行时目录可能被启动两次（应用重启、插件热重载后上一次的异步 boot 仍在跑），两个进程共读同一条 FIFO，内核把每一行只投递给其中一个读者——`initialize` 落到 A、`session/prompt` 落到还没初始化的 B，于是报「未初始化」。现在启动脚本用 `flock` 独占 `runner.lock`（抢不到就以 `sdk-owned` 退出，由调用方接管已有运行时），启动前按 `/proc/<pid>/fd` 找出所有持有该 FIFO 的进程并清理（带 `-TERM`→`-KILL` 升级，绝不把非数字当成 pid），`kill` 时连同 `runner.pid` 记录一起清干净；握手 `initialize` 做成幂等步骤，接管一个已在跑的运行时会重新握手。
- 新增 SDK 运行时自愈阶梯（`lib/bridge/sdk-heal.js`）：`session/prompt`、`session/query`、`session/resume` 等请求遇到「请求肯定没有被接受」的错误（`SDK server is not initialized`、`SDK server is shutting down`、`sdk runtime is not running`、`sdk-dead`、`sdk-write-blocked`、`sdk-owned`、`sdk request failed (exit 9)`、`sdk-pid-missing`）时，先诊断再修一次（单活则只重握手，多活或已死则换新运行时）后重发一次；超时**故意不重放**（提示词可能已经入队）。同一个会话的修复是单飞的，失败后退避 60 秒，避免雪崩。journal 里记录的 runner 也不再被盲信：只有本进程亲自验证过才直接复用，否则先看进程与 FIFO 持有者，不可用就重建。
- 修复远端已经答完、本地却报 `the remote dsh SDK runtime exited before finishing this turn: …/out.jsonl: file truncated`：运行时重启会 `rm -f out.jsonl` 重建，而 `tail` 仍从旧的字节偏移续读，GNU tail 判「文件被截断」后退出，桥接当成运行时崩溃。现在 `tail` 启动前先比较日志大小，小于偏移就从头读并发出一条 `{"__bridge":"tail-reset"}` 哨兵（消费者据此清零偏移与残留半行）；万一大小的判断被绕过（tail 自己报 `file truncated`），桥接会重新挂一次 tail 而不是判失败，最多重试 2 次。
- 继续拆分大文件（手写文件现在最大的 607 行）：`lib/routes.js`（1,019 行）→ `lib/routes/`（`support.js` + 5 组路由模块，路由表 31 条 before/after 完全一致）；`lib/local.js`（956 行）→ `lib/local/`（`process.js` + `wsl.js` + `docker.js`，导出与运行结果逐项一致）；`lib/ssh.js`（690 行）→ `lib/ssh/helpers.js` + 类本体（18 个原型方法逐一 `String(fn)` 相同）；`lib/bridge/sdk.js`（718 行）→ `lib/bridge/sdk-core.js` + `lib/bridge/sdk-io.js`（22 个方法逐一相同）。
- 修复远程会话历史「全部消失」（侧边栏里所有远程项目都没有对话，但日志仍在磁盘上）：DSH 只从 Zstandard 日志的**第一个帧**读取会话头，并要求该帧恰好只有一行 header（`first frame is not exactly one header line`），否则 `list()` 静默跳过该会话。上一版 `npm run doctor` 写回时把整份日志压成了 2~9 个大帧，于是 4 个 anchor 会话既列不出来也打不开，而「解压所有帧再拼接」的校验仍然是绿的。现在所有写日志的路径（doctor、新增的 `npm run repack`）都通过 `scripts/log-frames.mjs` 的 `packLog()` 落盘：首帧只有 header、其余按 64 KiB 行对齐分块，并在写前断言往返一致、首帧单行；doctor 扫描时会单独报告 `header-frame` 状态，`real-verify` 也加了同一条不变式，避免再次"假绿"。
- 修复远程会话修好后跑到「未分组」：DSH 的 workspace 注册表把记录的 `sessionIds` 当作可重新校验的缓存——某次读不到会话头，该会话就会被投影过滤掉，并在下一次写入时从记录里剪除，日志却完好无损。现在插件的原生投影（`lib/native.js`）在每次同步时按会话头里的 cwd 把属于 anchor 目录的会话重新挂回对应项目（最旧的先挂，保持侧边栏新到旧顺序），并刷新注册表的路径索引避免误剪；插件启动后 8s/30s 各再做一次，`POST /ssh-remote/native/sync` 也可手动触发，返回 `attached` 计数。`GET /ssh-remote/health` 增加 `native` 版本探针。
- 修复 `ssh-remote` 主机连不上就立刻失败（`无法连接 root@127.0.0.1:2222: connect ECONNREFUSED`）：连接级失败按 600/1200/1800/2400ms 退避重试最多 5 次，认证失败、主机密钥、解析失败不重试；`/ssh-remote/health` 的 `transport` 字段名为 `2026-11-10 connect-retry` 的代码。
- 修复桥接把远端会话的步骤编号直接写进本地 anchor 日志、导致整份会话历史打不开（`step/end does not match an open turn and step`、`step/start does not match the open turn and next step`、`seed request/header at index N has an invalid reason`）：远端按会话累计步骤号（回合中途接管的会话可能已经从 51 开始），锚点却按回合从 1 编号。现在桥接只用远端编号识别「重复的状态帧」与「远端已经走到下一步」，步骤号一律由本地计数器推导（每次 +1，且绝不复用刚关闭的编号），回合号也取本地编号，不再把远端回合号写进 `turn/end`。
- 新增 `npm run repack`（`scripts/anchor-repack.mjs`）：只修 Zstandard 帧布局而不改任何事件内容，`node scripts/anchor-repack.mjs <file-or-dir> [...] [--write] [--chunk <bytes>]`，写前备份 `.bak-frames-<ms>`；`npm run doctor` 与它都接受目录（递归找 `session.v4.jsonl.zstd`，共用 `scripts/log-targets.mjs`），不再对目录报 `EISDIR`。
- 新增 `npm run doctor`（`scripts/anchor-doctor.mjs`）：扫描并修复已经被写坏的 v4 anchor 日志——步骤编号错位、`step/end` 前没有结算的 tool/call、缺失的 `request/header.reason`、压缩影子区间引用错位的 seq；写入前自动备份为 `.bak-doctor-<ms>`，写完重新读盘校验。本机 25 个桥接会话中 4 个已被写坏，修复后 193/193 个存储会话都能被 harness 自身的 `validateStoredEvents` + `Session.fromRestore` 恢复。
- 拆分大文件：`lib/bridge.js`（4,575 行）按职责拆到 `lib/bridge/`；`lib/client.js`（7,239 行）拆成 `lib/client/` 下的源文件，由 `npm run build:client` 生成仍需单文件注册的入口（产物与拆分前逐字节一致）；`npm run check` 改为递归校验 `lib/`、`bin/`、`scripts/` 下所有模块。
- 修复远程会话思考内容有时不可见、长度被截断：headless 的 `--json` 投影对每个字符串有 8 KiB 上限，桥接又只把 `reasoning`/`text` 拼成两个标量。现在 headless profile 额外转发提交后的完整 `assistant/message`（不受投影上限影响），桥接优先使用这份权威内容，并按原生顺序保留 reasoning/text 块、usage 与流式记录；取消、失败或重连导致回合中途结束时，先把已流出的思考/正文落成持久 assistant 行再结束，不再被临时预览直接撤掉。步骤切换时用旧步骤坐标关闭上一步，失败回合只写一行 assistant 消息。
- 修复桥接会话在远端运行的模型与本地选择不一致：桥接现在解析当前锚点会话的模型选择（provider/model/reasoningEffort），用本机 `resolveCallConfig`/`resolveModelInfo` 校验并补全 maxTokens 与上下文窗口，再据此初始化 SDK 运行时、生成 headless profile 的 `llm-pi-ai` provider 与 `agent-default-model` 配置，并按同一路由镜像本地 `request/header`/`request/context`（含完整配置去重，重启后从 anchor 日志恢复去重键）。模型变化会停用旧 runner 并用新 profile 重建；选中的路由在远端不可用时本回合明确失败，不再静默回退到远端默认模型。`/compact` 也跟随该会话的模型。

- 修复远程会话长回合（超过 30 分钟）被误杀后报 `the remote dsh runner exited before finishing this turn; the remote log has no error line`：SDK 运行时的空闲看门狗只在提交提示词时重置，回合中途的长时间工具调用/抓取会被当作空闲进程清掉。现在回合进行期间会周期性续期看门狗（默认每 1/3 TTL），看门狗真正触发时也会把原因写进远端错误日志并在界面上展示，便于区分空闲回收与真实崩溃。
- 修复远端排队回合（远端 inbox 中等待的提示词在上一回合结束后自动开始）时本地桥接仍认为空闲：这类回合没有看门狗续期，长回合仍会被当作空闲运行时清掉；字节偏移不落盘，重载后会重复回放整段回合；界面也一直显示空闲。现在远端自行开始的回合会被桥接接管，续期看门狗、持久化偏移并显示为运行中。回合中途恢复（journal 偏移已经落在本回合内部、没有 `turn/start` 可读）同样会被接管：新开的本地回合把远端步骤重新编号为 1 起，已打开的 anchor 回合则原地续写，不重复写 `turn/start`；附着时从本地日志恢复当前步骤、未闭合步骤与未完成的工具调用，空闲时收到的 `turn/end` 不再补写一个重复的 `turn/start`（这正是此前 anchor 日志被写坏的原因）。
- 修复 `/compact` 遇到瞬时错误就直接失败（本地与远程）：手动压缩只有一次摘要请求、没有重试。现在压缩流遇到超时、限流、5xx、连接中断等瞬时错误会从头发起重试（本地默认 3 次、远端命令默认 2 次，指数退避，可取消），失败尝试的部分输出不会混入重试结果；远端失败时读取 `compaction/end` 的真实原因并展示，而不是只报 “could not produce a useful summary”。插件热重载后压缩路由包装由新版本替换，不会叠加。
- 修复远程会话 `/compact` 在旧运行时工作区上直接失败：会话附载、每轮开始和压缩前都会把工作区切到设置中的目标运行时（目标版本已安装时），并停掉用旧 dsh 启动的 SDK/warm runner 后重新启动；不再因为 journal 里记录的旧 dsh 路径而一直提示 `still runs dsh 0.2.1-rc.5`。目标版本尚未安装时，错误信息会明确要求先在设备页重新安装远端服务。
- 修复远端 runner 异常退出时把普通 info 日志（如 `[llm-deepseek-api-key] model listing ...`）当作失败原因显示：现在只保留真正的错误行，没有错误行时明确说明 runner 已退出并提示重试/查看远端日志。
- 修复启动远程会话偶发「SFTP 写入超时（30s）」后每次都失败：这台设备的 SFTP 往返实测 1–6 秒，单个小文件写入就要 7–14 秒，原来 30 秒的总预算过紧；现在 SFTP 子系统打开（30s）与写入（60s）分开计时，超时会销毁已经失效的连接；写入是幂等操作，连接级失败会换一条新连接重试一次。上传超时也改为丢弃坏连接，不再让死 socket 留在池里毒化后续调用。
- 界面文案中的旧品牌名改为 dsh：文件夹信任提示、文件夹浏览提示、远端下载方式说明；远端下载说明同时改为「配置的 npm 源」，不再提旧 CDN。
- 修复创建项目偶尔永久卡在「执行中… / 正在读取 …」：SSH 握手在服务器 banner 之后被断开时，ssh2 只发 `close` 不发 `error` 并清掉自己的 `readyTimeout`，连接池的 `ready` promise 永不 settle；现在握手结束/关闭/超时都会结算，失效的池化连接不再复用，连接获取、通道打开与 SFTP 上传/写入全部有独立超时。
- 长任务增加看门狗：创建/准备/启动/重启/移除任务在整任务超时或长时间没有新日志时明确失败（并中止信号），客户端遇到已被插件重载丢弃的 job 会提示重新执行，不再无限轮询。
- 桥接步骤结束前补齐未收到结果的 tool/call：写入与原生一致的 `ToolOutcomeUnknownError` 结果（`TOOL_OUTCOME_UNKNOWN`），并丢弃没有对应调用记录的迟到 `tool/result`，避免 anchor 在 `step/end` 处留下无法解析的工具调用。
- 远程会话的 `/compact` 现在真正在远端执行：命令转发给远端 agent 压缩其自身上下文，再把握手产生的 `compaction/*` 记录与 checkpoint 镜像回本地 anchor；本地会话仍走原有命令。
- 远程 dsh 默认版本升级到 `0.2.2-rc.1`（`0.2.1-rc.5` 缺少 `session/query`，无法转发命令），旧默认值自动迁移；工作区启动/重启时若目标版本已安装则自动切换运行时、启动脚本与 systemd unit，否则沿用当前版本并提示在设备页重新安装。
- 修复跨平台本地打包缺少 libc 原生绑定导致远程 dsh 启动失败（`No usable native binding found`）：探测远端 glibc/musl 并通过 npm `--libc` 选择对应依赖，打包前校验原生绑定存在，缺失时回退远端安装。
- 修复本地下载安装包期间没有进度：按 `node_modules` 体积每 2.5 秒报告已获取大小，长时间无新增时报告已用时长。
- 设备页在没有任何项目时也显示实时连接状态：后台轮询直接探测 SSH，连上为「已连接」、探测中为「连接中」、失败为「无连接」。
- 远程会话每步的 assistant 消息现在携带该步全部 tool-call 块（与原生会话一致），修复工具调用与结果配对不完整导致的上下文压缩失败。
- 修复远程会话执行 `/compact` 时提示 `Request timed out.`：压缩请求此前沿用了指向远端网关的模型选择，本机无法连接；现在只把远程会话的压缩请求改走本机可达的路由，本地会话模型不变。
- 修复远程会话底部统计只剩「轮/步」：桥接时补传每步的 usage 与流式记录，并镜像 `request/header`、`request/context`，tok/s、总 token、缓存命中率与上下文占用与本地会话一致。
- 修复桥接镜像的 `request/header` 缺少原生必需的 `reason`、导致 anchor 会话在重新加载时整份日志判定损坏：现在首个请求写 `initial`、之后配置变化写 `change`，远端显式给出的 `resume`/`series` 原样沿用，且只有 `startsSeries` 为真时才携带该字段。
- 修复 SELinux 强制模式主机上创建项目失败（`status=203/EXEC`）：便携 Node 解压在家目录下带有 `admin_home_t` 标签，systemd 的 `initrc_t` 无法执行；安装或复用运行时前统一 `chcon -t bin_t`。
- 修复本地凭证文档与远端 dsh 运行时不兼容导致的启动失败：上传前把 `version: "1"` 规范为数字，并跳过远端不支持的记录（模型密钥 `refs` 保留）。
- 修复健康检查在 dsh 尚未监听端口时立即判定失败的问题；状态探测补回进程运行时长，启动中的工作区不再显示为异常，HTTP 状态码也不会再被日志尾部污染。

## 0.3.1 — 2026-11-06

### 稳定性

- `state.json` 损坏时先备份为 `state.json.corrupt-<timestamp>`，不再用空状态覆盖；读取失败（权限/IO）时拒绝所有写入。
- 旧版客户端设备导入只执行一次，删除设备后重启不会再次导入。
- `bridge.json` 改为同步加载，插件重载/移除设备时不会再写入空 journal。
- SSH 命令超时后关闭远端 channel；UTF-8 输出不再因分块解码而错位；测试连接结束后释放连接。
- 冷启动期间取消会话会终止已启动的远端进程，不再留下孤儿任务。
- 移除项目/停用插件时统一清理 tail、warm、SDK 与 idle promise。

### 性能

- 后台状态轮询改为快速探测：不再获取日志，也不再执行 `sleep 0.5` 采 CPU/内存；详情页仍按需采集。
- 轮询支持 in-flight 去重、按工作区跳过忙碌会话、并发上限 2，修改轮询间隔即时生效。
- SDK 运行时失败后进入冷却并自动重试；冷却期间复用预热 runner，不再每轮冷启动。
- 轮询回退间隔 300ms → 1s，并把文件大小与进程存活合并为一次 SSH 命令。
- Docker 容器列表缓存 5 秒，减少每条命令前的 `docker ps -a`。

### 界面

- 最小化的连接 pill 可以重新打开设备对话框并恢复连接进度；打不开时保留 pill，不再静默丢失。
- 创建项目、保存/删除设备、打开工作区增加重复提交保护。
- API 请求 15 秒超时；窗口隐藏时暂停 job / 行状态轮询，恢复可见后立即刷新。
- 行装饰器按签名跳过无变化的 DOM 写入；修正“保存中”和错误提示文案。

### 发布

- `package.json` 补充 `engines`、`bin`、`scripts`、`author`；npm 包不再包含逆向文档和 `architecture.svg`。
- README 补充 macOS/Linux 安装命令，并说明 0600 仅在 POSIX 上生效。

## 0.3.0

- 完成设备页 1:1、助手流增量修订与 `dsh-plugin` 关键词。