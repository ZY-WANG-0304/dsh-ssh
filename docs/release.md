# 发布清单

本插件以 npm 包加 dsh bundle patch 的形式分发。发布前逐项打勾，任何一步失败就停下，不要带着已知红灯发版。发布动作只由 root 执行；子 agent 只准备材料、跑只读门禁。

## 0. 版本与目标

| 版本 | 阶段 | 发布目标 |
|---|---|---|
| `0.4.1` | 已发布 | 2026-12-04 时点是 `latest`；**2026-12-12 起 `latest` 已前移到 `0.6.0`**，`0.4.1` 只作历史版本保留 |
| `0.6.0-next.0` | 未发布 | tag `v0.6.0-next.0` 已推，`publish.yml` 在 `npm ci` 因 EALLOWREMOTE 失败；不改写已推 tag |
| `0.6.0-next.1` | 未发布 | tag `v0.6.0-next.1` 已推；Ubuntu / Node 24 的 `npm run verify` 在四个 `-R` 转发测试超时，未执行发布；根因及修复记录见 CHANGELOG next.2 |
| `0.6.0-next.2` | 未发布，CI 失败 | tag 已推；`publish.yml` 两次都在 `npm run verify` 的 `npm pack --dry-run --json` 解析处失败；发布步骤未执行，`latest` 仍为 0.4.1 |
| `0.6.0-next.3` | 未发布，npm registry 拒绝 | tag 已推；GitHub publish workflow 从 `npm ci` 到 dist-tag 推导的门禁均通过；`npm publish` 收到 E404 `Not found or you do not have permission to access it`，next.3 未发布，npm dist-tags 仍仅 `latest: 0.4.1` |
| `0.6.0-next.4` | 未发布，npm 发布失败 | tag 已推；含侧栏远程设备图标修复；发布前门禁通过，最后的 `npm publish` 失败；`latest` 未变 |
| `0.6.0-next.5` | 未发布，npm 发布失败 | tag 已推；移除 `registry-url` 后仍在发布步骤失败，不能将该调整写成已证实修复 |
| `0.6.0-next.6` | 预发布，已公开发布 | root 核对公开 registry：`next: 0.6.0-next.6`，`latest: 0.4.1`；公开包 `gitHead` 对应原不可变 tag `9f207f7`。direct run `47287972769` attempt 2 的 E403 与 stage run `47299577624` 成功记录保留；当时公开发布来源仍待核对，不能据此称 direct OIDC 已修复（**该结论只对 2026-12-04 时点成立；2026-12-12 直连 OIDC 已实测成功，见 §0.5**） |
| `0.6.0` | 正式版，已公开发布 | **`latest` 已指向 `0.6.0`**（2026-12-12，tag `v0.6.0`，gitHead `a4e1823`，run `48929514573` 一次通过；`dist-tags` 现为 `latest: 0.6.0` / `next: 0.6.0-next.6`，`latest` 由 `0.4.1` 前移）。备注：真机断网恢复与 8h soak 未执行；拆分包真实 profile 激活未验收 |

- `0.5.0-beta.1` / `0.5.0-beta.2` 从未发布到 npm，也不会再发布；0.5.x 的工作并入 `0.6.0` 之前的历史段。2026-12-04 root 最新核对的 npm 公开版本为 `0.0.0-stage`、`0.4.0`、`0.4.1`、`0.6.0-next.6`；dist-tags 为 `latest: 0.4.1`、`next: 0.6.0-next.6`（**2026-12-04 时点快照；2026-12-12 起 `latest` 已是 `0.6.0`，见 §0.5**）。
- **iter/0.6.0 优化迭代（已随 `0.6.0` 正式版发布，2026-12-12；迭代期记录时点 2026-12-08）**：`0.6.0-next.6` 之后的 Wave 1–7e 性能/稳定性/安全/门禁改动已并入 `0.6.0` 正式版，`package.json` 版本为 `0.6.0`，CHANGELOG 顶部段已改成 `0.6.0（正式版，2026-12-12）`；详见 CHANGELOG 与 `analysis/optimize/reports/`。**Wave 4 含两处对外行为变化，发布说明必须写**：① Host 归属围栏（SEC-10）——用自定义域名/反向代理访问面板的部署升级后读写都会 403，需显式声明受信任域名（见 §8 升级注意）；② 终端 xterm vendor 改为按需分块，旧壳降级路径与真机 Network 200 尚未验收（BACKLOG）。**Wave 5B 是对外修复波**：修复分块热重载重复执行、构建/verify 原子性、拆分包 carrier 写守卫用例、split Web 模式 `connection` 注入、files 关闭态失败二次抛错、`file-missing` 误伤与 SEC-08 fallback 等，不新增路由/字段/错误码，发布说明只需在「已知限制」里补 Wave 5 新增项（BACKLOG B-58…B-66）。**Wave 6 也是对外体验修复波**：终端引擎分块加载加 20 s 有界超时、失败 tab 由页面级通知自动恢复、重试真正重发，`terminal.engineHint` 中英文案改正；不新增路由/字段/错误码，发布说明只需把「已知限制」里 B-58 换成残余 B-59（HMR/首屏首次加载失败仍需刷新）。**Wave 7/7d 含对外行为变化，发布说明必须写**：真实 DSH 下设计系统控件判据修正（插件恢复宿主控件观感、不再每页打降级警告）；插件语言默认跟随 DSH 界面语言（设置页新增「语言」栏）；写操作失败回滚内存、并发写失败不再覆盖已成功写入；Host 与拆分包日志/错误体脱敏、files 的 `/remote/*`、`/local/*` 失败体冻结为与单体同形的 6 字段；旧壳分块请求级超时、终端/文件 tab 注册有界重试、终端轮询可见性恢复等体验修复。已知限制补 B-67…B-72（B-65 关闭）。
- **next.3 历史结果**：tag 已推。GitHub publish workflow 的 `npm ci`、`npm run verify`、tag/version 校验、`pack:check` 与 dist-tag 推导均通过；最终 `npm publish` 被 npm registry 拒绝，错误为 E404 `Not found or you do not have permission to access it`。这只能确认 registry denial，不能单凭该响应断定具体配置原因。核对结果：`npm view` 只列 `0.0.0-stage`、`0.4.0`、`0.4.1`，dist-tags 仅 `latest: 0.4.1`；`npm owner ls @looooong/dsh-ssh` 报维护者 `looooong`；本环境 `npm whoami` 为 E401，没有已认证 npm 账号。next.3 未发布、`latest` 未改变。代码与测试修复已完成，另一个使用 `npm@latest` 的 Ubuntu / Node 24 诊断运行 verify 通过。当时 Trusted Publishing、账号或权限配置仍需核查，也可走 staged publishing 并由用户在浏览器审批；**以上仅为 next.3 历史记录**，当时 next.6 的明确 OIDC 权限拒绝与 root 本轮 registry 核对见下方。
- **next.6 状态与诊断更正（2026-12-04）**：远端 `main` 已快进到 `v0.6.0-next.6` 对应发布提交 `9f207f7`。run `47287972769` attempt 1 在 `npm publish` 失败；用户随后在 npm Trusted Publisher 的 Allowed actions 中允许 `publish` 和 `stage`，root 通过 GitHub API 重跑 attempt 2。发布前门禁全部 success，真实官方日志明确记录：

  ```text
  npm error code E403
  npm error 403 Forbidden - PUT https://registry.npmjs.org/@looooong%2fdsh-ssh - OIDC permission denied for this action
  ```

  已确认该次 OIDC 直接发布（direct action）请求被权限拒绝；具体 npm 配置为何未生效仍未确定，不推断某个配置项就是根因。该次 direct 发布未成功，后续公开状态见下。撤回「npm Trusted Publishing 只接受默认分支 tag」的强制断言；同源后仍失败，不能将默认分支合并写成已证实修复。`registry-url` 调整、`always-auth` 警告、旧的 `npm whoami` 失败或不同 `oidc-doctor.yml` 工作流的认证失败仍不能替代本次 `publish.yml` 的实际证据。
- **stage 已成功（2026-12-04；历史记录）**：root 按 §5 第 5 步从 `main` 的 `publish.yml` 手动 stage，检出不可变 `v0.6.0-next.6`。[run `47299577624`](https://github.com/longguanhong0755/dsh-ssh/actions/runs/47299577624) 的 job `144927461671` 全部步骤 success；npm 官方日志为 `+ @looooong/dsh-ssh@0.6.0-next.6 (staged with id 4f8d3280-218c-4f61-9e07-acc596457834)`，并确认 staged with tag `next`。root 暂存后的首次公开 registry 查询当时仍仅列 `0.0.0-stage`、`0.4.0`、`0.4.1`，dist-tags 仅 `latest: 0.4.1`，尚无公开 `next`。这只保留暂存与当时查询的历史证据，不是当前待审批状态；stage success 本身不等于 public publish success。
- **next.6 已公开发布（2026-12-04 root 最新核对）**：公开 versions 为 `0.0.0-stage`、`0.4.0`、`0.4.1`、`0.6.0-next.6`，dist-tags 为 `latest: 0.4.1`、`next: 0.6.0-next.6`。公开包 `gitHead=9f207f7f7877d6777d67dd5608718a3f599fbfeb` 对应原不可变 tag，npm time 为 `2026-12-04T09:14:32.218Z`（UTC）。原 direct run `47287972769` 仍为 attempt 2 `completed/failure`，updated 为 `2026-12-04T08:10:33Z`，没有成功重跑证据。实际公开发布来源仍待核对，不推断用户已完成审批，也不能称 direct OIDC 已修复或未来可用——**这些是 2026-12-04 时点的结论；2026-12-12 直连 OIDC 已实测成功（run `48929514573`），见 §0.5。** 显式 `npm i -g @looooong/dsh-ssh@next` 已可安装；默认 `npm i -g @looooong/dsh-ssh` 仍安装 `latest` 0.4.1。仍是预发布、不是 GA，真机断网恢复与长跑验收仍未完成；不升版本、不改 tag。
- **门禁快照不混用**：stage run 检出原 `v0.6.0-next.6`，verify **1742 项 / 1741 通过 / 0 失败 / 1 跳过**；root 最终集成树 verify 全绿，**1859 项 / 1858 通过 / 0 失败 / 1 跳过**。当前集成树的后续修改不因此进入原 tag 的暂存包。暂存同样需要有效认证，不能描述成无认证绕过 OIDC；本次 stage 成功也不改变此前 direct action 的 E403 事实或证明其具体配置原因。
- **发布 verify 的 npm 输出格式必须兼容**：`publish.yml` 安装 `npm@latest`（next.2 失败时为 npm 12），而 `npm pack --dry-run --json` 在 npm 12 返回包名键控对象；npm ≤11 返回数组。next.2 的 workflow 两次均在该解析步骤失败、没有执行 publish，npm `latest` 仍为 0.4.1；这是 verify 输出解析兼容问题，不是 next.1 的 `-R` 转发故障。next.3 已包含对两种形状的兼容修复；本地 verify / pack:check 以及使用 `npm@latest` 的 Ubuntu / Node 24 诊断 verify 均通过。next.3 发布 workflow 的所有发布前门禁也通过，但 npm registry 在最后的 publish 步骤返回 E404；这属于 next.3 历史记录，不得把该结果写成成功发布；当时 next.6 attempt 2 的明确 E403 权限拒绝见上。
- **锁文件必须指向 `registry.npmjs.org`**：`v0.6.0-next.0` 的 `npm ci` 就是因为 8 条 `resolved` 写着 `registry.npmmirror.com` 被托管运行器以 EALLOWREMOTE 拒绝。发布前 grep 一次 `package-lock.json`：`npmmirror` 出现次数必须是 0。本机 `.npmrc` 若把 registry 指向镜像，重跑 `npm install` 会把主机名改回去——要装依赖就临时用 `--registry=https://registry.npmjs.org`，或装完重新检查并只改 hostname。
- `.github/workflows/publish.yml` 由**任何** `v*` tag 触发，dist-tag 由版本自动推导（见 §5）：版本里带 `-` 预发布段的走它自己的频道（`0.6.0-next.0` → `next`），只有纯 `X.Y.Z` 才写 `latest`。所以推预发布 tag **不会**把 `latest` 指到预发布上；万一首个预发布标识拿不到可用频道（纯数字，或字面就是 `latest`），回退到 `next` 而不是 `latest`。
- 版本号只在 `package.json` 改，别的文件不写版本。`package-lock.json` 顶层的 `version` 由 npm 自己维护，包版本变了它可能滞后；实测（2026-11-30，临时目录里用当前 `package.json` + 旧锁文件跑 `npm ci --dry-run`）`npm ci` 不校验这个字段，退出码 0。要让锁文件跟上就跑一次 `npm install`，不为版本号单独手改它。

## 0.5 自动发布现状（2026-12-12 实测）

**当前发布走 GitHub Actions `publish.yml` 的直连 OIDC 自动发布，已实战验证可用。** 推一个 `vX.Y.Z` tag 就会自动跑门禁并 `npm publish`，不需要本机 npm 密码，也不需要人工审批。逐步清单见 [`docs/release-automation.md`](release-automation.md)。

- **`0.6.0` 那次的确切结果（2026-12-12）**：tag `v0.6.0` 指向提交 `a4e1823`；[run `48929514573`](https://github.com/longguanhong0755/dsh-ssh/actions/runs/48929514573) 的 job `publish v0.6.0` 全部步骤 success，其中第 9 步 `dist-tag follows the version` 与第 10 步 `Run npm publish --access public --tag "$DIST_TAG"` 都 success。npm 日志关键行：`Publishing to https://registry.npmjs.org/ with tag latest and public access`、`Signed provenance statement with source and build information from GitHub Actions`、`+ @looooong/dsh-ssh@0.6.0`、`total files: 102`。
- **`dist-tags` 前后对比**：发布前 `latest: 0.4.1` / `next: 0.6.0-next.6` → 发布后 `latest: 0.6.0` / `next: 0.6.0-next.6`。`0.6.0` 版本记录 `gitHead = a4e18231149bf2595a97ab40cb77d88f78a0bf56`（即 `a4e1823`）、`_npmUser = GitHub Actions`、`time['0.6.0'] = 2026-12-12T04:18:40.299Z`。
- **「直连 OIDC 不可用」是过时结论**：2026-12-04 next.6 那次的 `E403 OIDC permission denied` 是当时的状态，不是当前结论。2026-12-12 直连 OIDC 一次通过，不要再把直连 OIDC 写成「不可用/待核对/未来不可用」。
- **第一次尝试失败与 OIDC 无关**：run `48928148721`（tag `v0.6.0` 指向提交 `9bd6e6c`）在 `Run npm run verify` 步骤失败——Ubuntu / Node 24 腿的 `transfer/list filters by host and masks a snapshot failure` 失败，原因是脱敏漏掉了本机 POSIX 临时目录 `/tmp/...`。已修（提交 `91e9755`），重打 tag 后第二次 run `48929514573` 一次通过。教训：**tag 必须打在 verify 全绿的提交上**，CI 的 Linux 腿会抓到 Windows 上抓不到的脱敏缺口。
- **本机没有 npm 凭据**：`npm whoami` 返回 E401，所以本机不能直接 `npm publish`；发布只能走 GitHub Actions 工作流——这是当前唯一可行路径，且已证明可用。

## 1. 准备

- 工作树干净：`git status --short` 无输出（`lib/client.js` 允许是 `npm run build:client` 产生的重建提交）。
- `CHANGELOG.md` 顶部是本次要发的版本段，日期、条目齐全，没有「待补」；迭代期的「未发布」段要先改成具体版本段（或并入新版本段），不能带着「未发布」标题发版。
- `README.md` 与 `README.en.md` 的版本状态描述与实际一致：**发布成功前不许写成「已发布」**，预发布要写明走 `next` 频道、`latest` 仍是 0.4.1；截图路径都存在。
- **升级注意必须检查**（0.6.0 W4 起，Wave 5B 起口径更严格）：用自定义域名/反向代理访问 DSH 面板的用户，升级后插件读写会因 Host 归属围栏返回 403；发布说明要写清修复方式——**用户配置来源只有两个**：环境变量 `DSH_SSH_TRUSTED_HOSTS`（逗号分隔裸 `host` 或 `host:port`）或 `dsh web --trusted-host <域名>`（两者每请求合并；插件选项 `trustedHosts` 只是程序化集成/测试入口，`apply(ctx)` 不接收插件配置，**不是用户配置来源**）。拆分插件包的 Web 模式自 Wave 5B 起也会接入宿主 `connection`，因此 `dsh web --trusted-host` 与 `DSH_SSH_TRUSTED_HOSTS` 对 split 路由同样生效。`127.0.0.1`/`localhost`/IP 字面量与桌面 App 不受影响。
- `docs/errors.md` 与 `lib/errors.js` 一致（`npm run verify` 会重生成并比对）。
- 每个界面样式类都有对应规则（`npm run styles`）。
- `package.json` 的 `files` 仍包含 `README.md`、`README.en.md`、`CHANGELOG.md`、`LICENSE`、`docs/*.png`、`docs/errors.md`。

## 2. 自动门禁

```bash
npm ci
npm run verify
npm run build:client
node --check lib/client.js
npm run styles
```

`verify` 是 **10 道门禁**的 fail-fast 顺序：模块语法（`scripts/check.mjs` 覆盖根 `lib/`、`bin/`、`scripts/` 与 `packages/`，`test/gate-*.test.mjs` 也在其中解析，当前 139 个文件）、根**两产物**（`lib/client.js` + 按需分块 `lib/client.xterm.js`）重建后逐字节比对 + 各自体积上限（第 2 道；Wave 5B 起改为进程内构建，构建失败/新鲜度失败先还原两产物）、三个拆分包产物重建逐字节比对 + 各自体积上限、`docs/errors.md` 与错误码表比对、样式类双向覆盖（根 + 三个拆分包）、fire-and-forget、timer/observer/listener 清理审计、全量单测（含测试 corpus/TAP 防假绿下限；Wave 5B 起另含必需回归文件的逐文件存在性/测试数/断言数下限（Wave 5B 为 17 个、Wave 7 起 42 个）、断言计数剥注释、零断言文件红）、`npm pack --dry-run` 内容审计（拒绝 `analysis/`、`state.json`、`known_hosts.json`、`lib/client/`）、tarball 文件数/体积上限（字面值 pin，调大要先让 gate 测试红）。CI（`.github/workflows/ci.yml`）跑同一条命令，平台矩阵以该文件为准；ubuntu+windows 各两个 Node 版本（4 个 leg）在 verify 后还跑 `npm run e2e:fake`（假 SSH/loopback，不碰真机与凭据），macOS 仅 nightly 跑 verify + `npm run sandbox:soak`，三个 job 都有超时与同 ref 取消策略。**`e2e:fake` 不并入 `verify`（root 决策）**：verify 要保持 host-free，本地引入 socket/子进程会增加 flake 面；CI 的 4 个 leg 已显式锁住它。

把 `verify` 打印的测试数与 bundle 字节数记到发布记录里。**0.6.0 发布门禁（2026-12-12）**：`npm run verify` 10 道全过，**3,043 tests / 3,042 pass / 1 skip / 0 fail**；`npm run pack:check` **102 文件**。发布前 CI 在 Ubuntu / Node 24 腿暴露一处真实脱敏缺口（本机 POSIX 临时目录 `/tmp/...` 未遮），已修并补跨平台回归，测试数由 3,036 增至 3,043；另两台 Node 22 腿的失败是本次发布前一周就存在的既有基线问题（跳板机相关用例），与本次发布无关。以下 2026-12-08 Wave 7d 数字保留为历史快照。root 在 2026-12-08 Wave 7d 最终工作树跑绿：**3,027 tests / 3,026 pass / 1 skip / 0 fail**、`check` 139 文件、`test/` 235 个测试文件、静态 corpus 235 文件 / 15,481 断言、`REQUIRED_TEST_FILES` 42、真实浏览器 UI 冒烟 15/15（本机隔离实例 + headless Chrome）。体积：根 bundle **860,960 B / gzip 198,777 B**（cap **1,000,000 B**，余 139,040 B / 13.9%）、按需分块 **292,328 B / gzip 68,698 B**（cap **320,000 B**，余 27,672 B / 8.6%）（`test/gate-client-chunk.test.mjs` pin 两个 cap）；拆分包 files **191,438 B** / terminal **358,597 B** / `packages/client` **1,197,341 B**，cap files **196,608 B** / terminal **376,832 B** / client **1,258,291 B**（`scripts/verify-package-budgets.mjs`；files 余量仅 5,170 B / 2.63%，增长先做预算评审）；vendor 38 文件正文 675,875 B（含 banner 679,469 B）；npm tarball 上限 **130 files / 1,310,720 B packed / 3,407,872 B unpacked**（字面值 pin，`test/gate-tarball-budget.test.mjs`）。超了先做无损压缩或按预算变更评审，不要删功能或手改产物。`e2e:fake` 属集成阶段门禁，不在本次 verify 数字内；最近记录为 Wave 6 时点的 15/15 + 3 条文档化跳过。Wave 6 修复了终端引擎加载超时与失败 tab 自动恢复（B-58）；Wave 7/7d 修复了真实 DSH 控件判据、语言跟随、写失败回滚、脱敏与拆分包失败体形状等；残余：HMR 场景首屏首次加载失败仍需刷新页面（B-59），旧壳 `<script>` 降级与真机 Network 200 仍未验收（B-52），拆分包真实 profile 激活（B-45/B-49/B-63）、DNS 重绑定浏览器 PoC（B-56）与 B-67…B-72 仍开放。

`test/install-lock.test.mjs` 的真实 shell 用例已并发化（本机约 19 s）；断言是「恰好一个赢家 + 失败方 fail-closed 到受控错误码」，不是放宽锁协议。

## 3. 打包审计

```bash
npm run pack:check
```

期望：`entryCount` 与上次发布同级；`README.md`、`README.en.md`、`CHANGELOG.md`、`docs/errors.md`、`docs/demo-*.png` 都在；`analysis/`、`state.json`、`known_hosts.json`、`lib/client/` 都不在。

需要实物冒烟时再 `npm pack`，在干净 profile 安装产物并启动一次 dsh，确认：

1. 设置页出现「远程设备」，设备列表可编辑；
2. 新建连接能完成安装或复用远端服务；
3. `GET /ssh-remote/health` 返回 `ok: true`，`checks` 含 `store` / `anchor` / `bridge` / `ssh` / `secrets`；
4. 侧栏远程工作区能打开，首轮消息能流式返回；
5. 终端能开、能输入、能重连；文件页能预览与保存。

## 4. 真机验收

**先读现状**：`analysis/0.5.0-acceptance/real-host-report.md` 记录了 2026-11-26 真机验收的阻塞点——当时的三个 e2e 脚本会写远端 `~/.dsh-remote`、`/etc/systemd`，`e2e-bridge` 还会上传真实 `.credentials.yaml`。测试工装正在按该报告修复（默认远端根改到 `/tmp`、增加 `--dry-run` 与路径守卫）；执行前先看最新脚本的 `--help`，先用 `--dry-run` 确认所有远端路径都在 `/tmp` 下，再真正运行。

真机前先跑 `npm run e2e:fake`（15 个场景 + 3 条文档化跳过，loopback 假 SSH，约 2.5–4 s）确认远端栈没有回归；它不能替代真机验收，只是把「不用真机就能发现的问题」提前挡掉。

验收主机由 root 指定（脚本默认读本机已保存的设备名，可用 `--hosts` 覆盖），使用临时 DSH home，不碰用户工作区：

```bash
npm run e2e:live -- --hosts <host-a>,<host-b>
npm run e2e:lock -- --hosts <host-a>,<host-b>
npm run e2e:bridge -- --host <host-a> --cancel
```

`<host-a>` / `<host-b>` 是发布机上已保存的设备名，执行时替换成真实值；不要把真实设备名写进仓库或发布说明。

三个脚本都支持 `--dry-run`：先各加 `--dry-run` 跑一次，确认打印的远端根都在 `/tmp/` 下、不会写 `/etc/systemd` 或上传凭据，再去掉该参数正式执行。

- `e2e:live`：连接 → 创建工作区 → 连续探测 ×5 → health → 按设备批量状态 → SSH 掉线 → 停止/启动/重启 → 日志 → 删除。
- `e2e:lock`：双桌面并发安装锁、失败方的 typed error、stale 接管、串行竞争。
- `e2e:bridge`：真实远端 dsh + 假本地 Agent 的首轮、追问、排队、取消、回合中掉线。

另外按 `docs/0.5.0-spec.md` §W 做两项人工验收，缺一不可：

- 回合中 SSH 断网 30 秒再恢复：回合不失败、不重放、不重复 step，恢复后继续出字；
- 8 小时 soak：不出现 `non-appended Match`、重复 step、未闭合 turn/step 或全量重放。

报告写在 `analysis/e2e/<stamp>/`（gitignore，不打包）。

## 5. 标记与发布（仅 root）

1. 改 `package.json` 的 `version`，单字段改动。预发布用 `X.Y.Z-<channel>.N`（例如 `0.6.0-next.3`），正式版用纯 `X.Y.Z`。
2. `CHANGELOG.md` 补对应版本段与日期，写清本版修了什么、验证到哪、哪里还没验；上一版的段落保留。
3. 提交后打 tag `v<版本>`，确认 tag 与 `package.json` 一致：

   ```bash
   node -e "const p=require('./package.json');const t=(process.env.TAG||'').replace(/^v/u,'');if(t!==p.version)throw new Error('tag '+t+' != '+p.version);console.log('ok',p.version)"
   ```

4. 推 tag 触发 `publish.yml`：OIDC 可信发布（`permissions.id-token: write`），工作流里依次跑 `verify`、tag↔版本校验、`pack:check`，然后由 “dist-tag follows the version” 步骤推出 `DIST_TAG`，最后 `npm publish --access public --tag "$DIST_TAG"`。**这条直连路径 2026-12-12 已实战成功（run `48929514573`，`0.6.0`），是首选路径**；逐步清单见 §9 与 [`docs/release-automation.md`](release-automation.md)。
   - 可信发布需要 npm 包设置中的 **Trusted Publishing** 连接与实际执行身份匹配：Publisher `GitHub Actions`、仓库 owner/repo、workflow `publish.yml`，以及配置了 environment 时的相应条件；还需核对 Allowed actions。最新 npm 的默认 Allowed actions 可能仅允许 `stage`，不能默认已允许直接 `publish`。但本轮用户已勾选 `publish` 和 `stage`，attempt 2 的 direct action 仍收到 E403；不能将「默认仅 stage」写成此次已证实根因。规则与配置入口见 [npm Trusted Publishers 官方文档](https://docs.npmjs.com/trusted-publishers/)。不把「OIDC 端点存在」等同于「npm 已接受身份」；本机 `npm whoami` 返回 401 只说明本机未认证，不代表 Actions 的可信发布状态。**注意：只有发布步骤出现 E403/E404 时才按第 5 步回退（兜底，不是首选）；2026-12-12 的直连发布没有出现这两种错误，直连路径本身可用。**
   - **不把默认分支位置当作 npm 的强制条件或已证实根因。** next.6 在远端 `main` 与 tag 同源后仍发布失败；`v0.4.1` 的成功与 next.3–next.5 tag 的失败也不足以推导出默认分支限制。核对 tag 指向的提交与实际 workflow 快照，不能仅凭分支名称判断认证结果。
   - 当前 `publish.yml` 不设置 `actions/setup-node` 的 `registry-url`，减少生成的 `.npmrc` 认证配置干扰。排查时检查 npm/Node 版本、registry 与认证配置是否冲突，不输出 token；占位 `_authToken` 或 `npm warn Unknown user config "always-auth"` 是线索，不是 OIDC 交换被跳过或唯一根因的证据。next.5、next.6 在移除该配置后的直接发布仍失败；next.6 后续 stage 成功见第 5 步，不能把两种动作混为一谈（以上是 2026-12-04 时点记录；2026-12-12 直连 OIDC 已实测成功）。
   - **诊断证据必须来自同一发布运行。** 保留 run 与 attempt、tag、实际 workflow、npm 版本及 publish 错误，区分端点可用、身份交换、发布授权与 registry 拒绝；旧 E404 本身不能证明其中哪一层失败。本轮 run `47287972769` attempt 2 的官方 E403 `OIDC permission denied for this action` 已明确指向 OIDC direct action 的权限拒绝，但不能进一步推断 npm 配置为何未生效。`npm whoami` 不是可信发布的判定门禁，另一个 `oidc-doctor.yml` 的认证失败也不能直接替代 `publish.yml` 的交换证据。安全辅助探针首次遇到未知端点，被端点守卫拒绝并安全停止（fail-closed）；它仅用于手动诊断，不用于判定 trusted publisher 是否有效。
   - 多个工作流可以分别配置匹配的 trusted publisher；不存在「只能有一个工作流」的普遍限制。新增或诊断工作流要核对它自己的匹配条件与权限，不借用其他工作流的成功或失败作结论。当前已移除临时诊断工作流，只保留 `publish.yml` 作为发布入口。
   - dist-tag 规则：版本带 `-` 时取首个预发布标识的前导字母（`next`、`rc`、`beta`）；纯数字标识或字面 `latest` 回退 `next`；不带 `-` 才是 `latest`。改这段逻辑就同步改 `test/0.5.0-release-ci.test.mjs` 覆盖的契约和本地演练用例。
5. 直连 OIDC 发布失败（发布步骤报 E403/E404）时，才按 AGENTS.md §8 回退 staged publishing（兜底路径，不是首选）：`npm stage publish --access public --tag next`，暂存成功后再由用户自己在浏览器完成审批；详见 [npm stage 官方文档](https://docs.npmjs.com/cli/v11/commands/npm-stage/)。**stage 也需要有效认证与相应权限**：可以使用匹配且允许 `stage` 的 Trusted Publisher OIDC 身份，或其他有效 npm 认证；它不是无认证替代 OIDC，direct action 被拒绝也不证明 stage 一定成功。
   - 本轮已从 `main` 的 `publish.yml` 手动选择 stage 模式，以不可变 `v0.6.0-next.6` 为 checkout ref；run `47299577624` 暂存成功，stage id `4f8d3280-218c-4f61-9e07-acc596457834`，暂存 tag 已锁为 `next`。root 后续已核对公开 registry：**`next: 0.6.0-next.6`，`latest: 0.4.1`**，并确认公开包 `gitHead` 对应原 tag。（2026-12-04 时点）当时已不再是未公开状态，但公开发布来源仍待核对，不推断用户审批，也不将 stage success 或公开可用当作 direct OIDC 已修复的证明；**2026-12-12 直连 OIDC 已实测成功（run `48929514573`），本节只作兜底手册保留。** 不升版本、不改 tag，不把当前工作树文档混入该 tag 的包；暂存成功本身仍不等于公开发布。
   - 若有效认证需要网页登录，让用户自己在自己的浏览器完成登录及审批；agent 不代填密码或验证码，不索取、不记录、不转发 OTP。**不执行 `npm logout`、不碰 2FA/TOTP、不索要一次性验证码。**
6. 发布后核对 `npm view @looooong/dsh-ssh dist-tags versions`：预发布只应新增对应频道（如 `next`），`latest` 指向不变；正式版才应改 `latest`。
7. 任何一步失败就停：保留现场、先看是哪一步红（门禁 / tag 校验 / 打包审计 / OIDC 认证 / 版本已存在）。修法分两种，别搞混：
   - 失败只是瞬时服务问题，或只需修正 npm 侧 publisher/权限配置，**tag 快照内的工作流、代码和锁文件都不用改** → 先核对 registry，确认该版本未发布，再从 Actions 页重跑同一个 tag 的 workflow 一次；不能未诊断就反复重跑。
   - 失败需要改工作流、代码、锁文件或随包文档 → 重跑仍使用原 tag 快照，不会带上这些修改（`v0.6.0-next.0` 的 registry 主机名与 `v0.6.0-next.2` 的 npm 12 pack JSON 解析都属于此类）。**不改写、不删除已推 tag**，改版本号发下一个预发布并推新 tag；npm 上已发布的同一版本不能被覆盖。
   - 第 5 步从 `main` 手动 stage 是切换发布入口、检出既有不可变 tag，不是改写 tag 快照；若包内容保持 `v0.6.0-next.6` 原样且 registry 确认未发布，不因切换入口就升版本。上述新版本规则适用于确实要修改 tag 内工作流或随包内容的情况。
   - 两种情况都不为了让它过而放宽门禁；已经发出去的版本只按 §6 处理。

## 6. 回滚

- 发错或门禁漏项：先 `npm deprecate` 说明问题，再发 patch 版本。**不删已发布的版本**，别人可能已经拉过。
- 代码回滚用 `git revert` 或基于经过验收的 tag 准备新版本；远端 `main` 已包含 `0.6.0` 发布提交 `a4e1823`（此前是 next.6），不再把它描述为 0.4.1 回退点。稳定版回退基线保留为 `v0.4.1`，不改写已推 tag。
- 远端运行时不用跟着回滚：设备页「重新安装远端服务」按桌面端版本重装，工作区与任务保留。
- 已推的 tag 不回滚删除再重推；已发布版本重跑 `publish.yml` 会因重复版本失败。未发布版本只有满足 §5 第 7 步的条件才能重跑。
- 预发布发错频道（例如把 `next` 指到了不想要的构建）：先发新的预发布版本号覆盖该频道，不要删版本；必要时 `npm dist-tag add @looooong/dsh-ssh@0.4.1 latest` 把 `latest` 拉回经过验收的版本。

## 7. 安全与隐私

- 仓库、tag、发布说明、聊天记录里都不出现真实密码、token、私钥、验证码、真实主机名与账号。
- 凭据存储描述与实际一致：系统凭据库优先（Windows 凭据管理器 / macOS 钥匙串 / Linux libsecret），没有凭据库时退回 0600 的 `state.json`。
- 发布包内不含 `state.json`、`known_hosts.json`、`analysis/`、`lib/client/`（`verify` 已强制）。
- 用户可见表面不出现 `anchors/`、`ws-`、`nativePath` 或本机绝对路径；`/ssh-remote/health` 同样遵守。
- 已知未决：诊断页展示的远端服务日志可能带远端 dsh 的访问地址与令牌，也可能出现 unit 名里的 `ws-<id>`（`analysis/0.5.0-acceptance/real-host-report.md` §6 P2-02）。是否脱敏由 spec owner 裁定；裁定前不要把这些日志整段贴到公开处。

## 8. 发布说明

- GitHub Release 直接使用 `CHANGELOG.md` 对应段落，不另写一套。
- `README.md` / `README.en.md` 在 0.6.0 正式发布时把预发布状态段改成正式版，并重拍或替换仍显示旧术语（项目）的截图。**当前正式版是 `0.6.0`（2026-12-12），默认 `npm i -g @looooong/dsh-ssh` 安装的就是它**：README 中英两份已按此口径改成正式版，旧的 `0.4.1` 说明按历史保留、不再写成当前默认。以下为历史证据（next.6 时点，保留不改）：公开 versions 为 `0.0.0-stage`、`0.4.0`、`0.4.1`、`0.6.0-next.6`，dist-tags 为 `latest: 0.4.1`、`next: 0.6.0-next.6`；公开包 `gitHead` 对应原 tag，当时可用 `npm i -g @looooong/dsh-ssh@next` 安装。direct run `47287972769` attempt 2 的 E403 `OIDC permission denied for this action` 与 stage run `47299577624` 全步骤 success、stage id `4f8d3280-218c-4f61-9e07-acc596457834` 的历史证据保留；（2026-12-04 时点）当时公开发布来源仍待核对，不推断用户审批，不宣称 direct OIDC 已修复或未来可用——**2026-12-12 直连 OIDC 已实测成功（run `48929514573`），见 §0.5。**stage 原 tag verify 为 1742 项 / 1741 通过 / 0 失败 / 1 跳过；root 最终集成树 verify 全绿，为 1859 项 / 1858 通过 / 0 失败 / 1 跳过，两份快照不混用。侧栏 SSH/WSL/Docker 远程工作区图标分别为云朵/显示器/盒子，本地文件夹图标保持不变；回归测试覆盖本地隔离与清理。next.0–next.5 仍未公开发布；真机断网恢复与长跑验收仍未完成。
- 发布说明里点明：真机验收覆盖的是 Linux 主机与 WSL；Docker 链路以本机容器验证为准，没有对应环境的用户不要据此推断。
- **发布说明必须保留的约束**：同一个 profile 只能运行 legacy 单体和 split 组合中的一种，不能同时启用聚合插件与拆分包（locale 卡片的警告已在 Wave 4 移除，这条约束只存在于文档和发布说明里，不要在发布说明里漏掉）。
- **发布说明要写 Wave 4 的两处行为变化**：Host 归属围栏的 403 与 `trustedHosts` 声明方式（用户来源只有 `DSH_SSH_TRUSTED_HOSTS` 与 `dsh web --trusted-host`，插件选项只是程序化集成/测试入口；split 路由同样生效）；终端 vendor 按需分块（旧壳降级与真机 Network 200 未验收，作为已知限制列出）。**Wave 5/6 已知限制并入**：终端引擎加载超时与失败 tab 自动恢复已由 Wave 6 修复（B-58），残余是 HMR/首屏首次加载失败需刷新（B-59）、文档数字靠人工 review（B-60）、E10/skip 上限（B-61/B-62）、拆分包真实 profile 验收（B-63）、宿主私有字段依赖（B-64）等。

## 9. 下次发版照着做

完整可执行清单见 [`docs/release-automation.md`](release-automation.md)。最短路径：改 `package.json` 版本号 → 更新 `CHANGELOG.md` → `npm run build:client` → `npm run verify` + `npm run pack:check` 全绿 → 提交 → 推送 → 打 `vX.Y.Z` tag 并推送 → 盯 `Publish` 工作流 → 核对 registry。发布由推 tag 触发，本机不跑 `npm publish`（本机没有 npm 凭据，`npm whoami` 返回 E401）。

两个坑必须避开，外加一条门禁口径：

1. **tag 必须打在 verify 全绿的提交上。** 2026-12-12 第一次 run `48928148721` 就是 tag 打在了 `9bd6e6c`：Ubuntu / Node 24 腿的 `transfer/list filters by host and masks a snapshot failure` 红，脱敏漏掉了本机 POSIX 临时目录 `/tmp/...`，verify 拦下、没有发布。Windows 上看不到的脱敏缺口，CI 的 Linux 腿会抓到。修完（`91e9755`）重打 tag，第二次 run `48929514573` 一次通过。
2. **本机 git 推不了 GitHub，要临时覆盖代理端口。** `.gitconfig` 与仓库 `.git/config` 里写的是 `http.https://github.com.proxy=http://127.0.0.1:7900`，该端口没有监听；实际可用代理是 `127.0.0.1:7897`。不改配置文件，用临时覆盖（`ls-remote` 与 `push` 都验证过可用）：

   ```bash
   git -c "http.https://github.com.proxy=http://127.0.0.1:7897" push origin HEAD:main HEAD:iter/0.6.0
   git -c "http.https://github.com.proxy=http://127.0.0.1:7897" push origin refs/tags/vX.Y.Z
   ```

3. **门禁数字以当前 `verify` 输出为准。** `0.6.0` 发布时为 **3,043 tests / 3,042 pass / 1 skip / 0 fail**（10 道全绿）、`npm run pack:check` **102 文件**；3,036 是修脱敏前的冻结快照，只作历史数字出现，不要当成当前值。

