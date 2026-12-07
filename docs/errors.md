# Error codes

Generated from `lib/errors.js` — run `npm run docs:errors` after changing the catalog.

Failure responses normally carry `code`, `error`, `hint` and `retryable`; the
plain-text 404s required by spec E.2 (`file-missing`, `edit-not-found`)
deliberately carry only `ok:false` and `error`, with no `code`. The wizard and
the diagnostics page show `hint` under the failure, so a red line always comes
with the next action.

## 中文

| 代码 | 处理方式 | 可重试 |
| --- | --- | --- |
| `config-parse-failed` | 配置文件解析失败。确认它是有效的 JSON/配置格式，或先从备份恢复。 | 否 |
| `config-write-failed` | 配置写不进去。检查配置文件和所在目录的写权限、磁盘空间，再重试。 | 是 |
| `edit-not-found` | 这次编辑会话已经结束（超时或已停止同步）。重新打开文件再编辑。 | 否 |
| `editor-unavailable` | 找不到设置里的本机编辑器。到设置里重新选一个可执行文件，或清空这一项改用系统默认程序。 | 是 |
| `file-binary` | 这是二进制文件（含 NUL 字节），不能当文本编辑。需要改就先下载，改完再上传。 | 否 |
| `file-is-directory` | 这个路径是目录，不能当文件打开。进入目录后选择里面的文件。 | 否 |
| `file-missing` | 文件或目录不存在或不可读。确认路径没有写错，并检查读取权限。 | 否 |
| `file-remote-changed` | 保存前发现远端文件已被改过。重新打开或对比差异，确认要覆盖再保存。 | 是 |
| `file-too-large` | 文件超过编辑上限。改用下载，或在远端终端里处理这个文件。 | 否 |
| `forward-bind-failed` | 本机监听端口被占用。关掉占用它的程序，或让插件换一个空闲的本地端口。 | 是 |
| `forward-remote-denied` | 远端 sshd 不允许端口转发（AllowTcpForwarding 关闭），或该端口在这个用户下不可绑定。在服务器上放开转发，或换一个端口。 | 否 |
| `known-host-not-found` | 这条主机密钥记录已经不存在（可能刚被删除或已过期），刷新列表即可。 | 否 |
| `preflight-failed` | 按上面的检查项处理后再试：换 Linux 目标、清理磁盘、确认主目录可写，或改用「本机下载后上传」。 | 是 |
| `proxy-hop-denied` | 跳板上的 sshd 不允许转发（AllowTcpForwarding 关闭，或该地址被拒）。在跳板上放开转发，或把这条线路改成直连。 | 否 |
| `proxy-hop-failed` | 跳板设备没连上，或它没能转发到目标。先测跳板设备的连接；跳板能连、目标仍打不开，就在跳板上确认目标地址和端口可达。 | 是 |
| `proxy-hop-loop` | 跳板链路形成环或超过 3 跳。把其中一条线路改成直连，或换一个不在同一条链路里的跳板。 | 否 |
| `proxy-jump-missing` | 这条线路的跳板设备已经不在了（被删除或不是 SSH 设备）。重新选一个跳板，或把这条线路改成直连。 | 否 |
| `remote-authentication-failed` | 检查用户名、密码或私钥；确认服务器允许这种登录方式（PasswordAuthentication / PubkeyAuthentication）。 | 否 |
| `remote-authentication-key-missing` | 这台设备的凭据没有读到（系统凭据库可能已锁定），重新输入一次密码或私钥口令。 | 否 |
| `remote-authentication-unsupported` | 服务器只接受交互式二次验证，改用私钥登录，或在服务器上关闭该验证方式。 | 否 |
| `remote-connection-closed` | 连接在握手完成前被关闭：多半是端口写错、被防火墙重置，或服务器拒绝了该客户端。 | 是 |
| `remote-connection-timeout` | 确认地址和端口正确、sshd 正在监听，并检查本机或云安全组的防火墙。 | 是 |
| `remote-host-key-changed` | 主机密钥与上次记录不一致。确认这台机器确实重装过，再在设备详情里更新指纹。 | 否 |
| `remote-host-not-found` | 主机名解析失败，检查拼写，或直接填 IP 地址。 | 是 |
| `remote-host-unreachable` | 网络不通或端口未开放：先在终端试一次 ssh，再检查防火墙和 SSH 服务。 | 是 |
| `route-all-failed` | 所有线路都连不上。按错误里每条线路给出的原因逐条排查，或先只测一条线路，再决定换主线路。 | 是 |
| `route-none` | 这台设备还没有可用线路。到设备设置里加一条（主机、端口、用户名），再试一次。 | 是 |
| `runtime-disk-low` | 远端主目录剩余空间不足（需要约 300 MB）。清理后重试。 | 是 |
| `runtime-install-failed` | 安装 npm 包失败，展开日志看最后几行；常见原因是镜像不可达或磁盘满。 | 是 |
| `runtime-no-service-manager` | 这台机器没有 systemd，服务会用 setsid + crontab 常驻；如果也没装 crontab，重启后需要手动重连。 | 是 |
| `runtime-node-engine` | 远端 Node 版本低于这个 dsh 版本的要求。允许插件安装便携 Node，或先升级远端 Node。 | 是 |
| `runtime-permission` | 远端目录不可写。确认登录用户对主目录有写权限。 | 否 |
| `runtime-port-in-use` | 目标端口已被占用。删掉这个项目后重新创建，插件会换一个空闲端口。 | 是 |
| `runtime-registry-unreachable` | 远端访问不了 npm 镜像。把安装方式改成「本机下载后上传」，或换一个镜像地址。 | 是 |
| `runtime-sudo-required` | 安装系统服务需要 root 或 sudo。换用 root 账号，或让插件退回 setsid 方式运行。 | 是 |
| `runtime-unsupported-platform` | 远端服务依赖 Linux 的 systemd/setsid；请使用 Linux 主机、WSL 或 Docker。 | 否 |
| `runtime-version-invalid` | dsh 版本号格式不对。版本号要写成「主版本.次版本.修订号」，例如 0.6.0 或 0.6.0-beta.1，不能带路径、空格或换行。 | 否 |
| `source-server-lock-operation-failed` | 创建、删除安装锁或读取锁状态失败。检查远端主目录的写权限和磁盘空间，处理后重试；若锁目录仍在，先确认没有安装进程再清理。 | 否 |
| `source-server-lock-recovery-required` | 远端安装锁的状态无法确认（信息缺失、旧版锁或保护目录繁忙）。先确认远端没有安装进程，再人工检查安装锁与保护目录，确认后再手动清理；不要盲目删除。 | 否 |
| `source-server-lock-release-failed` | 远端服务已经安装完成，但安装锁的释放未确认（保护目录繁忙或远端未返回状态）。先确认没有安装进程，再人工检查并清理安装锁；安装本身不需要重做。 | 否 |
| `source-server-update-in-progress` | 另一台桌面正在更新这台设备的远端服务，等它完成后再重试。 | 是 |
| `ssh-agent-unavailable` | 没有检测到可用的 ssh-agent。先启动 ssh-agent 并用 ssh-add 加载私钥，再重试；或改用私钥登录。 | 否 |
| `terminal-closed` | 终端已经关闭（连接断开或会话结束）。需要继续操作就重新打开一个终端；远端正在运行的任务不受影响。 | 否 |
| `terminal-limit` | 同时打开的终端数量已达上限。先关掉不用的终端，等它断开后再开新的。 | 是 |
| `terminal-offline` | 终端没能打开远端通道。确认设备在线后点「重新连接」；仍失败就看设备详情里的连接错误。 | 是 |
| `transfer-busy` | 传输队列已满，或这台设备正在传别的任务。等前面的任务完成再入队，或一次少选几个文件。 | 是 |
| `transfer-cancelled` | 这次传输已取消，目标文件没有被半成品覆盖。需要时重新入队即可。 | 否 |
| `transfer-connection-lost` | 传输过程中连接断了。重新连接后再传一次；已经传完的文件不需要重传。 | 是 |
| `transfer-local-disk-full` | 本机目录写不下这个文件（磁盘已满）。换一个本机目录或清理空间，再重新入队。 | 是 |
| `transfer-not-found` | 终态任务只保留 10 分钟。需要的话重新入队；还在传的任务刷新列表即可。 | 否 |
| `transfer-permission-denied` | 远端路径对这个用户不可读写。确认目标目录可写（下载时源文件可读）后重新入队。 | 否 |
| `transfer-remote-disk-full` | 远端目标目录所在的磁盘满了。清理远端空间或换一个目标目录，再重新入队。 | 是 |
| `transfer-source-missing` | 本机源文件不存在、是目录或读不了。重新选择要上传的文件。 | 否 |
| `transfer-target-changed` | 源文件或目标文件在这次传输期间变了，不能接着上次的进度继续。放弃续传，从头再传一次。 | 否 |
| `transfer-verify-failed` | 传输后大小校验不一致，目标文件可能已经被替换。先核对文件内容，确认后再重试，不要盲目重传。 | 否 |

## English

| Code | What to do | Retryable |
| --- | --- | --- |
| `config-parse-failed` | The config file could not be parsed. Make sure it is valid JSON/config, or restore it from a backup. | No |
| `config-write-failed` | Writing the config failed. Check the config file and directory permissions and free space, then retry. | Yes |
| `edit-not-found` | This edit session has ended (it timed out or syncing stopped). Reopen the file to edit it again. | No |
| `editor-unavailable` | The configured local editor cannot be found. Pick a valid executable in settings, or clear it to use the system default. | Yes |
| `file-binary` | This is a binary file (contains NUL bytes) and cannot be edited as text. Download it, edit locally, then upload it back. | No |
| `file-is-directory` | That path is a folder, not a file. Open the folder and pick a file inside it. | No |
| `file-missing` | The file or folder does not exist or cannot be read. Check the path is right and that you have read permission. | No |
| `file-remote-changed` | The remote file changed since it was opened. Reopen it or review the diff before overwriting it. | Yes |
| `file-too-large` | The file is larger than the editor limit. Download it, or work on it from a remote shell. | No |
| `forward-bind-failed` | The local listen port is taken. Free it, or let the plugin pick another free local port. | Yes |
| `forward-remote-denied` | The remote sshd refused the forward (AllowTcpForwarding is off, or the port is not bindable for this user). Enable forwarding on the server, or pick another port. | No |
| `known-host-not-found` | This host-key record no longer exists (it may have just been deleted or expired). Refresh the list. | No |
| `preflight-failed` | Fix the failing checks first: a Linux target, free disk, a writable home, or download-locally mode. | Yes |
| `proxy-hop-denied` | The jump host refused the forward (AllowTcpForwarding is off, or the destination is not allowed). Enable forwarding on the jump, or make this route direct. | No |
| `proxy-hop-failed` | The jump device could not be reached, or it could not forward to the target. Test the jump device first; if it connects, check on the jump that the target address and port are reachable. | Yes |
| `proxy-hop-loop` | The jump chain loops or is longer than 3 hops. Make one of these routes direct, or pick a jump device that is not on the same chain. | No |
| `proxy-jump-missing` | The jump device this route names is gone (deleted, or not an SSH device). Pick another jump device, or make this route direct. | No |
| `remote-authentication-failed` | Check the user, password or key, and that the server allows this login method. | No |
| `remote-authentication-key-missing` | The stored credential could not be read; enter the password or passphrase again. | No |
| `remote-authentication-unsupported` | The server only offers interactive verification; use a private key or disable it on the server. | No |
| `remote-connection-closed` | The connection closed before the handshake finished; usually a wrong port, a firewall reset, or a refused client. | Yes |
| `remote-connection-timeout` | Check the address and port, that sshd is listening, and any firewall or security group. | Yes |
| `remote-host-key-changed` | The host key changed. Confirm the machine was reinstalled, then update the fingerprint in the device details. | No |
| `remote-host-not-found` | The host name did not resolve; check the spelling or use an IP address. | Yes |
| `remote-host-unreachable` | The host is unreachable: try ssh in a terminal, then check the firewall and SSH service. | Yes |
| `route-all-failed` | Every route failed. Work through the reason listed for each route, or test one route at a time before switching the active one. | Yes |
| `route-none` | This device has no usable route. Add one (host, port, user) in the device settings, then retry. | Yes |
| `runtime-disk-low` | The remote home is low on space (about 300 MB needed). Free space and retry. | Yes |
| `runtime-install-failed` | Installing the npm package failed; expand the log for the last lines (registry or disk). | Yes |
| `runtime-no-service-manager` | No systemd here; the service runs under setsid + crontab. Without crontab it must be reconnected after a reboot. | Yes |
| `runtime-node-engine` | The remote Node is older than this dsh build requires. Allow the portable Node, or upgrade Node on the host. | Yes |
| `runtime-permission` | The remote directory is not writable for this user. | No |
| `runtime-port-in-use` | The port is already in use. Recreate the project so the plugin picks a free port. | Yes |
| `runtime-registry-unreachable` | The host cannot reach the npm registry. Switch to download-locally-then-upload, or change the mirror. | Yes |
| `runtime-sudo-required` | Installing the system service needs root or sudo. Use root, or let the plugin fall back to setsid. | Yes |
| `runtime-unsupported-platform` | The remote service needs Linux systemd/setsid; use a Linux host, WSL or Docker. | No |
| `runtime-version-invalid` | The dsh version has the wrong form. Write it as major.minor.patch, such as 0.6.0 or 0.6.0-beta.1, without paths, spaces or line breaks. | No |
| `source-server-lock-operation-failed` | Creating, removing or reading the install lock failed. Check write permission and free space in the remote home, then retry; if the lock directory is still there, confirm no install process is running before removing it. | No |
| `source-server-lock-recovery-required` | The remote install lock state cannot be confirmed (missing metadata, a legacy lock, or a stuck guard). Confirm no install process is running on the host, then inspect the install lock and guard directory by hand and clean them up only after that. | No |
| `source-server-lock-release-failed` | The remote service was installed, but the install lock release could not be confirmed (the guard is busy or the host returned no status). Confirm no install process is running, then check and remove the lock by hand; the install itself does not need to run again. | No |
| `source-server-update-in-progress` | Another desktop is updating this device; retry when it finishes. | Yes |
| `ssh-agent-unavailable` | No ssh-agent was found. Start ssh-agent, add your key with ssh-add, then retry; or sign in with a private key instead. | No |
| `terminal-closed` | This terminal is already closed (connection dropped or session ended). Open a new terminal to continue; remote tasks are unaffected. | No |
| `terminal-limit` | The open-terminal limit is reached. Close a terminal you no longer use, then open a new one. | Yes |
| `terminal-offline` | The terminal could not open a channel to the host. Confirm the device is online and reconnect; if it still fails, read the connection error in the device details. | Yes |
| `transfer-busy` | The transfer queue is full, or this device is already transferring. Wait for the running task, or pick fewer files at once. | Yes |
| `transfer-cancelled` | This transfer was cancelled and the target was never replaced by a partial file. Enqueue it again if you still need it. | No |
| `transfer-connection-lost` | The connection dropped mid-transfer. Reconnect and run it again; files that already finished need no re-send. | Yes |
| `transfer-local-disk-full` | The local disk cannot hold this file (no space left). Choose another local folder or free space, then enqueue again. | Yes |
| `transfer-not-found` | A finished transfer is only kept for 10 minutes. Enqueue it again if you still need it; refresh the list for a task that is still running. | No |
| `transfer-permission-denied` | The remote path is not readable or writable for this user. Make the target directory writable (or the source file readable), then enqueue again. | No |
| `transfer-remote-disk-full` | The remote disk holding the target directory is full. Free space or choose another target directory, then enqueue again. | Yes |
| `transfer-source-missing` | The local source is missing, is a directory, or cannot be read. Pick the file to upload again. | No |
| `transfer-target-changed` | The source or target changed since the last attempt, so that progress cannot be resumed. Start a fresh transfer instead. | No |
| `transfer-verify-failed` | The size check after the transfer did not match, so the target may already have been replaced. Inspect the file before retrying rather than re-sending blindly. | No |
