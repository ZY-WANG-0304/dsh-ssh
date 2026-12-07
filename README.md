# dsh-ssh

[![npm](https://img.shields.io/npm/v/@looooong/dsh-ssh?style=flat-square&logo=npm&color=4D6BFE)](https://www.npmjs.com/package/@looooong/dsh-ssh)
[![CI](https://github.com/longguanhong0755/dsh-ssh/actions/workflows/ci.yml/badge.svg)](https://github.com/longguanhong0755/dsh-ssh/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-4D6BFE?style=flat-square)](LICENSE)
[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

**把远程机器接进 DeepSeek Harness：SSH、WSL、Docker 都是设备，远程目录直接成为工作区。**

[简体中文](README.md) · [English](README.en.md)

在远程机器上跑一个常驻的 dsh，本机只负责选目录、聊天、看状态。关掉本机 dsh，远程的 agent 和正在生成的回答继续跑；终端、文件、端口转发都在本机 dsh 里用。

> **0.6.0-next.6 已公开发布到 npm 的 `next` 频道（2026-12-04 root 核对）**：本版改进侧栏远程工作区图标，SSH 显示云朵、WSL 显示器、Docker 盒子；本地工作区文件夹图标不变，并有回归测试覆盖图标隔离与清理。npm `next` 为 0.6.0-next.6，可用 `npm i -g @looooong/dsh-ssh@next` 安装；默认 `latest` 仍为 0.4.1。0.6.0-next.3 / next.4 / next.5 均未发布。SSH 真机断网恢复与长跑验收仍未完成，因此这仍是预发布，不是正式版。
>
> 适用 DeepSeek Harness Desktop 0.2.x（本机 Node ≥ 22）。远端 dsh 版本跟随你本机已装的那一个，不需要单独挑版本。
>
> 仓库是 `dsh-ssh`，npm 包名 `@looooong/dsh-ssh`（插件 ID 与包名一致）。

---

## 它解决什么

- **重活在更强的机器上。** 笔记本跑不动的长任务放到 32 核的服务器，界面仍然在你手边，回答照样逐字出现。
- **关掉窗口不等于停下。** 远程是常驻服务，合上电脑、退出 dsh，远端继续编译、继续生成；下次打开接着看。
- **一台机器不够就一排。** 家里主机、公司服务器、WSL 发行版、容器里的环境都进同一个设备列表，工作区名后面标着设备，不用记 IP。

---

## 效果演示

截图来自真实运行的 dsh 和真实 SSH 主机，设备名与 IP 已替换为文档保留地址。截图拍摄于 beta.1，个别文案还是旧术语（项目），以当前版本为准。

### 远程设备管理

![远程设备管理](docs/demo-devices.png)

一台设备一行：设备类型图标、`root@host:22`、最近在线时间、工作区数。搜索框按设备名、地址或工作区过滤。离线、需更新、正在安装各有自己的状态；有问题的设备会先出现在列表顶部的「需要处理」区，并给出一个动作（重试连接、更新服务等）。

### 设备菜单

![设备行菜单](docs/demo-device-menu.png)

设备行的 `...` 菜单和设备详情页的菜单提供：编辑、连接 / 断开、重新安装 / 重启 / 停止远端服务、复制设备 ID、移除设备；详情页还多一项「运行诊断」。断开只断本机连接，远程任务照常运行。

### 新建连接

![新建连接](docs/demo-new-connection.png)

SSH / WSL / Docker 三类统一入口，支持从 `~/.ssh/config` 导入。填地址时先体检再保存：地址能不能解析、端口开不开、账号能不能登录，一次说清楚；首次连接显示主机密钥指纹，确认后记住。macOS 上不出现 WSL 入口。

### 创建工作区

![创建工作区](docs/demo-create-project.png)

工作区名 + 设备 + 文件夹。设备下拉第一项是「此电脑」，后面是已保存的远程设备，也能直接添加新设备。

### 选择远程文件夹

![远程文件夹浏览器](docs/demo-folder-picker.png)

远程没有本地路径可浏览，所以用内嵌的文件夹浏览器：输入路径、显示隐藏目录、逐级进入。SSH 设备走 SFTP，WSL 与 Docker 走本机命令。

### 原生侧栏里的远程工作区

![远程工作区行](docs/demo-workspace-row.png)

远程工作区直接出现在 dsh 原生侧栏：标题是「设备 · 目录」，后面跟状态——在线时是一个绿色标记，连接中 / 已停止 / 已断开等状态直接显示文字。悬浮与复制拿到的是远端路径，不会出现本机锚点。

![远程工作区行菜单](docs/demo-workspace-menu.png)

`...` 菜单可开终端、新建任务、查看文件、打开设备设置、复制远端路径、重命名、置顶、从侧栏隐藏、删除本地记录。开终端、新建任务、查看文件这三项只在设备在线时出现；复制远端路径离线也能用。删除只清本机投影和远端服务，**远程目录保留**，而且删掉就是删掉：侧栏投影只重建还在的工作区，不会把删掉的行放回来。只想让侧栏清爽、不想动远端服务时用「从侧栏隐藏」，之后在「SSH 远程」面板里点「在侧栏显示」就能拿回来。

### 流式会话

![流式远程会话](docs/demo-streaming.png)

回答在远端生成、本机逐字出现，和本机会话一样顺滑。agent 进程、工具调用和文件读写都发生在远程设备上。

---

## 0.5.0 有什么变化

- **远程终端**：工作区行或侧栏可开终端 tab，vim 可用；SSH 抖动时保留屏幕与待发按键，重连后接着用；刷新页面恢复屏幕。
- **文件页**：浏览、预览、上传、下载、直接改文本。保存结果区分「未执行」与「未知」：未知时不自动重试，先让你核对远端。
- **端口转发**：设备页管理 `-L` / `-R` 规则，只监听回环地址；可选自动启动，只恢复上次真在跑的规则。
- **快速连接**：侧栏标题行的搜索图标打开，搜索设备、工作区、转发和常用命令，最近使用会记住。命令面板里是 `sshRemote.quickConnect`，**默认没有绑定快捷键**（需要的话在 DSH 快捷键设置里自己绑）。
- **导入与多线路**：从 `~/.ssh/config` 搜索、预览、多选导入；一台设备可存多条地址/账号线路，按顺序切换。
- **原生集成**：侧栏行的标题、悬浮、复制、aria 都是远端路径；工作区菜单用原生菜单，重命名与删除保留原生行为。
- **错误与诊断**：连接类错误带阶段与下一步动作；诊断页只读地检查环境、运行时、服务、指纹和远端服务最近 40 行日志；设备详情页还能展开「最近日志」，看插件在本机记录的事件（最多 20 条，已脱敏）。
- **稳定性（beta.2）**：桥接改为单一读者、按水位去重；强杀后 1 秒内收敛未闭合回合；传输断开不再误判回合失败；页面隐藏时停止轮询。

---

## 能做什么

| | |
|---|---|
| 目标 | SSH（密码 / 私钥 / ssh-agent）、Windows 上的 WSL 发行版、本机 Docker 容器 |
| 添加设备 | 新建连接向导：先测试再保存、指纹确认、一键导入 SSH config |
| 创建工作区 | 主界面一个表单：工作区名、设备、文件夹；本机弹系统对话框，远程用内嵌浏览器 |
| 原生集成 | 远程工作区投影到原生侧栏，标题「设备 · 目录」，原生悬浮 / 复制 / 菜单 / 重命名 |
| 会话 | 远端流式返回，支持思考、工具调用、取消；关闭本机不中断 |
| 终端 | 工作区内的真 PTY，vim 可用；断线重连保留屏幕，刷新页面恢复 |
| 文件 | 浏览、预览（256 KiB）、上传下载、文本编辑（10 MB 以内）；SSH 设备可用本机编辑器打开 |
| 端口转发 | `-L` / `-R`，仅回环地址，自动启动，断线后重新确认远端监听 |
| 状态 | 运行时长、负载、内存、磁盘、往返延迟；服务状态在诊断页（含 PID 与 HTTP 码） |
| 诊断 | 一台设备一页：环境检查、运行时、服务状态、主机密钥指纹、最近 40 行日志，可复制成报告 |
| 部署 | 自动安装 Node 与 dsh、同步模型凭证、注册 systemd（或 setsid）服务 |
| 平台 | macOS 上不提供 WSL |

---

## 安装

**方式一：克隆后安装（推荐，便于随时更新）**

```bash
git clone https://github.com/longguanhong0755/dsh-ssh
cd dsh-ssh
node bin/install.mjs --profile desktop
```

**方式二：从 npm 安装**

```bash
npm i -g @looooong/dsh-ssh
dsh-ssh-install --profile desktop
```

> **注意**：上面的默认 npm 安装方式仍安装 `latest`（0.4.1），不自动切到预发布。0.6.0-next.6 已公开发布至 `next`，含侧栏远程设备图标修复；next.3 / next.4 / next.5 均未发布。要试用预发布，请显式选择 `next`：

```bash
npm i -g @looooong/dsh-ssh@next
dsh-ssh-install --profile desktop
```

> `next` 仍是预发布，不是正式版；SSH 真机断网恢复与长跑验收仍待完成。

装完**完全退出并重启** DeepSeek Harness（不是关窗口，是退出进程），侧边栏出现「SSH 远程」即成功。插件只改 profile 清单和 node_modules 链接，不碰任何远程服务器。

如果安装脚本提示找不到 profile，先启动一次 DeepSeek Harness 让它创建 `~/.dsh/profiles/desktop`，再重跑安装。

更新：方式一 `git pull` 后重跑 install；方式二 `npm i -g @looooong/dsh-ssh@latest` 后重跑 `dsh-ssh-install --profile desktop`。

卸载：`node bin/uninstall.mjs --profile desktop`（npm 安装用 `dsh-ssh-uninstall`）。只移除本机插件；远端服务需要先在界面上删除工作区。

---

## 快速上手

1. **加设备**：设置 → 远程设备 → 新建连接。填地址、账号、登录方式，点「测试连接」——通了再保存，指纹确认一次。
2. **建工作区**：主界面新建工作区 → 选设备 → 选文件夹 → 确认信任。首次会在这台机器上装 dsh（下载 Node + npm 安装，通常一两分钟），之后复用。
3. **开始聊**：点侧栏里的远程工作区，回答在远端流式生成。关掉窗口，远端继续跑。
4. **出问题**：打开设备详情页 → `...` → 运行诊断，一页看完环境、服务、指纹和日志，可复制成报告。

左侧「SSH 远程」面板只管理设备；工作区统一在主界面创建。设备列表还空着时会有一张三步引导卡，点「不再提示」后不再出现。

### SSH 设备

- 远端需要 Linux，能用密码、私钥或 ssh-agent 登录；不支持 Windows 作为 SSH 远端，请用它的 WSL 发行版或容器。
- 远端的 Node 要满足本机 dsh 的 `engines` 要求（当前 dsh 构建是 24.9 起；读不到本机版本信息时也按 24.9 判断）。低于要求时可以允许插件装一份便携 Node；远端还需要能访问 npm 镜像，或改用「本机下载后上传」。
- 主机密钥指纹首次确认后记住，之后变化会拒绝连接。

### WSL 设备（仅 Windows）

- 需要 Windows 10/11、已启用 WSL2，并至少有一个发行版；macOS 上不出现 WSL 入口。
- 走 `wsl.exe`，不需要 sshd，也不占端口。
- 「以 root 运行」会让远端 host、agent 和终端都以 root 身份运行，非必要不用。
- 发行版里同样要能跑 Node 与 dsh；首次部署会自动准备运行时。

### Docker 设备（本机容器）

- 容器要在运行，插件用 `docker exec` 进去，不需要对外发布任何端口。
- 容器里要有常见的 POSIX shell 与 Node；首次部署同样会准备运行时。

---

## 诊断、日志与排查

**诊断页**：设置 → 远程设备 → 点开一台设备 → `...` → 运行诊断。报告是只读的，跑一遍和向导相同的环境检查，列出运行时版本、服务状态（含 PID、HTTP 码）、主机密钥指纹和最近 40 行服务日志；出问题时直接给下一步动作，可一键复制。日志来自远端服务，贴到公开 issue 前先检查里面有没有令牌或内网地址。

**错误码**：失败响应通常带 `code`、`error`、`hint`、`retryable`，连接类还带 `stage` 与 `action`；少数按规格 E.2 返回纯文本的 404（文件不存在、编辑会话失效）保持不带 `code`。完整对照表见 [docs/errors.md](docs/errors.md)（由 `lib/errors.js` 生成，`npm run docs:errors` 更新）。常见几种：

| 错误码 | 含义 | 下一步 |
|---|---|---|
| `remote-authentication-failed` | 用户名、密码或私钥不对 | 重新输入；确认 sshd 允许这种登录方式 |
| `remote-host-key-changed` | 主机密钥指纹和上次记录不一致 | 确认机器确实重装过，再更新指纹 |
| `remote-host-not-found` | 主机名解析失败 | 检查拼写，或直接填 IP 地址 |
| `preflight-failed` | 远端预检没通过（系统、磁盘、主目录或 npm 镜像） | 按诊断里的检查项逐条处理；镜像问题可改用「本机下载后上传」 |
| `terminal-offline` | 终端没能打开远端通道 | 确认设备在线后重新连接 |

旧版本里的 `runtime-*` 部署失败码已由 `preflight-failed` 的结构化检查项取代，完整清单仍以 [docs/errors.md](docs/errors.md) 为准。

**日志**：

- 本机插件日志在 DSH 进程控制台，行首是 `[ssh-remote]`；桥接细节以 `bridge:` 开头。
- 远程服务日志在远端，诊断页读的就是它最后 40 行；排查完可以在设备菜单里重装、重启或停止服务。
- 会话文件坏了（侧栏里会话消失、打不开）时，仓库里的 `node scripts/session-scan.mjs` 只读扫描本机会话日志并报告问题。

---

## 常见问题

**远端必须是 Linux 吗？**
是。远端服务用 systemd（有的话）或 setsid 常驻，两者都是 Linux 的。Windows 主机请用它的 WSL 发行版，或把环境跑在容器里。

**远端需要先装 Node 吗？**
不必须，但不能低于要求。远端 Node 版本不够（当前 dsh 构建要 24.9 起）时，首次部署会下载一份便携 Node（约 30 MB，校验后解压，只给 dsh 用），不污染系统。环境检查会把这件事提前告诉你。

**关掉本机 dsh，远程会话会断吗？**
不会。远端是独立常驻服务，本机只是接上去。重新打开后状态会自己收敛；启动时若连不上，会有一条横幅说明并可以一键重试。

**密码存在哪？**
优先存系统凭据库（Windows 凭据管理器 / macOS 钥匙串 / Linux libsecret），`state.json` 里只有一个后端标记。没有可用凭据库时退回 0600 文件，健康自检会告警。凭据跟随系统账户，换电脑要重新输入。

**远端 dsh 会暴露到局域网吗？**
不会。远端只监听 `127.0.0.1`，跨机访问走 SSH；插件的端口转发也只绑回环地址，不监听对外网卡。

**用自定义域名或反向代理访问 DSH 面板时，「SSH 远程」读不出数据 / 返回 403？**
插件会在本机校验每个请求的 Host 归属：`localhost`、`127.0.0.1`、`[::1]` 和任意 IP 字面量（如 `192.168.1.5`）直接放行，其它域名默认 403——这是为了挡住 DNS 重绑定攻击，读接口也一样。用域名或反代访问时，显式声明受信任的 host：环境变量 `DSH_SSH_TRUSTED_HOSTS`（逗号分隔的裸 `host` 或 `host:port`），或启动 DSH 时加 `dsh web --trusted-host <域名>`；插件会按请求合并这两处声明，聚合插件与拆分插件包的路由都认。插件选项 `trustedHosts` 只用于程序化集成与测试，不是用户配置入口（插件入口不接收插件配置）。桌面 App 与 `127.0.0.1`/`localhost` 访问不受影响。

**删除工作区会删掉远端代码吗？**
不会。删除只清本机的投影和远端服务，工作区目录原样保留。

**远端已经装了别的版本 dsh 怎么办？**
插件按版本管理：远端版本落后时，设备行会显示「需更新 vX→vY」，列表顶部「需要处理」区出现「远端服务版本落后 · 更新服务」，点一下就装新版本并重启服务；重装 / 重启 / 停止也都在设备菜单里。

**为什么第一次建工作区要等一两分钟？**
首次部署要上传 dsh 包、准备 runtime、注册服务、拉起进程。进度条会显示百分比和按当前速度估算的剩余时间；第二次起只是启动一个进程。

**装的时候 npm 说 `ssh2` 的 install 脚本被拦下了？**
那是 ssh2 可选的原生加速模块，跳过也能正常连接（走纯 JS 实现）。想让它跑起来就在 npm 里允许该脚本后重装，不处理也没关系。

**`dsh-ssh-remote` 这个名字呢？**
那是别人占用的 npm 包。这个项目的包名是 `@looooong/dsh-ssh`，插件 ID 与包名一致；从旧安装升级时 `bin/install.mjs` 会顺手清掉旧 ID 的清单项。

---

## 数据与安全

- 设备与设置保存在本机 `$DSH_HOME/ssh-remote/state.json`（POSIX 上 0600；Windows 依赖用户配置目录的 ACL），不写入远程；
- SSH 密码与私钥口令优先存进系统凭据库，`state.json` 只留 `auth.secretBackend` 标记；系统凭据库不可用时退回 0600 的 `state.json`，健康自检会告警；
- 远程 dsh 只监听 `127.0.0.1`，不对外暴露；
- 本机面板 API 对每个请求校验 Host 归属（默认只信任回环地址与 IP 字面量，其它域名 403，防 DNS 重绑定）；用域名/反代访问时需用 `DSH_SSH_TRUSTED_HOSTS` 环境变量或 `dsh web --trusted-host` 声明受信任域名（见常见问题）；
- 首次连接记录主机密钥指纹，之后指纹变化会拒绝连接；
- 默认把本机模型凭证以 0600 同步到远程工作区，可在设置里关闭；
- 插件自身不收集使用数据、不上报遥测，也不主动访问你配置的设备以外的网络。

---

## 限制

- 远程目标需要 Linux 环境，Node 满足本机 dsh 的 `engines` 要求（当前为 24.9 起，或允许插件装便携 Node），且能访问 npm 镜像或本机上传；
- 不支持 Windows 作为 SSH 远端；WSL 仅在 Windows 本机可见；
- 登录方式有密码、私钥（含口令）和 ssh-agent 三种。ssh-agent 用的是**本机 DSH 进程环境里的** `SSH_AUTH_SOCK`（Windows 上是 `\\.\pipe\openssh-ssh-agent` 这类命名管道）：插件只借用 agent 里已加载的私钥签名，不读取、不保存私钥或口令。`SSH_AUTH_SOCK` 没设置时不会退化成密码重试，而是直接报 `ssh-agent-unavailable` 并提示先启动 agent 再 `ssh-add`。**不支持 agent 转发（`-A`）**，agent 只用于本机到远端这一跳的认证；
- 每个会话首轮要付一次远端 runner 的冷启动（4–5 秒）；空闲时会预热下一轮，追问基本即时。热 runner 占远端约 200 MB 内存，默认只保留最近 2 个工作区，其余走冷启动；
- 本机不镜像远程文件，agent 与工具都在目标环境执行；
- 文本编辑上限 10 MB，预览上限 256 KiB，超过只能下载；本机编辑器只对 SSH 设备开放；
- 终端需要远端是 POSIX shell 环境，`-R` 转发需要 sshd 允许 `AllowTcpForwarding`；
- 端口转发只绑定回环地址，不监听 `0.0.0.0`；
- 真机 30 秒断网与 8 小时长跑验收还没完成，0.6.0-next.6 仍是预发布，不是正式版。root 已确认 npm `next` 为 0.6.0-next.6，可显式安装；默认 `latest` 仍为 0.4.1，next.3 / next.4 / next.5 均未发布。历史 stage 成功与 direct E403 均保留，实际公开发布来源仍待核对；公开可用不证明 direct OIDC 已修复或未来可用，也不推断用户已审批。

---

## 参与开发

```bash
git clone https://github.com/longguanhong0755/dsh-ssh
cd dsh-ssh
npm run check     # 全仓语法门禁（含拆分包与 test/gate-*.test.mjs），比 verify 快
npm test          # 单元与回归测试，只用 node:test，没有测试框架依赖
npm run verify    # CI 跑的全套 10 道门禁：语法、错误表、样式、客户端两产物与拆分包产物新鲜度/体积、fire-and-forget、定时器清理、测试（含测试数/断言的防假绿下限）、打包清单
npm run e2e:fake  # 假 SSH/loopback 端到端（15 场景，不需要真机）
```

界面代码拆在 `lib/client/` 下的若干 part 文件里，按文件名顺序拼成 `lib/client.js`（classic script，不用打包器）。改了任一部分先 `npm run build:client` 再提交，`npm run verify` 会在产物过期时失败并还原文件。每个 part 的第一行固定为 `// part: <name> -- <这段负责什么>`。

终端的 xterm vendor 不放在首屏包里：构建期把 `05-vendor-xterm.js` 标记的 vendor 正文写进独立分块 `lib/client.xterm.js`（约 292 KB，另有主包 846 KB），第一次打开终端 tab 才按需下载。总字节基本不变，省的是「每次启动都下载/解析这 29 万字节」——从不用终端的用户这一块完全不下载；加载有 20 秒上限：超时或失败时终端视图会给可重试的「加载失败 + 重试」，同一页面里其它终端 tab 或重试成功后，失败 tab 会自动恢复，插件其它功能不受影响。聚合包 `packages/client` 构建仍内联 xterm（兼容形态：继续可用、不发分块请求）。

仓库同时带 `packages/` 下的拆分插件包（core、terminal、files）：它们的 Host/Client 源码在各自目录，产物 `client.js` 由包内构建脚本生成并有体积上限，改包内源码后按该包 README 的命令重建；`npm run verify` 会把每个包产物重建到临时目录逐字节比对。

三个容易漏的约定，脚本会拦：新增的错误码要 `npm run docs:errors` 同步到 `docs/errors.md`；新增的样式类要真的写进样式分片（`npm run styles` 双向检查，防止只改了引用没改选择器，也防死样式）；新增界面文案的中英文 key 必须成对，基础字典分片不要直接改（`test/i18n-parity.test.mjs` 与 `test/i18n-client-keys.test.mjs` 检查）。

---

## License

MIT

## 社区

本开源项目已链接并认可 [LINUX DO](https://linux.do/) 社区。