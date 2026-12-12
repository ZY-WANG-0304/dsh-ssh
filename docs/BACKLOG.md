# dsh-ssh 待办清单（0.6 及以后）

本文件记录 0.5.0 明确不做、但以后可能要做的功能与治理项。0.5.0 的范围以 `docs/0.5.0-spec.md` 为准；这里的东西**不占 0.5.0 工期**，谁想做先在任务板上开任务并写清验收，再动手。

优先级：P1 = 下一个版本优先考虑；P2 = 有价值但可等；P3 = 想法/依赖上游。状态：待评估 / 已排期 / 已完成 / 已否决；条目原文与实现不符、复核后不成立的，记「已完成·条目不成立」并保留原文备查。

## 一、功能延后

| 编号 | 项目 | 价值 | 方案方向 | 风险/成本 | 优先级 | 来源 |
| --- | --- | --- | --- | --- | --- | --- |
| B-01 | 独立应用窗口 | 把远程 DSH 从浏览器 tab 变成独立窗口，像本地应用 | 启动 Edge/Chrome：`--app=<url> --user-data-dir=<独立目录>`；每个远程项目一个 profile 目录，避免抢同一浏览器实例 | DSH 插件没有开原生窗口的 API，只能拉外部进程；第二次点击只会聚焦已有窗口；跨平台命令不同（macOS 需 `open -na`）；窗口生命周期不受插件管理 | P1 | 0.5.0 延后 |
| B-02 | ProxyJump / ProxyCommand 跳板机 | 覆盖“先跳堡垒机再连目标”的常见运维场景 | 解析 config 的 `ProxyJump`，用 ssh2 的 `forwardOut` 串一条 TCP 到跳板，再在通道上 `client()`；或按 `ProxyCommand` 的 `nc` 等价实现 | 需要多跳连接池与逐跳错误归因；主机指纹要按最终目标记录；UI 要显示“经由 X”并支持单独编辑跳板设备 | P1 | 0.5.0 延后（C.1 标记 unsupported） |
| B-03 | 每条线路独立凭据 | 同一设备不同线路走不同账号/密钥（例如内网线用密钥、公网线用密码） | store 线路增加 `auth` 覆盖字段（仍不进 public 投影）；连接时合并 host.auth 与 route.auth | 会放大凭据管理面（更多字段、更多迁移、更多泄露风险）；需要先有“凭据保险库”设计 | P2 | 0.5.0 延后（G.3 明确共享凭据） |
| B-04 | 二进制/大文件传输（SFTP） | 传日志、备份、镜像，不受 10 MB/文本限制 | 独立“传输”tab：队列、进度、取消、断点重试；SFTP `fastGet/fastPut` 流式，不经过 JSON base64 | 需要进度协议与并发/限速控制；大文件错误处理（磁盘满、权限、断线）复杂；UI 面积大 | P1 | 0.5.0 延后（E.1 只做下载与 ≤10 MB 文本编辑） |
| B-05 | WSL / Docker 设备的“本机编辑器” | 这两类设备其实就是本机文件，编辑体验应该更简单 | 直接打开本机路径；WSL 用 `\\wsl$\\<distro>\\...` 或 `wsl path` 转换，Docker 用 `docker cp` 临时文件 | 三种后端的路径语义不同；Docker 需要 cp 往返与容器内权限处理 | P2 | 0.5.0 延后（E.1 只支持 SSH） |
| B-06 | 冲突内容真 diff | 现在冲突只有 mtime/size/sha 摘要，用户要自己判断 | 本地保存旧副本（baseline 内容），与远端新内容做行级 diff（复用 `diff` 库或自写 LCS） | 增加依赖与内存占用；大文件 diff 卡 UI | P2 | 0.5.0 延后（E.5 只显示摘要） |
| B-07 | 终端流式通道 | 长轮询在大量输出时仍有延迟/连接占用 | 评估 DSH carrier 是否支持 SSE/WebSocket；做 per-session stream + backpressure | 需要 carrier 支持与断线重连协议；HTTP/1.1 连接数限制仍存在 | P2 | 0.5.0 延后（D.3 明确只做长轮询） |
| B-08 | 手机端终端优化 | agents-anywhere 在手机上操作终端 | 大按钮工具条（Esc/Tab/Ctrl/Ctrl+C）、软键盘上方快捷行、字号/行高加大、横屏提示 | 需要真机矩阵测试；不能改 agents-anywhere 本体 | P2 | 0.5.0 延后（I 章只要求兼容不报错） |
| B-09 | 端口转发进程名 | 让用户知道远端端口被谁占用 | Linux `ss -ltnp`（需要权限）、macOS `lsof -iTCP -sTCP:LISTEN`、Windows `Get-NetTCPConnection` + 进程名 | 权限不足时拿不到；命令差异大；解析失败要静默降级 | P3 | F.5 已留 `process?` 字段 |
| B-10 | 终端会话跨 DSH 重启保留 | 重装/重启 DSH 后继续原会话 | Host 侧把 PTY 交给独立守护进程（tmux/screen 或自建 daemon），DSH 只做前端 | 需要在远端装/管守护进程，超出“插件”边界；安全与清理复杂 | P3 | 0.5.0 明确不保留（D.1） |
| B-26 | 连接错误按「阶段/代码/详情」展示 | 用户能看出卡在连接、认证、主机指纹、预检、部署、启动还是握手；只有可重试错误才显示重试，少点无效操作 | `lib/errors.js` 给连接类错误补 `stage`（connect/auth/hostkey/preflight/deploy/start/handshake）；`lib/client/52-hosts-pane.js`、`53-device-detail.js` 按三段展示，仅 `retryable` 给重试 | 现有错误码要逐个补阶段并核对文案；两处 UI 共用一套展示，改动面中等 | P2 | Qoder 逆向 §9 |
| B-27 | known-host 指纹确认与密码输入彻底分离 | 首次连接不把指纹确认当密码输入，避免误存凭据，也别让用户以为这一步要输密码 | 确认只走 `hostKeyMode` 语义，禁止写进 `hosts[].auth`；文案明确「这一步不是密码」。落点 `lib/client/57-known-hosts.js`、`lib/routes/known-hosts.js` | 与主机编辑表单有共用部分，要拆干净；中英文案要同步改 | P2 | Qoder 逆向 §9 |
| B-28 | 目录选择器路径输入语义统一 | 输入绝对路径、`~`、相对路径或搜索词时行为可预期，不再「有时跳转、有时搜索」 | 四分支：绝对/`~`/相对=导航，纯词=搜索；`lib/client/62-remote-browser.js`、`80-local-folder-browser.js` 共用规则；测试覆盖 `~` 展开、`..` 消解、Windows 反斜杠 | 两个选择器历史行为不同，统一后老习惯会变；盘符、UNC 等边界要补测试 | P2 | Qoder 逆向 §9 |
| B-29 | 锚点目录自愈（手机桥接） | 锚点目录被外部删除后，手机侧不再只收到 `INVALID_PARAMS`，能自动恢复或给出可操作提示 | 评估「锚点自愈」：挂接/启动时发现锚点缺失就重建目录并重新投影；先做最小方案，不自动删用户数据。落点 `lib/native.js`、`lib/bridge/sessions.js` | 自动重建可能掩盖真实删除意图；要防重复投影；需要真机确认 agents-anywhere 侧表现 | P2 | M7c R3 |
| B-30 | 手机端项目名显示不一致 | 记录已知限制，避免把上游 agents-anywhere 的显示问题误判成插件 bug | AA 项目列表用可读 `title`，会话分组/通知却按 CWD 末段（锚点目录 `ws-<id>`）命名；插件侧改不了，只能提上游 AA 加项目名/分组字段，或等其修复 | 依赖上游排期；AA 改之前手机两处可能一直一处显示项目名、一处显示 `ws-...` | P3（上游依赖） | M7c R1 |
| B-33 | SSH agent 登录入口 | 【已完成·条目不成立】条目点名的三件「待补」在仓库里都已存在：store 字段（`lib/store.js:567` 的 `authKind` 接受 `'agent'`，`:575-576` 落成 `auth: { kind: 'agent' }`）、表单（`lib/client/52-hosts-pane.js:180` 的「使用 ssh-agent」选项、`:187-188` 的说明、`lib/client/69-dialog-body.js:311-313` 的按钮，文案在 `50-settings-section.js:6-11` 中英成对）、错误码（`lib/errors.js:33` 的 `ssh-agent-unavailable` + `:322` 的 PATTERN，`lib/ssh.js:117` 抛出、`:516-520` 读 `SSH_AUTH_SOCK`，阶段 `ssh/auth` 与动作 `edit-credentials` 也已配好）。0.6.0 W1（`afd8e5b`）与 W7-2（`57ec020`）已交付并在 `docs/0.6.0-acceptance.md:167` 记「支持 ssh-agent 登录（`auth.kind='agent'`）」 | 无需再做（原「补 store 字段、表单与错误码即可」的前提已不成立） | 原条目担心的两点已覆盖：agent 不可用时抛 `ssh-agent-unavailable` 并给 `edit-credentials` 动作，不会退化成密码重试；Windows 命名管道 `\\.\pipe\openssh-ssh-agent` 由 `SSH_AUTH_SOCK` 间接支持，README 已写明 | P2 | 0.5.0 README 限制 |

## 二、工程与发布治理

| 编号 | 项目 | 现状 | 要做什么 | 风险 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B-11 | `0.0.0-stage` 占位版本下线 | npm 上仍有历史占位版本，容易误装/误比对 | 在 npm 上 deprecate 这些版本并写清替代版本；发布脚本拒绝 `0.0.0-*` | 需要 npm 权限与用户确认；deprecate 不可撤销（可改文案） | P1 |
| B-12 | GitHub PAT 轮换 | 本机通用 Git 凭据文件里有明文 PAT | 换成 fine-grained PAT（最小权限）、设置到期日；本机改用 Git Credential Manager；轮换后清掉旧文件 | 轮换窗口内 CI/推送会失败；需要用户在自己的账号操作 | P1（安全） |
| B-13 | `machines.json` 明文密码治理 | 历史机器清单里可能有明文密码/口令 | 迁移到系统凭据库（Windows Credential Manager / macOS Keychain / libsecret）；迁移脚本只跑一次并备份 | 跨平台凭据库差异；迁移失败要能回退；老版本 DSH 兼容 | P1（安全） |
| B-14 | `/ssh-remote/health` 泄漏锚点路径 | health 报告会带 workspace 路径（含 `anchors/<id>`） | 对外响应里把锚点路径替换成 cwd 或直接移除；`deep=1` 保留本地调试用 | 可能影响现有诊断脚本/截图；需要同步改测试 | P2（安全） |
| B-15 | 上游 DSH 提供 `Workspace.displayPath/displayCwd` | 现在靠客户端 DOM 补丁改悬浮路径（J 章），DSH 升级就可能失效 | 向 DSH 提需求：workspace 增加展示路径字段；插件改用字段，删掉补丁 | 依赖上游排期；字段命名/语义要对齐 | P2（上游依赖） |
| B-16 | 发布流程自动化收尾 | **【已完成·2026-12-12 实战验证】** 直连 OIDC 自动发布已跑通：推 tag `v0.6.0` → GitHub Actions `publish.yml` 自动跑门禁 → 自动 `npm publish`，run `48929514573` 一次通过，`dist-tags` 变为 `latest: 0.6.0` / `next: 0.6.0-next.6`（`latest` 由 `0.4.1` 前移）。可执行清单在 [`docs/release-automation.md`](release-automation.md)（原理、`dist-tag` 推导规则、10 步命令、失败处理、纪律、已知限制、这次的确切证据）；`docs/release.md` §0.5 记录发布现状、§9 是短版清单。原「失败回退 `npm stage publish` + 浏览器审批」降为兜底路径，不再是首选 | 无需再做清单部分（审批/失败恢复/回滚均已写进文档）；原条目里的「发布前自检脚本」仍未做，需要时另开条目 | 涉及真实发布权限，只能由 root 执行 | P2 |
| B-17 | 测试覆盖扩充 | 现在以单测 + 少量 e2e 为主 | 端口转发/终端/编辑器加假后端 e2e；CI 上跑 `e2e:live`（本机 sshd 容器） | CI 环境要能起 sshd；维护成本 | P2 |
| B-18 | 体积与启动优化 | 【已完成·Wave 4】xterm vendor 已按需分块：`lib/client.js` 843,375 B + `lib/client.xterm.js` 292,054 B（首次开终端才下载；Wave 7d 收口后当前为 **860,960 + 292,328 B**，gzip 198,777 + 68,698 B），root 批准根 cap 收紧到 1,000,000 B、分块 cap 320,000 B；i18n 按语言拆分构建仍未做（评估见 B-55） | 如需继续压首屏，先看 B-55 的按语言拆分结论；当前「根 bundle 接近 1.2 MB」问题已消失 | 分块新增旧壳降级路径与真机验收缺口（B-52），新加载契约要维持 | P3 |
| B-24 | 凭据内存副本显式生命周期 | `lib/secrets.js` 有系统凭据库和明文兜底，但连接时读出的内存副本没有明确的清理时点（Qoder 逆向 §9） | `lib/secrets.js` 增 `clearMemory()`，`lib/ssh.js` 断开后调用；`lib/health.js` 的 `secretStatus()` 加 `memoryCopies: 0` 自检；补一条「断开后无内存副本」的测试 | 清理太早会影响同进程重连/多标签复用，要逐个确认断开路径 | P1（安全） |
| B-25 | 日志脱敏工具 | 错误文案和日志可能带用户路径、Token（Qoder 逆向 §9） | `lib/util.js` 统一脱敏：落日志前把绝对路径换 `<remote-path>`、`Bearer`/`token` 的值抹成 `<redacted>`；错误文案落盘也走同一函数 | 正则可能误伤正常文本；Windows 盘符、UNC、URL 等路径形态要补测试 | P1（安全） |
| B-31 | 远端组件升级协议（manifest + 原子激活 + 回滚） | `lib/remote/deploy.js`、`lib/remote/status.js` 已有部署与状态上报，缺版本清单校验、原子切换和回滚（Qoder 逆向 §9） | 最小 manifest：version/commit/target/components{url,sha256,size}；URL 强制 https + 同源 + size 上限；激活原子化，保留 `previous` 回滚，安装加 `install.lock`；status 上报版本与组件 sha | 字段发布后要长期兼容；锁与回滚的异常分支多，测试成本高 | P2 |
| B-32 | 远端 node 依赖策略 | Qoder 只接受 22.12.x 且 ABI 相等，窗口太窄；远端有 node 24 也会被判不兼容（Qoder 逆向 §9） | `lib/remote/runtime.js`、`lib/remote/deploy.js` 的 preflight 不绑定单一 ABI：优先随包自带 node 或纯 shell 路径；版本不满足时给明确提示和可选动作 | 自带 node 会增加包体与安装步骤；不同远端发行版的 glibc/权限差异要覆盖 | P3 |
| B-34 | DSH 没有「打开设置」公开 API | 设置是 `dsh-client-ui-settings-general` 内部 modal：`createSettingsShellStore` 与 `settings.open` 快捷键都注册在 `sidebar.settings` 槽位的闭包里，没有 `ctx.reflect.provide`。插件侧目前只能用 `entries('sidebar.settings')[i].store` 这个公开字段 + `handle.create().actions.openSection(id)`（该包把 `create()` 覆写成返回同一实例，属官方数据结构但非官方动作 API）；`ctx.slots.storeOf()` 与 `ctx.shortcuts.invoke()` 都拿不到（前者只在 `private hostFace()`，后者只在 `private registry`） | 向上游提需求：①`ctx.layout.selectPanel('settings')` 这类「打开设置」公开动作（`selectPanel` 目前只切 `main` 槽位，传 `settings` 必抛）；②或提供一个跨插件的 `settingsNavigation` 服务。上游落地后 90-apply 改用该 API，删掉 store 句柄兜底 | 依赖上游排期；上游若只在某版本提供，需要按版本探测降级 | P2（上游依赖） |

## 二·补 一、遗留清理（0.5.x 收尾）

| 编号 | 项目 | 现状 | 要做什么 | 风险 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B-35 | `docs/terminology.md` 消失 | 【已完成】该文件已在仓库里（2600 B，0.5.0 的 b718274 起）；0.6.0 W6 逐条核对设备/工作区/已知主机/主机密钥指纹/远程服务，以及 `50-panel-store.js` 末尾的措辞覆盖与 `hideProjectDeviceNames`，与实现一致，未改文件 | 无需再做（原「仓库里没有该文件」已不成立） | 无 | P3 |
| B-36 | acceptance 脚本把「已跳过」写成「通过」 | 【已完成】`analysis/0.5.0-acceptance/run-acceptance.mjs` 缺产物改判 `skip` + 可读 `reason`；pass 的硬条件是「夹具退出 0 **且** 逐场景打印 `ok <场景名>`」；汇总分 pass/skip/fail，退出码 0/1 只由失败决定，`--strict` 下仍有 skip 返回 2；`--harness` 换非默认夹具仅供自测（报告标注「非默认夹具,仅供自测」，其 pass 不能当发布证据）；`acceptanceComplete` 恒为 false | 已交付（acceptance-skip）；发布签署流程改用 `--strict` | 默认退出 0 可能被只看退出码的脚本误读，发布签署必须用 `--strict` | P1（证据可信度） |
| B-37 | 部分产品文件没有 `// part:` 头 | 【已完成】条目点名的 `lib/client/04-spritesheet.js`、`08-panel-icons.js`、`26-codex-detect.js`、`28-cred.js` 在本仓库从未存在（`git log --all`/`git ls-files` 零命中）；现行 53 个 part 首行全部合规，`scripts/build-client.mjs` 构建期本就有 `HEADER` 校验 | 已补：`scripts/check.mjs` 把同一条首行规则前置到 `npm run verify` 的第一项，失败时打印文件名与实际首行（构建期校验仍保留，这次只是让失败更早更清楚） | 无（补头不适用；断言只读，`lib/client.js` 字节不变） | P3 |
| B-38 | `docs/0.5.0-spec.md` 用词过时 | 【已完成·条目不成立】spec §B.1 是「目标」，全文没有「已存凭据」数据来源表，也没有隐私章节；产品代码（`lib/**`）没有 `ssh -o BatchMode=yes` 探测，全仓库仅 `scripts/e2e-isolation.mjs` 的测试 argv 用到该参数 | 无需再做（spec 一字未改：不给产品补不存在的副作用） | 无 | P3（文档） |

## 二·补、0.6.0 遗留

| 编号 | 项目 | 现状 | 要做什么 | 风险 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B-39 | 断点续传只在假后端上验证 | W4c-1 的续传路径没在真实 sshd/SFTP 上跑过：上传用 `flags:'a'` 追加 `.part`、下载用 `createReadStream({ start })` 从偏移续读，`.part` 残留与 size 校验都只靠 fake sftp 覆盖 | M7 真机冒烟：中断后重试同一文件，确认远端 `.part` 是追加而不是截断、下载偏移从正确字节开始、续传完成后的 size/sha 与源一致；补一条真机 e2e 或留可复核的手动证据 | 假后端不暴露真实 SFTP server 的 flags/offset 语义差异（如 `a` vs `a+`、偏移边界、权限）；真机验证前不得对外宣称「断点续传可用」 | P1（证据可信度） |
| B-40 | 插件缺少 drain 钩子 | 假宿主 `close()` 只能给固定 settle 窗口（默认 100 ms），不知道插件内部 detached 工作（`store.load()` 首次落盘、warm runner 收尾）；`close({settleMs:0})` 允许留残骸，测试 C8 把这条记成「已记录边界」，驱动额外等 150 ms 兜底 | 插件暴露 `drain()`/`pending()` 让调用方真的等到工作结束；在此之前 `close({settleMs})` 的默认 100 ms 只是经验值，不能当因果等待 | 改产品 API，要评估对 DSH 宿主生命周期与 dispose 顺序的影响 | P2 |
| B-41 | `redactText` 不覆盖任意 POSIX 绝对路径 | 只抹已知根（store root/paths/workspaces/home）与盘符/UNC 形态；`/etc/x` 这类既不在已知根也不是 Windows 形态的路径会原样通过（W7-3 的测试把这条锁成已知行为） | 评估是否扩展到「任何以 `/` 开头且路径段 ≥2 的串」以及误伤风险（URL path、远端路径也会被抹掉） | 高误伤：可能把用户需要读的远端路径也抹成 `[local path]` | P2 |
| B-42 | 虚拟环境测试的覆盖缺口 | `npm run sandbox` 不覆盖客户端渲染、真机 SSH、DSH 真实事件顺序与服务就绪；非 GET 路由的写语义只闭环了 1 条（9 条 POST-only 里 `/ssh-remote/forwards/action` 已在沙箱 `write` phase 走通 add→GET 回读→remove→GET 回基线），剩余 8 条仍跳过：`terminal/open`、`terminal/input`、`terminal/resize`、`terminal/close`（需真实 SSH PTY）、`transfer/enqueue`、`transfer/cancel`、`transfer/retry`（需真实 SFTP 任务；cancel 只验了未知 id 的幂等 404）、`runtime/visibility`（没有可回读的 GET 投影且会启动后台 SSH 轮询），原因逐条写进 `skippedWrites`；`sweep` 仍只断言「没有 5xx」 | 已落地 `write` phase（设备/设置/转发/线路四条可逆往返 + 幂等删除 + 缺字段 400 + 全量 GET 分布/句柄/`%TEMP%` 残留断言）；剩余缺口——真实 SSH/SFTP 下的写、并发写、客户端 DOM 冒烟——需另建真机用例与 DOM 级测试 | 假后端的写语义可能与真机不同；不可逆/需远端通道的写不能硬测；DOM 冒烟需要额外依赖与维护成本 | P2 |
| B-43 | `check-fire-and-forget` 的 `.then` 规则只能看单条语句 | `scripts/check-fire-and-forget.mjs` 的两条规则（`void` 与游离 `.then` 链）都是语句级静态匹配，不建模跨语句/跨函数数据流：`.then` 结果赋给变量、在别处才 `catch` 的语句不报，`.then` 换行到 `(` 的不报，`if (c) p.then(x)` 这类链也不报（脚本头部 Known misses 明写为**故意偏保守**：宁可漏报也不制造整文件假红） | 若要更严，需要跨语句分析（例如「30 行内既无 `.catch`/`await`/`return` 就报」）并配白名单；属独立一轮工作 | 假红会让门禁被关掉，收益可能为负；静态分析越界容易误判 Promise 语义 | P3 |
| B-44 | 沙箱 soak 的内存判定是趋势式而非泄漏证明 | `scripts/sandbox.mjs` 的 `memoryVerdict()` 取「前 1/4 采样 heapUsed 中位数 vs 后 1/4 采样中位数」，增长**同时**超过 24 MiB（`MEMSOAK_ABS`）与头部中位数 50%（`MEMSOAK_REL`）才判泄漏；RSS 只记录不判定（`soak.memory.rssBase/rssTail`），采样间隔 `--mem-every` 默认 `max(1, floor(soak/20))`，少于 2 个采样点不判。V8 回收时机不确定，阈值只能宽到「常规运行不误红」，因此**可能漏报慢漏**；也不覆盖浏览器端内存 | 接 `--expose-gc` 的专用压测档（强制 GC 后再比较），或补 `process.memoryUsage().external`/`arrayBuffers` 细分（大 Buffer/句柄类泄漏）；两者都应单独成档，避免把常规 `npm run sandbox` 变成看心情的门禁 | 强制 GC 要给子进程加 flag，与「driver 直接 `node scripts/sandbox.mjs` 可跑」的约束冲突；阈值调严会误红 | P3 |

## 二·补二、0.6.0 迭代遗留（2026-12-08 新增）

| 编号 | 项目 | 现状 | 要做什么 | 风险 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B-45 | split 模式仍无 UI 入口与真实 profile 激活验收 | host-core / terminal / files 三包的 Host 侧与 Client 半均已在源码层面落地，但 files 的聚合侧栏按钮在 `50-panel-store.js`/`86-row-decoration.js`（split 不加载），split 组合只能由宿主调用导出的 `open`/客户端服务；三包都没有真实 profile 独立安装/激活证据，也没有 legacy↔split 回滚演练 | 设计 split 入口接线（每个 feature 包自己的 UI 入口/selector），在独立测试 profile 里逐包启用/禁用并演练回滚；同一 profile 只能二选一 | 双激活会重复路由/轮询/状态写入；改接线前要先冻结最小 slot/事件 contract | P1 |
| B-46 | `npm run reload` 无法在打包 Desktop 上完成真实 toggle 验收 | DSH Desktop `browserAccess=false` 时所有 HTTP 路由（含 `GET /`）403，permit token 只有 Electron renderer 持有；`scripts/reload.mjs` 现在能自动发现 base、给 `--dry-run`/`--help` 和 403 的三条修复路径，但没有一次“真的 toggle 成功”的本机证据 | 由用户开启 Desktop 的 browser access（或等价许可）后做一次真实 reload 验收；若产品不打算支持，把脚本定位改成“诊断工具”并写明 | reload 失败会误判为插件问题；不要擅自改用户设置或重启应用 | P2 |
| B-47 | `docs/0.6.0-acceptance.md` / `docs/0.6.0-plan.md` 仍写着旧门禁数量与旧测试计数 | 两份文档是 W8/W13 时点的验收与计划快照，里面“九道门禁”“9/9 全过”“1496/1742 项测试”等行没有逐条标成历史，容易被当成当前现状；本轮 W3 文档同步的写作用域不含这两个文件。**2026-12-08 Wave 4A 文档修复**：已把门禁口径标成「W11 历史快照九道 / 当前 10 道」，旧测试数保留为历史快照并注明「当时」口径；如需连测试数一起改写成当前值，仍须按历史证据重新核对。**2026-12-08 Wave 4 文档收口（w4-docs3）**：已补 Wave 4 收口快照（2,743 tests / 2,742 pass / 1 skip 等）、把 W13d 标为历史时点、更新「当前 10 道」的内容说明，旧测试数继续按历史时点保留。**2026-12-08 Wave 5 收口（w5b-docs）**：`docs/0.6.0-acceptance.md` 顶部新增 Wave 5 快照并把 Wave 4 标为历史时点，`docs/0.6.0-plan.md` 新增 §二十一，当前数字（2,798 tests / 209 个测试文件等）与历史快照分开；文档数字仍无自动测试（见 B-60）。**2026-12-08 Wave 6 收口（w6-docs）**：`docs/0.6.0-acceptance.md` 顶部新增 Wave 6 快照并把 Wave 5 标为历史时点，`docs/0.6.0-plan.md` 新增 §二十二，当前数字（2,807 tests / 209 个测试文件等）与历史快照分开；文档数字仍无自动测试（见 B-60）。**2026-12-08 Wave 7/7d 收口（w7d-docs）**：`docs/0.6.0-acceptance.md` 顶部新增 Wave 7d 快照与 Wave 7 证据清单、把 Wave 6 标为历史时点，`docs/0.6.0-plan.md` 新增 §二十三/§二十四，当前数字（3,027 tests / 235 个测试文件 / 静态 corpus 15,481 断言 / `REQUIRED_TEST_FILES` 42 等）与历史快照分开；文档数字仍无自动测试（见 B-60）。 | 给历史行加“（历史快照，日期）”或更新门禁清单为 10 道、测试数引用“以当前 `verify` 输出为准”；更新前先确认对应历史结论不变 | 改动会牵涉历史证据的可信度，不能把旧快照数字改写成当前结果 | P2（文档） |

## 二·补三、Wave 4 收口遗留（2026-12-08 新增，来源：Wave 4 复审/收口与 w4-docs3 文档同步）

| 编号 | 项目 | 现状 | 要做什么 | 风险 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B-48 | bridge warm teardown 仍未 await（STAB-02） | `lib/bridge/lifecycle.js` 的 warm 收尾仍是 `void ...` 发后不管，`lib/index.js` 的 dispose 也是同步路径；进程退出/插件卸载时 warm runner 的收尾可能没跑完，测试端只能用 `settleMs` 经验值等（B-40 同类） | 给 bridge lifecycle 加 `disposeAsync()`：把 warm 收尾的 promise 收口到可 await 的 disposer，`index.js` 的插件卸载顺序改为先 await 再销毁池；补一条「卸载后 warm runner 已停」的回归 | 改卸载顺序影响宿主生命周期；等待过久会拖慢 reload；测试里的 `settleMs` 兜底要同步改语义 | P1 |
| B-49 | 拆分包真实 profile 独立安装/激活验收 | host-core / terminal / files 三包的 Host 侧与 Client 半均已在源码层面落地，但**仍无**真实 profile 逐包安装/启用/禁用/回滚证据（B-45 同源）；files 还缺 split UI 入口 | 在隔离的测试 profile 里逐包启用/禁用并演练 legacy↔split 回滚，记录可以复现的步骤与日志；同一 profile 只能二选一 | 双激活会重复路由/轮询/状态写入；没有 profile 证据时不能对外称「拆分包可用」 | P1 |
| B-50 | 拆分包 carrier 守卫是镜像实现 | `packages/host-core/route-carriers.js` 为自包含而镜像了 `lib/routes.js` 的 Host 围栏与 Origin/Sec-Fetch-Site 规则；`test/0.6.0-w4-splitsec.test.mjs` 的 parity 用例防漂移，但两边是靠测试同步，不是同一份代码 | 把围栏抽成可 vendored 的 `lib/route-guard.js`（或等价模块），host-core 与 legacy 共用同一份实现并进 vendor 闭包；抽完保留 parity 用例作为收敛证明 | 抽模块会动根 `lib/` 与 host-core vendor 入口，改动面比镜像大；抽错会让 403 行为分叉 | P2 |
| B-51 | 脱敏残余：带空格 POSIX 路径 / 正斜杠 UNC / 旧术语注释 | `redactText` 仍不覆盖「带空格的 `/path with space`」与正斜杠形式的 UNC（`//server/share`）；`lib/remote/runtime.js:690` 的注释还写「本地下载后上传」（用户不可见，但会误导后来改代码的人）；`84-remote-files.js` 同一句混用「本机/本地」（见 B-55） | 给 `redactText` 补空格路径与 `//server/share` 形态并加误伤反向断言；把旧术语注释改成「本机」；术语混用归 B-55 一并处理 | 正则会误伤 URL path 与需要保留的远端路径；扩太宽会把可读信息抹掉 | P2 |
| B-52 | xterm 分块：旧壳降级路径与真机验收 | `lib/client.xterm.js` 已落地，单测覆盖 `require.async` 与 `__DSH_BOOT__` 降级；但没有在真实 DSH 旧壳/桌面端看一次 Network 200 与终端可用；聚合包内联形态只由构建脚本保证。**Wave 5B 更新**：分块已包 IIFE 修复 HMR/同 realm 重复执行、`require.async` 失败后回读全局 `__dshSshTerminalVendor` 兜底，`test/0.6.0-xterm-chunk.test.mjs` 覆盖同 realm 二次执行与兜底；但旧壳降级与真机 Network 200 仍无证据 | 在旧壳（无 `require.async`）与当前桌面端各做一次真机验收：确认分块按 `?rev=` 200、终端可用、失败时出现「加载失败+重试」；把结论写进 release 记录 | 旧壳路径是浏览器端代码，只能真机验证；分块 404/版本错配会只坏终端 | P2 |
| B-53 | `packages/files` cap 余量只有 5,170 B | files Client 191,438 B / cap 196,608 B（余量仅 5,170 B / 2.63%，Wave 7 后已消耗约 846 B），是三个拆分包里最紧的；后续任何 UI 增量都可能先撞上限 | 下一步新功能进 files 包前先做预算评审：要么删等价旧样式/死代码，要么走 root 批准的 cap 变更（改 `verify-package-budgets.mjs` + gate 测试） | 为过门禁临时调 cap 会让预算失去意义；为省字节删功能是本末倒置 | P2 |
| B-54 | 构建与 CI 遗留（B3/B6/B9/B10/B11/B12） | ① B3/F-04：JS/CSS 注释压缩（构建期 strip）只作用于根构建，未移植到三个拆分包构建；② B6：`findTemplateLiterals` 不建模 `${}` 内正则，静态扫描有盲区；③ B9/B10：静态门禁启发式盲区（漏报换行/条件链等）；④ B11：tarball 门禁没有校验「必需文件都在」；⑤ B12：`ci.yml` 只在 push `main` 时触发，`iter/0.6.0` 的 push 不跑 CI | ① 评估把无损压缩移植到拆分包构建（先确认样式模板可证明是静态表）；② 给 `findTemplateLiterals` 补 `${}` 内正则/模板嵌套用例；③ 静态门禁的已知盲区写进脚本注释并在 review 清单里体现；④ tarball 门禁加必需文件断言（README/CHANGELOG/docs/errors 等）；⑤ 迭代分支 push 的 CI 触发策略由 root 决定（避免给共享 runner 加负载） | ① 压缩移植会改三个包的产物字节，需同步新鲜度/上限；② 静态分析越界会假红；④ 必需文件断言要随发布清单维护；⑤ 改 CI 触发面要 root 拍板 | P2/P3 |
| B-55 | i18n 与文案遗留（概念层面） | ① `84-remote-files.js` 仍有同一句「本机/本地」混用；② `file-missing` 一码三义（预览/本地目录/传输源，文案已中性化但语义仍复用）；③ 英文 `11-i18n-en.js` 的 “Download locally” 与中文「本机」的对应关系未逐条核对；④ PERF-11（deploy 串行命令）未做；⑤ F-09 i18n 按语言拆分构建（约 4 KB gzip）评估后不做 | ① 统一文件语境用词（保留「本地文件」这类路径语境，同一句不混用）；② 若语义继续分叉，考虑拆码或加 `context` 字段（先评估错误码冻结成本）；③ 术语表补英文对应规则并逐条核对；④/⑤ 保持 BACKLOG 记录，不排进本波 | ① 术语改动牵涉冻结字典（要走授权）；② 拆错误码会破坏对外契约；⑤ 拆分构建收益小、改动面大 | P2/P3 |
| B-56 | 安全残余：DNS 重绑定修复的验证边界 | SEC-10 已防 DNS 重绑定（Host 围栏），但没有浏览器 PoC（只做了静态/单测 parity 证据）；插件自己的 Web 路由不经过宿主 `/api` 的 Host 围栏（已自带同款围栏）；拆分包 files 路由的 SEC-09 静态扫描范围还需要单独确认 | 做一次本地浏览器 PoC（恶意 Origin 页面被 403）并留证据；把「插件路由自带围栏」写进安全说明；把拆分包 files 路由纳入 SEC-09 扫描或记录为已知边界 | 没有 PoC 时「已防重绑定」只是代码级推断；扫描范围扩大可能假红 | P2 |
| B-57 | 发布约束：聚合与拆分包不能同启 | 插件包 locale 卡片已去掉「不要与聚合插件同时启用」的警告（Wave 4），这条约束现在只存在于文档/测试；发布说明若漏写，用户可能双激活 | 发布说明必须保留「同一 profile 只能运行 legacy 单体或 split 组合之一」；评估是否在配置/启动日志里给一次显式提醒 | 双激活会重复路由/轮询/状态写入；加启动提醒要小心噪音 | P2 |

## 二·补四、Wave 5 收口遗留（2026-12-08 新增，来源：Wave 5A 只读复审 + Wave 5B 修复/门禁加固 + w5b-docs 文档同步；2026-12-08 Wave 6 收口更新 B-58/B-59，B-58 已修复）

| 编号 | 项目 | 现状 | 要做什么 | 风险 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B-58 | 终端引擎加载无超时 + 失败 tab 不自动恢复 | **【Wave 6 已收口】** 已加 **20 s 有界超时**（`TERMINAL_ENGINE_LOAD_TIMEOUT_MS = 20000`，超时只改状态、不取消底层请求，之后成功仍自愈）、页面级 `onTerminalVendorReady` 通知（失败/等待中的 tab 在别的 tab 或重试成功后自动重挂载）、重试经 `terminalVendorRetryLoad()` 丢弃悬挂单飞槽位并真正重发；`terminal.engineHint` 中英改为「检查网络后重试；若一直失败，请刷新页面」。证据 `analysis/optimize/reports/w6-engine-ux.md`（w5a-chunk F8） | 剩余：**首屏首次加载失败仍需人工重试/刷新**（残余随 B-59） | 20 s 是常量，慢网如需调参只改常量；极端情况下重试可能并发两个分块请求，由「第一个成功者发布 + 只通知一次」保证语义 | 已收口（残余见 B-59） |
| B-59 | HMR/首屏首次分块加载失败仍需刷新页面（Wave 6 残余） | 分块 IIFE + 全局兜底已修复重复执行与「执行过一次后 `require.async` 失败可恢复」，Wave 6 又把 `engineHint` 中英改成「检查网络后重试；若一直失败，请刷新页面」并加了 20 s 超时与失败 tab 自愈；但**第一次**加载就失败（首屏/网络/旧壳）时页面内仍没有自动刷新入口，用户需手动刷新或点重试（w6-engine-ux 残余） | 评估加载失败后自动重试一次或提供「刷新页面」动作；失败提示区分可重试与需刷新 | 自动刷新可能打断用户操作；文案要中英成对 | P3 |
| B-60 | 文档当前数字没有自动测试 | `docs/0.5.0-spec.md` §0.7/附录 B、`docs/0.6.0-plan.md` §二十三/§二十四、`docs/0.6.0-acceptance.md` 文首、`CHANGELOG.md` Wave 7 条目、`AGENTS.md` §2/§11/§12、`docs/plugin-architecture.md`、`docs/core-service-contract.md`、`packages/*/README.md`、README 都手写当前数字（bundle/chunk/包体/测试数/tarball/vendor），代码侧有 gate pin 但文档侧零校验（w5a-testmut A.3） | 可选加 `test/docs-facts.test.mjs`：从标注「当前快照」的段落抓数字与 `scripts/verify.mjs`/`verify-package-budgets.mjs` 的常量比对（跳过历史段落）；或保持人工 review 并在每个快照段标注日期 | 正则抓文档易假红/漏抓；成本约 1–2 小时 | P3 |
| B-61 | E10：test floor 与 pin 分居两文件 | `TEST_FLOORS` 数字在 `scripts/verify.mjs`、pin 在 `test/gate-test-floors.test.mjs`，两份同时改仍绿（Wave 5B 的必需文件表同样双份字面量）；floor 只防「降低」不防「同改」（w5b-gates 残留 E10） | 考虑 CI 侧独立快照哈希/独立仓清单，或把 floor 放进测试进程不可写的来源；成本高，需 root 决策 | 迁移会动门禁结构，可能影响 CI 可维护性 | P3 |
| B-62 | E5/E6：skip 上限未收紧 | 静态 skip 上限 15（实测 10）、运行期 skipped 上限 15（实测 1）仍宽；把测试改成 skip 在额度内仍可绿（w5b-gates 残留 E5/E6） | 把上限收紧到「实测 + 2」（静态 12、运行期 3）属 1 行预算变更 + 两份 pin 同步；需 root 批准 | 太紧会让合法平台 skip 误红（如 POSIX-only TERM trap 在 Windows 跳过） | P2 |
| B-63 | 拆分包真实 profile 激活验收（Wave 5 更新） | 仍是 B-45/B-49 的同一缺口：Wave 5B 补了 split carrier 行为用例（Origin/Sec-Fetch-Site 写守卫、connection 晚到/detach、split 日志），但**仍无**真实 profile 逐包安装/启用/禁用/回滚证据；files 也仍缺 split UI 入口 | 同 B-49：在独立、可回收的测试 profile 里逐包演练并留可复现步骤与日志；不要改现有用户 profile | 双激活会重复路由/轮询/状态写入；无证据不能对外称拆分包可用 | P1 |
| B-64 | carrier 依赖宿主私有 `connection.trustedHosts` | legacy 与 split carrier 都读宿主 `connection` 服务上的 `trustedHosts`（TS `private readonly`，不是公开 API）；未来 DSH 改成 `#private`/改名会让域名部署**静默**退回 403（只有一条 `connection carrier unavailable` warn） | 评估改读公开的 `webStartup.trustedHosts`（宿主接口里是 public）或双读 + 文档注明；加一条「字段消失时 warn 明确」的回归 | 换来源要先核对宿主真实形状；双读增加一处漂移面 | P2 |
| B-65 | `redactError(paths)` 的 POSIX spy 待 CI | **【已完成·已关闭（Wave 7 H-5）】** 条目前提已失效：`sendTextFailure` 已从 `packages/files/routes.js` 删除，7 个 `/remote/*`、`/local/*` 失败出口改走 `sendRedacted`/`redactError` 并显式传 `paths`；原「Windows 下 `sendTextFailure` 不传 `paths`、盘符被误打」的路径不存在了。Wave 7 另有 H-4/H-5 行为回归与 split/legacy parity 用例锁住「失败体走统一脱敏通道」 | 无需再做；若以后重新出现「路由失败体不走统一脱敏通道」的写法，由 SEC-09 静态门禁与 Wave 7 回归先抓 | 无（关闭项） | P3 |
| B-66 | 快速连接签名 Date/getter 硬化 | `quickSignatureValue` 对 Date/Map/Set 都序列化成 `{}`（不同 Date 撞名）、抛错 getter 直接传播、无深度上限（20k 层 RangeError）；真实快照来自 JSON API（域外），属硬化建议（w5a-hostfix F6） | 调用点包 try/catch 回退 `String(value)`；Date 特判 `toISOString()`；可选深度上限 | 真实使用面不受影响，收益有限 | P3 |

## 二·补五、Wave 7 收口遗留（2026-12-08 新增，来源：Wave 7 审计/复审/w7d-docs 文档同步）

> 编号说明：本批新条目从 **B-67** 起编号——原计划里的 B-66 已被「快速连接签名 Date/getter 硬化」占用，故后续条目顺延一位（原 B-66 重叠 batch → B-67，原 B-67 编辑器脱敏 → B-68，以此类推到 B-72）。B-65 已在原表关闭。

| 编号 | 项目 | 现状 | 要做什么 | 风险 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B-67 | 重叠 batch「先返回不保证落盘」 | 两条异步链的 batch 重叠时加入同一事务，非最外层 `endBatch()` 只减 depth 就返回；先返回的一方（如 `/workspaces/open` 已返回 200）的改动要等最后一个 batch 的 flush，若最终 flush 失败会与另一方的改动一起回滚（`w7c-review-host2.md` F-B，P3） | 给 `lib/native.js` 的 `reconcileNativeWorkspaces` 加模块级 single-flight（并发调用复用同一 promise，顺带合并重复扫描）；若不做，需在代码注释与验收文档明确该语义，并补齐失败全链路上报 | 真实调用点有 5 处（启动投影、`/native/sync`、workspaces open/create/reveal），改动面中等；single-flight 后并发调用共享同一成功/失败结果 | P3 |
| B-68 | split files 自定义 POSIX store root 的状态消息脱敏（剩余边界） | Wave 7e 已在 legacy `edit-status` / `discard-local` 的 200 出口用 `redactText(message, { store })` 处理消息；split 状态轮询复用 vendored `redactText`，覆盖 Windows、UNC、本机用户目录和凭据。普通消息、远端路径及状态字段不变。但 split 路由没有 store root 上下文，自定义 POSIX root 若不在通用路径规则内，消息里仍可能保留该路径 | 后续按 core service 契约评审最小脱敏上下文或显式回调，并补自定义 POSIX root 的真实 manager → route 回归；本轮收尾不扩展跨包 API | 仅剩 split 的自定义 root 边界；不能为了隐藏根目录而一律删除远端 POSIX 路径 | P3 |
| B-69 | W7C-12 详情页 `logsTick` 重取 loading 闪烁 | `53-device-detail.js` 的 `logsTick` 触发 `/hosts/info` 重取时先把 `info.host` 置 null，整页瞬间退化成 loading 骨架再恢复；设置页与侧栏两表面同时挂载时还会各发一次探测（`w7c-ui-code-audit.md` W7C-12，P3） | 重取时保留旧 `info.host`（只把 status 置 loading、host 不清空），只有首次进入/切换设备才显示整页骨架；`/hosts/info` 的重复请求在 store 做单飞或让 53 复用 50 的快照 | 只影响观感与探测次数；需补「重取期间不卸载详情内容」的行为回归，避免又把 loading 判定写死 | P3 |
| B-70 | 拆分包客户端不跟随宿主语言 | U-06 的宿主语言跟随只落在根客户端 `12-i18n-lang.js`；`packages/{terminal,files}/client/10-locale.js` 仍是各自的 navigator/localStorage 逻辑（`w7c-language-follow.md` §5 遗留） | 把「跟随 `<html lang>` + 插件自己的覆盖优先」语义移植到两个拆分包 locale 分片，并加根 ↔ split 的行为 parity；注意拆分包分片不能读聚合变量 | 拆分包是独立插件，语言范围与覆盖存储要各自定义；改动会动拆分包产物字节，files 余量只有 5,170 B | P3 |
| B-71 | 冻结 `10/11` 的 5 对 i18n 死 key（需 root 授权例外②） | Wave 7D 已按授权删除 15 对死 key；剩余 5 对全因定义在冻结的 `lib/client/10-i18n-zh.js` / `11-i18n-en.js` 而未动：`device.status.online/offline/failed`（纯死）、`panel.refresh`（仅测试断言基础字典值）、`device.reinstallRemoteServiceHint`（另有 50 覆盖与测试断言）；清单与删除路径见 `w7d-i18n-deadkeys.md` §8 | 按 AGENTS §6 例外②再授权一次「只删冻结字典内这 5 对定义 + 同步改 2 个测试断言」（不涉及改名/加 key/拆分包字典） | 改冻结文件必须 root 逐次授权；`device.reinstallRemoteServiceHint` 的 50 覆盖若单独删会让有效值回退成旧「项目」措辞，必须同轮一起删 | P3（需 root 授权） |
| B-72 | UI 术语与错误码呈现等 P3 观感项 | Wave 7 修完 P2 与多数 P3 后仍存在：① 列表页/详情页「项目/工作区」混用、行菜单「移除设备」vs「删除」（`w7a-ui-audit.md` U-09）；② 通用 `ErrorRow` 把错误码当裸文本渲染，与新建连接表单里的字段错误码 chip 形态不一致（`w7c-i18n-audit.md` W7C-15；「需要处理区」也缺错误码短标签，U-10）；③ 其余 P3 观感项：空态重复/同屏 3 个「新建连接」（U-11）、点击区域 <28×28（U-12）、placeholder 对比度 3.41:1（U-14）、行内 `⋯` 进 Tab 焦点串（U-16）、排序键盘首按 `↓` 高亮不移动（U-17）、「已断开/从未在线」设备仍显示「服务 运行中」（U-18）、onboarding 仍用 legacy `rem-*` 类（U-19）等 | 按 root 优先级分批：术语统一先定「项目/工作区」「移除/删除」约定并同步 `docs/terminology.md`（涉及冻结字典的需例外②授权）；错误码 chip 由 design-system owner 在 35 抽共享 `CodeChip`；其余观感项按 surface 分小任务派单 | 观感/一致性问题，单个影响小但面广；涉及冻结字典与设计系统 owner，不能顺手改 | P3 |

## 三、已否决（记录原因，不再重复评估）

| 编号 | 项目 | 否决原因 | 结论 |
| --- | --- | --- | --- |
| B-19 | 通知中心 | 与 DSH 自身通知/终端提示重复；维护两套通知会分裂用户预期；0.5.0 的“需要处理区”已覆盖面板内提醒 | 不做。除非用户明确要求跨应用通知，再单独立项 |
| B-20 | 项目模板 | 模板内容高度依赖用户习惯（语言、框架、目录结构），插件维护不过来；容易变成“半成品脚手架” | 不做。需要时用 DSH 自己的项目创建/脚本 |
| B-21 | 面板数字角标 / 全局浮动胶囊 | 0.5.0 明确去掉：侧栏空间小、角标会与 DSH 原生徽标冲突、浮动层遮挡内容 | 不做。进度只在列表“需要处理区” |
| B-22 | 在 DSH 底栏加入口 | 底栏是 agents-anywhere 等插件的公共区域，抢位置会打架 | 不做。入口固定在设置页 + 侧栏面板 + 快速连接 |
| B-23 | 远程 DSH 浏览器镜像 | 用户明确否定该交互：界面跑到系统浏览器里，登录态与本地 dsh 分离；0.5.0 已整条链路删除（`lib/view.js`、`lib/ssh-forward.js`、`view-*`、`lib/client/88-view.js`） | 不做。0.6+ 如需远程界面，走内嵌方案并先在规格附录 B 立新设计；B-01 的独立窗口也需按内嵌界面重新评估 |

## 四、维护约定

- 新条目按 B-编号 顺延，写清：价值、方案方向、风险/成本、优先级、来源。
- 已否决的条目不要删，保留原因；用户重新提出时先在任务里引用这条记录再讨论。
- 每个版本发布前 review 一次本清单：完成的移走（在 CHANGELOG 里体现），新增的补进来。
- 安全类（B-12/B-13/B-14）优先于功能类；不允许为了功能把安全项一直往后排。