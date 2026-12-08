// AUTO-GENERATED from lib/errors.js by scripts/vendor-packages.mjs - do not edit by hand.
// One place that turns a failure into something a person can act on.
//
// The Host already attaches machine codes to the failures it raises
// (`remote-authentication-failed`, `source-server-update-in-progress`, …).

// This module adds the part the raw message never carries: the next action.
// JSON routes keep sending `{ok:false,error,code?,hint?,hintEn?,retryable?}` so
// older clients are unaffected, and the wizard renders `hint` under the reason
// line. A failure that names the part of the chain that broke also gains an
// optional `stage` (spec T) and, when the producer named one, an `action`
// token; `retryable` stays the authority for whether a retry is offered.

/** Known codes: a one-line next action in both UI languages. */
export const ERROR_CATALOG = {
  'remote-authentication-failed': {
    hint: '检查用户名、密码或私钥；确认服务器允许这种登录方式（PasswordAuthentication / PubkeyAuthentication）。',
    hintEn: 'Check the user, password or key, and that the server allows this login method.',
    // Bad credentials need the user (spec T: action `edit-credentials`); a
    // retry button would only repeat the same rejected login.
    retryable: false
  },
  'remote-authentication-unsupported': {
    hint: '服务器只接受交互式二次验证，改用私钥登录，或在服务器上关闭该验证方式。',
    hintEn: 'The server only offers interactive verification; use a private key or disable it on the server.',
    retryable: false
  },
  'remote-authentication-key-missing': {
    hint: '这台设备的凭据没有读到（系统凭据库可能已锁定），重新输入一次密码或私钥口令。',
    hintEn: 'The stored credential could not be read; enter the password or passphrase again.',
    // The next step is re-entering the credential (`edit-credentials`), not a retry.
    retryable: false
  },
  'ssh-agent-unavailable': {
    hint: '没有检测到可用的 ssh-agent。先启动 ssh-agent 并用 ssh-add 加载私钥，再重试；或改用私钥登录。',
    hintEn: 'No ssh-agent was found. Start ssh-agent, add your key with ssh-add, then retry; or sign in with a private key instead.',
    // The fix is to start the agent or change the auth method, not to retry the
    // same attempt: a retry would hit the same missing socket.
    retryable: false
  },
  'remote-connection-timeout': {
    hint: '确认地址和端口正确、sshd 正在监听，并检查本机或云安全组的防火墙。',
    hintEn: 'Check the address and port, that sshd is listening, and any firewall or security group.',
    retryable: true
  },
  'remote-connection-closed': {
    hint: '连接在握手完成前被关闭：多半是端口写错、被防火墙重置，或服务器拒绝了该客户端。',
    hintEn: 'The connection closed before the handshake finished; usually a wrong port, a firewall reset, or a refused client.',
    retryable: true
  },
  'remote-host-key-changed': {
    hint: '主机密钥与上次记录不一致。确认这台机器确实重装过，再在设备详情里更新指纹。',
    hintEn: 'The host key changed. Confirm the machine was reinstalled, then update the fingerprint in the device details.',
    retryable: false
  },
  'known-host-not-found': {
    hint: '这条主机密钥记录已经不存在（可能刚被删除或已过期），刷新列表即可。',
    hintEn: 'This host-key record no longer exists (it may have just been deleted or expired). Refresh the list.',
    retryable: false
  },
  'remote-host-not-found': {
    hint: '主机名解析失败，检查拼写，或直接填 IP 地址。',
    hintEn: 'The host name did not resolve; check the spelling or use an IP address.',
    retryable: true
  },
  'remote-host-unreachable': {
    hint: '网络不通或端口未开放：先在终端试一次 ssh，再检查防火墙和 SSH 服务。',
    hintEn: 'The host is unreachable: try ssh in a terminal, then check the firewall and SSH service.',
    retryable: true
  },
  // 0.6.0 install-lock failures. The lock can be left behind by a killed
  // installer or a lost channel; none of these three is fixed by a blind retry,
  // so all stay non-retryable and the hint names the manual check instead.
  'source-server-lock-recovery-required': {
    hint: '远端安装锁的状态无法确认（信息缺失、旧版锁或保护目录繁忙）。先确认远端没有安装进程，再人工检查安装锁与保护目录，确认后再手动清理；不要盲目删除。',
    hintEn: 'The remote install lock state cannot be confirmed (missing metadata, a legacy lock, or a stuck guard). Confirm no install process is running on the host, then inspect the install lock and guard directory by hand and clean them up only after that.',
    retryable: false
  },
  'source-server-lock-operation-failed': {
    hint: '创建、删除安装锁或读取锁状态失败。检查远端主目录的写权限和磁盘空间，处理后重试；若锁目录仍在，先确认没有安装进程再清理。',
    hintEn: 'Creating, removing or reading the install lock failed. Check write permission and free space in the remote home, then retry; if the lock directory is still there, confirm no install process is running before removing it.',
    retryable: false
  },
  'source-server-lock-release-failed': {
    hint: '远端服务已经安装完成，但安装锁的释放未确认（保护目录繁忙或远端未返回状态）。先确认没有安装进程，再人工检查并清理安装锁；安装本身不需要重做。',
    hintEn: 'The remote service was installed, but the install lock release could not be confirmed (the guard is busy or the host returned no status). Confirm no install process is running, then check and remove the lock by hand; the install itself does not need to run again.',
    retryable: false
  },
  'source-server-update-in-progress': {
    hint: '另一台桌面正在更新这台设备的远端服务，等它完成后再重试。',
    hintEn: 'Another desktop is updating this device; retry when it finishes.',
    retryable: true
  },
  'preflight-failed': {
    hint: '按上面的检查项处理后再试：换 Linux 目标、清理磁盘、确认主目录可写，或改用「本机下载后上传」。',
    hintEn: 'Fix the failing checks first: a Linux target, free disk, a writable home, or download-locally mode.',
    retryable: true
  },
  'runtime-unsupported-platform': {
    hint: '远端服务依赖 Linux 的 systemd/setsid；请使用 Linux 主机、WSL 或 Docker。',
    hintEn: 'The remote service needs Linux systemd/setsid; use a Linux host, WSL or Docker.',
    retryable: false
  },
  'runtime-node-engine': {
    hint: '远端 Node 版本低于这个 dsh 版本的要求。允许插件安装便携 Node，或先升级远端 Node。',
    hintEn: 'The remote Node is older than this dsh build requires. Allow the portable Node, or upgrade Node on the host.',
    retryable: true
  },
  'runtime-registry-unreachable': {
    hint: '远端访问不了 npm 镜像。把安装方式改成「本机下载后上传」，或换一个镜像地址。',
    hintEn: 'The host cannot reach the npm registry. Switch to download-locally-then-upload, or change the mirror.',
    retryable: true
  },
  'runtime-sudo-required': {
    hint: '安装系统服务需要 root 或 sudo。换用 root 账号，或让插件退回 setsid 方式运行。',
    hintEn: 'Installing the system service needs root or sudo. Use root, or let the plugin fall back to setsid.',
    retryable: true
  },
  'runtime-no-service-manager': {
    hint: '这台机器没有 systemd，服务会用 setsid + crontab 常驻；如果也没装 crontab，重启后需要手动重连。',
    hintEn: 'No systemd here; the service runs under setsid + crontab. Without crontab it must be reconnected after a reboot.',
    retryable: true
  },
  'runtime-disk-low': {
    hint: '远端主目录剩余空间不足（需要约 300 MB）。清理后重试。',
    hintEn: 'The remote home is low on space (about 300 MB needed). Free space and retry.',
    retryable: true
  },
  'runtime-port-in-use': {
    hint: '目标端口已被占用。删掉这个项目后重新创建，插件会换一个空闲端口。',
    hintEn: 'The port is already in use. Recreate the project so the plugin picks a free port.',
    retryable: true
  },
  // 0.6.0: a version string that never became an npm request. A separate code
  // keeps the npm-registry hint off a request-validation failure; it names no
  // stage/action because there is no step in the chain that ran.
  'runtime-version-invalid': {
    hint: 'dsh 版本号格式不对。版本号要写成「主版本.次版本.修订号」，例如 0.6.0 或 0.6.0-beta.1，不能带路径、空格或换行。',
    hintEn: 'The dsh version has the wrong form. Write it as major.minor.patch, such as 0.6.0 or 0.6.0-beta.1, without paths, spaces or line breaks.',
    retryable: false
  },
  'runtime-install-failed': {
    hint: '安装 npm 包失败，展开日志看最后几行；常见原因是镜像不可达或磁盘满。',
    hintEn: 'Installing the npm package failed; expand the log for the last lines (registry or disk).',
    retryable: true
  },
  'runtime-permission': {
    hint: '远端目录不可写。确认登录用户对主目录有写权限。',
    hintEn: 'The remote directory is not writable for this user.',
    retryable: false
  },
  'terminal-limit': {
    hint: '同时打开的终端数量已达上限。先关掉不用的终端，等它断开后再开新的。',
    hintEn: 'The open-terminal limit is reached. Close a terminal you no longer use, then open a new one.',
    retryable: true
  },
  'terminal-offline': {
    hint: '终端没能打开远端通道。确认设备在线后点「重新连接」；仍失败就看设备详情里的连接错误。',
    hintEn: 'The terminal could not open a channel to the host. Confirm the device is online and reconnect; if it still fails, read the connection error in the device details.',
    retryable: true
  },
  'terminal-closed': {
    hint: '终端已经关闭（连接断开或会话结束）。需要继续操作就重新打开一个终端；远端正在运行的任务不受影响。',
    hintEn: 'This terminal is already closed (connection dropped or session ended). Open a new terminal to continue; remote tasks are unaffected.',
    retryable: false
  },
  'forward-bind-failed': {
    hint: '本机监听端口被占用。关掉占用它的程序，或让插件换一个空闲的本地端口。',
    hintEn: 'The local listen port is taken. Free it, or let the plugin pick another free local port.',
    retryable: true
  },
  'forward-remote-denied': {
    hint: '远端 sshd 不允许端口转发（AllowTcpForwarding 关闭），或该端口在这个用户下不可绑定。在服务器上放开转发，或换一个端口。',
    hintEn: 'The remote sshd refused the forward (AllowTcpForwarding is off, or the port is not bindable for this user). Enable forwarding on the server, or pick another port.',
    retryable: false
  },
  'file-too-large': {
    hint: '文件超过编辑上限。改用下载，或在远端终端里处理这个文件。',
    hintEn: 'The file is larger than the editor limit. Download it, or work on it from a remote shell.',
    retryable: false
  },
  'file-binary': {
    hint: '这是二进制文件（含 NUL 字节），不能当文本编辑。需要改就先下载，改完再上传。',
    hintEn: 'This is a binary file (contains NUL bytes) and cannot be edited as text. Download it, edit locally, then upload it back.',
    retryable: false
  },
  'file-remote-changed': {
    hint: '保存前发现远端文件已被改过。重新打开或对比差异，确认要覆盖再保存。',
    hintEn: 'The remote file changed since it was opened. Reopen it or review the diff before overwriting it.',
    retryable: true
  },
  // 0.6.0 i18n: preview/edit paths raised these three in lib/editor.js and
  // lib/routes/files-extra.js long before they had a catalog entry, so an
  // English UI could only say "The request failed." None of them is fixed by a
  // blind retry: the next step is to reopen or pick another path.
  //
  // `file-missing` is also reused by the local folder list (lib/routes/files.js)
  // and the transfer source check (lib/transfer.js), so its hint names no single
  // screen: it covers "file or folder" and the generic check (path, read
  // permission) without assuming a preview or a directory listing.
  'file-missing': {
    hint: '文件或目录不存在或不可读。确认路径没有写错，并检查读取权限。',
    hintEn: 'The file or folder does not exist or cannot be read. Check the path is right and that you have read permission.',
    retryable: false
  },
  'file-is-directory': {
    hint: '这个路径是目录，不能当文件打开。进入目录后选择里面的文件。',
    hintEn: 'That path is a folder, not a file. Open the folder and pick a file inside it.',
    retryable: false
  },
  'edit-not-found': {
    hint: '这次编辑会话已经结束（超时或已停止同步）。重新打开文件再编辑。',
    hintEn: 'This edit session has ended (it timed out or syncing stopped). Reopen the file to edit it again.',
    retryable: false
  },
  'editor-unavailable': {
    hint: '找不到设置里的本机编辑器。到设置里重新选一个可执行文件，或清空这一项改用系统默认程序。',
    hintEn: 'The configured local editor cannot be found. Pick a valid executable in settings, or clear it to use the system default.',
    retryable: true
  },
  'route-none': {
    hint: '这台设备还没有可用线路。到设备设置里加一条（主机、端口、用户名），再试一次。',
    hintEn: 'This device has no usable route. Add one (host, port, user) in the device settings, then retry.',
    retryable: true
  },
  'route-all-failed': {
    hint: '所有线路都连不上。按错误里每条线路给出的原因逐条排查，或先只测一条线路，再决定换主线路。',
    hintEn: 'Every route failed. Work through the reason listed for each route, or test one route at a time before switching the active one.',
    retryable: true
  },
  // 0.6.0 (W3a): the ProxyJump family. Each of these is observed while
  // connecting the target but belongs to the jump device, so the hint always
  // sends the user to the jump — never to the target's address.
  'proxy-hop-failed': {
    hint: '跳板设备没连上，或它没能转发到目标。先测跳板设备的连接；跳板能连、目标仍打不开，就在跳板上确认目标地址和端口可达。',
    hintEn: 'The jump device could not be reached, or it could not forward to the target. Test the jump device first; if it connects, check on the jump that the target address and port are reachable.',
    retryable: true
  },
  'proxy-hop-denied': {
    hint: '跳板上的 sshd 不允许转发（AllowTcpForwarding 关闭，或该地址被拒）。在跳板上放开转发，或把这条线路改成直连。',
    hintEn: 'The jump host refused the forward (AllowTcpForwarding is off, or the destination is not allowed). Enable forwarding on the jump, or make this route direct.',
    retryable: false
  },
  'proxy-hop-loop': {
    hint: '跳板链路形成环或超过 3 跳。把其中一条线路改成直连，或换一个不在同一条链路里的跳板。',
    hintEn: 'The jump chain loops or is longer than 3 hops. Make one of these routes direct, or pick a jump device that is not on the same chain.',
    retryable: false
  },
  'proxy-jump-missing': {
    hint: '这条线路的跳板设备已经不在了（被删除或不是 SSH 设备）。重新选一个跳板，或把这条线路改成直连。',
    hintEn: 'The jump device this route names is gone (deleted, or not an SSH device). Pick another jump device, or make this route direct.',
    retryable: false
  },
  // 0.6.0 (W4a): the transfer panel's own family. Each hint names the next
  // action for that half of the copy (remote disk, local disk, permission,
  // network, source), never a local checkout path (spec S.8).
  'transfer-remote-disk-full': {
    hint: '远端目标目录所在的磁盘满了。清理远端空间或换一个目标目录，再重新入队。',
    hintEn: 'The remote disk holding the target directory is full. Free space or choose another target directory, then enqueue again.',
    retryable: true
  },
  'transfer-local-disk-full': {
    hint: '本机目录写不下这个文件（磁盘已满）。换一个本机目录或清理空间，再重新入队。',
    hintEn: 'The local disk cannot hold this file (no space left). Choose another local folder or free space, then enqueue again.',
    retryable: true
  },
  'transfer-permission-denied': {
    hint: '远端路径对这个用户不可读写。确认目标目录可写（下载时源文件可读）后重新入队。',
    hintEn: 'The remote path is not readable or writable for this user. Make the target directory writable (or the source file readable), then enqueue again.',
    retryable: false
  },
  'transfer-connection-lost': {
    hint: '传输过程中连接断了。重新连接后再传一次；已经传完的文件不需要重传。',
    hintEn: 'The connection dropped mid-transfer. Reconnect and run it again; files that already finished need no re-send.',
    retryable: true
  },
  'transfer-target-changed': {
    hint: '源文件或目标文件在这次传输期间变了，不能接着上次的进度继续。放弃续传，从头再传一次。',
    hintEn: 'The source or target changed since the last attempt, so that progress cannot be resumed. Start a fresh transfer instead.',
    retryable: false
  },
  'transfer-verify-failed': {
    hint: '传输后大小校验不一致，目标文件可能已经被替换。先核对文件内容，确认后再重试，不要盲目重传。',
    hintEn: 'The size check after the transfer did not match, so the target may already have been replaced. Inspect the file before retrying rather than re-sending blindly.',
    retryable: false
  },
  'transfer-cancelled': {
    hint: '这次传输已取消，目标文件没有被半成品覆盖。需要时重新入队即可。',
    hintEn: 'This transfer was cancelled and the target was never replaced by a partial file. Enqueue it again if you still need it.',
    retryable: false
  },
  // 0.6.0 (W4a-3): `/transfer/status` and `/transfer/cancel` answer an id the
  // queue no longer holds — unknown, or a terminal task swept after 10 minutes.
  // That is "not found / expired", not "cancelled", so it has its own code; it
  // stays stage-less like `transfer-cancelled` because no step of the chain
  // broke, and it is only thrown explicitly (no PATTERNS rule).
  'transfer-not-found': {
    hint: '终态任务只保留 10 分钟。需要的话重新入队；还在传的任务刷新列表即可。',
    hintEn: 'A finished transfer is only kept for 10 minutes. Enqueue it again if you still need it; refresh the list for a task that is still running.',
    retryable: false
  },
  'transfer-busy': {
    hint: '传输队列已满，或这台设备正在传别的任务。等前面的任务完成再入队，或一次少选几个文件。',
    hintEn: 'The transfer queue is full, or this device is already transferring. Wait for the running task, or pick fewer files at once.',
    retryable: true
  },
  'transfer-source-missing': {
    hint: '本机源文件不存在、是目录或读不了。重新选择要上传的文件。',
    hintEn: 'The local source is missing, is a directory, or cannot be read. Pick the file to upload again.',
    retryable: false
  },
  'config-parse-failed': {
    hint: '配置文件解析失败。确认它是有效的 JSON/配置格式，或先从备份恢复。',
    hintEn: 'The config file could not be parsed. Make sure it is valid JSON/config, or restore it from a backup.',
    retryable: false
  },
  'config-write-failed': {
    hint: '配置写不进去。检查配置文件和所在目录的写权限、磁盘空间，再重试。',
    hintEn: 'Writing the config failed. Check the config file and directory permissions and free space, then retry.',
    retryable: true
  }
}

// Exported for the regression gate in test/errors.test.mjs: every rule here
// must have a sample message that classifies back to its own code.
export const PATTERNS = [
  // 0.6.0 install-lock failures. Checked first: these messages also mention
  // ports/timeouts/permissions/disk, which the broad rules below would otherwise
  // claim. Release is matched before the other two so "release not confirmed"
  // never reads as a lock-operation or recovery problem.
  //
  // Every rule here names the lock itself: `安装锁`, or `install lock` / `lock
  // directory` in a phrase about the install. A bare `lock` is not ours --
  // unlock, flock, lockfile, package-lock, clock and deadlock all contain it, and
  // a lock write that ran out of space is a disk problem, not a lock one.
  //
  // Release needs a release word next to the lock in one of six shapes: lock then
  // release then a hedge, lock then a hedge then release, a hedge then lock then
  // release, the plain negative "无法释放安装锁", release then lock then a hedge
  // ("release of the install lock failed"), or a hedge then release then lock
  // ("failed to release the install lock"). "install lock state cannot be
  // confirmed" has no release word at all, so it stays in recovery where it belongs.
  [/(?:安装锁|install lock|dsh lock)[^。.]{0,40}(?:释放|releas\w*)[^。.]{0,24}(?:未确认|未验证|无法|失败|未完成|没有|待确认|could not|failed|fail\w*|unconfirmed|unverified|not confirmed|not verified|unknown|did not|never|without success)|(?:安装锁|install lock|dsh lock)[^。.]{0,24}(?:could not|cannot|can't|was not|was never|has not|has never|unable to)[^。.]{0,12}(?:be )?(?:released|释放)|(?:无法|不能|cannot|can still not|could not|unconfirmed|unverified)[^。.]{0,30}(?:安装锁|install lock)[^。.]{0,30}(?:释放|releas\w*)|(?:无法|不能|cannot|could not)[^。.]{0,16}(?:释放|releas\w*)[^。.]{0,16}(?:安装锁|install lock)|(?:release|releas\w*|释放)[^。.]{0,40}(?:安装锁|install lock)[^。.]{0,24}(?:could not|failed|fail\w*|cannot|unconfirmed|unverified|not confirmed|not verified|未确认|未验证|失败|未完成|无法)|(?:failed to|could not|unable to|cannot)[^。.]{0,20}(?:release|releas\w*)[^。.]{0,30}(?:安装锁|install lock)/iu, 'source-server-lock-release-failed'],
  [/(?:安装锁|install lock|install lock directory)[^。.]{0,60}(?:损坏|缺失|格式|不能自动接管|需要人工|繁忙|超时|没有所有者|版本不兼容|malformed|missing|corrupt|stuck|busy|timed out|timeout|manual|recovery|legacy|incompatible|no owner|ownerless|cannot be confirmed|not confirmed)|旧的?远端安装锁|manual[^.]{0,20}(?:install lock|install lock directory)|(?:无法确认|无法核实|无法判断)[^。]{0,30}(?:安装锁|锁状态)|(?:cannot|could not|unable to)[^.]{0,16}(?:be )?(?:confirmed|verified)[^.]{0,30}(?:install lock|lock state)/iu, 'source-server-lock-recovery-required'],
  [/(?:创建|删除|移除|获取|读取|写入|加锁)[^。]{0,20}(?:安装锁|锁状态)[^。]{0,20}(?:失败|错误|无法|异常)|(?:无法|不能)(?:创建|删除|移除|获取|读取|写入|释放)?[^。]{0,60}安装锁|(?:creating|removing|reading|writing|acquiring|opening|create|remove|read|write|acquire|open)[^.]{0,40}(?:install lock|install lock directory)[^.]{0,30}(?:failed|fail\w*|cannot|can't|could not|unable)|(?:could not|failed to|unable to|cannot|can't)[^.]{0,40}(?:creat|remov|delet|read|writ|acquir|open|mk?d)\w*[^.]{0,30}(?:install lock|install lock directory)|(?:install lock|install lock directory)[^.]{0,40}(?:could not|failed|cannot|can't|unable)/iu, 'source-server-lock-operation-failed'],
  // 0.6.0 ssh-agent: the host asked for agent auth but this process has no
  // SSH_AUTH_SOCK. Matched first so "ssh-agent" never falls through to a
  // generic connection failure.
  [/ssh[ -]?agent|SSH_AUTH_SOCK|ssh-agent/iu, 'ssh-agent-unavailable'],
  // 0.5.0 transport / terminal / file-panel / forwarding codes. These are
  // checked before the older broad patterns (notably the generic timeout and
  // EADDRINUSE ones) so a coded failure keeps its specific next step.
  [/route-all-failed|所有线路.*失败|all routes failed|every route failed/iu, 'route-all-failed'],
  // 0.6.0 (W3a) ProxyJump. Same order and wording as design §7: the pattern
  // stays Chinese-anchored on 「跳板」 (plus the English "jump host"/"proxyjump"
  // spellings) so a stray "jump" in someone's shell output is never
  // re-classified — the `known-host-not-found` note below is the same lesson.
  [/jump host|proxyjump|跳板.*(?:连不上|不可达|连接失败|无法转发|转发.*(?:失败|超时)|时限已用完)/iu, 'proxy-hop-failed'],
  [/(?:jump|proxy).*(?:denied|not permitted|forwarding disabled)|跳板.*(?:拒绝|不允许).*(?:转发|连接)/iu, 'proxy-hop-denied'],
  [/jump (?:loop|cycle)|跳板.*(?:成环|环路|循环|形成环)|proxy.*(?:loop|cycle)/iu, 'proxy-hop-loop'],
  [/(?:jump|proxy).*(?:device|host).*(?:missing|deleted|not found)|跳板设备.*(?:不存在|已删除|未找到|找不到|已不可用)/iu, 'proxy-jump-missing'],
  [/forward.*(?:denied|refused|not permitted|failed to (?:bind|listen))|远端.*(?:拒绝|不允许).*(?:转发|监听)|tcpip_forward/iu, 'forward-remote-denied'],
  [/local.*(?:bind|listen).*(?:failed|in use)|(?:bind|forward).*本地端口|(?:本地|本机).*(?:监听|转发).*端口.*(?:占用|失败|无法)/iu, 'forward-bind-failed'],
  [/terminal.*(?:closed|already closed)|终端.*(?:已经?关闭|已结束|已断开)/iu, 'terminal-closed'],
  [/terminal (?:limit|limit reached)|too many terminals|终端.*(?:上限|数量已达|数量超过)/iu, 'terminal-limit'],
  [/terminal offline|terminal (?:connection )?(?:failed|unavailable)|终端.*(?:离线|未连接|连接失败|无法打开)/iu, 'terminal-offline'],
  [/binary file|contains NUL|二进制文件|含\s*NUL/iu, 'file-binary'],
  [/(?:file|文件).*(?:too large|exceeds? .*(?:size|limit)|过大|太大|超过.*(?:上限|大小))/iu, 'file-too-large'],
  [/file.*(?:changed|modified).*(?:remote|since opened)|remote file.*(?:changed|modified)|远端文件.*(?:变更|修改|改过)/iu, 'file-remote-changed'],
  [/editor.*(?:not found|unavailable|missing)|找不到.*编辑器|编辑器.*(?:不可用|未找到|未安装)/iu, 'editor-unavailable'],
  [/no routes? (?:configured|available)|route[ -]none|没有可用线路|未配置线路|没有线路/iu, 'route-none'],
  [/config.*(?:parse|invalid)|parse.*config|配置文件.*解析.*失败|解析配置.*失败/iu, 'config-parse-failed'],
  [/config.*(?:write|save|persist).*failed|failed to (?:write|save) config|写入.*配置.*失败|配置.*(?:写入|保存).*失败/iu, 'config-write-failed'],
  // 0.6.0 (W4a) transfer panel. These are deliberately narrow: every rule needs
  // the transfer itself to be named (「传输」/`transfer`), so a raw SFTP
  // "no space left" or "permission denied" keeps its `runtime-*` verdict — those
  // hints speak about the remote runtime, and stealing them here would point a
  // transfer failure at the wrong fix. The transfer layer sets `code` on its own
  // failures, and an explicit code always wins over this fallback.
  [/传输队列.*(?:已满|上限)|传输.*并发.*(?:上限|已满)|transfer (?:queue|slots?)[^.]{0,24}(?:full|limit)/iu, 'transfer-busy'],
  [/传输.*(?:已取消|被取消)|transfer (?:was )?cancell?ed/iu, 'transfer-cancelled'],
  [/传输.*连接.*(?:中断|断开|丢失)|transfer.*connection (?:lost|dropped)/iu, 'transfer-connection-lost'],
  [/传输.*(?:校验|核对).*(?:失败|不一致|不符)|transfer.*verif(?:y|ication)[^.]{0,24}(?:failed|mismatch)/iu, 'transfer-verify-failed'],
  [/传输.*(?:远端|目标).*(?:磁盘|空间).*(?:满|不足)|transfer.*(?:remote|target).*(?:disk|space)[^.]{0,24}(?:full|exhausted)/iu, 'transfer-remote-disk-full'],
  [/传输.*(?:本机|本地).*(?:磁盘|空间).*(?:满|不足)|transfer.*local.*(?:disk|space)[^.]{0,24}(?:full|exhausted)/iu, 'transfer-local-disk-full'],
  [/传输.*源文件.*(?:不存在|找不到|读不了|不可读)|transfer source[^.]{0,24}(?:missing|not found|unreadable)/iu, 'transfer-source-missing'],
  [/传输.*(?:源|目标|远端).*文件.*(?:已变|发生变化|被改)|transfer (?:source|target)[^.]{0,24}changed/iu, 'transfer-target-changed'],
  [/传输.*(?:不可写|不可读|没有[^。]{0,8}(?:读|写)权限)|transfer[^.]{0,24}permission denied/iu, 'transfer-permission-denied'],
  // 0.6.0 i18n: the preview/edit producers' own wording (lib/editor.js,
  // lib/routes/files-extra.js). Placed after the transfer block on purpose: a
  // transfer message that names「传输」 stays transfer-source-missing instead of
  // being claimed as a plain file-missing. Narrow otherwise too: "no such file"
  // alone is how Node reports any missing path, so the rule needs the file /
  // 编辑会话 subject to keep unrelated ENOENTs (anchors, temp files) bare.
  // 0.6.0 Wave 4B F2: the file must be the sentence's subject, not something a
  // credential qualifier owns. Without the leading guards, `私钥文件不存在: …`
  // (lib/ssh.js, the「测试连接」failure) was claimed as a file-panel error and
  // got the file-panel hint / next step. Credential wording has its own domain;
  // it stays raw here and is classified by the credential producers instead.
  // 0.6.0 Wave 5B P3: the guards are whole two-character words, never single
  // characters. The old class `[私钥密钥凭据凭证证书]` read one character back,
  // so the「据」inside 数据 / 证据 and the「书」inside 说明书 blocked ordinary file
  // sentences too (数据文件不存在 / 证据文件不存在 lost the code). Word-length
  // lookbehinds keep the credential domain out while giving the panel domain its
  // own words back; the space-separated spellings (私钥 文件) are guarded the
  // same way. `data file not found` / `evidence file not found` were already
  // classified and stay that way.
  // 0.6.0 Wave 7B H-6: those guards still only read the two characters right
  // before the file token, so `credential-file`, `passphrase file`,
  // `identity file`, `keyfile`, `private key: file`, `私钥的文件`, and the second
  // `file` of `read key file failed: … (file not found)` slipped through to the
  // file panel. The guard is now one bounded window: the 32 characters before
  // the file token may not contain a credential subject (私钥/密钥/凭据/凭证/证书,
  // or a whole English word: credential(s) / passphrase / identity / keyfile /
  // private[- ]key / key). The window stops at a sentence end (`。`, `.`,
  // newline), so a credential word in an earlier sentence never owns a later
  // file sentence — the window only has to span one clause, which is where the
  // qualifying words live (`private key: file`, `read key file failed: file`).
  // `file` must also start an English word (`(?<![a-z])`): that is what removes
  // the `keyfile` / `profile` suffix matches without listing every compound; a
  // word boundary keeps `keyboard` / `monkey` ordinary. Ordinary file sentences
  // (数据/证据/配置文件不存在, `file not found`, this code's own hints) contain no
  // credential word in the window and keep the code.
  [/(?<!(?:私钥|密钥|凭据|凭证|证书|\b(?:credentials?|passphrase|identity|keyfile|private[-\s]?key|key)\b)[^。.\n]{0,32})(?:文件|(?<![a-z])file)[^。.]{0,24}(?:不存在|不可读|找不到|丢失|does not exist|is missing|not found|unreadable)/iu, 'file-missing'],
  [/(?:该路径|这个路径|路径|path)[^。.]{0,8}(?:是目录|is a directory)|EISDIR/iu, 'file-is-directory'],
  [/(?:编辑会话|edit session)[^。.]{0,24}(?:不存在|已结束|已过期|结束|not found|not exist|has ended|expired)/iu, 'edit-not-found'],
  [/EACCES|permission denied|权限不够/iu, 'runtime-permission'],
  [/ENOSPC|no space left|磁盘空间/iu, 'runtime-disk-low'],
  // 0.6.0: a malformed version is request input, checked before any npm call.
  // The narrow pattern is the guard's own message, so an npm failure keeps its
  // install hint; matched before the npm rule below, which never sees this text.
  [/dsh 版本格式无效/iu, 'runtime-version-invalid'],
  [/npm ERR!|npm error/iu, 'runtime-install-failed'],
  [/EADDRINUSE|address already in use|端口.*占用/iu, 'runtime-port-in-use'],
  [/requires? (?:root|sudo)|root privileges|must be run as root/iu, 'runtime-sudo-required'],
  [/ETIMEDOUT|timed out|timeout|超时/iu, 'remote-connection-timeout'],
  // A known-hosts record that vanished between listing and forgetting it. This
  // is the narrowest rule here and deliberately last: it only matches the
  // "record no longer exists" wording, so host-key mismatch text ("host key
  // changed", "Host key verification failed") keeps remote-host-key-changed
  // from lib/ssh/helpers.js and is never re-classified by this fallback.
  [/(?:no (?:known[ _-]host|host[ _-]key) (?:entry|record)|no entry for (?:known[ _-]host|host[ _-]key)|known[ _-]hosts?[^\n]{0,32}key not found|(?:known[ _-]host|host[ _-]key)[^,;。\n]{0,24}(?:not found|no entry)|unknown host key|没有找到.*已知主机|已知主机.*(?:不存在|没有找到|未找到)|主机密钥记录.*(?:不存在|没有找到|未找到))/iu, 'known-host-not-found']
]

/** Best-effort code for a message that arrived without one. */
export function classifyMessage(message) {
  const text = String(message || '')
  for (const [pattern, code] of PATTERNS) {
    if (pattern.test(text)) return code
  }
  return ''
}

/**
 * Spec T: the stage of the chain a failure belongs to. A code is mapped only
 * when the evidence is unambiguous — its catalog text, the producer that raises
 * it, or its code family — and anything else keeps no stage instead of
 * guessing. The `file/*` and `forward/*` families use the code's own leaf as
 * the subtype (`file-too-large` -> `file/too-large`) so the two names always
 * correspond.
 *
 * Deliberately without a stage: request/record validation (`host-not-found`,
 * `missing-host-id`, `missing-route-id`, `unknown-route-op`), local config
 * writes (`config-parse-failed`, `config-write-failed`), a device without a
 * route (`route-none`), the local terminal cap (`terminal-limit`), a jump chain
 * that loops or names a device that is gone (`proxy-hop-loop`,
 * `proxy-jump-missing` — the fix is in the route editor, not on the network)
 * and every code not listed here. `workspace/anchor-missing` is part of the
 * vocabulary and accepted from a producer, but no code emits it yet.
 */
export const ERROR_STAGE_BY_CODE = Object.freeze({
  // ssh/*: the connection or a channel on it.
  'remote-authentication-failed': 'ssh/auth',
  'remote-authentication-unsupported': 'ssh/auth',
  'remote-authentication-key-missing': 'ssh/auth',
  'ssh-agent-unavailable': 'ssh/auth',
  'remote-host-key-changed': 'ssh/hostkey',
  'known-host-not-found': 'ssh/hostkey',
  'remote-connection-timeout': 'ssh/network',
  'remote-connection-closed': 'ssh/network',
  'remote-connection-unknown': 'ssh/network',
  'remote-host-unreachable': 'ssh/network',
  'remote-host-not-found': 'ssh/network',
  'route-all-failed': 'ssh/network',
  // 0.6.0 (W3a): a hop that is unreachable or refuses forwarding is still a
  // network/channel problem on the SSH side. `proxy-hop-loop` and
  // `proxy-jump-missing` are configuration decisions, so they carry no stage —
  // a stage would point at the network while the fix is in the route editor.
  'proxy-hop-failed': 'ssh/network',
  'proxy-hop-denied': 'ssh/network',
  'terminal-offline': 'ssh/network',
  'terminal-closed': 'ssh/network',
  // remote/*: installing or starting the runtime on the host.
  'source-server-update-in-progress': 'remote/deploy',
  // 0.6.0 install-lock failures stay in `remote/deploy`: the lock guards the
  // install/update step, so the fix is on the deploy path even though the
  // runtime may already be installed.
  'source-server-lock-recovery-required': 'remote/deploy',
  'source-server-lock-operation-failed': 'remote/deploy',
  'source-server-lock-release-failed': 'remote/deploy',
  'preflight-failed': 'remote/deploy',
  'runtime-unsupported-platform': 'remote/runtime',
  'runtime-node-engine': 'remote/runtime',
  'runtime-registry-unreachable': 'remote/runtime',
  'runtime-sudo-required': 'remote/runtime',
  'runtime-no-service-manager': 'remote/runtime',
  'runtime-disk-low': 'remote/runtime',
  'runtime-port-in-use': 'remote/runtime',
  'runtime-install-failed': 'remote/runtime',
  'runtime-permission': 'remote/runtime',
  // file/*: preview, editor and save paths (the code's leaf names the subtype).
  'file-too-large': 'file/too-large',
  'file-binary': 'file/binary',
  'file-remote-changed': 'file/remote-changed',
  'file-missing': 'file/missing',
  'file-is-directory': 'file/is-directory',
  'edit-not-found': 'file/edit-not-found',
  'editor-unavailable': 'file/editor-unavailable',
  // forward/*: binding a listener or asking the host to listen.
  'forward-bind-failed': 'forward/bind-failed',
  'forward-remote-denied': 'forward/remote-denied',
  // bridge/*: the bridge protocol itself. These codes come from
  // lib/bridge/follow.js and stay host-internal today, but they already name
  // the stage a future route would report.
  'bridge/protocol': 'bridge/protocol',
  'bridge/invariant': 'bridge/protocol',
  'bridge/generation': 'bridge/protocol',
  'bridge/follow-busy': 'bridge/protocol',
  'bridge/poll-concurrent': 'bridge/protocol',
  'bridge/transport': 'bridge/disconnected',
  'bridge/follow-ended': 'bridge/disconnected',
  'bridge/follow-idle': 'bridge/disconnected',
  // 0.6.0 (W4a) transfer/*: the spec T stage vocabulary is closed on both sides
  // of the wire — `isStageValue` here and `SSH_ERROR_STAGE_RE` in
  // lib/client/50-panel-store.js only accept the eight fixed words plus the
  // `file/*` / `forward/*` families. A `transfer/*` family (design §2.8) would
  // therefore be rejected by `describeError` and by the client labeler, so it
  // would reach no UI at all. The file-side codes join the `file` family with
  // their own code as the subtype, which is the convention `edit-not-found ->
  // file/edit-not-found` already documents for a file-subsystem code that does
  // not carry the `file-` prefix; the client collapses every `file/*` subtype to
  // one label, so no copy was added for it. A lost channel is the same evidence
  // `terminal-offline` reports.
  'transfer-connection-lost': 'ssh/network',
  'transfer-remote-disk-full': 'file/transfer-remote-disk-full',
  'transfer-local-disk-full': 'file/transfer-local-disk-full',
  'transfer-permission-denied': 'file/transfer-permission-denied',
  'transfer-target-changed': 'file/transfer-target-changed',
  'transfer-verify-failed': 'file/transfer-verify-failed',
  'transfer-source-missing': 'file/transfer-source-missing'
  // `transfer-busy` (a local queue/session cap, exactly like `terminal-limit`),
  // `transfer-cancelled` (the user's own action, not a broken step) and
  // `transfer-not-found` (a stale/unknown id, also not a broken step) name no
  // stage on purpose; all three are listed in the contract test's
  // NO_STAGE_CODES.
})

/**
 * Spec T: `action` names what the user can do next. These are the tokens
 * `lib/ssh.js` already attaches as connection evidence (`edit-credentials`,
 * `review-host-key`, `retry`), so a failure answers the same way whether the
 * route forwards the transport's error object or only its code. `retryable`
 * still decides whether a retry button appears; codes without a concrete
 * action keep no `action` field.
 */
export const ERROR_ACTION_BY_CODE = Object.freeze({
  'remote-authentication-failed': 'edit-credentials',
  'remote-authentication-unsupported': 'edit-credentials',
  'remote-authentication-key-missing': 'edit-credentials',
  'ssh-agent-unavailable': 'edit-credentials',
  'remote-host-key-changed': 'review-host-key',
  'known-host-not-found': 'review-host-key',
  'remote-connection-timeout': 'retry',
  'remote-connection-closed': 'retry',
  'remote-connection-unknown': 'retry',
  'remote-host-unreachable': 'retry',
  'remote-host-not-found': 'retry',
  // 0.6.0 (W3a): a jump failure is edited where the jump is configured, not at
  // the target's address (see `connectionFailureEvidence` in lib/ssh.js).
  // `proxy-hop-loop` deliberately names no action: the fix depends on which
  // route the user wanted the chain to take.
  'proxy-hop-failed': 'edit-jump',
  'proxy-hop-denied': 'edit-jump',
  'proxy-jump-missing': 'edit-jump'
})

/** Stage values from spec T that are one fixed word, not a family. */
const FIXED_STAGES = new Set([
  'ssh/network',
  'ssh/auth',
  'ssh/hostkey',
  'remote/deploy',
  'remote/runtime',
  'bridge/protocol',
  'bridge/disconnected',
  'workspace/anchor-missing'
])

/** Spec T stage families: `file/<subtype>` and `forward/<subtype>`. */
const FAMILY_STAGE = /^(?:file|forward)\/[a-z][a-z0-9-]*$/u
/** Producer actions are short lowercase tokens, never a sentence. */
const ACTION_TOKEN = /^[a-z][a-z0-9-]{0,39}$/u

/** Is this value a stage from the spec T vocabulary? */
export function isStageValue(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return false
  return FIXED_STAGES.has(text) || FAMILY_STAGE.test(text)
}

/** Spec T stage for a code; '' when the code carries no stage evidence. */
export function stageForCode(code) {
  const stage = ERROR_STAGE_BY_CODE[String(code || '').trim()]
  return typeof stage === 'string' ? stage : ''
}

/** Producer action (spec T) for a code; '' when no evidence names one. */
export function actionForCode(code) {
  const action = ERROR_ACTION_BY_CODE[String(code || '').trim()]
  return typeof action === 'string' ? action : ''
}

/**
 * Normalize any thrown value into
 * `{code, message, hint, hintEn, retryable, stage, action}`. Unknown failures
 * keep their original message and carry no hint, stage or action.
 */
export function describeError(error) {
  const message = typeof error === 'string' ? error : (error?.message || String(error ?? ''))
  const code = String(error?.code || '').trim() || classifyMessage(message)
  const entry = code ? ERROR_CATALOG[code] : null
  const hint = String(error?.hint || entry?.hint || '')
  const hintEn = String(error?.hintEn || entry?.hintEn || '')
  const retryable = typeof error?.retryable === 'boolean' ? error.retryable : Boolean(entry?.retryable)
  // T: retryable stays authoritative. A producer that already names a spec
  // stage wins; a connection-state word (e.g. `disconnected`) is not an error
  // stage, so an unrecognised value is ignored rather than sent as a bogus one.
  const stage = isStageValue(error?.stage) ? String(error.stage).trim() : stageForCode(code)
  const namedAction = String(error?.action || '').trim()
  const action = ACTION_TOKEN.test(namedAction) ? namedAction : actionForCode(code)
  return { code, message, hint, hintEn, retryable, stage, action }
}

/**
 * Add `code`/`hint`/`retryable` (and, when the code names them, `stage`/
 * `action`) to a failed JSON payload. Called from `sendJson` so every existing
 * route gains the actionable half without being rewritten, and an explicit
 * `code` from the thrown error always wins.
 */
export function enrichFailure(payload) {
  if (!payload || payload.ok !== false) return payload
  let code = payload.code ? String(payload.code) : ''
  if (!code) {
    code = classifyMessage(payload.error)
    if (!code) return payload
    payload.code = code
  }
  const entry = ERROR_CATALOG[code]
  if (entry) {
    if (!payload.hint) payload.hint = entry.hint
    if (!payload.hintEn) payload.hintEn = entry.hintEn
    if (payload.retryable === undefined) payload.retryable = entry.retryable
  }
  // A payload that already carries its own evidence is left alone.
  if (payload.stage === undefined) {
    const stage = stageForCode(code)
    if (stage) payload.stage = stage
  }
  if (payload.action === undefined) {
    const action = actionForCode(code)
    if (action) payload.action = action
  }
  return payload
}
