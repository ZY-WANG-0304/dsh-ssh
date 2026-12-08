# dsh-ssh 仓库工作规则（AGENTS.md）

本文件是**永久规则**，适用于本仓库所有 agent、所有版本。功能契约基线（0.5.0）的详细内容在 `docs/0.5.0-spec.md`（A–Q 章），当前预发布版本（`0.6.0-next.6`）的迭代增量见同一文件 §0.7/附录 B 与 `docs/0.6.0-plan.md`、`docs/0.6.0-acceptance.md`；本文件管“怎么做”，规格管“做什么”。多插件拆分边界见 `docs/plugin-architecture.md`。

> 仓库根 = `dsh-ssh-remote/`。workspace 根 = 它的上一级（`D:\deepseek workspace\dsh-ssh`）。命令默认在仓库根执行。

---

## 1. 角色与分工（永久规则）

- **root agent 不写产品代码。** root 只做：计划、拆任务、派发、评审 diff、集成、验收、汇报。
- **所有实现工作交给子 agent。** 包括“只改一行”“顺手修个 bug”。root 想改代码时，先开一个子 agent 任务并写清验收。
- 子 agent 按任务描述与写作用域实现，自己跑相关门禁，在汇报里给命令与结果。
- root 合入前必须：看完整 diff、跑 `npm run verify`；涉及客户端还要跑 `npm run build:client` + `node --check lib/client.js` + `node --check lib/client.xterm.js`（按需分块也是生成物）+ `npm run styles`。
- 任务板流程：`team_task_list` → `team_task_get` → `team_task_update`（`claim`，带 `expected_revision`）→ 实现 → 跑门禁 → `complete`。阻塞关系用 `blocked_by`，不要绕过。
- 只有 root 能改规格与派活；子 agent 发现规格冲突，先问 root，不要自行改设计。

## 2. 仓库结构

```
dsh-ssh-remote/
├─ package.json          # 版本、脚本、依赖（xterm 包按精确版本锁定）
├─ lib/                  # 主机侧 Node ESM
│  ├─ index.js           # 插件入口：构造 manager/pool，注入路由与钩子
│  ├─ routes.js          # 路由注册总表（顺序敏感，具体路径在前）
│  ├─ store.js           # 状态与迁移（v3）
│  ├─ errors.js          # 错误目录 + PATTERNS
│  ├─ ssh.js             # SSH 连接池、PTY、-R 转发、线路切换
│  ├─ targets.js         # ssh/本地 wsl/docker 统一后端
│  ├─ native.js health.js
│  ├─ routes/            # 路由模块（hosts/workspaces/files/misc/plugins/…）
│  ├─ bridge/ local/ remote/ ssh/ sync/   # 各领域实现
│  └─ client/            # 浏览器半：分片源码，构建成 lib/client.js + 按需分块 lib/client.xterm.js
│     ├─ 00-header.js … 90-apply.js 99-footer.js
│     └─ NN-styles*.js   # 样式分片（addCss）
├─ scripts/              # build-client.mjs、classes.mjs、docs-errors.mjs 等
├─ packages/             # 拆分插件包：host-core（core service）、client、terminal、files；各有 vendor/ 生成副本
├─ test/                 # node:test 单测与门禁测试
├─ docs/                 # 0.5.0-spec.md、0.6.0-plan/acceptance、plugin-architecture、core-service-contract、BACKLOG、release…
└─ analysis/             # 本机分析工件（gitignore，不进 npm 包；optimize/reports 存各波报告）
```

- 客户端是**文本分片拼接**：每个 part 第一行必须是 `// part: <name> -- <concern>`；构建只剥这一行。编号顺序即拼接顺序，**不许改号**（0.5.0 的编号表在规格 M 章）。
- 产物是**两个** classic script：`lib/client.js`（首屏，当前 860,960 B / gzip 约 194 KB）与 `lib/client.xterm.js`（终端 vendor 按需分块，当前 292,328 B / gzip 约 68.7 KB；上限见 §11）。主包通过 `window.__ModuleLoader__` 注册、factory 里只有一个同步 `require`；分块由 `// @vendor-chunk: <file>` 标记生成（当前只有 `05-vendor-xterm.js` 用它，把 `@vendor:` 的 xterm UMD 移出主包），分块体用 `window.__ModuleLoader__.load({ id, chunk: 'client.xterm.js', factory })` 注册，Host 从主包同目录按 `?rev=` 精确匹配提供。
- 分块的加载路径：新版壳用模块系统官方接口 `require.async('./client.xterm.js')`；没有 `require.async` 的旧壳用启动图 `window.__DSH_BOOT__` 推导同款 URL、以普通 `<script>` 加载（分块脚本同时挂一个全局兜底，两种路径拿到同一个对象）；都失败时终端视图显示「加载失败 + 重试」，插件其它功能不受影响。聚合包 `packages/client` 构建仍**内联** xterm vendor（继续可用、不发分块请求），所以它没有自己的分块文件。Wave 6 起等待有 **20 s 有界超时**（超时只改状态、不取消底层请求，之后成功仍自愈）；失败/等待中的终端 tab 订阅页面级 `onTerminalVendorReady`，同页其它 tab 或重试成功后自动重挂载，重试经 `terminalVendorRetryLoad()` 丢弃悬挂单飞槽位并真正重发。
- **产物与生成物不手改**：`lib/client.js` 与 `lib/client.xterm.js`（`npm run build:client`）、`packages/{terminal,files}/client.js`（各自 `scripts/build-client.mjs`）、`packages/client/client.js`（`packages/client` 包内 `npm run build`）、`packages/*/vendor/**`（对应包目录 `npm run vendor`）。`npm run verify` 会重建后逐字节比对（根两产物原地重建，发现不一致就还原并失败；拆分包重建到临时目录）；源码改了却没重建时，会在慢测试之前失败并打印重建命令。

## 3. 常用命令与适用范围

| 命令 | 作用 | 谁在什么时候跑 |
| --- | --- | --- |
| `npm run build:client` | 拼接客户端 + 生成按需 xterm 分块（`lib/client.xterm.js`） | 改 `lib/client/*.js` 后（每个功能） |
| `node --check lib/client.js`（分块再 `node --check lib/client.xterm.js`） | 产物语法检查 | 每次 build 后 |
| `npm run check` | 全仓语法门禁（`lib/`、`bin/`、`scripts/`、`packages/`；跳过 `vendor/` 与生成产物，校验分片首行；`test/gate-*.test.mjs` 也提前在这里解析） | 大范围改动后先跑（比 verify 快） |
| `npm run styles` | 类名门禁（`scripts/classes.mjs`：正向=引用类要有规则，反向=样式不能有死类） | 改样式/组件后 |
| `npm test` | 单测 + i18n 对齐/客户端 key + 裸颜色门禁 | 每个功能完成 |
| `npm run docs:errors` | 生成 `docs/errors.md` | 改 `lib/errors.js` 后 |
| `npm run verify` | 10 道门禁（顺序见下方规则） | 功能完成；集成后必须重跑 |
| `npm run scan` / `doctor` | 环境/安装诊断 | 排查问题时 |
| `npm run e2e:fake` | 假 SSH/loopback 端到端（15 场景，无需真机与凭据） | 改远端栈/传输/终端时；CI 在 ubuntu+windows 跑 |
| `npm run e2e:live` | 真机/本机 sshd 冒烟 | **仅集成后**（M7） |
| `npm run e2e:bridge` | 手机桥接冒烟 | **仅集成后**（M7） |
| `npm run e2e:lock` | 锁相关并发测试 | 仅集成后 |
| `npm run pack:check` | npm 包内容/体积审计 | **仅发布前** |
| `npm run reload` | 本机 DSH 热重载（base 自动发现 `--base` → `$DSH_BASE` → `$DSH_WEB_URL` → 旧默认 3082；支持 `--dry-run`/`--help`；桌面 `browserAccess=false` 时 403，脚本会打印修复路径） | 集成联调时由 integrator 用 |
| `npm run repack` | 本机 DSH 重打包 | 集成联调时由 integrator 用 |

规则：

- 单功能（per-WP）最低门禁：`npm run verify`（或至少 `npm test`）+ 涉及客户端时 `build:client`/`node --check`/`styles`。
- `npm run verify` 的 10 道门禁按 fail-fast 顺序：全仓语法（含 `test/gate-*.test.mjs`，当前 139 个文件）→ 根**两产物**（`lib/client.js` + `lib/client.xterm.js`）新鲜度与各自体积上限 → 拆分包产物新鲜度 + 各自上限 → 错误表 → 样式（双向）→ fire-and-forget → timers → 测试套件（含测试 corpus 下限与 TAP 计数下限）→ tarball 泄漏 → tarball 体积（上限是字面值 pin）。改 `lib/client` 或 `packages/*/client` 分片后先各自重建，否则会在慢测试之前红并打印重建命令。
- `e2e:live`、`e2e:bridge`、`e2e:lock`、`pack:check`、跨设备手动验收**只在集成阶段**跑；`e2e:fake` 是 loopback 假后端（不碰真机/凭据/外网），可随时用来回归远端栈，CI 每轮都跑；子 agent 不因没跑 e2e 而阻塞。
- **root 决策：`e2e:fake` 不并入 `verify`。** CI 在 ubuntu+windows 各两个 Node 版本的 4 个 leg 里显式跑它（`ci.yml` 注释写明 verify 套件必须保持 host-free），本地 verify 引入 socket/子进程会增加 flake 面；它仍是改远端栈/传输/终端后要自觉跑的门禁。
- 不执行 `npm publish`、`git push`、`npm install`（依赖已锁定；需要新依赖先问 root）。
- 测试失败不许靠改测试通过；先判断是代码错还是测试过时，拿不准问 root。

## 4. 客户端构建与样式规则

- **永不手改 `lib/client.js`。** 只改 `lib/client/*.js` 再构建；`lib/client.js` 是产物、可随时重建。
- xterm vendor **不进主包**：`05-vendor-xterm.js` 是手写加载器（不再含 vendor 正文），vendor 正文由构建期 `// @vendor-chunk:` 标记写进 `lib/client.xterm.js`；分块是生成物、整文件进 timers 审计白名单（`lib/client.xterm.js`），而 05 已移出白名单、按普通手写代码审计。改加载/降级路径要有对应 W 任务和回归（`test/0.6.0-xterm-chunk.test.mjs`、`test/gate-client-chunk.test.mjs`）。
- 产品代码里不出现 `#rrggbb`、`oklch(` 等裸颜色（样式分片）。唯一白名单：终端 ANSI 变量（选择器/变量名含 `ansi`）与 `(box|text)-shadow` 规则。`var(--token, #fff)` 这种兜底也算违规。
- 颜色/圆角/字体只用 DSH token：`--dsw-alias-*`、`--dsw-radius-*`、`--dsw-font-*`。具体白名单看规格 A.3。
- 控件优先用 `@deepseek-ai/dsh-client-ui-primitives`（经 35 的包装组件），不要手搓按钮/输入框/弹层的视觉骨架。
- 新样式放独立样式分片并用 `addCss(text, id)`；`30-styles.js` 由 design-system 独占。
- 类名前缀 `sshR-`（历史 `rem-` 保留）；`npm run styles` 现在**双向**：所有 client 分片（根 + 三个拆分包）引用的类必须有规则，样式里已无引用的类会红。已知死类只能进 `scripts/classes.mjs` 的 `KNOWN_DEAD_CLASSES` ratchet（条目不再死也会红）；拆分包里逐字复制聚合样式表的分片按 `VERBATIM_STYLE_PARTS` 整文件豁免。
- 中英文必须成对新增：在功能 part 里 `Object.assign(DICT.zh, {...})` / `Object.assign(DICT.en, {...})`；`10/11/12-i18n-*` 默认不许改（整体删除功能、root 显式授权的死 key 清理、以及 0.6.0 已授权的一次性 `12` 语言判断重构见 §6；`12` 的 `normalizeLang`/`isEnglishUi` 是客户端唯一语言判断出口）。`test/i18n-parity.test.mjs` 抓单边 key；`test/i18n-client-keys.test.mjs` 抓 `t('字面量')` 在有效字典（基础字典 + 各 part 的 `Object.assign` 补充）里缺失、以及基础字典重复定义 key。
- 空态、错误态、loading、hover/active/focus/disabled 都要有；不写 `outline:none` 且无替代。

## 5. 错误码规则

- 新错误一律进 `lib/errors.js` 的 `ERROR_CATALOG` **并补 `PATTERNS`**（用于把底层报错归类），写中文/英文文案与 `retryable`。
- 改完跑 `npm run docs:errors` 重新生成 `docs/errors.md`；生成文件有 diff 才算完成。
- 抛错带 `code`；UI 显示错误码 chip + 人话 + `hint`；不要只抛裸字符串，也不要只显示 code。
- 已有错误码不改文案/不改匹配规则，除非修 bug 并同步文档。
- 0.5.0 新增的错误码见规格 L 章：14 个已全部落地（含 `known-host-not-found`），不要重复添加已存在的码。0.6.0 迭代又补了 `file-missing`、`file-is-directory`、`edit-not-found` 三个文件类码（目录现共 55 码）。
- 英文兜底文案集中在 `lib/client/20-api.js` 的 `FAILURE_EN`，必须与 `ERROR_CATALOG` 全量一一对应（当前 55 条 = 55 码）；新增或改名错误码时同步，`test/0.6.0-client-error-locale.test.mjs` 会抓。

## 6. 写作用域纪律

- **一个文件同一时间只有一个 owner 在写。** 在共享任务里声明 `write_scopes`（仓库相对路径）。
- 共享文件只有指定 owner 能改：
  - `lib/index.js`、`lib/routes.js`、`lib/client/90-apply.js`、`package.json`、`scripts/*` → **integrator**
  - `lib/client/30-styles.js`、`lib/client/35-ui-primitives.js` → **design-system**
  - `lib/store.js`、`lib/ssh.js`、`lib/errors.js`、`lib/routes/support.js`、`lib/routes/hosts.js` → **core-foundation**
  - `lib/client/10/11-i18n-*.js` → 没人能改（只能由功能 part 补 key）；`12-i18n-lang.js` 默认只读，只有 root 逐次授权的语言判断重构可动（见下面例外③）
  - **例外（都须 root 逐次显式授权）**：① 整体删除某个功能时，可在一次任务中删除该功能留下的失效 key（0.5.0 删除「打开远程 DSH」浏览器镜像即属此例）；② 死 key 清理同样属于例外（0.6.0 优化迭代在 i18n-01/07/10 任务里删除 172 对死 key、去掉重复定义、修正 7 条英文值，是唯一一次已授权先例）；③ 0.6.0 优化迭代还经 root 授权一次性重构了 `12-i18n-lang.js`（新增 `normalizeLang`/`isEnglishUi`，供语言标准化与英文错误判定），同批把 `test/i18n-parity.test.mjs` 改为导出共享扫描器 `collectDictionaries` 供 `i18n-client-keys` 复用；`10/11` 仍冻结。三种情况都仍不许借此改名/改文案/加 key。
- 其它文件按规格 M/N 章的 owner 表；表里没有的文件默认 integrator。
- 生成物（`lib/client.js`、`lib/client.xterm.js`、`packages/*/client.js`、`packages/*/vendor/**`）不属于任何 owner，只能由构建/vendor 脚本重建；不要手改产物来“修”门禁。
- 不跨任务“顺手修”别人的文件；发现 bug 写进汇报，由 root 派任务。
- 构建脚本、格式化、批量替换会覆盖并发编辑：动共享文件前先确认没有别的 agent 正在写。

## 7. 品牌与文案

- 面向用户的正文（UI 文案、README、CHANGELOG、文档、提交说明）**不出现 ZCode**。
- 允许保留 ZCode 的地方只有**兼容标识符**：旧环境变量 `$ZCODE_HOME`、旧目录 `~/.zcode`、迁移标记 `zcodeImportDone`、旧 store 默认值/内部 id。改这些会破坏老用户迁移。
- 插件 id / npm 包名保持 `@looooong/dsh-ssh`；界面统一叫「SSH 远程」。
- 文案用短句、说人话；中文不夹英文动词；错误提示给下一步动作。
- 不在代码/文档里写内部路径、密钥、真实主机名、个人账号。

## 8. 发布流程

版本线：0.5.x（`0.5.0-beta.1`/`beta.2` 从未发布，工作并入 0.6.0）→ 0.6.0 预发布 `0.6.0-next.N`（`next.6` 已公开发布到 npm `next`）→ 正式版 `0.6.0`。只有 root 执行发布。

1. 发布前：`npm run verify` + `npm run build:client` + `npm run pack:check` 全绿；`docs/errors.md` 无 diff；CHANGELOG 更新；版本号只改 `package.json`。
2. 首选 OIDC 可信发布（本机已配置的流程）；失败才回退 `npm stage publish` + 用户在浏览器里审批。
3. **不执行 `npm logout`**；**不碰 2FA/TOTP**；不索要、不记录用户的一次性验证码。需要人工审批时，让用户自己在浏览器完成。
4. 发布成功后打 tag、写 GitHub Release（用 CHANGELOG 内容）；失败保留现场，先查原因再重试，不反复重试。
5. 详细清单见 `docs/release.md`；发布步骤有疑问先问 root，不自行改流程。

## 9. 当前版本契约

- 功能契约基线仍是 0.5.0：字段、路由、文件编号、owner、验收以 `docs/0.5.0-spec.md` 为准；`package.json` 当前版本是预发布 `0.6.0-next.6`，0.6.0 迭代只加向后兼容的特化/优化，增量记录在同一文件 §0.7 与附录 B。
- 不做清单与已否决项在 `docs/BACKLOG.md`；不要把 BACKLOG 里的东西偷偷塞进 0.5.0。
- 规格与代码冲突时：规格优先；但若规格本身矛盾/不可实现，停下来问 root，由 root 改规格并通知所有受影响 agent。
- 0.5.x 稳定化（2026-11-26 批准）以 `docs/0.5.0-spec.md` §R–W 与 `analysis/0.5.0-baseline/baseline.md` 为准；任务板 M1–M6 优先于本节的旧“不要改”清单。
- 已完成、不要再改的基线（保持）：`store v3` 的版本号与迁移骨架、14 个新错误码（含 `known-host-not-found`）、`05-vendor-xterm.js`（0.6.0 W4 起是**手写加载器**，vendor 正文已移入按需分块 `lib/client.xterm.js`；改它按 W4 的加载器契约走）、`31-styles-vendor.js`、`classes.mjs` 多样式支持、`test/i18n-parity.test.mjs`（0.6.0 经 root 授权改为导出共享扫描器，属那次授权的一部分，不改变“改它需 M 任务”的要求）、`test/no-hardcoded-colors.test.mjs`、`test/store-v3.test.mjs`。改这些必须有对应 M/W 任务，否则不许动。
- **0.5.x 重新打开的文件（只在 M1–M5 任务授权内改，禁止“顺手重写”）**：`lib/client/86-row-decoration.js`、`lib/client/87-hover-patch.js`、`lib/terminal.js` + `lib/routes/terminal.js`、`lib/ssh.js`、`lib/forwards.js` + `lib/routes/forwards.js`、`lib/host-metrics.js` + `lib/routes/metrics.js`、`lib/editor.js` + `lib/routes/files-extra.js`、`lib/native.js` 的显示字段、`lib/store.js` 的显示字段迁移。设计系统 `30-styles.js`/`31-styles-base.js`/`35-ui-primitives.js` 只允许新增 token/控件或 bugfix，导出名与既有 props 仍冻结。
- **0.5.0 已删除、不许加回来**：远程 DSH 浏览器镜像（`lib/view.js`、`lib/ssh-forward.js`、`/ssh-remote/workspaces/view*`、`lib/client/88-view.js`、`view-*` 错误码、overview 的 `view` 字段、工作区 `viewPort`）。用户明确否定该交互；如需远程界面，先在规格附录 B 立新设计。
- **0.6.0 迭代已删除、不许加回来**：`55-panel-nav.js` 的 `panelNavListeners`/`subscribePanelNav`/`emitPanelNav` 订阅总线。跨 part 导航直接调用 `navigatePanel`/`openPanel`；`test/0.6.0-a11y-opt.test.mjs` 会抓旧总线符号。

## 10. 汇报格式（子 agent → root）

1. 任务 id 与一句话结果。
2. 改了哪些文件（仓库相对路径），每个文件一句说明。
3. 跑了哪些命令、结果（通过/失败 + 关键输出）。
4. 与规格的偏差/新增决定（没有就写“无”）。
5. 遗留问题、风险、需要 root 决策的点。

## 11. 0.5.x 稳定化门禁（2026-11-26 起）

- 0.5.x 稳定化基线：分支 `stabilize/0.5.0`、提交 `22bc143`（`analysis/0.5.0-baseline/baseline.md`），`main` 保持 0.4.1 可回退；当前迭代分支为 `iter/0.6.0`。
- M0–M3 期间**停止一切新功能**；新想法只写 `docs/BACKLOG.md`，不进本轮。
- P0 一票否决：任一 8h soak 出现 `non-appended Match`、重复 step、未关闭 turn/step、全量重放，立即停线回 M1。
- 任何桥接/状态机改动必须先有失败测试或复现脚本；禁止改测试通过。
- 用户可见表面（DOM/截图/复制/aria/`/health`/诊断）不得出现 `anchors/`、`ws-`、`nativePath` 或本机绝对路径。
- 本地 API 防跨站与 DNS 重绑定：写方法与有副作用的 GET 必须过 Origin/Sec-Fetch-Site（403 `origin-rejected`）；**所有请求**都必须过 Host 归属围栏（`localhost`/`127.0.0.1`/`[::1]`/IP 字面量或 `trustedHosts` 声明的 authority，否则 403）。**用户配置来源只有两个**：环境变量 `DSH_SSH_TRUSTED_HOSTS`（逗号分隔裸 `host` 或 `host:port`）与宿主启动参数 `dsh web --trusted-host <域名>`（每请求读取宿主 `connection.trustedHosts` 合并）；插件选项 `trustedHosts` 只是程序化集成/测试入口，`lib/index.js` 的 `apply(ctx)` 不接收插件配置，profile 的插件选项**不是**用户配置来源。拆分包在 Web 模式下同样会可选接入宿主 `connection`，这两个来源对 split 路由同样生效（Wave 5B）。新增路由必须走 `lib/routes.js` 的公共注册（自动套上围栏）；拆分包 carrier 的镜像守卫要有 parity 用例（`test/0.6.0-w4-splitsec.test.mjs`），改任一侧都要同步另一侧并让 parity 门禁过。
- 客户端新增 timer/observer/listener/retry 必须有 disposer；禁止裸 `setInterval` 无清理（`scripts/audit-timers.mjs` 机械执行，覆盖 `packages/`）。xterm 分块 `lib/client.xterm.js` 是生成物、整文件进白名单；`05-vendor-xterm.js` 已移出白名单、按普通手写代码审计。
- 游离 rejection / 未处理 `.then` 必须有处理器（`scripts/check-fire-and-forget.mjs`，覆盖根与拆分包；Node 15+ 未处理 rejection 是致命错误，一条就能杀掉整个 DSH 进程）。
- `t('字面量')` 的 key 必须中英都有定义（`test/i18n-client-keys.test.mjs`）；错误码必须有英文兜底句（`FAILURE_EN` 与 `ERROR_CATALOG` 全量对齐）。
- 产物门禁：根**两产物**（`lib/client.js` + 按需分块 `lib/client.xterm.js`）与三个拆分包 client 产物必须与源码重建逐字节一致，且不超体积上限——根 bundle **1,000,000 B**、分块 **320,000 B**（`scripts/verify.mjs` 的 `BUNDLE_LIMIT`/`CHUNK_LIMIT`；W4 由 1,258,291 收紧，腾出来的空间不允许被悄悄用回去），拆分包 files **196,608 B** / terminal **376,832 B** / client **1,258,291 B**（`scripts/verify-package-budgets.mjs`）。npm tarball 有文件数/packed/unpacked 上限，且上限是**字面值 pin**：调大必须先让 `test/gate-tarball-budget.test.mjs` 红、属评审可见的预算变更，不能为过门禁而调。
- 测试数以 `npm run verify` 内的测试门禁输出为准（`node --test "test/**/*.{cjs,mjs,js}"`，glob 锚定 `test/`，不扫 `analysis/`）；历史快照数字不再当作当前结果。测试门禁有下限防「假绿」：套件 `tests >= 2600`、`skipped <= 15`；静态 corpus 文件数 `>= 185`、断言数 `>= 12,000`、静态 skip 点 `<= 15`；另有 42 个必需回归文件（Wave 4 回归 + gate 测试 + Wave 5B 新增 + Wave 7 新增 25 个）的逐文件存在性/测试数/断言数下限（`verify.mjs` 的 `REQUIRED_TEST_FILES` 与 `gate-test-floors` 各一份字面量 pin）；断言计数先剥注释、零断言文件直接红（Wave 5B）。把红测试改成 skip、注释断言或删测试文件都会红（`test/gate-test-floors.test.mjs` pin 住这些数字）。
- 每个任务完成时附：命令与结果、bundle 变化、影响面、未覆盖风险。
- 最终统一验收按 `docs/0.5.0-spec.md` §W 执行；中途不要求用户分段验收。
- 不执行 `npm publish`、`git push`、`npm install`；`e2e:live|bridge|lock`/`pack:check` 只在集成/发布阶段由 root 派发，`e2e:fake` 可在本地随时跑。

## 12. 多插件架构规则

本仓库必须按一个 monorepo、多套可独立启用 DSH 插件包演进。完整边界和迁移步骤见 `docs/plugin-architecture.md`。

- `@looooong/dsh-ssh` 保留为兼容入口和聚合包；拆分包覆盖完整功能前，不把它改成空壳，不改现有路由前缀、状态文件、远端协议、CLI 命令或已推送 tag。
- 当前已有迁移占位包为 `packages/host-core`（`@looooong/dsh-ssh-core`）、`packages/client`（`@looooong/dsh-ssh-client`）、`packages/terminal` 和 `packages/files`；它们的 Host 侧与 files 的 Client 半均已落地（见下），但都还没有真实 profile 独立安装/激活验收，因此仍不代表可以替代聚合包。host-core 已改为组合 shared runtime + 最小 v1 facade，不再委托完整 legacy Host apply，并**已同时提供 `terminal` 与 `files` 两个 capability**（`capabilities` 由适配器是否传入决定：传了就是 `{"terminal":true,"files":true}`，没传 files 适配器才是 `{"terminal":true,"files":false}`——`files: false` 是能力缺失时的降级值，不是当前默认值）：terminal 侧是 `terminal-access.js` 私有 PTY 适配器，files 侧是 `files-access.js` 私有适配器 + `sftp-primitives.js`（后者是 vendored `sftp-io.js` 之上的薄封装，不再维护第三份 SFTP 实现），两者都经 facade 只读透传。core 还**自己持有 `/ssh-remote/jobs`**（`jobs-route.js`，按契约 §18 决策 1 归 core 而非 files），core 自有路由数 = 1；`route-carriers.js` 现在镜像 legacy `lib/routes.js` 的 Host 归属围栏（parity 门禁用例防漂移），files 包 `routes.js` 的 7 个失败出口已统一为 6 字段脱敏 DTO（Wave 7 H-5）。`packages/client` 仍是完整 monolith UI（从根 `lib/client/*.js` 拼出，只换 Loader module id），并**仍内联 xterm vendor**（没有按需分块，与根两产物形态不同）。三个包（host-core、terminal、files）对根 `lib/` 的依赖已改为包内生成式 `vendor/`：`scripts/vendor-packages.mjs` 从各包显式入口清单求根 `lib/` 的传递闭包，按与 `lib/` 相同的相对布局生成；每个 vendored 文件 = 一行 ASCII banner + 与源文件逐字节相同的正文；改了根 `lib/` 后要在对应包目录跑 `npm run vendor` 重新生成，`test/vendor-freshness.test.mjs` 逐字节校验防漂移；当前共 38 个文件（host-core 30、terminal 4、files 4；terminal/files 新增 `util.js` 供日志与错误体脱敏复用，host-core 的 `sftp-io.js` 供 files 适配器复用），正文合计 **675,875 B**（含 banner 实测 679,469 B）。terminal 的 Host 侧（`manager.js` PTY 管理器 + 7 条 `/ssh-remote/terminal` routes，经 `core.routes.register('@looooong/dsh-ssh-terminal', …)` 注册）与 Client 侧（`client/` 10 个分片 → 自包含 `client.js`，唯一 Loader module，右侧栏 tab + xterm 视图 + 轮询调度器）均已迁移。files 的 Host 侧也已迁移、**不再是 dormant no-op**：`editor.js` 是 `lib/editor.js` 的移植、`transfer.js` 是 `lib/transfer.js` 的移植、`routes.js` 是 21 条 `/ssh-remote/{remote,local,files,transfer}` 路由的移植（**不含 `/jobs`**）、`index.js` 是与 terminal 同形的入口（按 capability 接线，以冻结 owner id `@looooong/dsh-ssh-files` 注册）。terminal 与 files 都已带 `locale/en.json`、`locale/zh.json`、`icon.svg`、`docs/DETAIL.md`、`docs/preview.svg` 展示资源与对应 scaffold 测试。files 的 **Client 半也已迁移**：`packages/files/client/` 18 个分片 → 自包含 classic-script `packages/files/client.js`（**191,438 B / 4,341 行**（非空行；含空行 4,610 行）；构建期按类名证据**规则级**裁剪复制来的聚合样式（Wave 4B 起不再按行），源分片仍与聚合逐字一致，产物上限 196,608 B、余量仅 5,170 B；唯一 Loader module `@looooong/dsh-ssh-files`），注册 2 个 tab 类型（`ssh-remote-files`/`ssh-remote-file`）与 4 个 sidebar slot（`sidebar.right.pane.tab` 与 `sidebar.right.pane.tab.title` 各 2 个）以及文件 tab 关闭处理器，提供客户端服务 `sshRemoteFiles`（`open`/`parseAddress`/`address`）并导出 `open`，由 `test/files-client-static.test.mjs`（14）与 `test/files-client.test.mjs`（11）覆盖。**保留的真实限制**：① split 模式下 files 还没有 UI 入口——聚合里调用 `openWorkspaceFiles` 的侧栏按钮在 `50-panel-store.js`、`86-row-decoration.js`（属聚合桶，split 不加载），目前只能由宿主调用导出的 `open` / 客户端服务；② 拆分包拿不到后端平台推送，`useBackendPlatform()` 恒返回 `''`，`supportsWsl()` 只能退回浏览器 UA 判断，与聚合不等价；③ files 只搬了 `pollFailure` 链，没搬 W9-2 的全局 unhandled 监听/提示；④ 三个包都没有真实 profile 独立安装/激活验收（结论来自单测、静态门禁与 vm 沙箱）。
- 三个拆分包 client 产物的当前尺寸与硬上限：files **191,438 / 196,608 B**（余量仅 5,170 B / 2.63%，最紧，后续增长先做预算评审）、terminal **358,597 / 376,832 B**（余量 18,235 B / 4.84%）、`packages/client` **1,197,341 / 1,258,291 B**（余量 60,950 B / 4.84%），见 `scripts/verify-package-budgets.mjs`；`npm run verify` 会把它们重建到临时目录逐字节比对，再查上限与余量。上限是预算变更，不能为了变绿而调。
- 目标能力包沿用已有的 core、terminal、files 名称，另规划 devices、workspaces、forwards。`@looooong/dsh-ssh-client` 是迁移期独立 Client 包；其终态职责待 root 决策，当前架构文档只记录占位现状和待定事项。不得把它视为 core Host 或其他 feature package 的替代品。core 提供状态、凭据、SSH/Target、远端运行时和公共错误/API；功能包依赖 core，core 不依赖功能包。
- 在实现或调整占位包依赖前，先统一 service name、API contract、必需/可选依赖与激活顺序；占位代码中的临时 service key 不构成正式接口。
- 同一个 profile 只能运行 legacy 单体或 split 组合中的一种。禁止同时激活旧单体和拆分包，以免重复路由、轮询、原生 workspace 投影、Agent hook 或状态写入。
- 每个独立包必须有自己的 bundle patch、唯一 Loader row、Host 生命周期和 cleanup；有 UI 时还必须有唯一 Client module、locale、图标/详情资源和明确 slot owner。不得依赖另一个包的 Client 词法变量、DOM 或 stylesheet。
- 跨包协作只能通过显式、最小、可版本化的 Host service/事件/slot contract；不得直接访问其他包的 manager 私有 Map 或 Store 可变字段。服务提供者和消费者的 isolate realm 必须一致，具体运行时 API 在实现前通过 Inspect 或已安装源码核实。
- 拆包必须先抽 core facade，再落地已有 terminal、files 包，然后迁移 devices；forwards 包可在 core contract 稳定后按独立任务加入，workspaces/bridge 最后迁移。每个阶段保留兼容行为、路由清单、状态 schema 和 disposer 测试。
- 没有失败复现、API 契约和 root 任务授权时，不得改写 package 结构、构建脚本或客户端分片编号；`lib/client.js` 只能由构建生成，不能手改。
